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

export const DEFAULT_TRACKERS = [
  'wss://broker.hivemq.com:8884/mqtt',
  'wss://broker.emqx.io:8084/mqtt',
];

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

// Minimal zero-dependency MQTT 3.1.1 binary packet helpers over WebSocket
const TE = new TextEncoder();
const TD = new TextDecoder();

const mStr = (s: string) => {
  const b = TE.encode(s);
  const out = new Uint8Array(b.length + 2);
  out[0] = (b.length >> 8) & 255;
  out[1] = b.length & 255;
  out.set(b, 2);
  return out;
};

const mPkt = (hdr: number, ...parts: Uint8Array[]) => {
  let len = 0;
  for (const p of parts) len += p.length;
  const vl: number[] = [];
  let n = len;
  do {
    let d = n & 127;
    n >>= 7;
    if (n > 0) d |= 128;
    vl.push(d);
  } while (n > 0);
  const out = new Uint8Array(1 + vl.length + len);
  out[0] = hdr;
  out.set(vl, 1);
  let off = 1 + vl.length;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
};

const mConnect = (id: string) =>
  mPkt(0x10, new Uint8Array([0, 4, 77, 81, 84, 84, 4, 2, 0, 60]), mStr(id));

const mSub = (pid: number, topic: string) =>
  mPkt(0x82, new Uint8Array([(pid >> 8) & 255, pid & 255]), mStr(topic), new Uint8Array([0]));

const mPub = (topic: string, payload: Uint8Array) => mPkt(0x30, mStr(topic), payload);

