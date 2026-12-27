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

export const encodeSDP = (d: RTCSessionDescriptionInit): string =>
  btoa(JSON.stringify([d.type, d.sdp ?? '']));

export const decodeSDP = (t: string): RTCSessionDescriptionInit => {
  const [type, sdp] = JSON.parse(atob(t)) as [RTCSdpType, string];
  return { type, sdp };
};

export function createDualTransport(
  room: string,
  role: 'host' | 'phone',
  cb: TransportCallbacks,
  opts: { signalUrl?: string; iceServers?: RTCIceServer[]; localOnly?: boolean } = {}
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
  let pc: RTCPeerConnection | null = null;
  let dc: RTCDataChannel | null = null;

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

  const post = (body: object) => {
    if (!dead && typeof fetch !== 'undefined') {
      fetch(sig, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        keepalive: true,
      }).catch(() => {});
    }
  };

  const bindDC = (ch: RTCDataChannel) => {
    dc = ch;
    ch.binaryType = 'arraybuffer';
    ch.onopen = () => set('connected', 'webrtc');
    ch.onclose = () => kind === 'webrtc' && set('waiting', bc ? 'broadcast' : 'none');
    ch.onmessage = (e) => e.data instanceof ArrayBuffer && decodeFrame(e.data, rx) && deliver('webrtc');
  };

  const getPC = () => {
    if (typeof RTCPeerConnection === 'undefined') return null;
    if (pc) return pc;
    pc = new RTCPeerConnection({ iceServers: opts.iceServers ?? [{ urls: 'stun:stun.l.google.com:19302' }] });
    pc.onicecandidate = (e) => e.candidate && post({ t: 'ice', c: e.candidate.toJSON() });
    pc.ondatachannel = (e) => bindDC(e.channel);
    return pc;
  };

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

  if (!opts.localOnly && typeof EventSource !== 'undefined' && typeof location !== 'undefined' && location.protocol.startsWith('http')) {
    try {
      es = new EventSource(sig);
      es.onmessage = async (e) => {
        if (dead || !e.data) return;
        let m: Record<string, unknown>;
        try {
          m = JSON.parse(e.data);
        } catch {
          return;
        }
        const t = m.t ?? m.type;
        if ((t === 'peer-join' && m.role !== role) || (t === 'pr' && role === 'host')) {
          set('connecting', 'signal');
          if (role === 'host') {
            const c = getPC();
            if (!c) return;
            if (!dc) bindDC(c.createDataChannel('pocket', { ordered: false, maxRetransmits: 0 }));
            try {
              const o = await c.createOffer();
              await c.setLocalDescription(o);
              post({ t: 'off', s: o });
            } catch {}
          } else {
            post({ t: 'pr' });
          }
        } else if (t === 'off' && role === 'phone') {
          const c = getPC();
          if (!c) return;
          try {
            await c.setRemoteDescription(m.s as RTCSessionDescriptionInit);
            const a = await c.createAnswer();
            await c.setLocalDescription(a);
            post({ t: 'ans', s: a });
          } catch {}
        } else if (t === 'ans' && role === 'host' && pc) {
          pc.setRemoteDescription(m.s as RTCSessionDescriptionInit).catch(() => {});
        } else if (t === 'ice' && pc && m.c) {
          pc.addIceCandidate(m.c as RTCIceCandidateInit).catch(() => {});
        } else if (t === 'f' && decodeFrameCompact(m.d, rx)) {
          deliver('signal');
        }
      };
    } catch {
      es = null;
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
      if (kind === 'signal' || (role === 'phone' && !dc)) {
        const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
        if (frame.type >= 4 || now - lastRelay >= 14) {
          lastRelay = now;
          post({ t: 'f', d: encodeFrameCompact(frame) });
        }
      }
    },
    getState: () => state,
    getTransport: () => kind,
    destroy() {
      dead = true;
      bc?.close();
      es?.close();
      dc?.close();
      pc?.close();
      bc = es = dc = pc = null;
    },
  };
}
