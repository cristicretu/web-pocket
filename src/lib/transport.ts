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
  'wss://tracker.openwebtorrent.com',
  'wss://tracker.novage.com.ua:443/announce',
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

// Deterministic 20-byte ASCII info_hash for BitTorrent WebSocket tracker rooms
const toInfoHash = (room: string): string => {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b1;
  const s = `web-pocket:${room}`;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619);
    h2 = Math.imul(h2 ^ (c + i), 2246822519);
  }
  const hex = ((h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0'));
  return (`wp01${hex}`).slice(0, 20);
};

const randId = (prefix: string) =>
  (prefix + Math.random().toString(36).slice(2, 12) + Math.random().toString(36).slice(2, 12)).slice(0, 20);

const waitIce = (pc: RTCPeerConnection, ms = 750): Promise<void> =>
  pc.iceGatheringState === 'complete'
    ? Promise.resolve()
    : new Promise((ok) => {
        let settled = false;
        let fastTimer: ReturnType<typeof setTimeout> | null = null;
        const done = () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (fastTimer) clearTimeout(fastTimer);
          pc.removeEventListener('icegatheringstatechange', onCh);
          pc.removeEventListener('icecandidate', onCand);
          ok();
        };
        const onCh = () => pc.iceGatheringState === 'complete' && done();
        const onCand = (e: RTCPeerConnectionIceEvent) => {
          if (!e.candidate) {
            done();
          } else if (e.candidate.type === 'srflx' && !fastTimer) {
            fastTimer = setTimeout(done, 160);
          }
        };
        const timer = setTimeout(done, ms);
        pc.addEventListener('icegatheringstatechange', onCh);
        pc.addEventListener('icecandidate', onCand);
      });

const plainSdp = (d: RTCSessionDescription | RTCSessionDescriptionInit) => ({
  type: d.type,
  sdp: d.sdp ?? '',
});

