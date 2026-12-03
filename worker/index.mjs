const ROOM_ACTIONS = new Set(["create", "join", "read", "profile", "deal", "screen", "vote", "leave", "force", "kick", "react"]);
const MAX_REQUEST_SIZE = 16_000;
const HEADERS = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };

function json(body, status = 200) {
  return Response.json(body, { status, headers: HEADERS });
}

function roomRequest(value) {
  if (!value || !ROOM_ACTIONS.has(value.p_action)
    || typeof value.p_code !== "string" || !(/^[a-f0-9]{16}$/.test(value.p_code)
      || (value.p_action === "join" && /^[0-9]{4}$/.test(value.p_code)))
    || typeof value.p_actor !== "string" || !/^u_[a-z0-9_]{2,64}$/.test(value.p_actor)
    || typeof value.p_secret !== "string" || !/^[a-f0-9]{32}$/.test(value.p_secret)
    || !value.p_data || typeof value.p_data !== "object" || Array.isArray(value.p_data)) {
    return null;
  }
  const { p_action, p_code, p_actor, p_secret, p_data } = value;
  return { p_action, p_code, p_actor, p_secret, p_data };
}

async function callRoom(env, payload, rpc = "eat_room") {
  const upstream = new URL("/rest/v1/rpc/" + rpc, env.SUPABASE_URL);
  const response = await fetch(upstream, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: env.SUPABASE_PUBLISHABLE_KEY,
      "X-UCL-Room-Token": env.ROOM_API_TOKEN
    },
    body: JSON.stringify(payload),
    redirect: "manual",
    signal: AbortSignal.timeout(8000)
  });
  const data = await response.json().catch(() => null);
  if (response.ok && data !== null) return data.error ? json({ error: data.error }, data.status || 400) : json(data);
  if (data?.code === "P0001") return json({ error: data.message }, 400);
  if (data?.code === "PT403") return json({ error: data.message }, 403);
  if (data?.code === "PT404" && payload.p_action === "read") {
    return json({ error: data.message, code: "NOT_MEMBER" }, 404);
  }
  return json({ error: "房间服务暂时无法连接，请稍后重试。" }, 502);
}

// 用 IP 的 HMAC 摘要做限流键，数据库里不存原始 IP。
async function requesterKey(request, env) {
  const ip = request.headers.get("CF-Connecting-IP") || "";
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.ROOM_API_TOKEN),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const hashed = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(ip));
  return Array.from(new Uint8Array(hashed), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function roomApi(request, env) {
  if (request.method !== "POST") return json({ error: "请提交房间请求。" }, 405);
  if (!request.headers.get("Content-Type")?.startsWith("application/json")) {
    return json({ error: "请求格式不正确。" }, 415);
  }
  const reader = request.body?.getReader();
  if (!reader) return json({ error: "请求格式不正确。" }, 400);
  const decoder = new TextDecoder();
  let body = "";
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_REQUEST_SIZE) {
      await reader.cancel();
      return json({ error: "请求内容过长。" }, 413);
    }
    body += decoder.decode(value, { stream: true });
  }
  body += decoder.decode();
  let payload;
  try {
    payload = roomRequest(JSON.parse(body));
  } catch {
    return json({ error: "请求格式不正确。" }, 400);
  }
  if (!payload) return json({ error: "请求格式不正确。" }, 400);
  delete payload.p_data.invite_requester;
  delete payload.p_data.room_requester;
  if (payload.p_code.length === 4) {
    payload.p_data.invite_requester = await requesterKey(request, env);
    return callRoom(env, payload, "eat_join_invite");
  }
  if (payload.p_action === "create") payload.p_data.room_requester = await requesterKey(request, env);
  return callRoom(env, payload);
}

