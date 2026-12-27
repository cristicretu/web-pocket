import { describe, expect, test } from 'bun:test';
import {
  createPocket,
  createPocketController,
  decodeFrame,
  encodeFrame,
  encodeQR,
  FRAME_BYTES,
  FrameType,
  isNewerSeq,
  PocketDialEngine,
  PocketScrubEngine,
  PocketTiltEngine,
  renderQRSvg,
  wrapAngleDelta,
  type PocketFrame,
} from '../src/lib/index';

describe('binary protocol', () => {
  test('round-trips Turn/Scrub/Tilt frames with float32 precision', () => {
    const view = new DataView(new ArrayBuffer(FRAME_BYTES));
    const input: PocketFrame = {
      type: FrameType.Turn,
      flags: 1,
      seq: 4097,
      a: 1.75,
      b: -0.25,
      c: 3.125,
      d: 42,
    };
    const buf = encodeFrame(input, view);
    expect(buf.byteLength).toBe(FRAME_BYTES);

    const out: PocketFrame = { type: FrameType.Ping, flags: 0, seq: 0, a: 0, b: 0, c: 0, d: 0 };
    expect(decodeFrame(buf, out)).toBe(true);
    expect(out.type).toBe(FrameType.Turn);
    expect(out.flags).toBe(1);
    expect(out.seq).toBe(4097);
    expect(out.a).toBeCloseTo(1.75, 5);
    expect(out.b).toBeCloseTo(-0.25, 5);
    expect(out.c).toBeCloseTo(3.125, 5);
    expect(out.d).toBe(42);
  });

  test('sanitizes NaN and Infinity to 0 and rejects malformed buffers', () => {
    const buf = encodeFrame({
      type: FrameType.Scrub,
      flags: 1,
      seq: 12,
      a: Number.NaN,
      b: Number.POSITIVE_INFINITY,
      c: Number.NEGATIVE_INFINITY,
      d: 0.5,
    });
    const out: PocketFrame = { type: FrameType.Turn, flags: 0, seq: 0, a: 1, b: 1, c: 1, d: 1 };
    expect(decodeFrame(buf, out)).toBe(true);
    expect(out.a).toBe(0);
    expect(out.b).toBe(0);
    expect(out.c).toBe(0);
    expect(out.d).toBeCloseTo(0.5, 5);

    expect(decodeFrame(new ArrayBuffer(4), out)).toBe(false);
    const bad = new Uint8Array(FRAME_BYTES);
    bad[0] = 99;
    expect(decodeFrame(bad, out)).toBe(false);
  });

  test('handles 16-bit sequence wrap-around cleanly', () => {
    expect(isNewerSeq(1, -1)).toBe(true);
    expect(isNewerSeq(2, 1)).toBe(true);
    expect(isNewerSeq(1, 2)).toBe(false);
    expect(isNewerSeq(2, 2)).toBe(false);
    expect(isNewerSeq(0, 65535)).toBe(true);
    expect(isNewerSeq(5, 65530)).toBe(true);
    expect(isNewerSeq(65530, 5)).toBe(false);
  });
});

describe('dial physics & hysteresis', () => {
  test('wrapAngleDelta chooses shortest arc across 180/-180 seam', () => {
    expect(wrapAngleDelta(175, -175)).toBe(10);
    expect(wrapAngleDelta(-175, 175)).toBe(-10);
    expect(wrapAngleDelta(350, 10)).toBe(20);
    expect(wrapAngleDelta(10, 350)).toBe(-20);
  });

  test('24-detent dial snaps cleanly with hysteresis (no chatter at midpoint)', () => {
    const dial = new PocketDialEngine({ detents: 24, hysteresis: 0.18 });
    expect(dial.stepDeg).toBe(15);

    // Half step is 7.5deg, hysteresis adds 2.7deg -> threshold is 10.2deg
    const e1 = dial.applyDelta(9.0, 8);
    expect(e1.detent).toBe(0);
    expect(e1.crossed).toBe(false);

    // Small wobble near midpoint should not trigger a detent
    expect(dial.applyDelta(-1.0, 8).crossed).toBe(false);
    expect(dial.applyDelta(1.2, 8).crossed).toBe(false);

    // Crossing past 10.2deg clicks cleanly into detent 1
    const e2 = dial.applyDelta(2.0, 8);
    expect(e2.detent).toBe(1);
    expect(e2.crossed).toBe(true);

    // Wobbling back slightly from 11.2deg to 8deg stays in detent 1 (hysteresis!)
    const e3 = dial.applyDelta(-3.2, 8);
    expect(e3.detent).toBe(1);
    expect(e3.crossed).toBe(false);
  });

  test('full 360deg sweep crosses exactly 24 detents and inertia settles onto a notch', () => {
    const dial = new PocketDialEngine({ detents: 24 });
    let crossings = 0;
    for (let i = 0; i < 72; i++) {
      const ev = dial.applyDelta(5, 8);
      if (ev.crossed) crossings++;
    }
    expect(crossings).toBe(24);
    expect(dial.detent).toBe(24);

    // Coast with inertia until settled
    let steps = 0;
    while (steps < 400) {
      const ev = dial.stepInertia(8);
      if (!ev) break;
      steps++;
    }
    expect(steps).toBeGreaterThan(5);
    expect(steps).toBeLessThan(400);
    expect(Math.abs(dial.angle - dial.detent * dial.stepDeg)).toBeLessThan(0.15);
  });
});

