import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  createPocket,
  playTactileClick,
  renderQRSvg,
  type ConnectionState,
  type PocketController,
  type PocketHost,
  type PocketMode,
  type TransportKind,
} from './lib';
import { DesktopStage } from './ui/DesktopStage';
import { PairModal } from './ui/PairModal';
import { PhoneController } from './ui/PhoneController';

function getUrlParams() {
  const sp = new URLSearchParams(window.location.search);
  return {
    pocketRoom: sp.get('pocket'),
    modeParam: (sp.get('mode') as PocketMode | null) ?? 'dial',
    clean: sp.get('clean') === '1',
    slow: Math.max(1, Number(sp.get('slow')) || 1),
  };
}

export const App: React.FC = () => {
  const params = useMemo(getUrlParams, []);

  // Standalone iPhone / mobile controller route: `/?pocket=<room>`
  if (params.pocketRoom) {
    return (
      <PhoneController
        room={params.pocketRoom}
        initialMode={params.modeParam}
        standalone
        audio={false}
      />
    );
  }

  return <Playground clean={params.clean} slow={params.slow} />;
};

const Playground: React.FC<{ clean: boolean; slow: number }> = ({ clean, slow }) => {
  const [mode, setMode] = useState<PocketMode>('dial');
  const [scene] = useState<'alpine' | 'studio'>('alpine');
  const [audioOn, setAudioOn] = useState(true);
  const [pairOpen, setPairOpen] = useState(false);
  const [copiedNpm, setCopiedNpm] = useState(false);

  const [dialState, setDialState] = useState({ angle: 0, detent: 0, velocity: 0 });
  const [scrubState, setScrubState] = useState({ x: 0.5, y: 0.5 });
  const [tiltState, setTiltState] = useState({ pitch: 0, roll: 0 });
  const [connState, setConnState] = useState<ConnectionState>('waiting');
  const [transport, setTransport] = useState<TransportKind>('none');
  const [lanOrigin, setLanOrigin] = useState(() => window.location.origin);

  // Opening pairing overlay & simulated finger for launch choreography
  const [pairingStage, setPairingStage] = useState<'hidden' | 'scanning' | 'locked'>(
    clean ? 'scanning' : 'hidden'
  );
  const [demoFinger, setDemoFinger] = useState<{
    x: number;
    y: number;
    visible: boolean;
    pressed: boolean;
  } | null>(null);

  const pocketRef = useRef<PocketHost | null>(null);
  const phoneCtrlRef = useRef<PocketController | null>(null);
  const demoRafRef = useRef<number>(0);

  // Create real `web-pocket` host instance once
  const room = useMemo(() => 'studio-' + Math.random().toString(36).slice(2, 6), []);

  useEffect(() => {
    const pocket = createPocket({ room, mode: 'dial', detents: 24, haptics: true, audio: true });
    pocketRef.current = pocket;

    const u1 = pocket.on('turn', (ev) => {
      setDialState({ angle: ev.angle, detent: ev.detent, velocity: ev.velocity });
    });
    const u2 = pocket.on('scrub', (ev) => {
      setScrubState({ x: ev.x, y: ev.y });
    });
    const u3 = pocket.on('tilt', (ev) => {
      setTiltState({ pitch: ev.pitch, roll: ev.roll });
    });
    const u4 = pocket.on('mode', ({ mode: m }) => {
      setMode(m);
    });
    const u5 = pocket.on('connect', ({ state, transport: tr }) => {
      setConnState(state);
      setTransport(tr);
    });
    const u6 = pocket.on('disconnect', ({ state, transport: tr }) => {
      setConnState(state);
      setTransport(tr);
    });

    // Discover LAN IP from Vite dev middleware so QR works on real iPhones on local Wi-Fi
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
      u5();
      u6();
      pocket.destroy();
      pocketRef.current = null;
    };
  }, [room]);

  const handleModeChange = useCallback((next: PocketMode) => {
    setMode(next);
    pocketRef.current?.setMode(next);
    if (audioOn) playTactileClick('switch', 1);
  }, [audioOn]);

  const toggleAudio = () => {
    const next = !audioOn;
    setAudioOn(next);
    pocketRef.current?.setAudio(next);
    if (next) playTactileClick('detent', 1.05);
  };

  const copyInstall = () => {
    navigator.clipboard?.writeText('npm i web-pocket').catch(() => {});
    setCopiedNpm(true);
    setTimeout(() => setCopiedNpm(false), 1600);
  };

  // Real-physics 12-second launch choreography driven via Space key (drives real controller -> BroadcastChannel -> host!)
  const runDemoChoreography = useCallback(() => {
    const ctrl = phoneCtrlRef.current;
    if (!ctrl) return;
    cancelAnimationFrame(demoRafRef.current);

    // Reset state cleanly
    ctrl.dial.reset(0);
    ctrl.scrub.reset(0.5, 0.5);
    ctrl.setMode('dial');
    setMode('dial');
    setDialState({ angle: 0, detent: 0, velocity: 0 });
    setScrubState({ x: 0.5, y: 0.5 });
    setPairingStage('scanning');
    setDemoFinger({ x: 134, y: 274, visible: false, pressed: false });

    const startPerf = performance.now();
    let lastPerf = startPerf;
    let lockedDone = false;
    let hiddenDone = false;
    let flippedToScrub = false;
    let dialReleased = false;
    let scrubReleased = false;
    let prevTargetAngle = 0;
    let prevScrubTargetX = 0.5;
    let prevScrubTargetY = 0.5;
    let lastScrubNotch = 5;

    // Phone screen inner geometry: 268 x 564
    // Dial center in controller-root: x=134, y=272, radius=60
    const dialCx = 134;
    const dialCy = 272;
    const dialR = 60;

    // Scrub pad center in controller-root: x=134, y=272, width=228, height=292
    const scrubLeft = 134 - 114;
    const scrubTop = 272 - 146;

    const easeInOut = (t: number) =>
      t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

    const step = () => {
      // Always use performance.now() (wall clock) rather than rAF's timeline arg,
      // which Chrome CDP scales under Animation.setPlaybackRate!
      const now = performance.now();
      const elapsedSec = (now - startPerf) / (1000 * slow);
      const dtMs = Math.max(4, Math.min(32, (now - lastPerf) / slow));
      lastPerf = now;

      // 0.00 -> 0.85s: QR scan sweep
      // 0.85 -> 1.35s: Lock click & transition to live Dial
      if (elapsedSec >= 0.85 && !lockedDone) {
        lockedDone = true;
        setPairingStage('locked');
        playTactileClick('lock', 1);
      }
      if (elapsedSec >= 1.35 && !hiddenDone) {
        hiddenDone = true;
        setPairingStage('hidden');
      }

      // 1.45 -> 1.75s: Finger arrives cleanly at top of machined dial
      if (elapsedSec >= 1.45 && elapsedSec < 1.75) {
        const p = easeInOut((elapsedSec - 1.45) / 0.3);
        setDemoFinger({
          x: dialCx + (1 - p) * 24,
          y: dialCy - dialR + (1 - p) * 18,
          visible: true,
          pressed: false,
        });
      }

      // 1.75 -> 4.65s: Continuous accelerating clockwise sweep (+180 deg = 12 detents, +0.0 -> +1.44 EV, f/2.8 -> f/8.0)
      if (elapsedSec >= 1.75 && elapsedSec < 4.65) {
        const p = (elapsedSec - 1.75) / 2.9;
        const targetAngle = 180 * easeInOut(p);
        const delta = targetAngle - prevTargetAngle;
        prevTargetAngle = targetAngle;
        const ev = ctrl.dial.applyDelta(delta, dtMs, now);
        ctrl.sendTurn(ev);

        const rad = ((targetAngle - 90) * Math.PI) / 180;
        setDemoFinger({
          x: dialCx + Math.cos(rad) * dialR,
          y: dialCy + Math.sin(rad) * dialR,
          visible: true,
          pressed: true,
        });
      }

      // 4.65 -> 5.65s: Counter-clockwise fine micro-adjustment (-60 deg = 4 detents)
      if (elapsedSec >= 4.65 && elapsedSec < 5.65) {
        const p = easeInOut((elapsedSec - 4.65) / 1.0);
        const targetAngle = 180 - 60 * p;
        const delta = targetAngle - prevTargetAngle;
        prevTargetAngle = targetAngle;
        const ev = ctrl.dial.applyDelta(delta, dtMs, now);
        ctrl.sendTurn(ev);

        const rad = ((targetAngle - 90) * Math.PI) / 180;
        setDemoFinger({
          x: dialCx + Math.cos(rad) * dialR,
          y: dialCy + Math.sin(rad) * dialR,
          visible: true,
          pressed: true,
        });
      }

      // 5.65 -> 6.40s: Release dial (magnetic snap) then move down to tap Scrub tab
      if (elapsedSec >= 5.65 && elapsedSec < 6.4) {
        if (!dialReleased) {
          dialReleased = true;
          setDemoFinger((f) => (f ? { ...f, pressed: false } : f));
        }
        const ev = ctrl.dial.stepInertia(dtMs, now);
        if (ev) ctrl.sendTurn(ev);
        if (elapsedSec >= 5.95) {
          const p = easeInOut(Math.min(1, (elapsedSec - 5.95) / 0.42));
          const rad = ((prevTargetAngle - 90) * Math.PI) / 180;
          const sx = dialCx + Math.cos(rad) * dialR;
          const sy = dialCy + Math.sin(rad) * dialR;
          setDemoFinger({
            x: sx + (134 - sx) * p,
            y: sy + (497 - sy) * p,
            visible: true,
            pressed: p > 0.85,
          });
        }
      }

      // 6.40s: Flip cleanly to Precision Scrub mode
      if (elapsedSec >= 6.4 && !flippedToScrub) {
        flippedToScrub = true;
        ctrl.setMode('scrub');
        setMode('scrub');
        playTactileClick('switch', 1);
        prevScrubTargetX = 0.5;
        prevScrubTargetY = 0.5;
      }

      // 6.55 -> 6.95s: Move finger up onto center of Scrub trackpad
      if (elapsedSec >= 6.55 && elapsedSec < 6.95) {
        const p = easeInOut((elapsedSec - 6.55) / 0.4);
        setDemoFinger({
          x: 134,
          y: 497 + (272 - 497) * p,
          visible: true,
          pressed: false,
        });
      }

      // 6.95 -> 10.60s: Silky 2D glide sweeping Dawn <-> Golden split + optical zoom!
      if (elapsedSec >= 6.95 && elapsedSec < 10.6) {
        const p = (elapsedSec - 6.95) / 3.65;
        let tx: number;
        let ty: number;
        if (p < 0.32) {
          const u = easeInOut(p / 0.32);
          tx = 0.5 - 0.34 * u;
          ty = 0.5 - 0.16 * u;
        } else if (p < 0.76) {
          const u = easeInOut((p - 0.32) / 0.44);
          tx = 0.16 + 0.68 * u;
          ty = 0.34 + 0.24 * u;
        } else {
          const u = easeInOut((p - 0.76) / 0.24);
          tx = 0.84 - 0.2 * u;
          ty = 0.58 - 0.16 * u;
        }
        const dx = tx - prevScrubTargetX;
        const dy = ty - prevScrubTargetY;
        prevScrubTargetX = tx;
        prevScrubTargetY = ty;
        const ev = ctrl.scrub.applyDelta(dx * 1.28, dy * 1.28, dtMs, now);
        ctrl.sendScrub(ev);
        const notch = Math.round(ev.x * 10);
        if (notch !== lastScrubNotch) {
          lastScrubNotch = notch;
          playTactileClick('detent', 0.88 + ev.x * 0.22);
        }

        setDemoFinger({
          x: scrubLeft + ev.x * 228,
          y: scrubTop + ev.y * 292,
          visible: true,
          pressed: true,
        });
      }

      // 10.60 -> 12.0s: Release finger, let spring inertia glide calmly to rest
      if (elapsedSec >= 10.6) {
        if (!scrubReleased) {
          scrubReleased = true;
          ctrl.sendScrub(ctrl.scrub.release(now));
          setDemoFinger((f) => (f ? { ...f, pressed: false, visible: false } : f));
        }
        const ev = ctrl.scrub.stepInertia(dtMs, now);
        if (ev) ctrl.sendScrub(ev);
      }

      if (elapsedSec < 12.0) {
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

  const pairingUrl = `${lanOrigin}/?pocket=${encodeURIComponent(room)}&mode=${mode}`;
  const modalQrSvg = useMemo(() => renderQRSvg(pairingUrl, { size: 196, margin: 2 }), [pairingUrl]);
  const phoneQrSvg = useMemo(() => renderQRSvg(pairingUrl, { size: 136, margin: 2 }), [pairingUrl]);

  const modeIndex = mode === 'dial' ? 0 : mode === 'scrub' ? 1 : 2;

  return (
    <div className="shell" data-playground-ready="true">
      {/* Quiet, spacious Braun-inspired top bar */}
      <header className="topbar">
        <div className="brand">
          <span className="brand-name">web-pocket</span>
          <span className="brand-sub">
            Turn any iPhone into a 120fps haptic dial, trackpad, or gyro.
          </span>
        </div>

        <div className="topbar-controls">
          <div className="segmented" role="tablist" aria-label="Controller mode">
            <div
              className="segmented-thumb"
              style={{ transform: `translate3d(${modeIndex * 68}px, 0, 0)` }}
            />
            {(['dial', 'scrub', 'tilt'] as PocketMode[]).map((m) => (
              <button
                key={m}
                type="button"
                role="tab"
                aria-selected={mode === m}
                className="segmented-btn"
                data-active={mode === m}
                onClick={() => handleModeChange(m)}
              >
                {m === 'dial' ? 'Dial' : m === 'scrub' ? 'Scrub' : 'Tilt'}
              </button>
            ))}
          </div>

          <button
            type="button"
            className="icon-btn"
            onClick={toggleAudio}
            aria-label={audioOn ? 'Mute tactile audio' : 'Unmute tactile audio'}
            title={audioOn ? 'Tactile clicks on' : 'Tactile clicks muted'}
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
              <path d="M10 10h1.5v1.5H10V10zm2.5 2.5H14V14h-1.5v-1.5zm0-2.5H14v1.5h-1.5V10zM10 12.5h1.5V14H10v-1.5z" fill="currentColor" />
            </svg>
            <span>Pair iPhone</span>
          </button>
        </div>
      </header>

      {/* Main asymmetric stage */}
      <main className="workspace">
        <section className="desktop-col">
          <DesktopStage
            mode={mode}
            dialAngle={dialState.angle}
            dialDetent={dialState.detent}
            dialVelocity={dialState.velocity}
            scrubX={scrubState.x}
            scrubY={scrubState.y}
            tiltPitch={tiltState.pitch}
            tiltRoll={tiltState.roll}
            scene={scene}
          />

          <div className="code-strip">
            <code className="code-snippet">
              <span className="tok-dim">const</span> pocket <span className="tok-dim">=</span>{' '}
              createPocket<span className="tok-dim">({'{ '}</span>mode<span className="tok-dim">: </span>
              <span className="tok-str">&apos;{mode}&apos;</span>
              {mode === 'dial' && (
                <>
                  <span className="tok-dim">, </span>detents<span className="tok-dim">: </span>
                  <span className="tok-num">24</span>
                  <span className="tok-dim">, </span>haptics<span className="tok-dim">: </span>
                  <span className="tok-num">true</span>
                </>
              )}
              {mode === 'scrub' && (
                <>
                  <span className="tok-dim">, </span>inertia<span className="tok-dim">: </span>
                  <span className="tok-num">true</span>
                  <span className="tok-dim">, </span>haptics<span className="tok-dim">: </span>
                  <span className="tok-num">true</span>
                </>
              )}
              {mode === 'tilt' && (
                <>
                  <span className="tok-dim">, </span>smoothing<span className="tok-dim">: </span>
                  <span className="tok-num">0.22</span>
                </>
              )}
              <span className="tok-dim">{' })'}</span>
            </code>

            <button type="button" className="install-btn" onClick={copyInstall}>
              <span>{copiedNpm ? 'Copied' : 'npm i web-pocket'}</span>
              {copiedNpm ? (
                <svg width="12" height="12" viewBox="0 0 14 14" fill="none">
                  <path d="M2.5 7.5l3 3 6-6.5" stroke="#ff4f00" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              ) : (
                <svg width="12" height="12" viewBox="0 0 14 14" fill="none">
                  <rect x="4.5" y="4.5" width="7.5" height="7.5" rx="1.4" stroke="currentColor" strokeWidth="1.25" />
                  <path d="M9.5 4.5V3a1 1 0 00-1-1H3a1 1 0 00-1 1v5.5a1 1 0 001 1h1.5" stroke="currentColor" strokeWidth="1.25" />
                </svg>
              )}
            </button>
          </div>
        </section>

        {/* Live iPhone Companion Hardware Preview */}
        <aside className="phone-col" aria-label="Interactive iPhone controller preview">
          <div className="iphone-shell">
            <span className="iphone-btn-power" />
            <span className="iphone-btn-vol-up" />
            <span className="iphone-btn-vol-dn" />
            <div className="iphone-bezel">
              <div className="iphone-screen">
                <div className="dynamic-island" />
                <PhoneController
                  room={room}
                  initialMode="dial"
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
