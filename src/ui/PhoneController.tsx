import React, { useEffect, useRef, useState } from 'react';
import {
  createPocketController,
  playTactileClick,
  wrapAngleDelta,
  type ConnectionState,
  type PocketController,
} from '../lib';
import { TOTAL_SLIDES } from './demos/KeynoteDemo';
import { CardFace, THROW_DECK } from './demos/ThrowDemo';

export type DemoKind = 'keynote' | 'orbit' | 'turntable' | 'throw';

export interface PhoneThrowState {
  topIndex: number;   // index into THROW_DECK currently on top of phone
  dragX: number;      // px offset (-260..120)
  dragY: number;      // px offset (-140..140)
  rot: number;        // deg
}

export interface PhoneControllerProps {
  room: string;
  demo: DemoKind;
  slideIndex?: number;
  orbitAngles?: { yaw: number; pitch: number };
  externalDial?: { angle: number; detent: number; dragging?: boolean } | null;
  externalScrub?: { x: number; y: number; active: boolean } | null;
  externalThrow?: PhoneThrowState | null;
  standalone?: boolean;
  audio?: boolean;
  pairingStage?: 'hidden' | 'scanning' | 'locked';
  pairingQrSvg?: string;
  onDemoChange?: (demo: DemoKind) => void;
  onControllerReady?: (ctrl: PocketController) => void;
  demoFinger?: { x: number; y: number; visible: boolean; pressed: boolean } | null;
}

const DETENTS = 24;
const DEMO_ORDER: readonly DemoKind[] = ['keynote', 'orbit', 'turntable', 'throw'];

