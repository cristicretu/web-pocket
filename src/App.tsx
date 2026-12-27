import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  createPocket,
  playTactileClick,
  renderQRSvg,
  type ConnectionState,
  type PocketController,
  type PocketHost,
  type TransportKind,
} from './lib';
import { KeynoteDemo, TOTAL_SLIDES } from './ui/demos/KeynoteDemo';
import { OpticsDemo } from './ui/demos/OpticsDemo';
import { Orbit3DDemo } from './ui/demos/Orbit3DDemo';
import { TurntableDemo } from './ui/demos/TurntableDemo';
import { PairModal } from './ui/PairModal';
import { PhoneController, type DemoKind } from './ui/PhoneController';

const DEMOS: readonly { id: DemoKind; label: string }[] = [
  { id: 'keynote', label: 'Keynote' },
  { id: 'orbit', label: '3D' },
  { id: 'turntable', label: 'Turntable' },
  { id: 'optics', label: 'Optics' },
];

function getUrlParams() {
  const sp = new URLSearchParams(window.location.search);
  return {
    pocketRoom: sp.get('pocket'),
    capture: sp.get('capture') as 'desktop' | 'phone' | null,
    demoParam: (sp.get('demo') as DemoKind | null) ?? 'keynote',
    clean: sp.get('clean') === '1',
    slow: Math.max(1, Number(sp.get('slow')) || 1),
  };
}

interface CapturePayload {
  demo: DemoKind;
  slideIndex: number;
  laser: { x: number; y: number; active: boolean };
  laserTrail?: Array<{ x: number; y: number; alpha: number }>;
  orbit: { yaw: number; pitch: number; zoom: number };
  deck: { angle: number; velocity: number; detent: number; phase: number; dragging: boolean };
  optics: { x: number; y: number };
  pairingStage: 'hidden' | 'scanning' | 'locked';
  finger: { x: number; y: number; visible: boolean; pressed: boolean } | null;
}

declare global {
  interface Window {
    __setCaptureState?: (state: CapturePayload) => void;
    __captureReady?: boolean;
  }
}

const DEFAULT_CAPTURE: CapturePayload = {
  demo: 'keynote',
  slideIndex: 0,
  laser: { x: 0.5, y: 0.5, active: false },
  orbit: { yaw: 0.45, pitch: 0.28, zoom: 1.0 },
  deck: { angle: 0, velocity: 0, detent: 0, phase: 0, dragging: false },
  optics: { x: 0.5, y: 0.46 },
  pairingStage: 'scanning',
  finger: null,
};

const CaptureHost: React.FC<{ target: 'desktop' | 'phone' }> = ({ target }) => {
  const [st, setSt] = useState<CapturePayload>(DEFAULT_CAPTURE);
  const qrSvg = useMemo(
    () => renderQRSvg('http://192.168.1.103:5210/?pocket=studio', { size: 136, margin: 2 }),
    []
  );

  useEffect(() => {
    window.__setCaptureState = (next) => {
      setSt(next);
    };
    window.__captureReady = true;
    return () => {
      delete window.__setCaptureState;
      delete window.__captureReady;
    };
  }, []);

  if (target === 'desktop') {
    return (
      <div className="capture-desktop-root" data-capture-ready="true">
        {st.demo === 'keynote' && (
          <KeynoteDemo
            slideIndex={st.slideIndex}
            laserX={st.laser.x}
            laserY={st.laser.y}
            laserActive={st.laser.active}
            laserTrail={st.laserTrail}
            fullBleed
          />
        )}
        {st.demo === 'orbit' && (
          <Orbit3DDemo yaw={st.orbit.yaw} pitch={st.orbit.pitch} zoom={st.orbit.zoom} />
        )}
        {st.demo === 'turntable' && (
          <TurntableDemo angle={st.deck.angle} velocity={st.deck.velocity} phaseOverride={st.deck.phase} />
        )}
        {st.demo === 'optics' && <OpticsDemo x={st.optics.x} y={st.optics.y} fullBleed />}
      </div>
    );
  }

  return (
    <div className="capture-phone-root" data-capture-ready="true">
      <div className="dynamic-island" />
      <PhoneController
        room="cinema-cap"
        demo={st.demo}
        slideIndex={st.slideIndex}
        orbitAngles={st.orbit}
        externalDial={{ angle: st.deck.angle, detent: st.deck.detent, dragging: st.deck.dragging }}
        externalScrub={
          st.demo === 'keynote'
            ? st.laser
            : st.demo === 'optics'
            ? { x: st.optics.x, y: st.optics.y, active: Boolean(st.finger?.pressed) }
            : null
        }
        audio={false}
        pairingStage={st.pairingStage}
        pairingQrSvg={qrSvg}
        demoFinger={st.finger}
      />
      <div className="home-indicator" />
    </div>
  );
};

