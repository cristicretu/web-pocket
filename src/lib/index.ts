import { playTactileClick, triggerHaptic } from './haptics';
import { PocketDialEngine, PocketScrubEngine, PocketTiltEngine, wrapAngleDelta } from './physics';
import {
  codeToHaptic,
  codeToMode,
  decodeFrame,
  encodeFrame,
  FRAME_BYTES,
  FrameType,
  hapticToCode,
  isNewerSeq,
  modeToCode,
  type PocketFrame,
} from './protocol';
import { encodeQR, renderQRSvg, type QRMatrix, type QRRenderOptions } from './qr';
import { createDualTransport, decodeSDP, encodeSDP } from './transport';
import type {
  ConnectEvent,
  ConnectionState,
  HapticStyle,
  ModeEvent,
  PocketControllerOptions,
  PocketEventMap,
  PocketMode,
  PocketOptions,
  ScrubEvent,
  TiltEvent,
  TransportKind,
  TurnEvent,
} from './types';

export type {
  ConnectEvent,
  ConnectionState,
  HapticStyle,
  ModeEvent,
  PocketControllerOptions,
  PocketEventMap,
  PocketFrame,
  PocketMode,
  PocketOptions,
  QRMatrix,
  QRRenderOptions,
  ScrubEvent,
  TiltEvent,
  TransportKind,
  TurnEvent,
};

export {
  decodeFrame,
  decodeSDP,
  encodeFrame,
  encodeQR,
  encodeSDP,
  FRAME_BYTES,
  FrameType,
  isNewerSeq,
  playTactileClick,
  PocketDialEngine,
  PocketScrubEngine,
  PocketTiltEngine,
  renderQRSvg,
  triggerHaptic,
  wrapAngleDelta,
};

const randRoom = () =>
  Array.from({ length: 6 }, () => 'abcdefghjkmnpqrstuvwxyz23456789'[(Math.random() * 31) | 0]).join('');

export interface PocketHost {
  readonly room: string;
  readonly detents: number;
  getMode(): PocketMode;
  setMode(mode: PocketMode): void;
  getState(): ConnectionState;
  getTransport(): TransportKind;
  getPairingUrl(origin?: string): string;
  getQRSvg(opts?: QRRenderOptions & { origin?: string }): string;
  setAudio(enabled: boolean): void;
  sendHaptic(style: HapticStyle): void;
  sendSync(code: number): void;
  on<K extends keyof PocketEventMap>(event: K, fn: (payload: PocketEventMap[K]) => void): () => void;
  off<K extends keyof PocketEventMap>(event: K, fn: (payload: PocketEventMap[K]) => void): void;
  destroy(): void;
}

