const LOCAL_STORAGE_PREFIX = "ucl_eat_room_";
const CLOUD_IDENTITY_KEY = "ucl_eat_room_identity";

export class RoomSyncEngine {
  constructor(actorId) {
    this.actorId = actorId;
    this.cloud = Boolean(document.querySelector('meta[name="room-api"]'));
    this.stopCloud = null;
    this.onRoomUpdate = null;
    this.localBus = !this.cloud && typeof BroadcastChannel !== "undefined"
      ? new BroadcastChannel("ucl_eat_rooms_bus") : null;
    localStorage.removeItem("ucl_eat_supabase_cfg");
  }

  isCloudMode() {
    return this.cloud;
  }

  static randomHex(bytes) {
    return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (byte) =>
      byte.toString(16).padStart(2, "0")
    ).join("");
  }

  roomRequest(action, roomCode, payload = {}) {
    let secret = localStorage.getItem(CLOUD_IDENTITY_KEY);
    if (!secret) {
      secret = RoomSyncEngine.randomHex(16);
      localStorage.setItem(CLOUD_IDENTITY_KEY, secret);
    }
    return { p_action: action, p_code: roomCode, p_actor: this.actorId, p_secret: secret, p_data: payload };
  }

  async applyCloudAction(action, roomCode, payload, signal) {
    const startedAt = performance.now();
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (signal?.aborted) abort();
    else signal?.addEventListener("abort", abort, { once: true });
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      const response = await fetch("/api/rooms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(this.roomRequest(action, roomCode, payload)),
        signal: controller.signal
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data) {
        const error = new Error(data?.error || "房间暂时无法连接，请重试。");
        error.code = data?.code;
        throw error;
      }
      const drawAt = Date.parse(data.result?.drawAt);
      const serverTime = Date.parse(data.serverTime);
      if (Number.isFinite(drawAt) && Number.isFinite(serverTime)) {
        // 把服务器时刻映射到本机单调时钟，避免手机时间设置影响开奖。
        data.localDrawAt = (startedAt + performance.now()) / 2 + drawAt - serverTime;
      }
      return data;
    } catch (error) {
      if (controller.signal.aborted && !signal?.aborted) throw new Error("连接超时，选择已保留，请再试一次。");
      throw error;
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", abort);
    }
  }

  async createRoom(room) {
    if (this.cloud) {
      return this.applyCloudAction("create", room.room_code, {
        ...room.participants[this.actorId],
        filters: room.filters
      });
    }
    const allocate = () => {
      const first = Math.floor(Math.random() * 9000);
      for (let offset = 0; offset < 9000; offset++) {
        const code = String(1000 + (first + offset) % 9000);
        if (localStorage.getItem(LOCAL_STORAGE_PREFIX + code) !== null) continue;
        const created = { ...room, room_code: code };
        this.saveLocalRoom(created);
        return created;
      }
      throw new Error("本地房间码已用完。");
    };
    return navigator.locks ? navigator.locks.request("ucl_eat_allocate_room", allocate) : allocate();
  }

  async fetchRoom(roomCode) {
    if (this.cloud) return this.applyCloudAction("read", roomCode);
    const raw = localStorage.getItem(LOCAL_STORAGE_PREFIX + roomCode);
    return raw ? JSON.parse(raw) : null;
  }

  async mutateRoom(roomCode, mutate, cloudAction) {
    if (this.cloud && !["deal", "screen"].includes(cloudAction.name)) {
      return this.applyCloudAction(cloudAction.name, roomCode, cloudAction.payload);
    }
    const latest = await this.fetchRoom(roomCode);
    if (!latest) throw new Error("房间不存在或已过期。");
    const next = mutate(structuredClone(latest));
    if (!next) return latest;

    if (this.cloud) {
      return this.applyCloudAction(cloudAction.name, roomCode, {
        revision: latest.revision,
        candidate_ids: next.candidate_ids,
        seen_ids: next.seen_ids
      });
    }

    next.updated_at = new Date().toISOString();
    this.saveLocalRoom(next);
    return next;
  }

  subscribe(roomCode, callback) {
    this.unsubscribe();
    this.onRoomUpdate = callback;
    if (this.cloud) {
      this.subscribeCloud(roomCode, callback);
      return;
    }

    const receive = (room) => {
      if (room?.room_code === roomCode && this.onRoomUpdate === callback) callback(room);
    };
    if (this.localBus) this.localBus.onmessage = (event) => receive(event.data);
    this.storageListener = (event) => {
      if (event.key === LOCAL_STORAGE_PREFIX + roomCode && event.newValue) receive(JSON.parse(event.newValue));
    };
    window.addEventListener("storage", this.storageListener);
  }

  subscribeCloud(roomCode, callback) {
    let request = null;
    let refreshAgain = false;
    let ready = false;
    let socket = null;
    let pollTimer = null;
    let retryTimer = null;
    let retries = 0;
    let lastRefresh = 0;
    const active = () => this.stopCloud === stop && !document.hidden;

    const refresh = async () => {
      if (!active()) return;
      if (request) {
        refreshAgain = true;
        return;
      }
      const current = new AbortController();
      request = current;
      try {
        const room = await this.applyCloudAction("read", roomCode, undefined, current.signal);
        if (request === current && active()) {
          lastRefresh = performance.now();
          callback(room);
        }
      } catch (error) {
        if (request !== current || !active()) return;
        if (error.code === "NOT_MEMBER") {
          this.unsubscribe();
          callback({ room_code: roomCode, removed: true });
          return;
        }
        console.warn("房间暂时无法同步:", error.message);
      } finally {
        if (request === current) {
          request = null;
          if (refreshAgain) {
            refreshAgain = false;
            void refresh();
          }
        }
      }
    };

    const scheduleReconnect = () => {
      const ceiling = Math.min(30000, 1000 * 2 ** Math.min(retries++, 5));
      retryTimer = setTimeout(connect, ceiling * (0.5 + Math.random() * 0.5));
    };

    const connect = () => {
      if (!active() || socket || typeof WebSocket === "undefined") return;
      const endpoint = new URL("/api/room-events", location.origin);
      endpoint.protocol = location.protocol === "https:" ? "wss:" : "ws:";
      let current;
      try {
        current = new WebSocket(endpoint);
      } catch {
        scheduleReconnect();
        return;
      }
      socket = current;
      current.onopen = () => {
        if (socket === current && active()) current.send(JSON.stringify(this.roomRequest("read", roomCode)));
      };
      current.onmessage = (event) => {
        if (socket !== current || !active()) return;
        if (event.data === "ready") {
          ready = true;
          retries = 0;
        }
        if (event.data === "ready" || event.data === "changed") void refresh();
      };
      current.onclose = () => {
        if (socket !== current) return;
        socket = null;
        ready = false;
        if (!active()) return;
        void refresh();
        scheduleReconnect();
      };
    };

    const pause = () => {
      clearInterval(pollTimer);
      clearTimeout(retryTimer);
      pollTimer = null;
      request?.abort();
      request = null;
      refreshAgain = false;
      ready = false;
      const current = socket;
      socket = null;
      if (current && current.readyState < WebSocket.CLOSING) current.close();
    };
    const onVisibility = () => {
      if (document.hidden) {
        pause();
      } else if (pollTimer === null) {
        connect();
        void refresh();
        pollTimer = setInterval(() => {
          if (!ready || performance.now() - lastRefresh > 20000) void refresh();
        }, 3000);
      }
    };
    const stop = () => {
      document.removeEventListener("visibilitychange", onVisibility);
      pause();
    };
    this.stopCloud = stop;
    document.addEventListener("visibilitychange", onVisibility);
    onVisibility();
  }

  unsubscribe() {
    this.onRoomUpdate = null;
    this.stopCloud?.();
    this.stopCloud = null;
    if (this.storageListener) window.removeEventListener("storage", this.storageListener);
    this.storageListener = null;
    if (this.localBus) this.localBus.onmessage = null;
  }

  saveLocalRoom(room) {
    localStorage.setItem(LOCAL_STORAGE_PREFIX + room.room_code, JSON.stringify(room));
    if (this.localBus) this.localBus.postMessage(room);
  }
}