export const App: React.FC = () => {
  const params = useMemo(getUrlParams, []);
  const [standaloneDemo, setStandaloneDemo] = useState<DemoKind>(params.demoParam);

  if (params.capture === 'desktop' || params.capture === 'phone') {
    return <CaptureHost target={params.capture} />;
  }

  if (params.pocketRoom) {
    return (
      <PhoneController
        room={params.pocketRoom}
        demo={standaloneDemo}
        standalone
        audio={false}
        onDemoChange={setStandaloneDemo}
      />
    );
  }

  return <Playground clean={params.clean} slow={params.slow} />;
};

const Playground: React.FC<{ clean: boolean; slow: number }> = ({ clean, slow }) => {
  const [demo, setDemo] = useState<DemoKind>('keynote');
  const [audioOn, setAudioOn] = useState(true);
  const [pairOpen, setPairOpen] = useState(false);

  // Live desktop world states driven over real `web-pocket` BroadcastChannel / WebRTC
  const [slideIndex, setSlideIndex] = useState(0);
  const [laser, setLaser] = useState({ x: 0.5, y: 0.5, active: false });
  const [orbit, setOrbit] = useState({ yaw: 0.45, pitch: 0.28, zoom: 1.0 });
  const [deck, setDeck] = useState({ angle: 0, velocity: 0 });
  const [optics, setOptics] = useState({ x: 0.5, y: 0.46 });

  const [connState, setConnState] = useState<ConnectionState>('waiting');
  const [transport, setTransport] = useState<TransportKind>('none');
  const [lanOrigin, setLanOrigin] = useState(() => window.location.origin);

  const [pairingStage, setPairingStage] = useState<'hidden' | 'scanning' | 'locked'>(
    clean ? 'scanning' : 'hidden'
  );
  const [demoFinger, setDemoFinger] = useState<{
    x: number;
    y: number;
    visible: boolean;
    pressed: boolean;
  } | null>(null);

  const demoRef = useRef<DemoKind>(demo);
  demoRef.current = demo;
  const pocketRef = useRef<PocketHost | null>(null);
  const phoneCtrlRef = useRef<PocketController | null>(null);
  const demoRafRef = useRef<number>(0);
  const lastDetentRef = useRef<number>(0);

  const room = useMemo(() => 'wp-' + Math.random().toString(36).slice(2, 6), []);

  useEffect(() => {
    const pocket = createPocket({ room, mode: 'dial', detents: 24, haptics: true, audio: true });
    pocketRef.current = pocket;

    const u1 = pocket.on('turn', (ev) => {
      const cur = demoRef.current;
      if (cur === 'keynote') {
        if (ev.crossed) {
          const step = ev.detent > lastDetentRef.current ? 1 : -1;
          lastDetentRef.current = ev.detent;
          setSlideIndex((s) => (s + step + TOTAL_SLIDES) % TOTAL_SLIDES);
        }
      } else if (cur === 'turntable') {
        lastDetentRef.current = ev.detent;
        setDeck({ angle: ev.angle, velocity: ev.velocity });
      }
    });

    const u2 = pocket.on('scrub', (ev) => {
      const cur = demoRef.current;
      if (cur === 'keynote') {
        setLaser({ x: ev.x, y: ev.y, active: ev.active });
      } else if (cur === 'orbit') {
        setOrbit({
          yaw: 0.45 + (ev.x - 0.5) * 6.4,
          pitch: 0.28 + (ev.y - 0.5) * 3.1,
          zoom: 1.0,
        });
      } else if (cur === 'optics') {
        setOptics({ x: ev.x, y: ev.y });
      }
    });

    const u3 = pocket.on('connect', ({ state, transport: tr }) => {
      setConnState(state);
      setTransport(tr);
    });
    const u4 = pocket.on('disconnect', ({ state, transport: tr }) => {
      setConnState(state);
      setTransport(tr);
    });

    fetch('/__pocket/info')
      .then((r) => (r.ok ? r.json() : null))
      .then((info: { lanIp?: string; port?: number } | null) => {
        if (info?.lanIp && info.lanIp !== '127.0.0.1') {
          setLanOrigin(`http://${info.lanIp}:${info.port ?? 5210}`);
        }
      })
      .catch(() => {});

    return () => {
      cancelAnimationFrame(demoRafRef.current);
      u1();
      u2();
      u3();
      u4();
      pocket.destroy();
      pocketRef.current = null;
    };
  }, [room]);

  const switchDemo = useCallback(
    (next: DemoKind) => {
      setDemo(next);
      demoRef.current = next;
      if (next === 'turntable') {
        phoneCtrlRef.current?.dial.reset(0);
        setDeck({ angle: 0, velocity: 0 });
      }
      if (audioOn) playTactileClick('switch', 1);
    },
    [audioOn]
  );

  const toggleAudio = () => {
    const next = !audioOn;
    setAudioOn(next);
    pocketRef.current?.setAudio(next);
    if (next) playTactileClick('detent', 1.05);
  };

  // High-impact 14s 4-world viral launch choreography (Space key or record.mjs)
  const runDemoChoreography = useCallback(() => {
    const ctrl = phoneCtrlRef.current;
    if (!ctrl) return;
    cancelAnimationFrame(demoRafRef.current);

    // Reset all 4 worlds cleanly
    ctrl.dial.reset(0);
    ctrl.scrub.reset(0.5, 0.5);
    lastDetentRef.current = 0;
    demoRef.current = 'keynote';
    setDemo('keynote');
    setSlideIndex(0);
    setLaser({ x: 0.5, y: 0.5, active: false });
    setOrbit({ yaw: 0.45, pitch: 0.28, zoom: 1.0 });
    setDeck({ angle: 0, velocity: 0 });
    setOptics({ x: 0.5, y: 0.46 });
    setPairingStage('scanning');
    setDemoFinger({ x: 134, y: 270, visible: false, pressed: false });

    const startPerf = performance.now();
    let lastPerf = startPerf;

    let lockedDone = false;
    let hiddenDone = false;
    let slide2Clicked = false;
    let slide3Clicked = false;
    let enteredOrbit = false;
    let orbitReleased = false;
    let enteredTurntable = false;
    let deckReleased = false;
    let enteredOptics = false;
    let opticsReleased = false;

    let prevOrbitX = 0.5;
    let prevOrbitY = 0.5;
    let prevDeckAngle = 0;
    let prevOpticsX = 0.5;
    let prevOpticsY = 0.46;
    let lastOpticsNotch = 5;

    // Phone screen inner geometry: 268 x 564
    // Keynote laser pad: x=22..246 (w=224), y=126..414 (h=288)
    // Keynote Next button center: x=191, y=476
    // Dial / 3D orb center: x=134, y=282, dialR=62
    // Optics scrub pad: x=20..248 (w=228), y=96..468 (h=372)
    const easeInOut = (t: number) =>
      t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

    const step = () => {
      const now = performance.now();
      const t = (now - startPerf) / (1000 * slow);
      const dtMs = Math.max(4, Math.min(32, (now - lastPerf) / slow));
      lastPerf = now;

      // === 0.00 -> 0.95s: Lightning QR lock-in ===
      if (t >= 0.55 && !lockedDone) {
        lockedDone = true;
        setPairingStage('locked');
        playTactileClick('lock', 1);
      }
      if (t >= 0.92 && !hiddenDone) {
        hiddenDone = true;
        setPairingStage('hidden');
      }

      // === 1.00 -> 4.30s: DEMO 1 — Keynote + Glowing Laser Pointer ===
      if (t >= 1.0 && t < 2.2) {
        // Laser draws a smooth sweep underlining "web-pocket" on Slide 1
        const p = (t - 1.0) / 1.2;
        const u = easeInOut(p);
        const lx = 0.24 + 0.52 * u;
        const ly = 0.5 + Math.sin(u * Math.PI * 1.5) * 0.045;
        ctrl.sendScrub({ x: lx, y: ly, dx: 0, dy: 0, vx: 0, vy: 0, active: true, timestamp: now });
        setDemoFinger({
          x: 22 + lx * 224,
          y: 126 + ly * 288,
          visible: true,
          pressed: true,
        });
      } else if (t >= 2.2 && t < 2.52) {
        // Lift laser, move to Next (>) clicker button
        if (t < 2.28) ctrl.sendScrub({ x: 0.76, y: 0.48, dx: 0, dy: 0, vx: 0, vy: 0, active: false, timestamp: now });
        const p = easeInOut((t - 2.2) / 0.32);
        setDemoFinger({
          x: 192 + (191 - 192) * p,
          y: 264 + (476 - 264) * p,
          visible: true,
          pressed: p > 0.75,
        });
      }

      // Tap Next -> Slide 2 (4.9 KB · 120 Hz · 0 apps)
      if (t >= 2.52 && !slide2Clicked) {
        slide2Clicked = true;
        ctrl.sendTurn(ctrl.dial.applyDelta(15, 16, now));
      }

      if (t >= 2.68 && t < 3.55) {
        // Laser glides up & circles "120 Hz" cleanly in center of Slide 2
        const p = (t - 2.68) / 0.87;
        const ang = p * Math.PI * 2 - Math.PI * 0.5;
        const lx = 0.5 + Math.cos(ang) * 0.16;
        const ly = 0.47 + Math.sin(ang) * 0.14;
        ctrl.sendScrub({ x: lx, y: ly, dx: 0, dy: 0, vx: 0, vy: 0, active: true, timestamp: now });
        setDemoFinger({
          x: 22 + lx * 224,
          y: 126 + ly * 288,
          visible: true,
          pressed: true,
        });
      } else if (t >= 3.55 && t < 3.85) {
        if (t < 3.62) ctrl.sendScrub({ x: 0.5, y: 0.33, dx: 0, dy: 0, vx: 0, vy: 0, active: false, timestamp: now });
        const p = easeInOut((t - 3.55) / 0.3);
        setDemoFinger({
          x: 134 + (191 - 134) * p,
          y: 221 + (476 - 221) * p,
          visible: true,
          pressed: p > 0.75,
        });
      }

      // Tap Next -> Slide 3 (Full-bleed architectural studio photo)
      if (t >= 3.85 && !slide3Clicked) {
        slide3Clicked = true;
        ctrl.sendTurn(ctrl.dial.applyDelta(15, 16, now));
      }

      // === 4.35 -> 7.75s: DEMO 2 — Real-Time 3D Machined Torus Knot Orbit ===
      if (t >= 4.35 && !enteredOrbit) {
        enteredOrbit = true;
        demoRef.current = 'orbit';
        setDemo('orbit');
        ctrl.scrub.reset(0.5, 0.5);
        prevOrbitX = 0.5;
        prevOrbitY = 0.5;
        playTactileClick('switch', 1.02);
      }

      if (t >= 4.55 && t < 7.15) {
        // Silky figure-8 3D orbit drag across ceramic trackball sphere!
        const p = (t - 4.55) / 2.6;
        const tx = 0.5 + Math.sin(p * Math.PI * 1.55) * 0.36;
        const ty = 0.5 + Math.sin(p * Math.PI * 2.1) * 0.24;
        const dx = tx - prevOrbitX;
        const dy = ty - prevOrbitY;
        prevOrbitX = tx;
        prevOrbitY = ty;
        const ev = ctrl.scrub.applyDelta(dx * 1.35, dy * 1.35, dtMs, now);
        ctrl.sendScrub(ev);
        setDemoFinger({
          x: 134 + (ev.x - 0.5) * 168,
          y: 282 + (ev.y - 0.5) * 168,
          visible: true,
          pressed: true,
        });
      } else if (t >= 7.15 && t < 7.75) {
        if (!orbitReleased) {
          orbitReleased = true;
          ctrl.sendScrub(ctrl.scrub.release(now));
          setDemoFinger((f) => (f ? { ...f, pressed: false } : f));
        }
        const ev = ctrl.scrub.stepInertia(dtMs, now);
        if (ev) ctrl.sendScrub(ev);
      }

      // === 7.75 -> 11.15s: DEMO 3 — Braun Turntable + Live Oscilloscope ===
      if (t >= 7.75 && !enteredTurntable) {
        enteredTurntable = true;
        demoRef.current = 'turntable';
        setDemo('turntable');
        ctrl.dial.reset(0);
        prevDeckAngle = 0;
        playTactileClick('switch', 1.05);
      }

      if (t >= 8.0 && t < 10.65) {
        // Accelerating clockwise spin (+225 deg) then quick scratch-back (-60 deg)
        const p = (t - 8.0) / 2.65;
        let targetAngle: number;
        if (p < 0.72) {
          targetAngle = 225 * easeInOut(p / 0.72);
        } else {
          targetAngle = 225 - 60 * easeInOut((p - 0.72) / 0.28);
        }
        const delta = targetAngle - prevDeckAngle;
        prevDeckAngle = targetAngle;
        const ev = ctrl.dial.applyDelta(delta, dtMs, now);
        ctrl.sendTurn(ev);

        const rad = ((targetAngle - 90) * Math.PI) / 180;
        setDemoFinger({
          x: 134 + Math.cos(rad) * 62,
          y: 282 + Math.sin(rad) * 62,
          visible: true,
          pressed: true,
        });
      } else if (t >= 10.65 && t < 11.15) {
        if (!deckReleased) {
          deckReleased = true;
          setDemoFinger((f) => (f ? { ...f, pressed: false } : f));
        }
        const ev = ctrl.dial.stepInertia(dtMs, now);
        if (ev) ctrl.sendTurn(ev);
      }

      // === 11.15 -> 14.20s: DEMO 4 — Optical Glass Loupe + Split Grade ===
      if (t >= 11.15 && !enteredOptics) {
        enteredOptics = true;
        demoRef.current = 'optics';
        setDemo('optics');
        ctrl.scrub.reset(0.5, 0.46);
        prevOpticsX = 0.5;
        prevOpticsY = 0.46;
        lastOpticsNotch = 5;
        playTactileClick('switch', 1.0);
      }

      if (t >= 11.4 && t < 13.65) {
        const p = (t - 11.4) / 2.25;
        let tx: number;
        let ty: number;
        if (p < 0.44) {
          const u = easeInOut(p / 0.44);
          tx = 0.5 - 0.28 * u; // glide over the dramatic alpine peak on left!
          ty = 0.46 - 0.08 * u;
        } else {
          const u = easeInOut((p - 0.44) / 0.56);
          tx = 0.22 + 0.46 * u; // sweep across sunlit horizon ridge to 68%
          ty = 0.38 + 0.1 * u;
        }
        const dx = tx - prevOpticsX;
        const dy = ty - prevOpticsY;
        prevOpticsX = tx;
        prevOpticsY = ty;
        const ev = ctrl.scrub.applyDelta(dx * 1.24, dy * 1.24, dtMs, now);
        ctrl.sendScrub(ev);
        const notch = Math.round(ev.x * 10);
        if (notch !== lastOpticsNotch) {
          lastOpticsNotch = notch;
          playTactileClick('detent', 0.9 + ev.x * 0.2);
        }
        setDemoFinger({
          x: 20 + ev.x * 228,
          y: 96 + ev.y * 372,
          visible: true,
          pressed: true,
        });
      } else if (t >= 13.65) {
        if (!opticsReleased) {
          opticsReleased = true;
          ctrl.sendScrub(ctrl.scrub.release(now));
          setDemoFinger((f) => (f ? { ...f, pressed: false, visible: false } : f));
        }
        const ev = ctrl.scrub.stepInertia(dtMs, now);
        if (ev) ctrl.sendScrub(ev);
      }

      if (t < 14.35) {
        demoRafRef.current = requestAnimationFrame(step);
      }
    };

    demoRafRef.current = requestAnimationFrame(step);
  }, [slow]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !pairOpen && document.activeElement?.tagName !== 'BUTTON') {
        e.preventDefault();
        runDemoChoreography();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pairOpen, runDemoChoreography]);

  const pairingUrl = `${lanOrigin}/?pocket=${encodeURIComponent(room)}&demo=${demo}`;
  const modalQrSvg = useMemo(() => renderQRSvg(pairingUrl, { size: 196, margin: 2 }), [pairingUrl]);
  const phoneQrSvg = useMemo(() => renderQRSvg(pairingUrl, { size: 136, margin: 2 }), [pairingUrl]);
  const demoIndex = DEMOS.findIndex((d) => d.id === demo);

  return (
    <div className="shell" data-playground-ready="true">
      {/* Ultra-minimal gallery topbar — zero subtitles, zero clutter */}
      <header className="topbar">
        <span className="brand-name">web-pocket</span>

        <div className="segmented segmented-4" role="tablist" aria-label="Demos">
          <div
            className="segmented-thumb segmented-thumb-4"
            style={{ transform: `translate3d(${demoIndex * 82}px, 0, 0)` }}
          />
          {DEMOS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={demo === item.id}
              className="segmented-btn"
              data-active={demo === item.id}
              onClick={() => switchDemo(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="topbar-controls">
          <button
            type="button"
            className="icon-btn"
            onClick={toggleAudio}
            aria-label={audioOn ? 'Mute audio' : 'Unmute audio'}
          >
            {audioOn ? (
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                <path
                  d="M2.5 6.2h2.6L8.5 3.3v9.4L5.1 9.8H2.5a.7.7 0 01-.7-.7V6.9a.7.7 0 01.7-.7z"
                  stroke="currentColor"
                  strokeWidth="1.35"
                  strokeLinejoin="round"
                />
                <path
                  d="M11 5.6a3.5 3.5 0 010 4.8M12.9 3.9a5.9 5.9 0 010 8.2"
                  stroke="currentColor"
                  strokeWidth="1.35"
                  strokeLinecap="round"
                />
              </svg>
            ) : (
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                <path
                  d="M2.5 6.2h2.6L8.5 3.3v9.4L5.1 9.8H2.5a.7.7 0 01-.7-.7V6.9a.7.7 0 01.7-.7z"
                  stroke="currentColor"
                  strokeWidth="1.35"
                  strokeLinejoin="round"
                />
                <path
                  d="M11.2 6l3.3 4m0-4l-3.3 4"
                  stroke="currentColor"
                  strokeWidth="1.35"
                  strokeLinecap="round"
                />
              </svg>
            )}
          </button>

          <button type="button" className="pair-btn" onClick={() => setPairOpen(true)}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
              <rect x="2" y="2" width="4.5" height="4.5" rx="0.8" stroke="currentColor" strokeWidth="1.4" />
              <rect x="9.5" y="2" width="4.5" height="4.5" rx="0.8" stroke="currentColor" strokeWidth="1.4" />
              <rect x="2" y="9.5" width="4.5" height="4.5" rx="0.8" stroke="currentColor" strokeWidth="1.4" />
              <path
                d="M10 10h1.5v1.5H10V10zm2.5 2.5H14V14h-1.5v-1.5zm0-2.5H14v1.5h-1.5V10zM10 12.5h1.5V14H10v-1.5z"
                fill="currentColor"
              />
            </svg>
            <span>Pair</span>
          </button>
        </div>
      </header>

      {/* Pure spacious asymmetric gallery stage */}
      <main className="workspace">
        <section className="desktop-col">
          {demo === 'keynote' && (
            <KeynoteDemo
              slideIndex={slideIndex}
              laserX={laser.x}
              laserY={laser.y}
              laserActive={laser.active}
            />
          )}
          {demo === 'orbit' && (
            <Orbit3DDemo yaw={orbit.yaw} pitch={orbit.pitch} zoom={orbit.zoom} />
          )}
          {demo === 'turntable' && (
            <TurntableDemo angle={deck.angle} velocity={deck.velocity} />
          )}
          {demo === 'optics' && <OpticsDemo x={optics.x} y={optics.y} />}
        </section>

        <aside className="phone-col" aria-label="iPhone controller">
          <div className="iphone-shell">
            <span className="iphone-btn-power" />
            <span className="iphone-btn-vol-up" />
            <span className="iphone-btn-vol-dn" />
            <div className="iphone-bezel">
              <div className="iphone-screen">
                <div className="dynamic-island" />
                <PhoneController
                  room={room}
                  demo={demo}
                  slideIndex={slideIndex}
                  orbitAngles={orbit}
                  audio={false}
                  pairingStage={pairingStage}
                  pairingQrSvg={phoneQrSvg}
                  onControllerReady={(ctrl) => {
                    phoneCtrlRef.current = ctrl;
                  }}
                  demoFinger={demoFinger}
                />
                <div className="home-indicator" />
              </div>
            </div>
          </div>
        </aside>
      </main>

      <PairModal
        open={pairOpen}
        url={pairingUrl}
        qrSvg={modalQrSvg}
        connState={connState}
        transport={transport}
        onClose={() => setPairOpen(false)}
      />
    </div>
  );
};