export function createPocket(opts: PocketOptions = {}): PocketHost {
  const room = opts.room ?? randRoom();
  const detents = opts.detents ?? 24;
  let mode: PocketMode = opts.mode ?? 'dial';
  let audio = opts.audio ?? true;
  const haptics = opts.haptics ?? true;
  let seq = 1;

  const ls: { [K in keyof PocketEventMap]: Set<(p: PocketEventMap[K]) => void> } = {
    turn: new Set(),
    scrub: new Set(),
    tilt: new Set(),
    mode: new Set(),
    sync: new Set(),
    connect: new Set(),
    disconnect: new Set(),
  };

  const turnEv: TurnEvent = { value: 0, angle: 0, delta: 0, velocity: 0, detent: 0, detents, crossed: false, timestamp: 0 };
  const scrubEv: ScrubEvent = { x: 0.5, y: 0.5, dx: 0, dy: 0, vx: 0, vy: 0, active: false, timestamp: 0 };
  const tiltEv: TiltEvent = { pitch: 0, roll: 0, yaw: 0, active: false, timestamp: 0 };
  const modeEv: ModeEvent = { mode };
  const connEv: ConnectEvent = { state: 'waiting', transport: 'none', room };
  const tx: PocketFrame = { type: FrameType.Mode, flags: 0, seq: 0, a: 0, b: 0, c: 0, d: 0 };

  const emit = <K extends keyof PocketEventMap>(k: K, p: PocketEventMap[K]) => {
    for (const fn of ls[k]) fn(p);
  };

  const sendCtrl = (type: FrameType, flags: number, a = 0, b = 0) => {
    tx.type = type;
    tx.flags = flags;
    tx.seq = seq++ & 65535;
    tx.a = a;
    tx.b = b;
    tx.c = tx.d = 0;
    tr.send(tx);
  };

  const tr = createDualTransport(
    room,
    'host',
    {
      onFrame(f) {
        const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
        if (f.type === FrameType.Turn) {
          turnEv.value = f.a;
          turnEv.angle = f.a * 360;
          turnEv.delta = f.b;
          turnEv.velocity = f.c;
          turnEv.detent = Math.round(f.d);
          turnEv.crossed = (f.flags & 1) === 1;
          turnEv.timestamp = now;
          if (turnEv.crossed && audio) {
            const q = detents / 4;
            playTactileClick(((turnEv.detent % q) + q) % q === 0 ? 'major' : 'detent', 0.94 + Math.min(0.28, Math.abs(turnEv.velocity) * 0.14));
          }
          emit('turn', turnEv);
        } else if (f.type === FrameType.Scrub) {
          scrubEv.x = f.a;
          scrubEv.y = f.b;
          scrubEv.vx = f.c;
          scrubEv.vy = f.d;
          scrubEv.active = (f.flags & 1) === 1;
          scrubEv.timestamp = now;
          emit('scrub', scrubEv);
        } else if (f.type === FrameType.Tilt) {
          tiltEv.pitch = f.a;
          tiltEv.roll = f.b;
          tiltEv.yaw = f.c;
          tiltEv.active = (f.flags & 1) === 1;
          tiltEv.timestamp = now;
          emit('tilt', tiltEv);
        } else if (f.type === FrameType.Mode) {
          const next = codeToMode(f.flags & 7);
          if (next !== mode) {
            mode = next;
            modeEv.mode = mode;
            if (audio) playTactileClick('switch', 1);
            emit('mode', modeEv);
          }
        } else if (f.type === FrameType.Ping) {
          emit('sync', f.flags & 255);
        }
      },
      onState(st, kind) {
        const prev = connEv.state;
        connEv.state = st;
        connEv.transport = kind;
        if (st === 'connected') {
          if (prev !== 'connected' && audio) playTactileClick('lock', 1);
          sendCtrl(FrameType.Mode, modeToCode(mode), detents, haptics ? 1 : 0);
          emit('connect', connEv);
        } else if (prev === 'connected') {
          emit('disconnect', connEv);
        }
      },
    },
    opts
  );

  const getPairingUrl = (origin?: string) =>
    `${(origin ?? opts.baseUrl ?? (typeof location !== 'undefined' ? location.origin : 'http://localhost:5210')).replace(/\/$/, '')}/?pocket=${encodeURIComponent(room)}&mode=${mode}`;

  return {
    room,
    detents,
    getMode: () => mode,
    setMode(next) {
      if (next === mode) return;
      mode = next;
      modeEv.mode = mode;
      sendCtrl(FrameType.Mode, modeToCode(mode), detents, haptics ? 1 : 0);
      emit('mode', modeEv);
    },
    getState: tr.getState,
    getTransport: tr.getTransport,
    getPairingUrl,
    getQRSvg: (o = {}) => renderQRSvg(getPairingUrl(o.origin), o),
    setAudio(on) {
      audio = on;
    },
    sendHaptic: (s) => sendCtrl(FrameType.Haptic, hapticToCode(s)),
    sendSync: (code) => sendCtrl(FrameType.Ping, code & 255),
    on(e, fn) {
      ls[e].add(fn);
      return () => ls[e].delete(fn);
    },
    off: (e, fn) => ls[e].delete(fn),
    destroy() {
      tr.destroy();
      for (const k in ls) ls[k as keyof PocketEventMap].clear();
    },
  };
}

