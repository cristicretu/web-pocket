import { DurableObject } from 'cloudflare:workers';

interface Env {
  ROOMS: DurableObjectNamespace<PocketRoom>;
}

const MAX_SOCKETS_PER_ROLE = 2;
const MAX_BINARY_BYTES = 32;
const MAX_SIGNAL_CHARS = 16384;
const MAX_MSGS_PER_SEC = 180;
const MAX_MSGS_PER_SESSION = 25_000;
const ROOM_RE = /^[a-zA-Z0-9_-]{3,24}$/;

function isAllowedOrigin(origin: string | null): boolean {
  if (!origin) return false;
  if (origin === 'https://web-pocket.cretu.dev' || origin === 'https://web-pocket.pages.dev') {
    return true;
  }
  if (/^https:\/\/[a-z0-9-]+\.web-pocket\.pages\.dev$/.test(origin)) return true;
  if (/^http:\/\/(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+)(:\d+)?$/.test(origin)) return true;
  return false;
}

export class PocketRoom extends DurableObject<Env> {
  private stats = new WeakMap<WebSocket, { sec: number; secCount: number; total: number }>();

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('web-pocket relay ok', { status: 200 });
    }
    const url = new URL(request.url);
    const role = url.searchParams.get('role') === 'phone' ? 'phone' : 'host';
    const other = role === 'host' ? 'phone' : 'host';

    // Cap concurrent sockets per role so a single room cannot be flooded
    const existingSame = this.ctx.getWebSockets(role);
    if (existingSame.length >= MAX_SOCKETS_PER_ROLE) {
      // Evict the oldest stale socket when a user reloads quickly, or reject if already busy
      try { existingSame[0].close(1008, 'replaced'); } catch {}
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    this.ctx.acceptWebSocket(server, [role]);

    const peers = this.ctx.getWebSockets(other);
    if (peers.length > 0) {
      const hi = JSON.stringify({ t: 'hi' });
      try { server.send(hi); } catch {}
      for (const peer of peers) {
        try { peer.send(hi); } catch {}
      }
    }

    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): void {
    // 1. Strict size guard (binary frames are 20 B; SDP JSON is < 16 KB)
    if (message instanceof ArrayBuffer) {
      if (message.byteLength > MAX_BINARY_BYTES) {
        try { ws.close(1009, 'frame too large'); } catch {}
        return;
      }
    } else if (typeof message === 'string') {
      if (message.length > MAX_SIGNAL_CHARS) {
        try { ws.close(1009, 'signal too large'); } catch {}
        return;
      }
    } else {
      return;
    }

    // 2. Per-socket rate & session cap to prevent runaway bots / loops
    const nowSec = Math.floor(Date.now() / 1000);
    let st = this.stats.get(ws);
    if (!st) {
      st = { sec: nowSec, secCount: 0, total: 0 };
      this.stats.set(ws, st);
    }
    if (st.sec !== nowSec) {
      st.sec = nowSec;
      st.secCount = 0;
    }
    st.secCount++;
    st.total++;
    if (st.total > MAX_MSGS_PER_SESSION) {
      try { ws.close(1008, 'session limit'); } catch {}
      return;
    }
    if (st.secCount > MAX_MSGS_PER_SEC) return;

    const tags = this.ctx.getTags(ws);
    const role = tags[0] === 'phone' ? 'phone' : 'host';
    const other = role === 'host' ? 'phone' : 'host';
    const peers = this.ctx.getWebSockets(other);
    for (const peer of peers) {
      try {
        peer.send(message);
      } catch {
        try { peer.close(); } catch {}
      }
    }
  }

  webSocketClose(ws: WebSocket): void {
    this.stats.delete(ws);
    try { ws.close(); } catch {}
  }

  webSocketError(ws: WebSocket): void {
    this.stats.delete(ws);
    try { ws.close(); } catch {}
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const origin = request.headers.get('Origin');
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: isAllowedOrigin(origin) ? 204 : 403 });
    }
    // Reject unauthorized origins BEFORE touching a Durable Object ($0 DO cost!)
    if (!isAllowedOrigin(origin)) {
      return new Response('Forbidden', { status: 403 });
    }
    const url = new URL(request.url);
    const room = (url.searchParams.get('room') || '').trim();
    if (!ROOM_RE.test(room)) {
      return new Response('Invalid room', { status: 400 });
    }
    const stub = env.ROOMS.get(env.ROOMS.idFromName(room));
    return stub.fetch(request);
  },
};