export function createDualTransport(
  room: string,
  role: 'host' | 'phone',
  cb: TransportCallbacks,
  opts: { signalUrl?: string; trackers?: string[]; iceServers?: RTCIceServer[]; localOnly?: boolean } = {}
): PocketTransport {
  let state: ConnectionState = 'waiting';
  let kind: TransportKind = 'none';
  let lastSeq = -1;
  let dead = false;
  let lastRelay = 0;

  const txBuf = new ArrayBuffer(FRAME_BYTES);
  const txBytes = new Uint8Array(txBuf);
  const txView = new DataView(txBuf);
  const rx: PocketFrame = { type: 1, flags: 0, seq: 0, a: 0, b: 0, c: 0, d: 0 };

  let bc: BroadcastChannel | null = null;
  let es: EventSource | null = null;
  let mqttWs: WebSocket | null = null;
  let mqttReady = false;
  let mqttPing: ReturnType<typeof setInterval> | null = null;
  let pc: RTCPeerConnection | null = null;
  let dc: RTCDataChannel | null = null;

  const other = role === 'host' ? 'phone' : 'host';
  const topicSub = `wp/${room}/${role}/#`;
  const topicSigOut = `wp/${room}/${other}/s`;
  const topicFrameOut = `wp/${room}/${other}/f`;

  const iceServers = opts.iceServers ?? DEFAULT_ICE;
  const sig = `${opts.signalUrl ?? '/__pocket/signal'}?room=${encodeURIComponent(room)}&role=${role}`;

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
    if (mqttWs && mqttReady && mqttWs.readyState === WebSocket.OPEN) {
      try {
        mqttWs.send(mPub(topicSigOut, TE.encode(JSON.stringify(body))));
      } catch {}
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
      set('connected', 'webrtc');
    };
    ch.onclose = () => {
      if (dc === ch && kind === 'webrtc') {
        dc = null;
        set(mqttReady ? 'connected' : 'waiting', mqttReady ? 'signal' : bc ? 'broadcast' : 'none');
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
      if (t === 'hi' && !m.ack) sendSig({ t: 'hi', ack: 1 });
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

  // 2. Zero-backend Binary MQTT-over-WSS signaling + automatic WebRTC P2P upgrade & fallback relay
  const startMqttRelay = (brokerIdx = 0) => {
    if (dead || typeof WebSocket === 'undefined') return;
    const urls = opts.trackers ?? DEFAULT_TRACKERS;
    const url = urls[brokerIdx % urls.length];
    try {
      const ws = new WebSocket(url, 'mqtt');
      ws.binaryType = 'arraybuffer';
      mqttWs = ws;
      mqttReady = false;
      const cid = `wp_${role[0]}_${Math.random().toString(36).slice(2, 10)}`;

      const failTimer = setTimeout(() => {
        if (!mqttReady && !dead && mqttWs === ws) {
          try { ws.close(); } catch {}
        }
      }, 4500);

      ws.onopen = () => {
        if (dead) return;
        ws.send(mConnect(cid));
      };

      ws.onmessage = (ev) => {
        if (dead || !(ev.data instanceof ArrayBuffer)) return;
        const u = new Uint8Array(ev.data);
        let pos = 0;
        while (pos < u.length) {
          const hdr = u[pos++];
          let rem = 0;
          let mult = 1;
          let b = 0;
          do {
            if (pos >= u.length) return;
            b = u[pos++];
            rem += (b & 127) * mult;
            mult *= 128;
          } while (b & 128);
          const end = pos + rem;
          if (end > u.length) return;

          if (hdr === 0x20) {
            // CONNACK -> subscribe to room/<role>/#
            ws.send(mSub(1, topicSub));
          } else if (hdr === 0x90) {
            // SUBACK -> ready! Say hello to peer immediately
            clearTimeout(failTimer);
            mqttReady = true;
            if (role === 'phone' && state === 'waiting') set('connecting', 'signal');
            sendSig({ t: 'hi' });
            if (mqttPing) clearInterval(mqttPing);
            mqttPing = setInterval(() => {
              if (!dead && ws.readyState === WebSocket.OPEN) {
                try { ws.send(new Uint8Array([0xc0, 0])); } catch {}
                if (role === 'phone' && state !== 'connected') sendSig({ t: 'hi' });
              }
            }, 3500);
          } else if ((hdr & 0xf0) === 0x30) {
            // PUBLISH -> route raw 20-byte frame or JSON signaling
            const tLen = (u[pos] << 8) | u[pos + 1];
            const topic = TD.decode(u.subarray(pos + 2, pos + 2 + tLen));
            const pStart = pos + 2 + tLen + (hdr & 6 ? 2 : 0);
            const payload = u.subarray(pStart, end);
            if (topic.endsWith('/f')) {
              if (decodeFrame(payload, rx)) deliver('signal');
            } else if (topic.endsWith('/s')) {
              try {
                handleSigMsg(JSON.parse(TD.decode(payload)));
              } catch {}
            }
          }
          pos = end;
        }
      };

      ws.onclose = () => {
        clearTimeout(failTimer);
        if (mqttPing) { clearInterval(mqttPing); mqttPing = null; }
        if (mqttWs === ws) {
          mqttWs = null;
          mqttReady = false;
          if (!dead && dc?.readyState !== 'open') {
            setTimeout(() => startMqttRelay(brokerIdx + 1), 1200);
          }
        }
      };

      ws.onerror = () => {};
    } catch {}
  };

  // 3. Local Vite/custom HTTP+SSE signaling (LAN dev) OR zero-backend WSS relay (production/static)
  if (!opts.localOnly && typeof location !== 'undefined' && location.protocol.startsWith('http')) {
    const useLocalSse = Boolean(opts.signalUrl) || (isLocalHost() && !opts.trackers);
    if (useLocalSse && typeof EventSource !== 'undefined') {
      try {
        es = new EventSource(sig);
        es.onmessage = (e) => {
          if (dead || !e.data) return;
          try {
            handleSigMsg(JSON.parse(e.data));
          } catch {}
        };
      } catch {
        es = null;
      }
    } else {
      startMqttRelay(0);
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
      if (mqttWs && mqttReady && mqttWs.readyState === WebSocket.OPEN) {
        const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
        // Control/sync/haptic/release/crossed-detent frames go immediately; smooth drags coalesce at ~35fps
        const urgent = frame.type >= 4 || (frame.flags & 1) === 0 || (frame.type === 1 && (frame.flags & 1) === 1);
        if (urgent || now - lastRelay >= 28) {
          lastRelay = now;
          try {
            mqttWs.send(mPub(topicFrameOut, txBytes));
          } catch {}
        }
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
      if (mqttPing) clearInterval(mqttPing);
      mqttWs?.close();
      bc?.close();
      es?.close();
      dc?.close();
      pc?.close();
      mqttWs = bc = es = dc = pc = null;
    },
  };
}
