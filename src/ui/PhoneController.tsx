import React, { useEffect, useRef, useState } from 'react';
import {
  createPocketController,
  wrapAngleDelta,
  type PocketController,
  type PocketMode,
} from '../lib';

export interface PhoneControllerProps {
  room: string;
  initialMode?: PocketMode;
  standalone?: boolean;
  audio?: boolean;
  pairingStage?: 'hidden' | 'scanning' | 'locked';
  pairingQrSvg?: string;
  onControllerReady?: (ctrl: PocketController) => void;
  demoFinger?: { x: number; y: number; visible: boolean; pressed: boolean } | null;
}

const DETENTS = 24;

export const PhoneController: React.FC<PhoneControllerProps> = ({
  room,
  initialMode = 'dial',
  standalone = false,
  audio = false,
  pairingStage = 'hidden',
  pairingQrSvg,
  onControllerReady,
  demoFinger,
}) => {
  const [mode, setMode] = useState<PocketMode>(initialMode);
  const [dialAngle, setDialAngle] = useState(0);
  const [dialDetent, setDialDetent] = useState(0);
  const [dialDragging, setDialDragging] = useState(false);

  const [scrubPos, setScrubPos] = useState({ x: 0.5, y: 0.5 });
  const [tiltPos, setTiltPos] = useState({ pitch: 0, roll: 0 });
  const [gyroReady, setGyroReady] = useState(false);

  const ctrlRef = useRef<PocketController | null>(null);
  const dialRef = useRef<HTMLDivElement | null>(null);
  const scrubRef = useRef<HTMLDivElement | null>(null);
  const tiltRef = useRef<HTMLDivElement | null>(null);

  const activePointer = useRef<number | null>(null);
  const lastAngle = useRef(0);
  const lastTime = useRef(0);
  const lastPt = useRef({ x: 0, y: 0 });
  const inertiaRaf = useRef<number>(0);

  useEffect(() => {
    const ctrl = createPocketController({
      room,
      mode: initialMode,
      detents: DETENTS,
      haptics: true,
      audio,
      localOnly: !standalone,
    });
    ctrlRef.current = ctrl;
    onControllerReady?.(ctrl);

    const offMode = ctrl.onMode((m) => {
      setMode(m);
    });

    // Keep local phone UI synchronized even when driven programmatically (e.g. demo choreography)
    const origSendTurn = ctrl.sendTurn.bind(ctrl);
    ctrl.sendTurn = (ev) => {
      origSendTurn(ev);
      setDialAngle(ev.angle);
      setDialDetent(ev.detent);
    };
    const origSendScrub = ctrl.sendScrub.bind(ctrl);
    ctrl.sendScrub = (ev) => {
      origSendScrub(ev);
      setScrubPos({ x: ev.x, y: ev.y });
    };
    const origSendTilt = ctrl.sendTilt.bind(ctrl);
    ctrl.sendTilt = (ev) => {
      origSendTilt(ev);
      setTiltPos({ pitch: ev.pitch, roll: ev.roll });
    };

    return () => {
      cancelAnimationFrame(inertiaRaf.current);
      offMode();
      ctrl.destroy();
      ctrlRef.current = null;
    };
  }, [room]);

  // Real DeviceOrientationEvent gyroscope on mobile devices
  useEffect(() => {
    if (mode !== 'tilt' || !standalone) return;
    let calibrated = false;
    const onOrient = (e: DeviceOrientationEvent) => {
      const ctrl = ctrlRef.current;
      if (!ctrl || e.beta == null || e.gamma == null) return;
      if (!calibrated) {
        ctrl.tilt.calibrate(e.beta, e.gamma);
        calibrated = true;
      }
      const ev = ctrl.tilt.updateOrientation(e.beta, e.gamma, e.alpha ?? 0, performance.now());
      ctrl.sendTilt(ev);
      setGyroReady(true);
    };
    window.addEventListener('deviceorientation', onOrient);
    return () => window.removeEventListener('deviceorientation', onOrient);
  }, [mode, standalone]);

  const requestIosGyro = async () => {
    const devOri = DeviceOrientationEvent as unknown as {
      requestPermission?: () => Promise<'granted' | 'denied'>;
    };
    if (typeof devOri?.requestPermission === 'function') {
      try {
        const res = await devOri.requestPermission();
        if (res === 'granted') setGyroReady(true);
      } catch {}
    } else {
      setGyroReady(true);
    }
  };

  const switchMode = (next: PocketMode) => {
    cancelAnimationFrame(inertiaRaf.current);
    setMode(next);
    ctrlRef.current?.setMode(next);
  };

  // --- DIAL GESTURE + INERTIA ---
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
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    return (Math.atan2(e.clientY - cy, e.clientX - cx) * 180) / Math.PI;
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
      const ev = ctrlRef.current.dial.applyDelta(delta, dt, now);
      ctrlRef.current.sendTurn(ev);
    }
  };

  const onDialUp = (e: React.PointerEvent) => {
    if (activePointer.current !== e.pointerId) return;
    activePointer.current = null;
    setDialDragging(false);
    startDialInertia();
  };

  // --- SCRUB GESTURE + INERTIA ---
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
        inertiaRaf.current = requestAnimationFrame(tick);
      }
    };
    inertiaRaf.current = requestAnimationFrame(tick);
  };

  const onScrubDown = (e: React.PointerEvent) => {
    if (activePointer.current !== null) return;
    cancelAnimationFrame(inertiaRaf.current);
    activePointer.current = e.pointerId;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    lastPt.current = { x: e.clientX, y: e.clientY };
    lastTime.current = performance.now();
  };

  const onScrubMove = (e: React.PointerEvent) => {
    if (activePointer.current !== e.pointerId || !ctrlRef.current || !scrubRef.current) return;
    const rect = scrubRef.current.getBoundingClientRect();
    const now = performance.now();
    const dx = (e.clientX - lastPt.current.x) / rect.width;
    const dy = (e.clientY - lastPt.current.y) / rect.height;
    const dt = Math.max(4, now - lastTime.current);
    lastPt.current = { x: e.clientX, y: e.clientY };
    lastTime.current = now;
    const ev = ctrlRef.current.scrub.applyDelta(dx, dy, dt, now);
    ctrlRef.current.sendScrub(ev);
  };

  const onScrubUp = (e: React.PointerEvent) => {
    if (activePointer.current !== e.pointerId || !ctrlRef.current) return;
    activePointer.current = null;
    ctrlRef.current.sendScrub(ctrlRef.current.scrub.release(performance.now()));
    startScrubInertia();
  };

  // --- TILT POINTER SIMULATION (desktop / fallback) ---
  const updateTiltFromPointer = (e: React.PointerEvent, active: boolean) => {
    if (!tiltRef.current || !ctrlRef.current) return;
    const rect = tiltRef.current.getBoundingClientRect();
    const rx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    const ry = ((e.clientY - rect.top) / rect.height) * 2 - 1;
    const ev = ctrlRef.current.tilt.updateNormalized(ry, rx, 0, active, performance.now());
    ctrlRef.current.sendTilt(ev);
  };

  const onTiltDown = (e: React.PointerEvent) => {
    if (activePointer.current !== null) return;
    activePointer.current = e.pointerId;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    updateTiltFromPointer(e, true);
  };

  const onTiltMove = (e: React.PointerEvent) => {
    if (activePointer.current !== e.pointerId) return;
    updateTiltFromPointer(e, true);
  };

  const onTiltUp = (e: React.PointerEvent) => {
    if (activePointer.current !== e.pointerId || !ctrlRef.current) return;
    activePointer.current = null;
    // Gently return to level
    let frames = 0;
    const settle = () => {
      if (!ctrlRef.current || activePointer.current !== null || frames++ > 36) return;
      const ev = ctrlRef.current.tilt.updateNormalized(0, 0, 0, false, performance.now());
      ctrlRef.current.sendTilt(ev);
      if (Math.hypot(ev.pitch, ev.roll) > 0.005) {
        inertiaRaf.current = requestAnimationFrame(settle);
      }
    };
    inertiaRaf.current = requestAnimationFrame(settle);
  };

  const activeTickIndex = ((dialDetent % DETENTS) + DETENTS) % DETENTS;
  const evReadout = Math.max(-1.5, Math.min(1.5, (dialAngle / 15) * 0.12));

  return (
    <div className="controller-root" data-standalone={standalone} data-phone-controller="true">
      {/* Top compact header */}
      <div className="phone-header">
        <span className="phone-title">web-pocket</span>
        <span className="phone-mode-tag tabular">
          {mode === 'dial' ? '24 detents' : mode === 'scrub' ? '2D scrub' : 'Gyro'}
        </span>
      </div>

      {/* Main tactile surface */}
      <div className="phone-stage">
        {mode === 'dial' && (
          <div
            ref={dialRef}
            className="dial-wrap"
            data-dragging={dialDragging}
            onPointerDown={onDialDown}
            onPointerMove={onDialMove}
            onPointerUp={onDialUp}
            onPointerCancel={onDialUp}
          >
            <svg className="dial-ticks-svg" viewBox="0 0 224 224">
              {Array.from({ length: DETENTS }, (_, i) => {
                const deg = i * (360 / DETENTS);
                const isCardinal = i % 6 === 0;
                const isActive = i === activeTickIndex;
                return (
                  <line
                    key={i}
                    x1="112"
                    y1={isCardinal ? 4 : 8}
                    x2="112"
                    y2={isCardinal ? 20 : 18}
                    stroke={isActive ? '#ff4f00' : isCardinal ? '#111110' : 'rgba(17,17,16,0.22)'}
                    strokeWidth={isActive ? 2.5 : isCardinal ? 1.75 : 1.25}
                    strokeLinecap="round"
                    transform={`rotate(${deg} 112 112)`}
                  />
                );
              })}
            </svg>

            <div className="dial-knob">
              <div
                className="dial-rotor"
                style={{ transform: `rotate(${dialAngle.toFixed(2)}deg)` }}
              >
                <div className="dial-dimple-ring" />
                <div className="dial-indicator" />
                <div className="dial-thumb-well" />
              </div>
              <div className="dial-center-readout">
                <span className="dial-readout-val tabular">
                  {evReadout >= 0 ? `+${evReadout.toFixed(1)}` : evReadout.toFixed(1)}
                </span>
                <span className="dial-readout-unit">EV</span>
              </div>
            </div>
          </div>
        )}

        {mode === 'scrub' && (
          <div
            ref={scrubRef}
            className="scrub-pad"
            onPointerDown={onScrubDown}
            onPointerMove={onScrubMove}
            onPointerUp={onScrubUp}
            onPointerCancel={onScrubUp}
          >
            <div
              className="scrub-cross-x"
              style={{ transform: `translate3d(0, ${(scrubPos.y * 292).toFixed(1)}px, 0)` }}
            />
            <div
              className="scrub-cross-y"
              style={{ transform: `translate3d(${(scrubPos.x * 228).toFixed(1)}px, 0, 0)` }}
            />
            <div
              className="scrub-puck"
              style={{
                transform: `translate3d(${(scrubPos.x * 228).toFixed(1)}px, ${(scrubPos.y * 292).toFixed(1)}px, 0)`,
              }}
            />
            <div className="scrub-coords tabular">
              <span>{Math.round(4200 + scrubPos.x * 2600)}K</span>
              <span>{(1 + (1 - scrubPos.y) * 0.26).toFixed(2)}×</span>
            </div>
          </div>
        )}

        {mode === 'tilt' && (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14 }}>
            <div
              ref={tiltRef}
              className="tilt-pad"
              onPointerDown={onTiltDown}
              onPointerMove={onTiltMove}
              onPointerUp={onTiltUp}
              onPointerCancel={onTiltUp}
            >
              <div className="tilt-axis-h" />
              <div className="tilt-axis-v" />
              <div className="tilt-ring-mid" />
              <div className="tilt-ring-inner" />
              <div
                className="tilt-bubble"
                style={{
                  transform: `translate3d(${(tiltPos.roll * 78).toFixed(1)}px, ${(tiltPos.pitch * 78).toFixed(1)}px, 0)`,
                }}
              />
            </div>
            {standalone && !gyroReady && (
              <button type="button" className="install-btn" onClick={requestIosGyro}>
                Enable gyroscope
              </button>
            )}
          </div>
        )}
      </div>

      {/* Bottom mode switcher */}
      <div className="phone-footer">
        <div className="phone-mode-bar">
          {(['dial', 'scrub', 'tilt'] as PocketMode[]).map((m) => (
            <button
              key={m}
              type="button"
              className="phone-mode-btn"
              data-active={mode === m}
              onClick={() => switchMode(m)}
            >
              {m === 'dial' ? 'Dial' : m === 'scrub' ? 'Scrub' : 'Tilt'}
            </button>
          ))}
        </div>
        <div className="phone-caption">
          {mode === 'dial'
            ? 'Drag around the ring'
            : mode === 'scrub'
            ? 'Slide to scrub & zoom'
            : standalone
            ? 'Tilt phone or drag surface'
            : 'Drag to simulate tilt'}
        </div>
      </div>

      {/* Pairing handshake overlay (for opening demo transition) */}
      {pairingQrSvg && (
        <div className="pairing-overlay" data-hidden={pairingStage === 'hidden'}>
          <div className="pairing-qr-frame">
            <div dangerouslySetInnerHTML={{ __html: pairingQrSvg }} />
            <div
              className="pairing-scan-line"
              data-scanning={pairingStage === 'scanning'}
              style={{
                opacity: pairingStage === 'scanning' ? 1 : 0,
              }}
            />
          </div>
          <div className="pairing-label">
            {pairingStage === 'locked' ? 'Paired' : 'Scan to connect'}
          </div>
          <div className="pairing-sub">
            {pairingStage === 'locked' ? '120Hz haptic dial ready' : 'WebRTC P2P · No app'}
          </div>
        </div>
      )}

      {/* Simulated finger indicator during choreographed launch capture */}
      {demoFinger && demoFinger.visible && (
        <div
          className="demo-finger"
          data-pressed={demoFinger.pressed}
          style={{
            transform: `translate3d(${demoFinger.x.toFixed(1)}px, ${demoFinger.y.toFixed(1)}px, 0) scale(${
              demoFinger.pressed ? 0.88 : 1
            })`,
          }}
        />
      )}
    </div>
  );
};