function roomEvents(request, env) {
  if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
    return json({ error: "需要 WebSocket 连接。" }, 426);
  }
  const [client, downstream] = Object.values(new WebSocketPair());
  downstream.accept();
  let upstream;
  let heartbeat;
  let closed = false;
  let started = false;
  const handshake = setTimeout(() => finish(1008), 12000);

  function finish(code = 1000) {
    if (closed) return;
    closed = true;
    clearTimeout(handshake);
    clearInterval(heartbeat);
    if (downstream.readyState === WebSocket.OPEN) downstream.close(code);
    if (upstream?.readyState === WebSocket.OPEN) upstream.close();
  }

  downstream.addEventListener("close", () => finish());
  downstream.addEventListener("error", () => finish(1011));
  downstream.addEventListener("message", async (event) => {
    if (started) return;
    started = true;
    try {
      const payload = typeof event.data === "string" && event.data.length < 1000
        ? roomRequest(JSON.parse(event.data)) : null;
      if (!payload || payload.p_action !== "read" || !(await callRoom(env, payload)).ok) {
        finish(1008);
        return;
      }
      if (closed) return;
      const endpoint = new URL("/realtime/v1/websocket", env.SUPABASE_URL);
      endpoint.searchParams.set("apikey", env.SUPABASE_PUBLISHABLE_KEY);
      endpoint.searchParams.set("vsn", "1.0.0");
      const controller = new AbortController();
      const connectTimeout = setTimeout(() => controller.abort(), 8000);
      const upgraded = await fetch(endpoint, {
        headers: { Upgrade: "websocket" },
        redirect: "manual",
        signal: controller.signal
      }).finally(() => clearTimeout(connectTimeout));
      upstream = upgraded.webSocket;
      if (!upstream) {
        finish(1011);
        return;
      }
      upstream.accept();
      if (closed) {
        upstream.close();
        return;
      }
      const topic = "realtime:eat_room_" + payload.p_code;
      upstream.addEventListener("close", () => finish());
      upstream.addEventListener("error", () => finish(1011));
      upstream.addEventListener("message", ({ data }) => {
        if (closed || typeof data !== "string") return;
        let message;
        try {
          message = JSON.parse(data);
        } catch {
          finish(1011);
          return;
        }
        if (message.topic !== topic) return;
        if (message.event === "phx_reply" && message.ref === "1") {
          if (message.payload?.status !== "ok") {
            finish(1011);
            return;
          }
          clearTimeout(handshake);
          downstream.send("ready");
        }
        if (message.event === "broadcast" && message.payload?.event === "changed") downstream.send("changed");
        if (message.event === "phx_error" || message.event === "phx_close") finish(1011);
      });
      upstream.send(JSON.stringify({
        topic, event: "phx_join", ref: "1", join_ref: "1",
        payload: { config: { private: false, broadcast: { ack: false, self: false }, presence: { enabled: false }, postgres_changes: [] } }
      }));
      let ref = 1;
      heartbeat = setInterval(() => {
        if (upstream.readyState === WebSocket.OPEN) {
          upstream.send(JSON.stringify({ topic: "phoenix", event: "heartbeat", payload: {}, ref: String(++ref) }));
        }
      }, 25000);
    } catch {
      finish(1011);
    }
  });
  return new Response(null, { status: 101, webSocket: client });
}

const RATING_FIELDS = ["rating", "ratingSource", "ratingCheckedAt", "googleReviewCount", "googleRating"];

// 评分以打包进站点的 Google Maps 快照为准：云端旧数据里没有来源的评分一律去掉。
function withBundledRating(restaurant, base) {
  const next = { ...restaurant };
  for (const key of RATING_FIELDS) delete next[key];
  const source = base?.ratingSource ? base : restaurant.ratingSource ? restaurant : null;
  if (source) for (const key of RATING_FIELDS) if (source[key] !== undefined) next[key] = source[key];
  // 打包库里已标记关闭的店，云端旧数据不能把它重新放出来。
  if (base?.unavailable) {
    next.unavailable = true;
    next.statusNote = next.statusNote || base.statusNote;
  }
  return next;
}

// 用 PHOTO_BASE_URL 构建时，云端餐厅库里的本地菜图路径也改指外部存储。
function withPhotoBase(restaurant) {
  if (typeof PHOTO_BASE !== "string" || !PHOTO_BASE) return restaurant;
  return { ...restaurant, signatureDishes: (restaurant.signatureDishes || []).map((dish) =>
    dish.photo?.url?.startsWith("./data/")
      ? { ...dish, photo: { ...dish.photo, url: PHOTO_BASE + dish.photo.url.slice("./data/".length) } } : dish) };
}

