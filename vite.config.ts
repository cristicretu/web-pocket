import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import os from 'node:os';
import type { IncomingMessage, ServerResponse } from 'node:http';

function getLanIp(): string {
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] ?? []) {
      if (net.family === 'IPv4' && !net.internal) {
        return net.address;
      }
    }
  }
  return '127.0.0.1';
}

function pocketSignalPlugin(): Plugin {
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

  return {
    name: 'web-pocket-signal',
    configureServer(server) {
      server.middlewares.use('/__pocket/info', (_req, res) => {
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Cache-Control', 'no-store');
        const address = server.httpServer?.address();
        const port = typeof address === 'object' && address ? address.port : 5210;
        res.end(JSON.stringify({ lanIp: getLanIp(), port }));
      });

      server.middlewares.use('/__pocket/signal', (req: IncomingMessage, res: ServerResponse) => {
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

          // Notify existing peers that a peer joined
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
    },
  };
}

export default defineConfig({
  plugins: [react(), pocketSignalPlugin()],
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