export interface PocketController {
  readonly room: string;
  readonly dial: PocketDialEngine;
  readonly scrub: PocketScrubEngine;
  readonly tilt: PocketTiltEngine;
  getMode(): PocketMode;
  setMode(mode: PocketMode): void;
  sendTurn(ev: TurnEvent): void;
  sendScrub(ev: ScrubEvent): void;
  sendTilt(ev: TiltEvent): void;
  sendSync(code: number): void;
  onMode(fn: (mode: PocketMode) => void): () => void;
  onSync(fn: (code: number) => void): () => void;
  onState(fn: (ev: ConnectEvent) => void): () => void;
  destroy(): void;
}

export function createPocketController(opts: PocketControllerOptions): PocketController {
  let mode: PocketMode = opts.mode ?? 'dial';
  const detents = opts.detents ?? 24;
  const haptics = opts.haptics ?? true;
  const audio = opts.audio ?? false;
  let seq = 1;

  const dial = new PocketDialEngine({ detents });
  const scrub = new PocketScrubEngine();
  const tilt = new PocketTiltEngine();
  const mLs = new Set<(m: PocketMode) => void>();
  const yLs = new Set<(code: number) => void>();
  const sLs = new Set<(ev: ConnectEvent) => void>();
  const tx: PocketFrame = { type: FrameType.Turn, flags: 0, seq: 0, a: 0, b: 0, c: 0, d: 0 };

  const send = (type: FrameType, flags: number, a = 0, b = 0, c = 0, d = 0) => {
    tx.type = type;
    tx.flags = flags;
    tx.seq = seq++ & 65535;
    tx.a = a;
    tx.b = b;
    tx.c = c;
    tx.d = d;
    tr.send(tx);
  };

  const tr = createDualTransport(
    opts.room,
    'phone',
    {
      onFrame(f) {
        if (f.type === FrameType.Mode) {
          const next = codeToMode(f.flags & 7);
          if (next !== mode) {
            mode = next;
            for (const fn of mLs) fn(mode);
          }
        } else if (f.type === FrameType.Haptic) {
          triggerHaptic(codeToHaptic(f.flags & 7), { haptics, audio });
        } else if (f.type === FrameType.Ping) {
          for (const fn of yLs) fn(f.flags & 255);
        }
      },
      onState(st, kind) {
        const ev: ConnectEvent = { state: st, transport: kind, room: opts.room };
        for (const fn of sLs) fn(ev);
      },
    },
    opts
  );

  return {
    room: opts.room,
    dial,
    scrub,
    tilt,
    getMode: () => mode,
    setMode(next) {
      if (next === mode) return;
      mode = next;
      triggerHaptic('switch', { haptics, audio });
      send(FrameType.Mode, modeToCode(mode));
      for (const fn of mLs) fn(mode);
    },
    sendTurn(ev) {
      if (ev.crossed) {
        const q = detents / 4;
        triggerHaptic(((ev.detent % q) + q) % q === 0 ? 'major' : 'detent', {
          haptics,
          audio,
          pitch: 0.94 + Math.min(0.28, Math.abs(ev.velocity) * 0.14),
        });
      }
      send(FrameType.Turn, ev.crossed ? 1 : 0, ev.value, ev.delta, ev.velocity, ev.detent);
    },
    sendScrub: (ev) => send(FrameType.Scrub, ev.active ? 1 : 0, ev.x, ev.y, ev.vx, ev.vy),
    sendTilt: (ev) => send(FrameType.Tilt, ev.active ? 1 : 0, ev.pitch, ev.roll, ev.yaw),
    sendSync: (code) => send(FrameType.Ping, code & 255),
    onMode(fn) {
      mLs.add(fn);
      return () => mLs.delete(fn);
    },
    onSync(fn) {
      yLs.add(fn);
      return () => yLs.delete(fn);
    },
    onState(fn) {
      sLs.add(fn);
      return () => sLs.delete(fn);
    },
    destroy() {
      tr.destroy();
      mLs.clear();
      yLs.clear();
      sLs.clear();
    },
  };
}
