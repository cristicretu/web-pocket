import type { ScrubEvent, TiltEvent, TurnEvent } from './types';

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

export function wrapAngleDelta(fromDeg: number, toDeg: number): number {
  let d = (toDeg - fromDeg) % 360;
  if (d > 180) d -= 360;
  if (d < -180) d += 360;
  return d;
}

export interface DialPhysicsOptions {
  detents?: number;
  hysteresis?: number;
  friction?: number;
  snapStiffness?: number;
}

export class PocketDialEngine {
  readonly detents: number;
  readonly stepDeg: number;
  angle = 0;
  detent = 0;
  velocity = 0;
  private h: number;
  private f: number;
  private k: number;
  private o: TurnEvent;

  constructor(opts: DialPhysicsOptions = {}) {
    const n = Math.max(2, Math.round(opts.detents ?? 24));
    this.detents = n;
    this.stepDeg = 360 / n;
    this.h = this.stepDeg * clamp(opts.hysteresis ?? 0.18, 0, 0.45);
    this.f = opts.friction ?? 5.2;
    this.k = opts.snapStiffness ?? 18;
    this.o = { value: 0, angle: 0, delta: 0, velocity: 0, detent: 0, detents: n, crossed: false, timestamp: 0 };
  }

  reset(angleDeg = 0): void {
    this.angle = angleDeg;
    this.detent = Math.round(angleDeg / this.stepDeg);
    this.velocity = 0;
  }

  applyDelta(deltaDeg: number, dtMs: number, ts = 0): TurnEvent {
    const dt = clamp(dtMs / 1000, 0.001, 0.1);
    this.angle += deltaDeg;
    this.velocity = this.velocity * 0.62 + (deltaDeg / dt) * 0.38;
    return this.emit(deltaDeg, this.snap(), ts);
  }

  stepInertia(dtMs: number, ts = 0): TurnEvent | null {
    const dt = clamp(dtMs / 1000, 0.001, 0.05);
    const dist = Math.round(this.angle / this.stepDeg) * this.stepDeg - this.angle;
    if (Math.abs(this.velocity) < 3.5 && Math.abs(dist) < 0.08) {
      this.angle += dist;
      this.velocity = 0;
      const c = this.snap();
      return !c && Math.abs(dist) < 0.001 ? null : this.emit(dist, c, ts);
    }
    this.velocity *= Math.exp(-this.f * dt);
    if (Math.abs(this.velocity) < this.stepDeg * 8) {
      this.velocity = (this.velocity + dist * this.k * dt) * Math.exp(-3.2 * dt);
    }
    const d = this.velocity * dt;
    this.angle += d;
    return this.emit(d, this.snap(), ts);
  }

  private snap(): boolean {
    const prev = this.detent;
    if (Math.abs(this.angle - prev * this.stepDeg) > this.stepDeg * 0.5 + this.h) {
      this.detent = Math.round(this.angle / this.stepDeg);
    }
    return this.detent !== prev;
  }

  private emit(d: number, crossed: boolean, ts: number): TurnEvent {
    const o = this.o;
    o.angle = this.angle;
    o.value = this.angle / 360;
    o.delta = d / this.stepDeg;
    o.velocity = this.velocity / 360;
    o.detent = this.detent;
    o.crossed = crossed;
    o.timestamp = ts;
    return o;
  }
}

export interface ScrubPhysicsOptions {
  friction?: number;
  fineScale?: number;
  macroScale?: number;
}

export class PocketScrubEngine {
  x = 0.5;
  y = 0.5;
  vx = 0;
  vy = 0;
  active = false;
  private f: number;
  private lo: number;
  private hi: number;
  private o: ScrubEvent;

  constructor(opts: ScrubPhysicsOptions = {}) {
    this.f = opts.friction ?? 7.5;
    this.lo = opts.fineScale ?? 0.52;
    this.hi = opts.macroScale ?? 1.75;
    this.o = { x: 0.5, y: 0.5, dx: 0, dy: 0, vx: 0, vy: 0, active: false, timestamp: 0 };
  }

