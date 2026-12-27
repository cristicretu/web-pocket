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
import { Orbit3DDemo } from './ui/demos/Orbit3DDemo';
import { THROW_DECK, ThrowDemo, type ThrownCard } from './ui/demos/ThrowDemo';
import { TurntableDemo } from './ui/demos/TurntableDemo';
import { PocketMark } from './ui/PocketMark';
import { PairModal } from './ui/PairModal';
import { PhoneController, type DemoKind, type PhoneThrowState } from './ui/PhoneController';

const DEMOS: readonly { id: DemoKind; label: string }[] = [
  { id: 'keynote', label: 'Keynote' },
  { id: 'orbit', label: '3D' },
  { id: 'turntable', label: 'Turntable' },
  { id: 'throw', label: 'Throw' },
];

function getUrlParams() {
  const sp = new URLSearchParams(window.location.search);
  const rawDemo = (sp.get('demo') ?? '').trim();
  const validDemo = DEMOS.some((d) => d.id === rawDemo) ? (rawDemo as DemoKind) : 'keynote';
  return {
    pocketRoom: sp.get('pocket')?.trim() || null,
    capture: sp.get('capture') as 'desktop' | 'phone' | null,
    demoParam: validDemo,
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
  thrownCards: ThrownCard[];
  phoneThrow: PhoneThrowState;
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
  thrownCards: [],
  phoneThrow: { topIndex: 0, dragX: 0, dragY: 0, rot: 0 },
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
    window.__setCaptureState = (next) => setSt(next);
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
        {st.demo === 'throw' && <ThrowDemo cards={st.thrownCards} fullBleed />}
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
        externalScrub={st.demo === 'keynote' ? st.laser : null}
        externalThrow={st.demo === 'throw' ? st.phoneThrow : null}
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

  return <Playground clean={params.clean} />;
};

interface ActiveFlightCard extends ThrownCard {
  vx: number;
  vy: number;
  vRot: number;
}

const Playground: React.FC<{ clean: boolean }> = ({ clean }) => {
  const [demo, setDemo] = useState<DemoKind>('keynote');
  const [audioOn, setAudioOn] = useState(true);
  const [pairOpen, setPairOpen] = useState(false);

  const [slideIndex, setSlideIndex] = useState(0);
  const [laser, setLaser] = useState({ x: 0.5, y: 0.5, active: false });
  const [orbit, setOrbit] = useState({ yaw: 0.45, pitch: 0.28, roll: 0, zoom: 1.0 });
  const [deck, setDeck] = useState({ angle: 0, velocity: 0 });
  const [thrownCards, setThrownCards] = useState<ActiveFlightCard[]>([]);
  const [peekingCard, setPeekingCard] = useState<ThrownCard | null>(null);
  const peekRef = useRef<ThrownCard | null>(null);
  const thrownRef = useRef<ActiveFlightCard[]>([]);
  const throwRafRef = useRef<number>(0);

  const [connState, setConnState] = useState<ConnectionState>('waiting');
  const [transport, setTransport] = useState<TransportKind>('none');
  const [lanOrigin, setLanOrigin] = useState(() => window.location.origin);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [codeTab, setCodeTab] = useState<'host' | 'controller'>('host');

  const demoRef = useRef<DemoKind>(demo);
  demoRef.current = demo;
  const slideRef = useRef(slideIndex);
  slideRef.current = slideIndex;
  const pocketRef = useRef<PocketHost | null>(null);
  const phoneCtrlRef = useRef<PocketController | null>(null);
  const lastDetentRef = useRef<number>(0);
  const audioRef = useRef(audioOn);
  audioRef.current = audioOn;

  const copyText = (text: string, id: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedId(id);
    setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1500);
  };

  const room = useMemo(() => 'wp-' + Math.random().toString(36).slice(2, 6), []);

  // Real 2D ballistic sliding physics + soft boundary cushion (synchronous ref loop -> true 120fps in React 19!)
  const startThrowLoop = useCallback(() => {
    if (throwRafRef.current) return;
    let lastT = performance.now();
    const step = (now: number) => {
      const dt = Math.min(0.032, Math.max(0.004, (now - lastT) / 1000));
      lastT = now;
      const drag = Math.exp(-3.4 * dt);
      const spinDrag = Math.exp(-4.4 * dt);
      let moving = false;

      const list = thrownRef.current;
      for (let i = 0; i < list.length; i++) {
        const c = list[i];
        const speed = Math.hypot(c.vx, c.vy);
        const scaleDiff = 1.0 - c.scale;
        if (speed < 0.015 && Math.abs(c.vRot) < 0.4 && Math.abs(scaleDiff) < 0.002) {
          c.vx = 0;
          c.vy = 0;
          c.vRot = 0;
          c.scale = 1;
          continue;
        }
        moving = true;
        let x = c.x + c.vx * dt;
        let y = c.y + c.vy * dt;
        let vx = c.vx * drag;
        let vy = c.vy * drag;
        let rot = c.rot + c.vRot * dt;
        let vRot = c.vRot * spinDrag;

        if (x < 0.18 && vx < 0) {
          x = 0.18;
          vx = -vx * 0.34;
          vRot += vy * 18;
        } else if (x > 0.78 && vx > 0) {
          x = 0.78;
          vx = -vx * 0.34;
        }
        if (y < 0.25 && vy < 0) {
          y = 0.25;
          vy = -vy * 0.36;
          vRot -= vx * 14;
        } else if (y > 0.75 && vy > 0) {
          y = 0.75;
          vy = -vy * 0.36;
          vRot += vx * 14;
        }

        list[i] = {
          ...c,
          x,
          y,
          vx,
          vy,
          rot,
          vRot,
          scale: c.scale + scaleDiff * Math.min(1, dt * 11),
        };
      }

      setThrownCards([...list]);
      if (moving) {
        throwRafRef.current = requestAnimationFrame(step);
      } else {
        throwRafRef.current = 0;
      }
    };
    throwRafRef.current = requestAnimationFrame(step);
  }, []);

  useEffect(() => {
    return () => {
      if (throwRafRef.current) cancelAnimationFrame(throwRafRef.current);
      throwRafRef.current = 0;
    };
  }, []);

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
          roll: 0,
          zoom: 1.0,
        });
      } else if (cur === 'throw') {
        if (!ev.active) {
          // User pulled the peeking card back onto the iPhone
          peekRef.current = null;
          setPeekingCard(null);
        } else if (ev.vx > 0) {
          // LIVE CROSS-SCREEN PEEK while holding finger on iPhone!
          const cardIdx = Math.round(ev.x * THROW_DECK.length) % THROW_DECK.length;
          const spec = THROW_DECK[cardIdx];
          const peekCard: ThrownCard = {
            id: -1,
            kind: spec.kind,
            x: 1.15 - ev.vx * 0.36,
            y: Math.max(0.22, Math.min(0.78, ev.y)),
            rot: ev.vy,
            scale: 1.05,
            opacity: 1,
          };
          peekRef.current = peekCard;
          setPeekingCard(peekCard);
        } else {
          // RELEASE / BALLISTIC HANDOFF — continue smoothly from exact peek position if already peeking!
          const cardIdx = Math.round(ev.x * THROW_DECK.length) % THROW_DECK.length;
          const spec = THROW_DECK[cardIdx];
          const prevPeek = peekRef.current;
          peekRef.current = null;
          setPeekingCard(null);

          const rawVx = Math.min(-1.18, ev.vx < -0.1 ? ev.vx : -1.65);
          const rawVy = ev.vy;
          const speed = Math.hypot(rawVx, rawVy);
          if (audioRef.current) playTactileClick('lock', 0.92 + Math.min(0.36, speed * 0.1));
          const next = thrownRef.current.length >= 8 ? thrownRef.current.slice(1) : [...thrownRef.current];
          next.push({
            id: Date.now() + next.length,
            kind: spec.kind,
            x: prevPeek ? prevPeek.x : 1.12,
            y: prevPeek ? prevPeek.y : Math.max(0.26, Math.min(0.74, ev.y)),
            vx: rawVx,
            vy: rawVy * 0.72,
            rot: prevPeek ? prevPeek.rot : rawVy * 7 - 6,
            vRot: rawVy * 38 + (rawVx + 1.4) * 14,
            scale: prevPeek ? prevPeek.scale : 1.06 + Math.min(0.08, speed * 0.022),
            opacity: 1,
          });
          thrownRef.current = next;
          setThrownCards([...next]);
          startThrowLoop();
        }
      }
    });

    const u3 = pocket.on('connect', ({ state, transport: tr }) => {
      setConnState(state);
      setTransport(tr);
      const idx = DEMOS.findIndex((d) => d.id === demoRef.current);
      if (idx >= 0) pocket.sendSync(idx);
      pocket.sendSync(100 + slideRef.current);
    });
    const u4 = pocket.on('disconnect', ({ state, transport: tr }) => {
      setConnState(state);
      setTransport(tr);
    });
    const u5 = pocket.on('sync', (code) => {
      if (code >= 100 && code < 100 + TOTAL_SLIDES) {
        const nextSlide = code - 100;
        setSlideIndex(nextSlide);
        slideRef.current = nextSlide;
        if (audioRef.current) playTactileClick('switch', 1.04);
      } else {
        const next = DEMOS[code]?.id;
        if (next) {
          setDemo(next);
          demoRef.current = next;
        }
      }
    });

    const u6 = pocket.on('tilt', (ev) => {
      if (demoRef.current === 'orbit' && ev.active) {
        setOrbit({
          yaw: 0.45 + ev.yaw,
          pitch: 0.28 + ev.pitch,
          roll: ev.roll,
          zoom: 1.0,
        });
      }
    });

    const isLocal = /^(localhost|127\.|192\.168\.|10\.|172\.)/.test(window.location.hostname);
    if (isLocal) {
      fetch('/__pocket/info')
        .then((r) => (r.ok ? r.json() : null))
        .then((info: { lanIp?: string; port?: number } | null) => {
          if (info?.lanIp && info.lanIp !== '127.0.0.1') {
            setLanOrigin(`http://${info.lanIp}:${info.port ?? 5210}`);
          }
        })
        .catch(() => {});
    }

    return () => {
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

  const switchDemo = useCallback(
    (next: DemoKind) => {
      setDemo(next);
      demoRef.current = next;
      if (next === 'turntable') {
        phoneCtrlRef.current?.dial.reset(0);
        setDeck({ angle: 0, velocity: 0 });
      }
      if (audioOn) playTactileClick('switch', 1);
      const idx = DEMOS.findIndex((d) => d.id === next);
      if (idx >= 0) pocketRef.current?.sendSync(idx);
    },
    [audioOn]
  );

  const toggleAudio = () => {
    const next = !audioOn;
    setAudioOn(next);
    pocketRef.current?.setAudio(next);
    if (next) playTactileClick('detent', 1.05);
  };

  const pairingUrl = `${lanOrigin}/?pocket=${encodeURIComponent(room)}&demo=${demo}`;
  const modalQrSvg = useMemo(() => renderQRSvg(pairingUrl, { size: 196, margin: 2 }), [pairingUrl]);
  const inlineQrSvg = useMemo(() => renderQRSvg(pairingUrl, { size: 168, margin: 2 }), [pairingUrl]);
  const phoneQrSvg = useMemo(() => renderQRSvg(pairingUrl, { size: 136, margin: 2 }), [pairingUrl]);
  const demoIndex = DEMOS.findIndex((d) => d.id === demo);
  const isRemotePaired =
    connState === 'connected' && (transport === 'webrtc' || transport === 'signal');

  const hostSnippet = `import { createPocket } from '@cristicretu/web-pocket'

const pocket = createPocket({ mode: 'dial', detents: 24, haptics: true })

pocket.on('turn', ({ angle, detent, velocity, crossed }) => {
  renderDial(angle, detent)
})

document.querySelector('#qr')!.innerHTML = pocket.getQRSvg({ size: 180 })`;

  const controllerSnippet = `import { createPocketController } from '@cristicretu/web-pocket'

const room = new URLSearchParams(location.search).get('pocket')!
const controller = createPocketController({ room, mode: 'dial', detents: 24 })

// Feed pointer deltas into the magnetic detent physics engine
const ev = controller.dial.applyDelta(deltaDeg, dtMs, performance.now())
controller.sendTurn(ev)`;

  return (
    <div className="page-root" data-playground-ready="true">
      <div className="shell">
        <header className="topbar">
          <div className="brand-lockup">
            <PocketMark size={24} color="#111110" />
            <span className="brand-name">web-pocket</span>
          </div>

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

            <button
              type="button"
              className="pair-btn"
              data-paired={isRemotePaired}
              onClick={() => setPairOpen(true)}
            >
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
                <rect x="2" y="2" width="4.5" height="4.5" rx="0.8" stroke="currentColor" strokeWidth="1.4" />
                <rect x="9.5" y="2" width="4.5" height="4.5" rx="0.8" stroke="currentColor" strokeWidth="1.4" />
                <rect x="2" y="9.5" width="4.5" height="4.5" rx="0.8" stroke="currentColor" strokeWidth="1.4" />
                <path
                  d="M10 10h1.5v1.5H10V10zm2.5 2.5H14V14h-1.5v-1.5zm0-2.5H14v1.5h-1.5V10zM10 12.5h1.5V14H10v-1.5z"
                  fill="currentColor"
                />
              </svg>
              <span>{isRemotePaired ? 'Paired' : 'Pair'}</span>
            </button>
          </div>
        </header>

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
              <Orbit3DDemo yaw={orbit.yaw} pitch={orbit.pitch} roll={orbit.roll} zoom={orbit.zoom} />
            )}
            {demo === 'turntable' && (
              <TurntableDemo angle={deck.angle} velocity={deck.velocity} />
            )}
            {demo === 'throw' && <ThrowDemo cards={thrownCards} peekingCard={peekingCard} />}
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
                    pairingStage={clean ? 'scanning' : 'hidden'}
                    pairingQrSvg={phoneQrSvg}
                    onControllerReady={(ctrl) => {
                      phoneCtrlRef.current = ctrl;
                    }}
                  />
                  <div className="home-indicator" />
                </div>
              </div>
            </div>
          </aside>
        </main>

        {!clean && (
          <div className="hero-strip">
            <p className="hero-pitch">
              One line of TypeScript turns any iPhone into a 120fps wireless haptic controller. Scan a QR — no app install.
            </p>
            <div className="hero-actions">
              <button
                type="button"
                className="install-pill"
                onClick={() => copyText('npm i @cristicretu/web-pocket', 'hero-npm')}
              >
                <span className="install-prompt">$</span>
                <span>npm i @cristicretu/web-pocket</span>
                <span className="install-copy-hint">
                  {copiedId === 'hero-npm' ? 'Copied' : 'Copy'}
                </span>
              </button>
              <a href="#pair-live" className="secondary-link">
                Test on iPhone
              </a>
            </div>
          </div>
        )}
      </div>

      {!clean && (
        <div className="landing-body">
          {/* Section 1: Try on your real iPhone right now */}
          <section id="pair-live" className="landing-section pair-section">
            <div className="pair-copy">
              <h2 className="section-h2">Test on your iPhone</h2>
              <p className="section-p">
                Scan with your iPhone Camera app. Pairs over WebRTC DataChannel with automatic low-latency relay fallback — works over Wi-Fi or 5G, and morphs whenever you switch demos.
              </p>
              <div className="pair-status-row">
                <span className="pair-status-label" data-connected={isRemotePaired}>
                  {isRemotePaired
                    ? `Paired via ${transport === 'webrtc' ? 'WebRTC DataChannel' : 'wireless relay'}`
                    : 'Waiting for iPhone…'}
                </span>
                <button
                  type="button"
                  className="text-action"
                  onClick={() => copyText(pairingUrl, 'inline-url')}
                >
                  {copiedId === 'inline-url' ? 'Link copied' : 'Copy pairing URL'}
                </button>
              </div>
              <div className="pair-url-mono">{pairingUrl}</div>
            </div>

            <div className="inline-qr-card" aria-label="Live iPhone pairing QR code">
              <div dangerouslySetInnerHTML={{ __html: inlineQrSvg }} />
            </div>
          </section>

          {/* Section 2: One-line integration */}
          <section className="landing-section">
            <div className="section-head-row">
              <div>
                <h2 className="section-h2">Quick start</h2>
                <p className="section-p">
                  Zero dependencies. Built-in QR SVG encoder, WebRTC DataChannel, magnetic detent physics, and iOS switch haptics.
                </p>
              </div>
              <div className="code-tabs" role="tablist" aria-label="Code example">
                <button
                  type="button"
                  role="tab"
                  aria-selected={codeTab === 'host'}
                  className="code-tab"
                  data-active={codeTab === 'host'}
                  onClick={() => setCodeTab('host')}
                >
                  Host
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={codeTab === 'controller'}
                  className="code-tab"
                  data-active={codeTab === 'controller'}
                  onClick={() => setCodeTab('controller')}
                >
                  Controller
                </button>
              </div>
            </div>

            <div className="code-block">
              <button
                type="button"
                className="code-copy-btn"
                onClick={() =>
                  copyText(codeTab === 'host' ? hostSnippet : controllerSnippet, 'snippet')
                }
              >
                {copiedId === 'snippet' ? 'Copied' : 'Copy'}
              </button>
              <pre>
                <code>{codeTab === 'host' ? hostSnippet : controllerSnippet}</code>
              </pre>
            </div>
          </section>

          {/* Section 3: Measured Specs & API */}
          <section className="landing-section">
            <h2 className="section-h2">Specifications</h2>
            <div className="spec-strip">
              <div className="spec-cell">
                <span className="spec-val tabular">5.4 KB</span>
                <span className="spec-key">Core runtime gzipped</span>
              </div>
              <div className="spec-cell">
                <span className="spec-val tabular">20 B</span>
                <span className="spec-key">Binary WebRTC frame</span>
              </div>
              <div className="spec-cell">
                <span className="spec-val tabular">0.15 µs</span>
                <span className="spec-key">p99 frame decode</span>
              </div>
              <div className="spec-cell">
                <span className="spec-val tabular">0</span>
                <span className="spec-key">Runtime dependencies</span>
              </div>
            </div>

            <div className="api-list">
              <div className="api-row">
                <code className="api-sig">createPocket(opts?)</code>
                <span className="api-desc">
                  Opens a pairing room, handles WebRTC + BroadcastChannel transport, and emits typed <code>turn</code>, <code>scrub</code>, <code>tilt</code>, and <code>mode</code> events.
                </span>
              </div>
              <div className="api-row">
                <code className="api-sig">pocket.getQRSvg(opts?)</code>
                <span className="api-desc">
                  Renders an ISO/IEC 18004 QR code directly to an inline SVG string with zero external libraries.
                </span>
              </div>
              <div className="api-row">
                <code className="api-sig">pocket.sendHaptic(style)</code>
                <span className="api-desc">
                  Fires iOS Safari <code>&lt;input type="checkbox" switch&gt;</code> Taptic clicks or Android vibration on the paired phone.
                </span>
              </div>
              <div className="api-row">
                <code className="api-sig">createPocketController(opts)</code>
                <span className="api-desc">
                  Phone-side controller bundling <code>PocketDialEngine</code> (magnetic detents + hysteresis), <code>PocketScrubEngine</code>, and <code>PocketTiltEngine</code>.
                </span>
              </div>
            </div>
          </section>

          <footer className="landing-footer">
            <div className="footer-left">
              <PocketMark size={18} color="#111110" />
              <span>web-pocket</span>
              <span className="footer-sep">·</span>
              <span className="footer-dim">v0.1.0</span>
              <span className="footer-sep">·</span>
              <span className="footer-dim">MIT</span>
            </div>
            <div className="footer-right">
              <a
                href="https://github.com/cristicretu/web-pocket"
                target="_blank"
                rel="noreferrer"
                className="text-action"
              >
                GitHub
              </a>
              <a
                href="https://www.npmjs.com/package/@cristicretu/web-pocket"
                target="_blank"
                rel="noreferrer"
                className="text-action"
              >
                npm
              </a>
              <button type="button" className="text-action" onClick={() => setPairOpen(true)}>
                Pair QR
              </button>
            </div>
          </footer>
        </div>
      )}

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