const isLocalHost = () =>
  typeof location !== 'undefined' &&
  /^(localhost|127\.|192\.168\.|10\.|172\.(1[6-9]|2\d|3[0-1])\.|.*\.local$)/.test(location.hostname);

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
  const txView = new DataView(txBuf);
  const rx: PocketFrame = { type: 1, flags: 0, seq: 0, a: 0, b: 0, c: 0, d: 0 };

  let bc: BroadcastChannel | null = null;
  let es: EventSource | null = null;
  let pc: RTCPeerConnection | null = null;
  let dc: RTCDataChannel | null = null;

  const trackers = new Set<WebSocket>();
  const pendingPCs = new Map<string, RTCPeerConnection>();
  const timers: ReturnType<typeof setInterval>[] = [];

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

  const closeTrackers = () => {
    for (const t of timers.splice(0)) clearInterval(t);
    for (const ws of trackers) {
      try { ws.close(); } catch {}
    }
    trackers.clear();
  };

  const bindDC = (ch: RTCDataChannel, ownerPc?: RTCPeerConnection) => {
    ch.binaryType = 'arraybuffer';
    ch.onopen = () => {
      if (dead) return;
      if (dc && dc !== ch && dc.readyState === 'open') {
        try { ch.close(); } catch {}
        return;
      }
      dc = ch;
      if (ownerPc) pc = ownerPc;
      for (const [k, p] of pendingPCs) {
        if (p !== pc) {
          try { p.close(); } catch {}
          pendingPCs.delete(k);
        }
      }
      closeTrackers();
      set('connected', 'webrtc');
    };
    ch.onclose = () => {
      if (dc === ch && kind === 'webrtc') {
        dc = null;
        set('waiting', bc ? 'broadcast' : 'none');
      }
    };
    ch.onmessage = (e) => e.data instanceof ArrayBuffer && decodeFrame(e.data, rx) && deliver('webrtc');
  };

  const getLocalPC = () => {
    if (typeof RTCPeerConnection === 'undefined') return null;
    if (pc) return pc;
    pc = new RTCPeerConnection({ iceServers });
    pc.onicecandidate = (e) => e.candidate && post({ t: 'ice', c: e.candidate.toJSON() });
    pc.ondatachannel = (e) => bindDC(e.channel, pc!);
    return pc;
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

  // 2. Zero-backend public WebRTC tracker signaling (works on Cloudflare Pages / static hosts / 5G!)
  const startTrackerSignaling = () => {
    if (dead || typeof WebSocket === 'undefined' || typeof RTCPeerConnection === 'undefined') return;
    const urls = opts.trackers ?? DEFAULT_TRACKERS;
    const info_hash = toInfoHash(room);
    const peer_id = randId(role === 'host' ? '-WP01H-' : '-WP01P-');

    let phoneOfferPromise: Promise<{ offer_id: string; offer: RTCSessionDescriptionInit }> | null = null;
    const makePhoneOffer = () => {
      const offer_id = randId('of');
      const c = new RTCPeerConnection({ iceServers });
      const ch = c.createDataChannel('pocket', { ordered: false, maxRetransmits: 0 });
      bindDC(ch, c);
      pendingPCs.set(offer_id, c);
      // Keep up to 3 recent offers alive so in-flight answers are never dropped
      if (pendingPCs.size > 3) {
        const oldest = pendingPCs.keys().next().value;
        if (oldest && oldest !== offer_id) {
          try { pendingPCs.get(oldest)?.close(); } catch {}
          pendingPCs.delete(oldest);
        }
      }
      return c
        .createOffer()
        .then((o) => c.setLocalDescription(o))
        .then(() => waitIce(c, 750))
        .then(() => ({ offer_id, offer: plainSdp(c.localDescription!) }));
    };

    if (role === 'phone') phoneOfferPromise = makePhoneOffer();

    const announceOn = (ws: WebSocket) => {
      if (dead || ws.readyState !== WebSocket.OPEN || dc?.readyState === 'open') return;
      if (role === 'host') {
        ws.send(JSON.stringify({ action: 'announce', info_hash, peer_id, numwant: 5, uploaded: 0, downloaded: 0, left: 1 }));
      } else if (phoneOfferPromise) {
        phoneOfferPromise
          .then(({ offer_id, offer }) => {
            if (dead || ws.readyState !== WebSocket.OPEN || dc?.readyState === 'open') return;
            set('connecting', 'webrtc');
            ws.send(
              JSON.stringify({
                action: 'announce',
                info_hash,
                peer_id,
                numwant: 5,
                uploaded: 0,
                downloaded: 0,
                left: 1,
                offers: [{ offer_id, offer }],
              })
            );
          })
          .catch(() => {});
      }
    };

    for (const url of urls) {
      try {
        const ws = new WebSocket(url);
        trackers.add(ws);
        ws.onopen = () => announceOn(ws);
        ws.onmessage = async (ev) => {
          if (dead || dc?.readyState === 'open') return;
          let m: Record<string, unknown>;
          try {
            m = JSON.parse(String(ev.data));
          } catch {
            return;
          }
          if (role === 'host' && m.offer && m.peer_id && m.offer_id) {
            if (state !== 'connected') set('connecting', 'webrtc');
            const oid = String(m.offer_id);
            if (pendingPCs.has(oid)) return;
            const c = new RTCPeerConnection({ iceServers });
            pendingPCs.set(oid, c);
            c.ondatachannel = (e) => bindDC(e.channel, c);
            try {
              await c.setRemoteDescription(m.offer as RTCSessionDescriptionInit);
              const ans = await c.createAnswer();
              await c.setLocalDescription(ans);
              await waitIce(c, 750);
              if (!dead && ws.readyState === WebSocket.OPEN && c.localDescription) {
                ws.send(
                  JSON.stringify({
                    action: 'announce',
                    info_hash,
                    peer_id,
                    to_peer_id: m.peer_id,
                    offer_id: oid,
                    answer: plainSdp(c.localDescription),
                  })
                );
              }
            } catch {
              try { c.close(); } catch {}
              pendingPCs.delete(oid);
            }
          } else if (role === 'phone' && m.answer && m.offer_id) {
            const target = pendingPCs.get(String(m.offer_id));
            if (target && target.signalingState === 'have-local-offer') {
              target.setRemoteDescription(m.answer as RTCSessionDescriptionInit).catch(() => {});
            }
          }
        };
        ws.onerror = () => {};
      } catch {}
    }

    // Periodic re-announce until WebRTC DataChannel opens (never kills in-flight offers!)
    const intervalMs = role === 'phone' ? 7000 : 25000;
    timers.push(
      setInterval(() => {
        if (dead || dc?.readyState === 'open') return;
        if (role === 'phone') {
          phoneOfferPromise = makePhoneOffer();
        }
        for (const ws of trackers) announceOn(ws);
      }, intervalMs)
    );
  };

  // 3. Local Vite/custom HTTP+SSE signaling (active on LAN dev or when custom signalUrl is given)
  if (!opts.localOnly && typeof location !== 'undefined' && location.protocol.startsWith('http')) {
    const useLocalSse = Boolean(opts.signalUrl) || (isLocalHost() && !opts.trackers);
    if (useLocalSse && typeof EventSource !== 'undefined') {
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
              const c = getLocalPC();
              if (!c) return;
              if (!dc) bindDC(c.createDataChannel('pocket', { ordered: false, maxRetransmits: 0 }), c);
              try {
                const o = await c.createOffer();
                await c.setLocalDescription(o);
                post({ t: 'off', s: o });
              } catch {}
            } else {
              post({ t: 'pr' });
            }
          } else if (t === 'off' && role === 'phone') {
            const c = getLocalPC();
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
    } else {
      startTrackerSignaling();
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
      if (es && (kind === 'signal' || (role === 'phone' && !dc))) {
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
      closeTrackers();
      for (const [, p] of pendingPCs) { try { p.close(); } catch {} }
      pendingPCs.clear();
      bc?.close();
      es?.close();
      dc?.close();
      pc?.close();
      bc = es = dc = pc = null;
    },
  };
}