  reset(x = 0.5, y = 0.5): void {
    this.x = clamp(x, 0, 1);
    this.y = clamp(y, 0, 1);
    this.vx = this.vy = 0;
    this.active = false;
  }

  applyDelta(nx: number, ny: number, dtMs: number, ts = 0): ScrubEvent {
    const dt = clamp(dtMs / 1000, 0.001, 0.1);
    const t = clamp((Math.hypot(nx, ny) / dt - 0.2) / 2.2, 0, 1);
    const g = this.lo + (this.hi - this.lo) * t * t * (3 - 2 * t);
    const px = this.x;
    const py = this.y;
    const rx = nx * g;
    const ry = ny * g;
    this.x = clamp(px + rx * ((px < 0.04 && rx < 0) || (px > 0.96 && rx > 0) ? 0.35 : 1), 0, 1);
    this.y = clamp(py + ry * ((py < 0.04 && ry < 0) || (py > 0.96 && ry > 0) ? 0.35 : 1), 0, 1);
    const dx = this.x - px;
    const dy = this.y - py;
    this.vx = this.vx * 0.55 + (dx / dt) * 0.45;
    this.vy = this.vy * 0.55 + (dy / dt) * 0.45;
    this.active = true;
    return this.emit(dx, dy, ts);
  }

  release(ts = 0): ScrubEvent {
    this.active = false;
    return this.emit(0, 0, ts);
  }

  stepInertia(dtMs: number, ts = 0): ScrubEvent | null {
    if (this.active) return null;
    if (Math.hypot(this.vx, this.vy) < 0.015) {
      this.vx = this.vy = 0;
      return null;
    }
    const dt = clamp(dtMs / 1000, 0.001, 0.05);
    const d = Math.exp(-this.f * dt);
    this.vx *= d;
    this.vy *= d;
    const px = this.x;
    const py = this.y;
    this.x = clamp(px + this.vx * dt, 0, 1);
    this.y = clamp(py + this.vy * dt, 0, 1);
    if (this.x === 0 || this.x === 1) this.vx *= 0.2;
    if (this.y === 0 || this.y === 1) this.vy *= 0.2;
    return this.emit(this.x - px, this.y - py, ts);
  }

  private emit(dx: number, dy: number, ts: number): ScrubEvent {
    const o = this.o;
    o.x = this.x;
    o.y = this.y;
    o.dx = dx;
    o.dy = dy;
    o.vx = this.vx;
    o.vy = this.vy;
    o.active = this.active;
    o.timestamp = ts;
    return o;
  }
}

export class PocketTiltEngine {
  pitch = 0;
  roll = 0;
  yaw = 0;
  private zb = 45;
  private zg = 0;
  private s: number;
  private dz: number;
  private o: TiltEvent;

  constructor(smoothing = 0.22, deadzone = 0.012) {
    this.s = smoothing;
    this.dz = deadzone;
    this.o = { pitch: 0, roll: 0, yaw: 0, active: false, timestamp: 0 };
  }

  calibrate(beta: number, gamma: number): void {
    this.zb = beta;
    this.zg = gamma;
  }

  updateOrientation(beta: number, gamma: number, alpha = 0, ts = 0): TiltEvent {
    return this.updateNormalized(
      clamp((beta - this.zb) / 35, -1, 1),
      clamp((gamma - this.zg) / 35, -1, 1),
      clamp((((alpha + 180) % 360) - 180) / 180, -1, 1),
      true,
      ts
    );
  }

  updateNormalized(pitch: number, roll: number, yaw = 0, active = true, ts = 0): TiltEvent {
    const p = Math.abs(pitch) < this.dz ? 0 : clamp(pitch, -1, 1);
    const r = Math.abs(roll) < this.dz ? 0 : clamp(roll, -1, 1);
    const y = clamp(yaw, -1, 1);
    this.pitch += (p - this.pitch) * this.s;
    this.roll += (r - this.roll) * this.s;
    this.yaw += (y - this.yaw) * this.s;
    const o = this.o;
    o.pitch = this.pitch;
    o.roll = this.roll;
    o.yaw = this.yaw;
    o.active = active;
    o.timestamp = ts;
    return o;
  }
}
