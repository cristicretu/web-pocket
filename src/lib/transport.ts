import {
  decodeFrame,
  decodeFrameCompact,
  encodeFrame,
  encodeFrameCompact,
  FRAME_BYTES,
  isNewerSeq,
  type PocketFrame,
} from './protocol';
import type { ConnectionState, TransportKind } from './types';

export interface TransportCallbacks {
  onFrame: (frame: PocketFrame, transport: TransportKind) => void;
  onState: (state: ConnectionState, transport: TransportKind) => void;
}

export interface PocketTransport {
  send(frame: PocketFrame): void;
  getState(): ConnectionState;
  getTransport(): TransportKind;
  destroy(): void;
}

export const DEFAULT_RELAY = 'wss://web-pocket-relay.crisemcr.workers.dev';

const DEFAULT_ICE: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

export const encodeSDP = (d: RTCSessionDescriptionInit): string =>
  btoa(JSON.stringify([d.type, d.sdp ?? '']));

export const decodeSDP = (t: string): RTCSessionDescriptionInit => {
  const [type, sdp] = JSON.parse(atob(t)) as [RTCSdpType, string];
  return { type, sdp };
};

const isLocalHost = () =>
  typeof location !== 'undefined' &&
  /^(localhost|127\.|192\.168\.|10\.|172\.(1[6-9]|2\d|3[0-1])\.|.*\.local$)/.test(location.hostname);

