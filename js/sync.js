(function () {
  const LOCAL_STORAGE_PREFIX = "ucl_eat_room_";
  const CLOUD_IDENTITY_KEY = "ucl_eat_room_identity";

  class RoomSyncEngine {
    constructor(actorId) {
      this.actorId = actorId;
      this.cloud = Boolean(document.querySelector('meta[name="room-api"]'));
      this.socket = null;
      this.pollTimer = null;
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

    async applyCloudAction(action, roomCode, payload) {
      const startedAt = performance.now();
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 12000);
      try {
        const response = await fetch("/api/rooms", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(this.roomRequest(action, roomCode, payload)),
          signal: controller.signal
        });
        const data = await response.json().catch(() => null);
        if (!response.ok || !data) throw new Error(data?.error || "房间暂时无法连接，请重试。");
        const drawAt = Date.parse(data.result?.drawAt);
        const serverTime = Date.parse(data.serverTime);
        if (Number.isFinite(drawAt) && Number.isFinite(serverTime)) {
          // 把服务器时刻映射到本机单调时钟，避免手机时间设置影响开奖。
          data.localDrawAt = (startedAt + performance.now()) / 2 + drawAt - serverTime;
        }
        return data;
      } catch (error) {
        if (controller.signal.aborted) throw new Error("连接超时，选择已保留，请再试一次。");
        throw error;
      } finally {
        clearTimeout(timeout);
      }
    }

    async createRoom(room) {
      if (this.cloud) {
        return this.applyCloudAction("create", room.room_code, {
          ...room.participants[this.actorId],
          filters: room.filters
        });
      }
      this.saveLocalRoom(room);
      return room;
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
      let refreshing = false;
      let refreshAgain = false;
      let ready = false;
      let retryAt = 0;
      let lastRefresh = 0;

      const refresh = async () => {
        if (this.onRoomUpdate !== callback) return;
        if (refreshing) {
          refreshAgain = true;
          return;
        }
        refreshing = true;
        try {
          const room = await this.fetchRoom(roomCode);
          if (this.onRoomUpdate === callback) callback(room);
          lastRefresh = Date.now();
        } catch (error) {
          // 被房主移出或房间过期后，服务器不再承认这个成员：通知页面回到首页。
          if (/尚未加入|没有该成员/.test(error.message) && this.onRoomUpdate === callback) {
            callback({ room_code: roomCode, removed: true });
            return;
          }
          console.warn("房间暂时无法同步:", error.message);
        } finally {
          refreshing = false;
          if (refreshAgain) {
            refreshAgain = false;
            void refresh();
          }
        }
      };

      const connect = () => {
        if (this.socket || this.onRoomUpdate !== callback || Date.now() < retryAt) return;
        const endpoint = new URL("/api/room-events", location.origin);
        endpoint.protocol = location.protocol === "https:" ? "wss:" : "ws:";
        const socket = new WebSocket(endpoint);
        this.socket = socket;
        socket.onopen = () => socket.send(JSON.stringify(this.roomRequest("read", roomCode)));
        socket.onmessage = (event) => {
          if (event.data === "ready" || event.data === "changed") {
            ready = true;
            void refresh();
          }
        };
        socket.onclose = () => {
          if (this.socket !== socket) return;
          this.socket = null;
          ready = false;
          retryAt = Date.now() + 6000;
        };
      };

      if (typeof WebSocket !== "undefined") connect();
      this.pollTimer = setInterval(() => {
        if (typeof WebSocket !== "undefined") connect();
        if (!ready || Date.now() - lastRefresh > 20000) void refresh();
      }, 3000);
    }

    unsubscribe() {
      this.onRoomUpdate = null;
      const socket = this.socket;
      this.socket = null;
      if (socket && socket.readyState < WebSocket.CLOSING) socket.close();
      clearInterval(this.pollTimer);
      this.pollTimer = null;
      if (this.storageListener) window.removeEventListener("storage", this.storageListener);
      this.storageListener = null;
      if (this.localBus) this.localBus.onmessage = null;
    }

    saveLocalRoom(room) {
      localStorage.setItem(LOCAL_STORAGE_PREFIX + room.room_code, JSON.stringify(room));
      if (this.localBus) this.localBus.postMessage(room);
    }
  }

  window.RoomSyncEngine = RoomSyncEngine;
})();
