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
  tx: number;
  ty: number;
  tRot: number;
}

const Playground: React.FC<{ clean: boolean }> = ({ clean }) => {
  const [demo, setDemo] = useState<DemoKind>('keynote');
  const [audioOn, setAudioOn] = useState(true);
  const [pairOpen, setPairOpen] = useState(false);

  const [slideIndex, setSlideIndex] = useState(0);
  const [laser, setLaser] = useState({ x: 0.5, y: 0.5, active: false });
  const [orbit, setOrbit] = useState({ yaw: 0.45, pitch: 0.28, zoom: 1.0 });
  const [deck, setDeck] = useState({ angle: 0, velocity: 0 });
  const [thrownCards, setThrownCards] = useState<ActiveFlightCard[]>([]);

  const [connState, setConnState] = useState<ConnectionState>('waiting');
  const [transport, setTransport] = useState<TransportKind>('none');
  const [lanOrigin, setLanOrigin] = useState(() => window.location.origin);

  const demoRef = useRef<DemoKind>(demo);
  demoRef.current = demo;
  const pocketRef = useRef<PocketHost | null>(null);
  const phoneCtrlRef = useRef<PocketController | null>(null);
  const lastDetentRef = useRef<number>(0);
  const audioRef = useRef(audioOn);
  audioRef.current = audioOn;

  const room = useMemo(() => 'wp-' + Math.random().toString(36).slice(2, 6), []);

  // Smooth spring animation for live thrown cards landing on the desktop
  useEffect(() => {
    if (thrownCards.length === 0) return;
    let raf = 0;
    const step = () => {
      let moving = false;
      setThrownCards((prev) =>
        prev.map((c) => {
          const dx = c.tx - c.x;
          const dy = c.ty - c.y;
          const dr = c.tRot - c.rot;
          const ds = 1.0 - c.scale;
          if (Math.abs(dx) > 0.001 || Math.abs(dy) > 0.001 || Math.abs(dr) > 0.05 || Math.abs(ds) > 0.001) {
            moving = true;
            return {
              ...c,
              x: c.x + dx * 0.16,
              y: c.y + dy * 0.16,
              rot: c.rot + dr * 0.16,
              scale: c.scale + ds * 0.16,
            };
          }
          return c;
        })
      );
      if (moving) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [thrownCards.length]);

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
      } else if (cur === 'throw' && ev.active) {
        const cardIdx = Math.round(ev.x * THROW_DECK.length) % THROW_DECK.length;
        const spec = THROW_DECK[cardIdx];
        if (audioRef.current) playTactileClick('lock', 1.08);
        setThrownCards((prev) => {
          const next = prev.length >= 6 ? prev.slice(1) : prev;
          const slot = next.length;
          const targets = [
            { tx: 0.36, ty: 0.48, tRot: -6.5 },
            { tx: 0.62, ty: 0.44, tRot: 5.2 },
            { tx: 0.49, ty: 0.58, tRot: -1.8 },
            { tx: 0.30, ty: 0.56, tRot: -9.0 },
            { tx: 0.68, ty: 0.55, tRot: 7.4 },
            { tx: 0.50, ty: 0.42, tRot: 2.1 },
          ];
          const tgt = targets[slot % targets.length];
          return [
            ...next,
            {
              id: Date.now() + slot,
              kind: spec.kind,
              x: 1.18,
              y: ev.y,
              rot: -18,
              scale: 1.08,
              opacity: 1,
              ...tgt,
            },
          ];
        });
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

  const pairingUrl = `${lanOrigin}/?pocket=${encodeURIComponent(room)}&demo=${demo}`;
  const modalQrSvg = useMemo(() => renderQRSvg(pairingUrl, { size: 196, margin: 2 }), [pairingUrl]);
  const phoneQrSvg = useMemo(() => renderQRSvg(pairingUrl, { size: 136, margin: 2 }), [pairingUrl]);
  const demoIndex = DEMOS.findIndex((d) => d.id === demo);

  return (
    <div className="shell" data-playground-ready="true">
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
          {demo === 'throw' && <ThrowDemo cards={thrownCards} />}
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
