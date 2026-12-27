import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import os from 'node:os';
import type { IncomingMessage, ServerResponse } from 'node:http';

import { cloudflare } from "@cloudflare/vite-plugin";

function getLanIp(): string {
  const nets = os.networkInterfaces();
  const candidates: Array<{ score: number; ip: string }> = [];

  for (const [name, addrs] of Object.entries(nets)) {
    for (const net of addrs ?? []) {
      if (net.family !== 'IPv4' || net.internal) continue;
      let score = 10;
      if (name === 'en0' || name === 'en1') score += 50;
      if (net.address.startsWith('192.168.')) score += 40;
      else if (net.address.startsWith('10.')) score += 30;
      else if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(net.address)) score += 20;
      else if (net.address.startsWith('100.')) score -= 20; // Tailscale / CGNAT
      candidates.push({ score, ip: net.address });
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates[0]?.ip ?? '127.0.0.1';
}

function attachPocketMiddlewares(
  middlewares: { use: (path: string, fn: (req: IncomingMessage, res: ServerResponse) => void) => void },
  getPort: () => number
) {
  const rooms = new Map<string, Set<{ role: string; res: ServerResponse }>>();

  function broadcast(room: string, senderRole: string, payload: string) {
    const clients = rooms.get(room);
    if (!clients) return;
    const frame = `data: ${payload}\n\n`;
    for (const client of clients) {
      if (client.role !== senderRole) {
        try {
          client.res.write(frame);
        } catch {
          clients.delete(client);
        }
      }
    }
  }

  middlewares.use('/__pocket/info', (_req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify({ lanIp: getLanIp(), port: getPort() }));
  });

  middlewares.use('/__pocket/signal', (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url || '/', 'http://localhost');
    const room = url.searchParams.get('room') || 'default';
    const role = url.searchParams.get('role') || 'host';

    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }

    if (req.method === 'GET') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      });
      res.write(`data: ${JSON.stringify({ type: 'ready', room, role })}\n\n`);

      let set = rooms.get(room);
      if (!set) {
        set = new Set();
        rooms.set(room, set);
      }
      const entry = { role, res };
      set.add(entry);

      broadcast(room, role, JSON.stringify({ type: 'peer-join', role }));

      const ping = setInterval(() => {
        try {
          res.write(': ping\n\n');
        } catch {
          clearInterval(ping);
        }
      }, 15000);

      req.on('close', () => {
        clearInterval(ping);
        set?.delete(entry);
        if (set && set.size === 0) rooms.delete(room);
        broadcast(room, role, JSON.stringify({ type: 'peer-leave', role }));
      });
      return;
    }

    if (req.method === 'POST') {
      let body = '';
      req.on('data', (chunk) => {
        body += chunk;
        if (body.length > 65536) req.destroy();
      });
      req.on('end', () => {
        if (body) broadcast(room, role, body);
        res.statusCode = 204;
        res.end();
      });
      return;
    }

    res.statusCode = 405;
    res.end();
  });
}

function pocketSignalPlugin(): Plugin {
  return {
    name: 'web-pocket-signal',
    configureServer(server) {
      attachPocketMiddlewares(server.middlewares, () => {
        const addr = server.httpServer?.address();
        return typeof addr === 'object' && addr ? addr.port : 5210;
      });
    },
    configurePreviewServer(server) {
      attachPocketMiddlewares(server.middlewares, () => {
        const addr = server.httpServer?.address();
        return typeof addr === 'object' && addr ? addr.port : 5210;
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), pocketSignalPlugin(), cloudflare()],
  server: {
    port: 5210,
    host: true,
    strictPort: true,
  },
  preview: {
    port: 5210,
    host: true,
  },
});