function mergeRestaurantCatalog(rows) {
  const saved = new Map(rows.map((row) => row?.payload).filter((r) => r?.id).map((r) => [r.id, r]));
  const bundled = JSON.parse(assets["/data/restaurants.json"][1]);
  const merged = bundled.map((base) => {
    const remote = saved.get(base.id);
    saved.delete(base.id);
    if (!remote) return base;
    if (!base.catalogEdition || remote.catalogEdition >= base.catalogEdition) return withBundledRating(remote, base);
    return withBundledRating({ ...base, ...remote, catalogEdition: base.catalogEdition, signatureDishes: base.signatureDishes,
      pros: base.pros, cons: base.cons, summary: base.summary, nameZh: base.nameZh,
      links: { ...remote.links, ...base.links }, menuEvidence: base.menuEvidence,
      address: base.address, hasReviewNote: base.hasReviewNote }, base);
  });
  return [...merged, ...[...saved.values()].map((remote) => withBundledRating(remote, null))].map(withPhotoBase);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/restaurants" && ["GET", "HEAD"].includes(request.method)) {
      if (env.SUPABASE_URL && env.SUPABASE_PUBLISHABLE_KEY) {
        try {
          const upstream = new URL("/rest/v1/eat_restaurants?select=payload&order=id.asc", env.SUPABASE_URL);
          const response = await fetch(upstream, {
            headers: { apikey: env.SUPABASE_PUBLISHABLE_KEY },
            signal: AbortSignal.timeout(5000)
          });
          if (response.ok) {
            const rows = await response.json();
            if (Array.isArray(rows) && rows.length > 0) {
              return new Response(
                request.method === "HEAD" ? null : JSON.stringify(mergeRestaurantCatalog(rows)),
                { headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "public, max-age=300, stale-while-revalidate=3600", "X-Content-Type-Options": "nosniff" } }
              );
            }
          }
        } catch {}
      }
      const fallback = assets["/data/restaurants.json"];
      return new Response(request.method === "HEAD" ? null : fallback[1], {
        headers: { ...HEADERS, "Content-Type": fallback[0] }
      });
    }

    if (url.pathname === "/api/rooms" || url.pathname === "/api/room-events") {
      const origin = request.headers.get("Origin");
      if (origin && origin !== url.origin) return json({ error: "请求来源无效。" }, 403);
      if (!env.SUPABASE_URL || !env.SUPABASE_PUBLISHABLE_KEY || !env.ROOM_API_TOKEN) {
        return json({ error: "房间服务暂时无法连接，请稍后重试。" }, 503);
      }
      try {
        return url.pathname === "/api/rooms" ? await roomApi(request, env) : roomEvents(request, env);
      } catch {
        return json({ error: "房间服务暂时无法连接，请稍后重试。" }, 502);
      }
    }

    const asset = assets[url.pathname];
    if (!Array.isArray(asset) || !["GET", "HEAD"].includes(request.method)) {
      return new Response("Not found", { status: 404, headers: HEADERS });
    }
    const [type, body] = asset;
    const headers = new Headers({ ...HEADERS, "Content-Type": type, "Referrer-Policy": "no-referrer" });
    if (type.startsWith("text/html")) {
      const websocketOrigin = url.protocol === "https:" ? "wss://" + url.host : "ws://" + url.host;
      headers.set("Content-Security-Policy",
        `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' https: data:; connect-src 'self' ${websocketOrigin}; object-src 'none'; base-uri 'none'`);
    }
    if (type === "image/webp" || type === "font/woff2") {
      headers.set("Cache-Control", "public, max-age=3600");
      const bytes = request.method === "HEAD" ? null : Uint8Array.from(atob(body), (ch) => ch.charCodeAt(0));
      return new Response(bytes, { headers });
    }
    return new Response(request.method === "HEAD" ? null : body, { headers });
  }
};
