/**
 * Compact ISO/IEC 18004 QR Code encoder (Versions 1..10, Byte mode, ECC L).
 */

// Flattened [totalCw, ecPerBlock, blocks] for V1..10
const VT = [
  26, 7, 1, 44, 10, 1, 70, 15, 1, 100, 20, 1, 134, 26, 1,
  172, 18, 2, 196, 20, 2, 242, 24, 2, 292, 30, 2, 346, 18, 4,
];
const AL = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];
const MASKS: Array<(x: number, y: number) => boolean> = [
  (x, y) => !((x + y) & 1),
  (_, y) => !(y & 1),
  (x) => !(x % 3),
  (x, y) => !((x + y) % 3),
  (x, y) => !(((y >> 1) + ((x / 3) | 0)) & 1),
  (x, y) => !((x * y) % 2 + ((x * y) % 3)),
  (x, y) => !((((x * y) % 2) + ((x * y) % 3)) & 1),
  (x, y) => !((((x + y) % 2) + ((x * y) % 3)) & 1),
];

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = EXP[i + 255] = x;
  LOG[x] = i;
  x = x & 128 ? (x << 1) ^ 0x11d : x << 1;
}
const mul = (a: number, b: number) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

function rsRem(data: Uint8Array, ec: number): Uint8Array {
  let g = new Uint8Array([1]);
  for (let i = 0; i < ec; i++) {
    const n = new Uint8Array(g.length + 1);
    for (let j = 0; j < g.length; j++) {
      n[j] ^= g[j];
      n[j + 1] ^= mul(g[j], EXP[i]);
    }
    g = n;
  }
  const r = new Uint8Array(ec);
  for (let i = 0; i < data.length; i++) {
    const f = data[i] ^ r[0];
    r.copyWithin(0, 1);
    r[ec - 1] = 0;
    if (f) for (let j = 0; j < ec; j++) r[j] ^= mul(g[j + 1], f);
  }
  return r;
}

const bch = (val: number, shift: number, poly: number, xor = 0) => {
  let r = val << shift;
  for (let i = shift + 5; i >= shift; i--) if ((r >> i) & 1) r ^= poly << (i - shift);
  return ((val << shift) | r) ^ xor;
};

export interface QRMatrix {
  version: number;
  size: number;
  modules: Uint8Array;
}

