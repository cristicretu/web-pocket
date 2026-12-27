import { DurableObject } from 'cloudflare:workers';

interface Env {
  ROOMS: DurableObjectNamespace<PocketRoom>;
}

export class PocketRoom extends DurableObject<Env> {
  async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('web-pocket relay ok', { status: 200 });
    }
    const url = new URL(request.url);
    const role = url.searchParams.get('role') === 'phone' ? 'phone' : 'host';
    const other = role === 'host' ? 'phone' : 'host';

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    // Accept with Hibernatable WebSocket API tagged by role
    this.ctx.acceptWebSocket(server, [role]);

    // If the opposite peer is already connected, notify BOTH immediately!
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
    try { ws.close(); } catch {}
  }

  webSocketError(ws: WebSocket): void {
    try { ws.close(); } catch {}
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: { 'Access-Control-Allow-Origin': '*' },
      });
    }
    const room = (url.searchParams.get('room') || '').trim().slice(0, 64);
    if (!room) {
      return new Response('web-pocket edge relay', {
        status: 200,
        headers: { 'Access-Control-Allow-Origin': '*' },
      });
    }
    const stub = env.ROOMS.get(env.ROOMS.idFromName(room));
    return stub.fetch(request);
  },
};
