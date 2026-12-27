import type { HapticStyle, PocketMode } from './types';

export const FRAME_BYTES = 20;

export const enum FrameType {
  Turn = 1,
  Scrub = 2,
  Tilt = 3,
  Mode = 4,
  Haptic = 5,
  Ping = 6,
}

export interface PocketFrame {
  type: FrameType;
  flags: number;
  seq: number;
  a: number;
  b: number;
  c: number;
  d: number;
}

const MODES: readonly PocketMode[] = ['dial', 'scrub', 'tilt'];
const HAPTICS: readonly HapticStyle[] = ['detent', 'major', 'lock', 'switch', 'boundary'];

export const modeToCode = (m: PocketMode): number => Math.max(0, MODES.indexOf(m));
export const codeToMode = (c: number): PocketMode => MODES[c] ?? 'dial';
export const hapticToCode = (h: HapticStyle): number => Math.max(0, HAPTICS.indexOf(h));
export const codeToHaptic = (c: number): HapticStyle => HAPTICS[c] ?? 'detent';

const fin = (n: number): number => (Number.isFinite(n) ? n : 0);

export function encodeFrame(f: PocketFrame, v?: DataView): ArrayBuffer {
  const d = v ?? new DataView(new ArrayBuffer(FRAME_BYTES));
  d.setUint8(0, f.type & 255);
  d.setUint8(1, f.flags & 255);
  d.setUint16(2, f.seq & 65535, true);
  d.setFloat32(4, fin(f.a), true);
  d.setFloat32(8, fin(f.b), true);
  d.setFloat32(12, fin(f.c), true);
  d.setFloat32(16, fin(f.d), true);
  return d.buffer as ArrayBuffer;
}

export function decodeFrame(input: ArrayBuffer | Uint8Array, out: PocketFrame): boolean {
  const d =
    input instanceof Uint8Array
      ? new DataView(input.buffer, input.byteOffset, input.byteLength)
      : new DataView(input);
  if (d.byteLength < FRAME_BYTES) return false;
  const t = d.getUint8(0);
  if (t < 1 || t > 6) return false;
  out.type = t as FrameType;
  out.flags = d.getUint8(1);
  out.seq = d.getUint16(2, true);
  out.a = fin(d.getFloat32(4, true));
  out.b = fin(d.getFloat32(8, true));
  out.c = fin(d.getFloat32(12, true));
  out.d = fin(d.getFloat32(16, true));
  return true;
}

export const isNewerSeq = (seq: number, last: number): boolean =>
  last < 0 || (((seq - last) & 65535) > 0 && ((seq - last) & 65535) < 32768);

const r4 = (n: number) => Math.round(fin(n) * 1e4) / 1e4;

export const encodeFrameCompact = (f: PocketFrame): number[] => [
  f.type,
  f.flags,
  f.seq & 65535,
  r4(f.a),
  r4(f.b),
  r4(f.c),
  r4(f.d),
];

export function decodeFrameCompact(a: unknown, out: PocketFrame): boolean {
  if (!Array.isArray(a) || a.length < 7) return false;
  const t = +a[0];
  if (t < 1 || t > 6) return false;
  out.type = t as FrameType;
  out.flags = +a[1] & 255;
  out.seq = +a[2] & 65535;
  out.a = fin(+a[3]);
  out.b = fin(+a[4]);
  out.c = fin(+a[5]);
  out.d = fin(+a[6]);
  return true;
}