export function createDualTransport(
  room: string,
  role: 'host' | 'phone',
  cb: TransportCallbacks,
  opts: { signalUrl?: string; relayUrl?: string; iceServers?: RTCIceServer[]; localOnly?: boolean } = {}
): PocketTransport {
  let state: ConnectionState = 'waiting';
  let kind: TransportKind = 'none';
  let lastSeq = -1;
  let dead = false;
  let lastRelay = 0;

  const txBuf = new ArrayBuffer(FRAME_BYTES);
  const txView = new DataView(txBuf);
  const rx: PocketFrame = { type: 1, flags: 0, seq: 0, a: 0, b: 0, c: 0, d: 0 };

  let bc: BroadcastChannel | null = null;
  let es: EventSource | null = null;
  let ws: WebSocket | null = null;
  let pc: RTCPeerConnection | null = null;
  let dc: RTCDataChannel | null = null;

  const iceServers = opts.iceServers ?? DEFAULT_ICE;
  const sig = `${opts.signalUrl ?? '/__pocket/signal'}?room=${encodeURIComponent(room)}&role=${role}`;
  const relayBase = (opts.relayUrl ?? DEFAULT_RELAY).replace(/\/$/, '');
  const relayWsUrl = `${relayBase}/?room=${encodeURIComponent(room)}&role=${role}`;

  const set = (s: ConnectionState, k: TransportKind) => {
    if (dead || (state === s && kind === k)) return;
    state = s;
    kind = k;
    cb.onState(s, k);
  };

  const deliver = (k: TransportKind) => {
    if (!isNewerSeq(rx.seq, lastSeq) && rx.type <= 3) return;
    lastSeq = rx.seq;
    if (state !== 'connected' || (k === 'webrtc' && kind !== 'webrtc')) set('connected', k);
    cb.onFrame(rx, k);
  };

  const sendSig = (body: object) => {
    if (dead) return;
    if (ws && ws.readyState === WebSocket.OPEN) {
      try { ws.send(JSON.stringify(body)); } catch {}
    }
    if (es && typeof fetch !== 'undefined') {
      fetch(sig, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        keepalive: true,
      }).catch(() => {});
    }
  };

  const bindDC = (ch: RTCDataChannel) => {
    ch.binaryType = 'arraybuffer';
    ch.onopen = () => {
      if (dead) return;
      dc = ch;
      // Direct P2P WebRTC is live -> close relay socket to save bandwidth & server resources
      if (ws) {
        const old = ws;
        ws = null;
        try { old.close(1000, 'webrtc'); } catch {}
      }
      set('connected', 'webrtc');
    };
    ch.onclose = () => {
      if (dc === ch && kind === 'webrtc') {
        dc = null;
        const wsOpen = ws?.readyState === WebSocket.OPEN;
        set(wsOpen ? 'connected' : 'waiting', wsOpen ? 'signal' : bc ? 'broadcast' : 'none');
        if (!dead && !wsOpen && !es) connectRelay();
      }
    };
    ch.onmessage = (e) => e.data instanceof ArrayBuffer && decodeFrame(e.data, rx) && deliver('webrtc');
  };

  const getPC = () => {
    if (typeof RTCPeerConnection === 'undefined') return null;
    if (pc) return pc;
    pc = new RTCPeerConnection({ iceServers });
    pc.onicecandidate = (e) => e.candidate && sendSig({ t: 'ice', c: e.candidate.toJSON() });
    pc.ondatachannel = (e) => bindDC(e.channel);
    return pc;
  };

  const handleSigMsg = async (m: Record<string, unknown>) => {
    const t = m.t ?? m.type;
    if (t === 'hi' || (t === 'peer-join' && m.role !== role) || (t === 'pr' && role === 'host')) {
      set('connected', 'signal');
      if (role === 'host') {
        const c = getPC();
        if (!c) return;
        if (!dc) bindDC(c.createDataChannel('pocket', { ordered: false, maxRetransmits: 0 }));
        if (c.signalingState === 'stable') {
          try {
            const o = await c.createOffer();
            await c.setLocalDescription(o);
            sendSig({ t: 'off', s: { type: o.type, sdp: o.sdp ?? '' } });
          } catch {}
        }
      } else if (t === 'peer-join') {
        sendSig({ t: 'pr' });
      }
    } else if (t === 'off' && role === 'phone') {
      const c = getPC();
      if (!c) return;
      try {
        await c.setRemoteDescription(m.s as RTCSessionDescriptionInit);
        const a = await c.createAnswer();
        await c.setLocalDescription(a);
        sendSig({ t: 'ans', s: { type: a.type, sdp: a.sdp ?? '' } });
      } catch {}
    } else if (t === 'ans' && role === 'host' && pc) {
      if (pc.signalingState === 'have-local-offer') {
        pc.setRemoteDescription(m.s as RTCSessionDescriptionInit).catch(() => {});
      }
    } else if (t === 'ice' && pc && m.c) {
      pc.addIceCandidate(m.c as RTCIceCandidateInit).catch(() => {});
    } else if (t === 'f' && decodeFrameCompact(m.d, rx)) {
      deliver('signal');
    }
  };

  // 1. Same-origin instant BroadcastChannel (embedded simulator / split-screen)
  if (typeof BroadcastChannel !== 'undefined') {
    bc = new BroadcastChannel(`web-pocket:${room}`);
    bc.onmessage = (e) => {
      const m = e.data;
      if (!m || m.r === role) return;
      if (m.k === 0) {
        set('connected', 'broadcast');
        if (m.a) bc?.postMessage({ k: 0, r: role, a: 0 });
      } else if (m.b instanceof ArrayBuffer && decodeFrame(m.b, rx)) {
        deliver('broadcast');
      }
    };
    bc.postMessage({ k: 0, r: role, a: 1 });
  }

  // 2. Cloudflare Edge Durable Object binary WebSocket relay + automatic WebRTC P2P upgrade
  const connectRelay = () => {
    if (dead || typeof WebSocket === 'undefined') return;
    try {
      const sock = new WebSocket(relayWsUrl);
      sock.binaryType = 'arraybuffer';
      ws = sock;
      sock.onopen = () => {
        if (!dead && role === 'phone' && state === 'waiting') set('connecting', 'signal');
      };
      sock.onmessage = (ev) => {
        if (dead) return;
        if (ev.data instanceof ArrayBuffer) {
          if (decodeFrame(ev.data, rx)) deliver('signal');
        } else if (typeof ev.data === 'string') {
          try { handleSigMsg(JSON.parse(ev.data)); } catch {}
        }
      };
      sock.onclose = () => {
        if (ws === sock) {
          ws = null;
          if (!dead && dc?.readyState !== 'open') setTimeout(connectRelay, 1000);
        }
      };
      sock.onerror = () => {};
    } catch {}
  };

  // 3. Local Vite/custom HTTP+SSE signaling (LAN dev) OR Cloudflare Edge WebSocket relay (production)
  if (!opts.localOnly && typeof location !== 'undefined' && location.protocol.startsWith('http')) {
    const useLocalSse = Boolean(opts.signalUrl) || (isLocalHost() && !opts.relayUrl);
    if (useLocalSse && typeof EventSource !== 'undefined') {
      try {
        es = new EventSource(sig);
        es.onmessage = (e) => {
          if (dead || !e.data) return;
          try { handleSigMsg(JSON.parse(e.data)); } catch {}
        };
      } catch {
        es = null;
      }
    } else {
      connectRelay();
    }
  }

  return {
    send(frame) {
      if (dead) return;
      encodeFrame(frame, txView);
      if (dc && dc.readyState === 'open') {
        try {
          dc.send(txBuf);
          return;
        } catch {}
      }
      bc?.postMessage({ k: 1, r: role, b: txBuf.slice(0) });
      if (ws && ws.readyState === WebSocket.OPEN) {
        const urgent = frame.type >= 4 || (frame.flags & 1) === 0;
        // Backpressure guard: drop stale drag frames if wire is momentarily busy; never drop clicks/sync/releases
        if (!urgent && ws.bufferedAmount > 256) return;
        try { ws.send(txBuf); } catch {}
        return;
      }
      if (es && (kind === 'signal' || (role === 'phone' && !dc))) {
        const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
        if (frame.type >= 4 || now - lastRelay >= 14) {
          lastRelay = now;
          sendSig({ t: 'f', d: encodeFrameCompact(frame) });
        }
      }
    },
    getState: () => state,
    getTransport: () => kind,
    destroy() {
      dead = true;
      ws?.close();
      bc?.close();
      es?.close();
      dc?.close();
      pc?.close();
      ws = bc = es = dc = pc = null;
    },
  };
}