export const PhoneController: React.FC<PhoneControllerProps> = ({
  room,
  demo,
  slideIndex = 0,
  orbitAngles,
  externalDial = null,
  externalScrub = null,
  externalThrow = null,
  standalone = false,
  audio = false,
  pairingStage = 'hidden',
  pairingQrSvg,
  onDemoChange,
  onControllerReady,
  demoFinger,
}) => {
  const [dialAngle, setDialAngle] = useState(0);
  const [dialDetent, setDialDetent] = useState(0);
  const [dialDragging, setDialDragging] = useState(false);
  const [scrubPos, setScrubPos] = useState({ x: 0.5, y: 0.5, active: false });
  const [localOrbit, setLocalOrbit] = useState({ yaw: 0.45, pitch: 0.28 });
  const [localSlide, setLocalSlide] = useState(slideIndex);
  const [phoneConn, setPhoneConn] = useState<ConnectionState>('waiting');
  const [gyroOn, setGyroOn] = useState(false);
  const [gyroDenied, setGyroDenied] = useState(false);
  const gyroZeroRef = useRef<{ alpha: number; beta: number; gamma: number } | null>(null);
  const gyroSmoothRef = useRef({ yaw: 0, pitch: 0, roll: 0 });
  const [localThrow, setLocalThrow] = useState<PhoneThrowState>({
    topIndex: 0,
    dragX: 0,
    dragY: 0,
    rot: 0,
  });
  const [throwSnapping, setThrowSnapping] = useState(false);
  interface ExitingPhoneCard {
    id: number;
    kind: (typeof THROW_DECK)[number]['kind'];
    x: number;
    y: number;
    rot: number;
    vx: number;
    vy: number;
    vRot: number;
    dispatched: boolean;
    payload: { cardIdx: number; yNorm: number; normVx: number; normVy: number };
  }
  const [exitingCards, setExitingCards] = useState<ExitingPhoneCard[]>([]);
  const exitingRef = useRef<ExitingPhoneCard[]>([]);
  const exitRafRef = useRef<number>(0);
  const throwCardMetaRef = useRef({ margin: 28, cardW: 204, peeking: false });

  const ctrlRef = useRef<PocketController | null>(null);
  const dialRef = useRef<HTMLDivElement | null>(null);
  const padRef = useRef<HTMLDivElement | null>(null);
  const orbRef = useRef<HTMLDivElement | null>(null);
  const orbCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const activePointer = useRef<number | null>(null);
  const lastAngle = useRef(0);
  const lastTime = useRef(0);
  const lastPt = useRef({ x: 0, y: 0 });
  const startPt = useRef({ x: 0, y: 0 });
  const throwHist = useRef<Array<{ x: number; y: number; t: number }>>([]);
  const inertiaRaf = useRef<number>(0);

  const displaySlide = standalone ? localSlide : slideIndex;
  const displayOrbit = orbitAngles ?? localOrbit;
  const shownThrow = externalThrow ?? localThrow;

  useEffect(() => {
    const ctrl = createPocketController({
      room,
      mode: 'dial',
      detents: DETENTS,
      haptics: true,
      audio,
      localOnly: !standalone,
    });
    ctrlRef.current = ctrl;
    onControllerReady?.(ctrl);

    const origSendTurn = ctrl.sendTurn.bind(ctrl);
    ctrl.sendTurn = (ev) => {
      origSendTurn(ev);
      setDialAngle(ev.angle);
      setDialDetent(ev.detent);
    };
    const origSendScrub = ctrl.sendScrub.bind(ctrl);
    ctrl.sendScrub = (ev) => {
      origSendScrub(ev);
      setScrubPos({ x: ev.x, y: ev.y, active: ev.active });
    };

    const unsubState = ctrl.onState((ev) => {
      setPhoneConn(ev.state);
    });

    // Bidirectional demo (0..3) & absolute Keynote slide (100..103) sync over DataChannel / Edge Relay
    const unsubSync = ctrl.onSync((code) => {
      if (code >= 100 && code < 100 + TOTAL_SLIDES) {
        setLocalSlide(code - 100);
      } else {
        const next = DEMO_ORDER[code];
        if (next && onDemoChange) onDemoChange(next);
      }
    });

    return () => {
      unsubState();
      unsubSync();
      cancelAnimationFrame(inertiaRaf.current);
      cancelAnimationFrame(exitRafRef.current);
      ctrl.destroy();
      ctrlRef.current = null;
    };
  }, [room]);

  const handleStandaloneDemoPick = (next: DemoKind) => {
    onDemoChange?.(next);
    const idx = DEMO_ORDER.indexOf(next);
    if (idx >= 0) ctrlRef.current?.sendSync(idx);
  };

  // Real iOS / Android 3-axis gyroscope for 3D Orbit demo
  useEffect(() => {
    if (!standalone || demo !== 'orbit' || !gyroOn) return;
    gyroZeroRef.current = null;

    const onOrient = (e: DeviceOrientationEvent) => {
      if (e.beta == null || e.gamma == null) return;
      const alpha = e.alpha ?? 0;
      const beta = e.beta;
      const gamma = e.gamma;

      if (!gyroZeroRef.current) {
        gyroZeroRef.current = { alpha, beta, gamma };
      }
      const z = gyroZeroRef.current;
      const dAlpha = wrapAngleDelta(z.alpha, alpha);
      const dBeta = wrapAngleDelta(z.beta, beta);
      const dGamma = wrapAngleDelta(z.gamma, gamma);

      // Map natural wrist motion to smooth 3D sculpture orientation (radians)
      const deg = Math.PI / 180;
      const tYaw = (-dAlpha * 1.45 + dGamma * 1.35) * deg;
      const tPitch = Math.max(-1.45, Math.min(1.45, dBeta * 1.35 * deg));
      const tRoll = Math.max(-0.85, Math.min(0.85, -dGamma * 0.65 * deg));

      const sm = gyroSmoothRef.current;
      sm.yaw += (tYaw - sm.yaw) * 0.32;
      sm.pitch += (tPitch - sm.pitch) * 0.32;
      sm.roll += (tRoll - sm.roll) * 0.32;

      setLocalOrbit({ yaw: 0.45 + sm.yaw, pitch: 0.28 + sm.pitch });
      ctrlRef.current?.sendTilt({
        pitch: sm.pitch,
        roll: sm.roll,
        yaw: sm.yaw,
        active: true,
        timestamp: performance.now(),
      });
    };

    window.addEventListener('deviceorientation', onOrient, true);
    return () => {
      window.removeEventListener('deviceorientation', onOrient, true);
    };
  }, [standalone, demo, gyroOn]);

  const toggleGyro = async () => {
    if (gyroOn) {
      setGyroOn(false);
      ctrlRef.current?.sendTilt({ pitch: 0, roll: 0, yaw: 0, active: false, timestamp: performance.now() });
      return;
    }
    setGyroDenied(false);
    try {
      const DOE = DeviceOrientationEvent as unknown as {
        requestPermission?: () => Promise<'granted' | 'denied'>;
      };
      if (typeof DOE?.requestPermission === 'function') {
        const res = await DOE.requestPermission();
        if (res !== 'granted') {
          setGyroDenied(true);
          return;
        }
      }
      gyroZeroRef.current = null;
      gyroSmoothRef.current = { yaw: 0, pitch: 0, roll: 0 };
      setGyroOn(true);
      if (audio) playTactileClick('switch', 1.08);
    } catch {
      setGyroDenied(true);
    }
  };

  const zeroGyro = () => {
    gyroZeroRef.current = null;
    if (audio) playTactileClick('detent', 1.04);
  };

  // Draw crisp rotating 3D ceramic trackball sphere inside iPhone during 3D Orbit demo
  useEffect(() => {
    if (demo !== 'orbit') return;
    const canvas = orbCanvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const size = 212;
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const cx = (size * dpr) / 2;
    const cy = (size * dpr) / 2;
    const r = 104 * dpr;

    const grad = ctx.createRadialGradient(cx - r * 0.32, cy - r * 0.34, r * 0.08, cx, cy, r);
    grad.addColorStop(0, '#ffffff');
    grad.addColorStop(0.55, '#f2f2ee');
    grad.addColorStop(1, '#e1e1da');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = 'rgba(17, 17, 16, 0.1)';
    ctx.lineWidth = 1 * dpr;
    ctx.stroke();

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r - 1 * dpr, 0, Math.PI * 2);
    ctx.clip();

    const { yaw, pitch } = displayOrbit;
    const cyA = Math.cos(yaw), syA = Math.sin(yaw);
    const cpA = Math.cos(pitch), spA = Math.sin(pitch);

    const project = (x: number, y: number, z: number) => {
      const x1 = x * cyA + z * syA;
      const z1 = -x * syA + z * cyA;
      const y2 = y * cpA - z1 * spA;
      const z2 = y * spA + z1 * cpA;
      return { u: cx + x1 * r, v: cy - y2 * r, z: z2 };
    };

    for (let m = 0; m < 6; m++) {
      const lon = (m / 6) * Math.PI;
      ctx.beginPath();
      let started = false;
      for (let s = 0; s <= 48; s++) {
        const lat = (s / 48) * Math.PI * 2;
        const p = project(Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon));
        if (p.z > -0.05) {
          if (!started) { ctx.moveTo(p.u, p.v); started = true; } else ctx.lineTo(p.u, p.v);
        } else {
          started = false;
        }
      }
      ctx.strokeStyle = m === 0 ? 'rgba(255, 79, 0, 0.42)' : 'rgba(17, 17, 16, 0.09)';
      ctx.lineWidth = (m === 0 ? 1.5 : 1) * dpr;
      ctx.stroke();
    }

    for (const latDeg of [-40, 0, 40]) {
      const lat = (latDeg * Math.PI) / 180;
      ctx.beginPath();
      let started = false;
      for (let s = 0; s <= 48; s++) {
        const lon = (s / 48) * Math.PI * 2;
        const p = project(Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon));
        if (p.z > -0.05) {
          if (!started) { ctx.moveTo(p.u, p.v); started = true; } else ctx.lineTo(p.u, p.v);
        } else {
          started = false;
        }
      }
      ctx.strokeStyle = latDeg === 0 ? 'rgba(17, 17, 16, 0.16)' : 'rgba(17, 17, 16, 0.08)';
      ctx.lineWidth = 1 * dpr;
      ctx.stroke();
    }

    const pole = project(0, 0, 1);
    if (pole.z > -0.1) {
      ctx.fillStyle = '#ff4f00';
      ctx.beginPath();
      ctx.arc(pole.u, pole.v, 5.5 * dpr, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }, [demo, displayOrbit.yaw, displayOrbit.pitch]);

  // --- KEYNOTE CLICKER (Absolute Slide Index — mathematically immune to desync!) ---
  const stepSlide = (dir: 1 | -1) => {
    const ctrl = ctrlRef.current;
    if (!ctrl) return;
    const base = standalone ? localSlide : slideIndex;
    const nextSlide = (base + dir + TOTAL_SLIDES) % TOTAL_SLIDES;
    if (standalone) setLocalSlide(nextSlide);
    ctrl.sendSync(100 + nextSlide);
    if (audio) playTactileClick('switch', dir > 0 ? 1.06 : 0.92);
  };

  // --- DIAL GESTURE + INERTIA (Turntable) ---
  const startDialInertia = () => {
    cancelAnimationFrame(inertiaRaf.current);
    let prev = performance.now();
    const tick = (now: number) => {
      const ctrl = ctrlRef.current;
      if (!ctrl || activePointer.current !== null) return;
      const dt = Math.min(32, now - prev);
      prev = now;
      const ev = ctrl.dial.stepInertia(dt, now);
      if (ev) {
        ctrl.sendTurn(ev);
        inertiaRaf.current = requestAnimationFrame(tick);
      }
    };
    inertiaRaf.current = requestAnimationFrame(tick);
  };

  const angleFromEvent = (e: React.PointerEvent) => {
    const rect = dialRef.current!.getBoundingClientRect();
    return (Math.atan2(e.clientY - (rect.top + rect.height / 2), e.clientX - (rect.left + rect.width / 2)) * 180) / Math.PI;
  };

  const onDialDown = (e: React.PointerEvent) => {
    if (activePointer.current !== null) return;
    cancelAnimationFrame(inertiaRaf.current);
    activePointer.current = e.pointerId;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    lastAngle.current = angleFromEvent(e);
    lastTime.current = performance.now();
    setDialDragging(true);
  };

  const onDialMove = (e: React.PointerEvent) => {
    if (activePointer.current !== e.pointerId || !ctrlRef.current) return;
    const now = performance.now();
    const ang = angleFromEvent(e);
    const delta = wrapAngleDelta(lastAngle.current, ang);
    const dt = Math.max(4, now - lastTime.current);
    lastAngle.current = ang;
    lastTime.current = now;
    if (Math.abs(delta) > 0.02) {
      ctrlRef.current.sendTurn(ctrlRef.current.dial.applyDelta(delta, dt, now));
    }
  };

  const onDialUp = (e: React.PointerEvent) => {
    if (activePointer.current !== e.pointerId) return;
    activePointer.current = null;
    setDialDragging(false);
    startDialInertia();
  };

  // --- LASER & 3D ORB TRACKPAD ---
  const startScrubInertia = () => {
    cancelAnimationFrame(inertiaRaf.current);
    let prev = performance.now();
    const tick = (now: number) => {
      const ctrl = ctrlRef.current;
      if (!ctrl || activePointer.current !== null) return;
      const dt = Math.min(32, now - prev);
      prev = now;
      const ev = ctrl.scrub.stepInertia(dt, now);
      if (ev) {
        ctrl.sendScrub(ev);
        if (demo === 'orbit') setLocalOrbit({ yaw: (ev.x - 0.5) * 6.2, pitch: (ev.y - 0.5) * 3.2 });
        inertiaRaf.current = requestAnimationFrame(tick);
      }
    };
    inertiaRaf.current = requestAnimationFrame(tick);
  };

  const onPadDown = (e: React.PointerEvent, targetEl: HTMLDivElement | null, directPos: boolean) => {
    if (activePointer.current !== null || !ctrlRef.current || !targetEl) return;
    cancelAnimationFrame(inertiaRaf.current);
    activePointer.current = e.pointerId;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const rect = targetEl.getBoundingClientRect();
    lastPt.current = { x: e.clientX, y: e.clientY };
    lastTime.current = performance.now();

    if (directPos) {
      const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
      ctrlRef.current.scrub.reset(nx, ny);
      ctrlRef.current.sendScrub(ctrlRef.current.scrub.applyDelta(0, 0, 16, performance.now()));
    }
  };

  const onPadMove = (e: React.PointerEvent, targetEl: HTMLDivElement | null, directPos: boolean) => {
    if (activePointer.current !== e.pointerId || !ctrlRef.current || !targetEl) return;
    const rect = targetEl.getBoundingClientRect();
    const now = performance.now();
    const dt = Math.max(4, now - lastTime.current);

    if (directPos) {
      const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
      const dx = nx - ctrlRef.current.scrub.x;
      const dy = ny - ctrlRef.current.scrub.y;
      lastTime.current = now;
      ctrlRef.current.scrub.x = nx;
      ctrlRef.current.scrub.y = ny;
      ctrlRef.current.scrub.active = true;
      ctrlRef.current.sendScrub({
        x: nx, y: ny, dx, dy, vx: dx / (dt / 1000), vy: dy / (dt / 1000), active: true, timestamp: now,
      });
    } else {
      const dx = (e.clientX - lastPt.current.x) / rect.width;
      const dy = (e.clientY - lastPt.current.y) / rect.height;
      lastPt.current = { x: e.clientX, y: e.clientY };
      lastTime.current = now;
      const ev = ctrlRef.current.scrub.applyDelta(dx, dy, dt, now);
      ctrlRef.current.sendScrub(ev);
      if (demo === 'orbit') setLocalOrbit({ yaw: (ev.x - 0.5) * 6.2, pitch: (ev.y - 0.5) * 3.2 });
    }
  };

  const onPadUp = (e: React.PointerEvent, coast: boolean) => {
    if (activePointer.current !== e.pointerId || !ctrlRef.current) return;
    activePointer.current = null;
    ctrlRef.current.sendScrub(ctrlRef.current.scrub.release(performance.now()));
    if (coast) startScrubInertia();
  };

  // --- SPATIAL CROSS-SCREEN CARD THROW GESTURE (Seamless Exit Flight + Synchronized Handoff!) ---
  const startExitLoop = () => {
    if (exitRafRef.current) return;
    let lastT = performance.now();
    const step = (now: number) => {
      const dt = Math.min(0.032, Math.max(0.004, (now - lastT) / 1000));
      lastT = now;
      const alive: ExitingPhoneCard[] = [];

      for (const c of exitingRef.current) {
        const nx = c.x + c.vx * dt;
        const ny = c.y + c.vy * dt;
        const nrot = c.rot + c.vRot * dt;

        // Fire desktop launch right as the card's leading edge crosses the left bezel of the iPhone!
        let dispatched = c.dispatched;
        if (!dispatched && (nx <= -115 || ny <= -200)) {
          dispatched = true;
          ctrlRef.current?.sendScrub({
            x: c.payload.cardIdx / THROW_DECK.length,
            y: c.payload.yNorm,
            dx: 0,
            dy: 0,
            vx: c.payload.normVx,
            vy: c.payload.normVy,
            active: true,
            timestamp: now,
          });
        }

        // Keep flying smoothly until completely past the left/top iPhone bezel
        if (nx > -440 && ny > -540 && ny < 540) {
          alive.push({ ...c, x: nx, y: ny, rot: nrot, dispatched });
        } else if (!dispatched) {
          ctrlRef.current?.sendScrub({
            x: c.payload.cardIdx / THROW_DECK.length,
            y: c.payload.yNorm,
            dx: 0,
            dy: 0,
            vx: c.payload.normVx,
            vy: c.payload.normVy,
            active: true,
            timestamp: now,
          });
        }
      }

      exitingRef.current = alive;
      setExitingCards([...alive]);
      if (alive.length > 0) {
        exitRafRef.current = requestAnimationFrame(step);
      } else {
        exitRafRef.current = 0;
      }
    };
    exitRafRef.current = requestAnimationFrame(step);
  };

  const onThrowDown = (e: React.PointerEvent) => {
    if (activePointer.current !== null) return;
    setThrowSnapping(false);
    activePointer.current = e.pointerId;
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const rect = el.getBoundingClientRect();
    const containerW = standalone ? window.innerWidth : (el.closest('.iphone-screen')?.getBoundingClientRect().width ?? 268);
    const margin = Math.max(8, (containerW - rect.width) / 2 - 12);
    throwCardMetaRef.current = { margin, cardW: Math.max(120, rect.width), peeking: false };
    const now = performance.now();
    startPt.current = { x: e.clientX, y: e.clientY };
    lastPt.current = { x: e.clientX, y: e.clientY };
    lastTime.current = now;
    throwHist.current = [{ x: e.clientX, y: e.clientY, t: now }];
  };

  const onThrowMove = (e: React.PointerEvent) => {
    if (activePointer.current !== e.pointerId) return;
    const now = performance.now();
    const dx = e.clientX - startPt.current.x;
    const dy = e.clientY - startPt.current.y;
    const rot = dx * 0.085;
    const hist = throwHist.current;
    hist.push({ x: e.clientX, y: e.clientY, t: now });
    while (hist.length > 2 && now - hist[0].t > 90) hist.shift();
    lastPt.current = { x: e.clientX, y: e.clientY };
    lastTime.current = now;
    setLocalThrow((prev) => ({ ...prev, dragX: dx, dragY: dy, rot }));

    // Live cross-screen peek! The instant the card crosses the iPhone's left edge, mirror it live on desktop!
    const meta = throwCardMetaRef.current;
    const overshoot = (-dx - meta.margin) / meta.cardW;
    if (overshoot > 0) {
      meta.peeking = true;
      const cardIdx = localThrow.topIndex % THROW_DECK.length;
      const yNorm = Math.max(0.18, Math.min(0.82, 0.5 + dy / 360));
      ctrlRef.current?.sendScrub({
        x: cardIdx / THROW_DECK.length,
        y: yNorm,
        dx: 0,
        dy: 0,
        vx: Math.min(1.8, overshoot), // vx > 0 encodes LIVE PEEK amount (real flicks use vx < -0.5)
        vy: rot,
        active: true,
        timestamp: now,
      });
    } else if (meta.peeking) {
      meta.peeking = false;
      ctrlRef.current?.sendScrub({
        x: 0, y: 0.5, dx: 0, dy: 0, vx: 0, vy: 0, active: false, timestamp: now,
      });
    }
  };

  const onThrowUp = (e: React.PointerEvent) => {
    if (activePointer.current !== e.pointerId) return;
    activePointer.current = null;
    const now = performance.now();
    const dx = e.clientX - startPt.current.x;
    const dy = e.clientY - startPt.current.y;
    const hist = throwHist.current;
    const first = hist[0] ?? { x: startPt.current.x, y: startPt.current.y, t: now - 16 };
    const last = hist[hist.length - 1] ?? { x: e.clientX, y: e.clientY, t: now };
    const dt = Math.max(0.012, (last.t - first.t) / 1000);
    const vx = (last.x - first.x) / dt;
    const vy = (last.y - first.y) / dt;
    const speed = Math.hypot(vx, vy);
    const meta = throwCardMetaRef.current;
    const wasPeeking = meta.peeking;
    meta.peeking = false;

    if (dx < -42 || dy < -54 || vx < -240 || vy < -300 || wasPeeking) {
      const cardIdx = localThrow.topIndex % THROW_DECK.length;
      const spec = THROW_DECK[cardIdx];
      const launchSpeed = Math.max(Math.abs(vx), speed * 0.82, 280);
      const tSpeed = Math.max(0, Math.min(1, (launchSpeed - 260) / 1700));
      const normVx = -(1.18 + tSpeed * 2.45);
      const normVy = Math.max(-1.6, Math.min(1.6, vy / 950));
      const yNorm = Math.max(0.18, Math.min(0.82, 0.5 + dy / 360));

      // Keep the card flying at real physical velocity seamlessly off the left iPhone bezel!
      const exitVx = Math.min(-980, vx < -300 ? vx * 1.15 : -launchSpeed * 1.15);
      const exitVy = Math.max(-1400, Math.min(1400, vy * 0.9));
      const alreadyAtBezel = wasPeeking || dx <= -115 || dy <= -200;

      if (alreadyAtBezel) {
        ctrlRef.current?.sendScrub({
          x: cardIdx / THROW_DECK.length,
          y: yNorm,
          dx: 0,
          dy: 0,
          vx: normVx,
          vy: normVy,
          active: true,
          timestamp: now,
        });
      }

      exitingRef.current = [
        ...exitingRef.current,
        {
          id: now + cardIdx,
          kind: spec.kind,
          x: dx,
          y: dy,
          rot: dx * 0.085,
          vx: exitVx,
          vy: exitVy,
          vRot: (exitVy / 900) * 32 - 22,
          dispatched: alreadyAtBezel,
          payload: { cardIdx, yNorm, normVx, normVy },
        },
      ];
      setExitingCards([...exitingRef.current]);
      startExitLoop();

      if (audio) playTactileClick('switch', 0.96 + Math.min(0.32, Math.abs(normVx) * 0.1));
      setThrowSnapping(true);
      setLocalThrow({ topIndex: (cardIdx + 1) % THROW_DECK.length, dragX: 0, dragY: 0, rot: 0 });
    } else {
      if (wasPeeking) {
        ctrlRef.current?.sendScrub({
          x: 0, y: 0.5, dx: 0, dy: 0, vx: 0, vy: 0, active: false, timestamp: now,
        });
      }
      setThrowSnapping(true);
      setLocalThrow((prev) => ({ ...prev, dragX: 0, dragY: 0, rot: 0 }));
    }
  };

  const shownDialAngle = externalDial ? externalDial.angle : dialAngle;
  const shownDialDetent = externalDial ? externalDial.detent : dialDetent;
  const shownDialDrag = externalDial ? Boolean(externalDial.dragging) : dialDragging;
  const shownScrub = externalScrub ?? scrubPos;
  const activeTickIndex = ((shownDialDetent % DETENTS) + DETENTS) % DETENTS;

  const topCard = THROW_DECK[shownThrow.topIndex % THROW_DECK.length];
  const nextCard = THROW_DECK[(shownThrow.topIndex + 1) % THROW_DECK.length];

  return (
    <div className="controller-root" data-standalone={standalone} data-phone-controller="true">
      {standalone && phoneConn !== 'connected' && (
        <div className="standalone-status">
          {phoneConn === 'connecting' ? 'Connecting to desktop…' : 'Waiting for desktop…'}
        </div>
      )}
      <div className="phone-stage">
        {demo === 'keynote' && (
          <div className="keynote-remote">
            <div className="remote-counter tabular">
              {String(((displaySlide % TOTAL_SLIDES) + TOTAL_SLIDES) % TOTAL_SLIDES + 1).padStart(2, '0')}
              <span className="remote-counter-dim"> / 0{TOTAL_SLIDES}</span>
            </div>

            <div
              ref={padRef}
              className="laser-pad"
              onPointerDown={(e) => onPadDown(e, padRef.current, true)}
              onPointerMove={(e) => onPadMove(e, padRef.current, true)}
              onPointerUp={(e) => onPadUp(e, false)}
              onPointerCancel={(e) => onPadUp(e, false)}
            >
              <div
                className="laser-pad-dot"
                data-active={shownScrub.active}
                style={{
                  left: `${(shownScrub.x * 100).toFixed(2)}%`,
                  top: `${(shownScrub.y * 100).toFixed(2)}%`,
                }}
              />
            </div>

            <div className="remote-clicks">
              <button
                type="button"
                className="clicker-btn"
                aria-label="Previous slide"
                onClick={() => stepSlide(-1)}
              >
                <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
                  <path d="M12.5 4.5L7 10l5.5 5.5" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
              <button
                type="button"
                className="clicker-btn clicker-primary"
                aria-label="Next slide"
                onClick={() => stepSlide(1)}
              >
                <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
                  <path d="M7.5 4.5L13 10l-5.5 5.5" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
            </div>
          </div>
        )}

        {demo === 'orbit' && (
          <div className="orb-stage-col">
            <div
              ref={orbRef}
              className="orb-pad"
              onPointerDown={(e) => {
                if (gyroOn) setGyroOn(false);
                onPadDown(e, orbRef.current, false);
              }}
              onPointerMove={(e) => onPadMove(e, orbRef.current, false)}
              onPointerUp={(e) => onPadUp(e, true)}
              onPointerCancel={(e) => onPadUp(e, true)}
            >
              <canvas ref={orbCanvasRef} className="orb-canvas" />
            </div>

            {standalone && (
              <div className="gyro-controls">
                <button
                  type="button"
                  className="gyro-pill"
                  data-active={gyroOn}
                  onClick={toggleGyro}
                >
                  <span className="gyro-dot" data-active={gyroOn} />
                  <span>{gyroOn ? 'Gyro on' : 'Use gyro'}</span>
                </button>
                {gyroOn && (
                  <button type="button" className="gyro-zero-btn" onClick={zeroGyro}>
                    Zero
                  </button>
                )}
              </div>
            )}
            {standalone && gyroDenied && (
              <span className="gyro-hint">Allow Motion &amp; Orientation in Safari</span>
            )}
          </div>
        )}

        {demo === 'turntable' && (
          <div
            ref={dialRef}
            className="dial-wrap"
            data-dragging={shownDialDrag}
            onPointerDown={onDialDown}
            onPointerMove={onDialMove}
            onPointerUp={onDialUp}
            onPointerCancel={onDialUp}
          >
            <svg className="dial-ticks-svg" viewBox="0 0 226 226">
              {Array.from({ length: DETENTS }, (_, i) => {
                const deg = i * (360 / DETENTS);
                const isCardinal = i % 6 === 0;
                const isActive = i === activeTickIndex;
                return (
                  <line
                    key={i}
                    x1="113"
                    y1={isCardinal ? 4 : 8}
                    x2="113"
                    y2={isCardinal ? 20 : 18}
                    stroke={isActive ? '#ff4f00' : isCardinal ? '#111110' : 'rgba(17,17,16,0.22)'}
                    strokeWidth={isActive ? 2.5 : isCardinal ? 1.75 : 1.25}
                    strokeLinecap="round"
                    transform={`rotate(${deg} 113 113)`}
                  />
                );
              })}
            </svg>

            <div className="dial-knob">
              <div
                className="dial-rotor"
                style={{ transform: `rotate(${shownDialAngle.toFixed(2)}deg)` }}
              >
                <div className="dial-dimple-ring" />
                <div className="dial-indicator" />
                <div className="dial-thumb-well" />
              </div>
              <div className="dial-center-cap" />
            </div>
          </div>
        )}

        {demo === 'throw' && (
          <div className="phone-throw-deck">
            {/* Next card peeking smoothly underneath */}
            <div
              className="phone-card phone-card-under"
              style={{
                transform: `scale(${(0.92 + Math.min(0.08, Math.abs(shownThrow.dragX) / 1400)).toFixed(3)}) translateY(${(
                  10 - Math.min(10, Math.abs(shownThrow.dragX) / 18)
                ).toFixed(1)}px)`,
              }}
            >
              <CardFace kind={nextCard.kind} compact />
            </div>

            {/* Active top draggable/flickable card */}
            <div
              key={shownThrow.topIndex}
              className="phone-card phone-card-top"
              data-idle={shownThrow.dragX === 0 && shownThrow.dragY === 0 && !externalThrow}
              onPointerDown={onThrowDown}
              onPointerMove={onThrowMove}
              onPointerUp={onThrowUp}
              onPointerCancel={onThrowUp}
              style={{
                transition: throwSnapping && !externalThrow
                  ? 'transform 280ms cubic-bezier(0.22, 1, 0.36, 1)'
                  : 'none',
                transform: `translate3d(${shownThrow.dragX.toFixed(1)}px, ${shownThrow.dragY.toFixed(1)}px, 0) rotate(${shownThrow.rot.toFixed(2)}deg)`,
              }}
            >
              <CardFace kind={topCard.kind} compact />
            </div>

            {/* Exiting cards flying smoothly off the left bezel of the iPhone into the desktop! */}
            {exitingCards.map((ec) => (
              <div
                key={ec.id}
                className="phone-card phone-card-exiting"
                style={{
                  transform: `translate3d(${ec.x.toFixed(1)}px, ${ec.y.toFixed(1)}px, 0) rotate(${ec.rot.toFixed(2)}deg)`,
                }}
              >
                <CardFace kind={ec.kind} compact />
              </div>
            ))}

            {/* Subtle left-flick directional chevron */}
            <div className="throw-hint-arrow" aria-hidden="true">
              <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
                <path d="M14 10H5m0 0l4-4m-4 4l4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </div>
          </div>
        )}
      </div>

      {standalone && onDemoChange && (
        <div className="phone-mode-bar" style={{ gridTemplateColumns: 'repeat(4, 1fr)' }}>
          {(['keynote', 'orbit', 'turntable', 'throw'] as DemoKind[]).map((d) => (
            <button
              key={d}
              type="button"
              className="phone-mode-btn"
              data-active={demo === d}
              onClick={() => handleStandaloneDemoPick(d)}
            >
              {d === 'keynote' ? 'Slides' : d === 'orbit' ? '3D' : d === 'turntable' ? 'Deck' : 'Throw'}
            </button>
          ))}
        </div>
      )}

      {pairingQrSvg && (
        <div className="pairing-overlay" data-hidden={pairingStage === 'hidden'}>
          <div className="pairing-qr-frame">
            <div dangerouslySetInnerHTML={{ __html: pairingQrSvg }} />
            <div
              className="pairing-scan-line"
              data-scanning={pairingStage === 'scanning'}
              style={{ opacity: pairingStage === 'scanning' ? 1 : 0 }}
            />
          </div>
          <div className="pairing-label">
            {pairingStage === 'locked' ? 'Paired' : 'Scan'}
          </div>
        </div>
      )}

      {demoFinger && demoFinger.visible && (
        <div
          className="demo-finger"
          data-pressed={demoFinger.pressed}
          style={{
            transform: `translate3d(${demoFinger.x.toFixed(1)}px, ${demoFinger.y.toFixed(1)}px, 0) scale(${
              demoFinger.pressed ? 0.86 : 1
            })`,
          }}
        />
      )}
    </div>
  );
};
