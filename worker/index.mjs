const ROOM_ACTIONS = new Set(["create", "join", "read", "profile", "deal", "screen", "vote", "reveal", "leave"]);
const MAX_REQUEST_SIZE = 16_000;
const HEADERS = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };

function json(body, status = 200) {
  return Response.json(body, { status, headers: HEADERS });
}

function roomRequest(value) {
  if (!value || !ROOM_ACTIONS.has(value.p_action)
    || typeof value.p_code !== "string" || !/^[a-f0-9]{16}$/.test(value.p_code)
    || typeof value.p_actor !== "string" || !/^u_[a-z0-9_]{2,64}$/.test(value.p_actor)
    || typeof value.p_secret !== "string" || !/^[a-f0-9]{32}$/.test(value.p_secret)
    || !value.p_data || typeof value.p_data !== "object" || Array.isArray(value.p_data)) {
    return null;
  }
  const { p_action, p_code, p_actor, p_secret, p_data } = value;
  return { p_action, p_code, p_actor, p_secret, p_data };
}

async function callRoom(env, payload) {
  const upstream = new URL("/rest/v1/rpc/eat_room", env.SUPABASE_URL);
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
  const data = await response.json();
  if (response.ok) return json(data);
  if (data.code === "P0001") return json({ error: data.message }, 400);
  return json({ error: "房间服务暂时无法连接，请稍后重试。" }, 502);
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
      const upgraded = await fetch(endpoint, {
        headers: { Upgrade: "websocket" },
        redirect: "manual",
        signal: AbortSignal.timeout(8000)
      });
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
        const message = JSON.parse(data);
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

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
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
        `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' https: data:; connect-src 'self' ${websocketOrigin}; object-src 'none'; base-uri 'none'`);
    }
    return new Response(request.method === "HEAD" ? null : body, { headers });
  }
};