describe('scrub & tilt physics', () => {
  test('scrub scales precision by velocity and glides with inertia', () => {
    const slow = new PocketScrubEngine();
    slow.reset(0.5, 0.5);
    const evSlow = slow.applyDelta(0.01, 0, 100); // very slow: 0.1/s

    const fast = new PocketScrubEngine();
    fast.reset(0.5, 0.5);
    const evFast = fast.applyDelta(0.01, 0, 4); // fast: 2.5/s

    expect(evFast.dx).toBeGreaterThan(evSlow.dx * 2);

    // Inertia coasts after release and settles
    fast.release();
    const startX = fast.x;
    let moved = false;
    for (let i = 0; i < 200; i++) {
      const step = fast.stepInertia(8);
      if (!step) break;
      if (step.dx > 0) moved = true;
    }
    expect(moved).toBe(true);
    expect(fast.x).toBeGreaterThan(startX);
    expect(fast.x).toBeLessThanOrEqual(1);
  });

  test('tilt engine applies deadzone, clamping, and calibration', () => {
    const tilt = new PocketTiltEngine(0.5, 0.02);
    tilt.calibrate(40, 5);
    const zero = tilt.updateOrientation(40, 5, 0);
    expect(zero.pitch).toBe(0);
    expect(zero.roll).toBe(0);

    const pitched = tilt.updateOrientation(75, 40, 0);
    expect(pitched.pitch).toBeCloseTo(0.5, 3);
    expect(pitched.roll).toBeCloseTo(0.5, 3);
  });
});

describe('QR code generator', () => {
  test('encodes short and realistic LAN pairing URLs with valid finder & timing patterns', () => {
    const urls = [
      'http://localhost:5210/?pocket=abc123',
      'http://192.168.1.103:5210/?pocket=k9m4p2&mode=dial',
      'https://web-pocket.dev/?pocket=room999&mode=scrub&v=1&ref=playground',
    ];

    for (const url of urls) {
      const qr = encodeQR(url);
      expect(qr.size).toBe(17 + qr.version * 4);
      expect(qr.modules.length).toBe(qr.size * qr.size);

      // Verify all three 7x7 finder pattern centers & outer borders
      const checkFinder = (ox: number, oy: number) => {
        for (let dy = 0; dy < 7; dy++) {
          for (let dx = 0; dx < 7; dx++) {
            const dist = Math.max(Math.abs(dx - 3), Math.abs(dy - 3));
            const expected = dist === 0 || dist === 1 || dist === 3 ? 1 : 0;
            expect(qr.modules[(oy + dy) * qr.size + (ox + dx)]).toBe(expected);
          }
        }
      };
      checkFinder(0, 0);
      checkFinder(qr.size - 7, 0);
      checkFinder(0, qr.size - 7);

      // Verify alternating timing patterns along row 6 and col 6
      for (let i = 8; i < qr.size - 8; i++) {
        const expected = (i & 1) === 0 ? 1 : 0;
        expect(qr.modules[6 * qr.size + i]).toBe(expected);
        expect(qr.modules[i * qr.size + 6]).toBe(expected);
      }

      // Dark module invariant at (8, size - 8)
      expect(qr.modules[(qr.size - 8) * qr.size + 8]).toBe(1);

      // Valid SVG markup
      const svg = renderQRSvg(url, { size: 200 });
      expect(svg.startsWith('<svg ')).toBe(true);
      expect(svg.includes('<path fill="#111111" d="M')).toBe(true);
      expect(svg.endsWith('</svg>')).toBe(true);
    }
  });
});

describe('host + controller end-to-end API', () => {
  test('createPocket generates valid pairing URL and QR SVG and cleans up cleanly', () => {
    const pocket = createPocket({ room: 'test42', mode: 'dial', detents: 24, audio: false });
    expect(pocket.room).toBe('test42');
    expect(pocket.getMode()).toBe('dial');
    expect(pocket.getPairingUrl('http://192.168.1.103:5210')).toBe(
      'http://192.168.1.103:5210/?pocket=test42&mode=dial'
    );
    const svg = pocket.getQRSvg({ origin: 'http://192.168.1.103:5210' });
    expect(svg.includes('<svg')).toBe(true);

    let modeSeen = '';
    pocket.on('mode', ({ mode }) => {
      modeSeen = mode;
    });
    pocket.setMode('scrub');
    expect(modeSeen).toBe('scrub');

    const ctrl = createPocketController({ room: 'test42', audio: false, haptics: false });
    expect(ctrl.dial.detents).toBe(24);
    ctrl.destroy();
    pocket.destroy();
  });
});