export function encodeQR(text: string): QRMatrix {
  const bytes = new TextEncoder().encode(text);
  let v = 1;
  for (; v <= 10; v++) {
    const k = (v - 1) * 3;
    const cap = VT[k] - VT[k + 1] * VT[k + 2];
    if (Math.ceil((4 + (v < 10 ? 8 : 16) + bytes.length * 8) / 8) <= cap) break;
  }
  if (v > 10) throw new Error('QR payload too long');

  const k = (v - 1) * 3;
  const ecLen = VT[k + 1];
  const nBlk = VT[k + 2];
  const dCap = VT[k] - ecLen * nBlk;

  const bits: number[] = [];
  const push = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
  };
  push(4, 4);
  push(bytes.length, v < 10 ? 8 : 16);
  for (const b of bytes) push(b, 8);
  for (let i = Math.min(4, dCap * 8 - bits.length); i > 0; i--) bits.push(0);
  while (bits.length & 7) bits.push(0);

  const cw = new Uint8Array(dCap);
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0;
    for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
    cw[i >> 3] = b;
  }
  for (let i = bits.length >> 3, p = 0; i < dCap; i++, p++) cw[i] = p & 1 ? 0x11 : 0xec;

  const sLen = (dCap / nBlk) | 0;
  const sCnt = nBlk - (dCap % nBlk);
  const dBlks: Uint8Array[] = [];
  const eBlks: Uint8Array[] = [];
  for (let b = 0, c = 0; b < nBlk; b++) {
    const l = sLen + (b >= sCnt ? 1 : 0);
    const sl = cw.subarray(c, (c += l));
    dBlks.push(sl);
    eBlks.push(rsRem(sl, ecLen));
  }
  const stream: number[] = [];
  for (let i = 0; i <= sLen; i++) for (const b of dBlks) if (i < b.length) stream.push(b[i]);
  for (let i = 0; i < ecLen; i++) for (const b of eBlks) stream.push(b[i]);

  const n = 17 + v * 4;
  const base = new Uint8Array(n * n);
  const fn = new Uint8Array(n * n);
  const sf = (x: number, y: number, d: number | boolean) => {
    if (x >= 0 && y >= 0 && x < n && y < n) {
      base[y * n + x] = d ? 1 : 0;
      fn[y * n + x] = 1;
    }
  };

  for (const [cx, cy] of [[3, 3], [n - 4, 3], [3, n - 4]]) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const d = Math.max(Math.abs(dx), Math.abs(dy));
        sf(cx + dx, cy + dy, d !== 2 && d !== 4);
      }
    }
  }
  for (let i = 8; i < n - 8; i++) {
    sf(i, 6, !(i & 1));
    sf(6, i, !(i & 1));
  }
  for (const cy of AL[v - 1]) {
    for (const cx of AL[v - 1]) {
      if ((cx === 6 && cy === 6) || (cx === 6 && cy === n - 7) || (cx === n - 7 && cy === 6)) continue;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) sf(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
      }
    }
  }
  sf(8, n - 8, 1);
  for (let i = 0; i < 9; i++) if (i !== 6) { sf(8, i, 0); sf(i, 8, 0); }
  for (let i = 0; i < 8; i++) { sf(n - 1 - i, 8, 0); sf(8, n - 1 - i, 0); }
  if (v >= 7) {
    const vb = bch(v, 12, 0x1f25);
    for (let i = 0; i < 18; i++) {
      const bit = (vb >> i) & 1;
      const a = n - 11 + (i % 3);
      const b = (i / 3) | 0;
      sf(a, b, bit);
      sf(b, a, bit);
    }
  }

  for (let r = n - 1, bi = 0; r >= 1; r -= 2) {
    if (r === 6) r = 5;
    for (let t = 0; t < n; t++) {
      const y = (r + 1) & 2 ? t : n - 1 - t;
      for (let j = 0; j < 2; j++) {
        const idx = y * n + r - j;
        if (!fn[idx]) {
          base[idx] = bi < stream.length * 8 ? (stream[bi >> 3] >> (7 - (bi & 7))) & 1 : 0;
          bi++;
        }
      }
    }
  }

  let bestPen = 1e9;
  let best = base;
  for (let m = 0; m < 8; m++) {
    const g = new Uint8Array(base);
    const mf = MASKS[m];
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const idx = y * n + x;
        if (!fn[idx] && mf(x, y)) g[idx] ^= 1;
      }
    }
    const fb = bch(8 | m, 10, 0x537, 0x5412);
    for (let i = 0; i < 15; i++) {
      const bit = (fb >> i) & 1;
      if (i < 6) g[i * n + 8] = bit;
      else if (i < 8) g[(i + 1) * n + 8] = bit;
      else g[8 * n + (i === 8 ? 7 : 14 - i)] = bit;
      if (i < 8) g[8 * n + n - 1 - i] = bit;
      else g[(n - 15 + i) * n + 8] = bit;
    }
    g[(n - 8) * n + 8] = 1;

    let pen = 0;
    let dark = 0;
    for (let a = 0; a < n; a++) {
      for (let dir = 0; dir < 2; dir++) {
        let rc = -1;
        let rl = 0;
        for (let b = 0; b < n; b++) {
          const c = g[dir ? b * n + a : a * n + b];
          if (!dir) dark += c;
          if (c === rc) {
            if (++rl === 5) pen += 3;
            else if (rl > 5) pen++;
          } else {
            rc = c;
            rl = 1;
          }
        }
      }
    }
    for (let y = 0; y < n - 1; y++) {
      for (let x = 0; x < n - 1; x++) {
        const c = g[y * n + x];
        if (c === g[y * n + x + 1] && c === g[(y + 1) * n + x] && c === g[(y + 1) * n + x + 1]) pen += 3;
      }
    }
    pen += (((Math.abs((dark * 100) / (n * n) - 50) / 5) | 0) * 10);
    if (pen < bestPen) {
      bestPen = pen;
      best = g;
    }
  }
  return { version: v, size: n, modules: best };
}

export interface QRRenderOptions {
  size?: number;
  margin?: number;
  fg?: string;
  bg?: string;
}

export function renderQRSvg(text: string, opts: QRRenderOptions = {}): string {
  const { size: n, modules: m } = encodeQR(text);
  const pad = opts.margin ?? 2;
  const vb = n + pad * 2;
  const px = opts.size ?? 180;
  let d = '';
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; ) {
      if (m[y * n + x]) {
        const s = x;
        while (x < n && m[y * n + x]) x++;
        d += `M${s + pad},${y + pad}h${x - s}v1h-${x - s}z`;
      } else x++;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 ${vb} ${vb}" shape-rendering="crispEdges"><rect width="${vb}" height="${vb}" fill="${opts.bg ?? '#ffffff'}"/><path fill="${opts.fg ?? '#111111'}" d="${d}"/></svg>`;
}
