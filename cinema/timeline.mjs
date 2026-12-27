/**
 * Single deterministic 60fps timeline for the 17.5s (1050-frame) web-pocket cinema film.
 * Acts:
 *   I   (0.00-2.20s): Macro QR scan -> lock click -> 3D WebRTC arc launch -> rack focus to Keynote
 *   II  (2.20-5.40s): Keynote clicker + glowing orange laser beam across slides
 *   III (5.40-9.00s): Studio-HDRI WebGL 3D ceramic-titanium sculpture + 3D trackball orbit
 *   IV  (9.00-12.40s): Braun / TE machined vinyl deck + bouncing VU meter + 24-detent dial
 *   V   (12.40-15.05s): Cross-screen Spatial Card Throw — flick 3 cards OFF iPhone ONTO desktop!
 *   VI  (15.05-17.50s): Clean matte charcoal end card with animated pocket + peeking phone + haptic arcs
 */

export const FPS = 60;
export const TOTAL_SECONDS = 17.5;
export const TOTAL_FRAMES = Math.round(FPS * TOTAL_SECONDS); // 1050 frames
export const CAPTURE_END_FRAME = Math.round(15.15 * FPS); // 909 frames (rest is pure endcard)

const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const easeInOut = (t) => {
  const x = clamp(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
};
const easeOutCubic = (t) => 1 - Math.pow(1 - clamp(t), 3);
const easeOutBack = (t) => {
  const x = clamp(t);
  const c1 = 1.15;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
};

// 3 rapid cross-screen card flicks from iPhone -> Desktop!
const THROWS = [
  { id: 0, kind: 'alpine', startDrag: 12.56, launchT: 12.82, landX: 0.28, landY: 0.50, landRot: -6.5 },
  { id: 1, kind: 'studio', startDrag: 13.18, launchT: 13.44, landX: 0.51, landY: 0.46, landRot: 4.2 },
  { id: 2, kind: 'spec',   startDrag: 13.80, launchT: 14.06, landX: 0.73, landY: 0.54, landRot: -3.6 },
];

export function buildTimeline() {
  const frames = [];
  const audioEvents = [];
  const pulseTimes = [];

  let deckAngle = 0;
  let deckVel = 0;
  let deckDetent = 0;
  let deckPhase = 0;

  let prevDeckTarget = 0;
  let prevOrbitX = 0.5;
  let prevOrbitY = 0.5;
  let orbitYaw = 0.45;
  let orbitPitch = 0.28;
  let orbitVy = 0;
  let orbitVp = 0;

  const laserHist = [];

  // Key landmark audio + 3D arc pulse events
  audioEvents.push({ t: 0.65, kind: 'lock', pitch: 1.0 });
  pulseTimes.push(0.65);

  audioEvents.push({ t: 2.35, kind: 'clicker', pitch: 1.04 });
  pulseTimes.push(2.35);

  audioEvents.push({ t: 4.15, kind: 'clicker', pitch: 1.08 });
  pulseTimes.push(4.15);

  audioEvents.push({ t: 5.4, kind: 'whoosh', pitch: 1.0 });
  audioEvents.push({ t: 5.42, kind: 'switch', pitch: 1.0 });
  pulseTimes.push(5.42);

  audioEvents.push({ t: 9.0, kind: 'whoosh', pitch: 0.94 });
  audioEvents.push({ t: 9.02, kind: 'switch', pitch: 1.04 });
  pulseTimes.push(9.02);

  audioEvents.push({ t: 12.4, kind: 'whoosh', pitch: 1.05 });
  audioEvents.push({ t: 12.42, kind: 'switch', pitch: 1.02 });
  pulseTimes.push(12.42);

  // Throw flick + air flight + tactile land thud for all 3 cards!
  for (let i = 0; i < THROWS.length; i++) {
    const th = THROWS[i];
    audioEvents.push({ t: th.launchT - 0.04, kind: 'flick', pitch: 0.96 + i * 0.07 });
    pulseTimes.push(th.launchT);
    audioEvents.push({ t: th.launchT + 0.22, kind: 'land', pitch: 0.95 + i * 0.06 });
  }

  audioEvents.push({ t: 15.18, kind: 'end_chime', pitch: 1.0 });

  const dt = 1 / FPS;

  for (let f = 0; f < TOTAL_FRAMES; f++) {
    const t = f / FPS;

    const pairingStage = t < 0.65 ? 'scanning' : t < 0.98 ? 'locked' : 'hidden';

    let demo = 'keynote';
    if (t >= 5.4 && t < 9.0) demo = 'orbit';
    else if (t >= 9.0 && t < 12.4) demo = 'turntable';
    else if (t >= 12.4) demo = 'throw';

    let slideIndex = 0;
    if (t >= 2.35 && t < 4.15) slideIndex = 1;
    else if (t >= 4.15) slideIndex = 2;

    let laser = { x: 0.5, y: 0.5, active: false };
    let finger = null;

    if (demo === 'keynote') {
      if (t >= 1.08 && t < 2.08) {
        const u = easeInOut((t - 1.08) / 1.0);
        const lx = 0.22 + 0.56 * u;
        const ly = 0.5 + Math.sin(u * Math.PI * 1.4) * 0.04;
        laser = { x: lx, y: ly, active: true };
        finger = { x: 22 + lx * 224, y: 126 + ly * 288, visible: true, pressed: true };
        if (f % 10 === 0) pulseTimes.push(t);
      } else if (t >= 2.08 && t < 2.48) {
        const p = easeInOut((t - 2.08) / 0.27);
        finger = {
          x: 196 + (191 - 196) * p,
          y: 266 + (476 - 266) * p,
          visible: true,
          pressed: t >= 2.32 && t <= 2.44,
        };
      } else if (t >= 2.62 && t < 3.82) {
        const u = (t - 2.62) / 1.2;
        const ang = u * Math.PI * 2.1 - Math.PI * 0.5;
        const lx = 0.5 + Math.cos(ang) * 0.165;
        const ly = 0.47 + Math.sin(ang) * 0.145;
        laser = { x: lx, y: ly, active: true };
        finger = { x: 22 + lx * 224, y: 126 + ly * 288, visible: true, pressed: true };
        if (f % 12 === 0) pulseTimes.push(t);
      } else if (t >= 3.82 && t < 4.26) {
        const p = easeInOut((t - 3.82) / 0.3);
        finger = {
          x: 134 + (191 - 134) * p,
          y: 220 + (476 - 220) * p,
          visible: true,
          pressed: t >= 4.12 && t <= 4.22,
        };
      } else if (t >= 4.4 && t < 5.28) {
        const u = easeInOut((t - 4.4) / 0.88);
        const lx = 0.34 + 0.34 * u;
        const ly = 0.54 - 0.14 * Math.sin(u * Math.PI);
        laser = { x: lx, y: ly, active: true };
        finger = { x: 22 + lx * 224, y: 126 + ly * 288, visible: true, pressed: true };
      }

      if (laser.active) laserHist.push({ x: laser.x, y: laser.y, t });
      while (laserHist.length > 0 && t - laserHist[0].t > 0.34) laserHist.shift();
    } else {
      laserHist.length = 0;
    }

    const laserTrail = laserHist.map((pt) => ({
      x: pt.x,
      y: pt.y,
      alpha: clamp(1 - (t - pt.t) / 0.34),
    }));

    // ACT III: WebGL 3D Sculpture Orbit
    if (demo === 'orbit') {
      if (t >= 5.6 && t < 8.35) {
        const p = (t - 5.6) / 2.75;
        const tx = 0.5 + Math.sin(p * Math.PI * 1.65) * 0.38;
        const ty = 0.5 + Math.sin(p * Math.PI * 2.15) * 0.24;
        const dx = tx - prevOrbitX;
        const dy = ty - prevOrbitY;
        prevOrbitX = tx;
        prevOrbitY = ty;
        orbitVy = orbitVy * 0.55 + ((dx * 6.8) / dt) * 0.45;
        orbitVp = orbitVp * 0.55 + ((dy * 3.4) / dt) * 0.45;
        orbitYaw += dx * 6.8;
        orbitPitch += dy * 3.4;
        finger = {
          x: 134 + (tx - 0.5) * 176,
          y: 282 + (ty - 0.5) * 176,
          visible: true,
          pressed: true,
        };
        if (f % 16 === 0) pulseTimes.push(t);
      } else if (t >= 8.35) {
        const decay = Math.exp(-3.4 * dt);
        orbitVy *= decay;
        orbitVp *= decay;
        orbitYaw += orbitVy * dt;
        orbitPitch += orbitVp * dt;
      }
    }

    // ACT IV: Braun Turntable + 24-Detent Jog Wheel
    let deckDragging = false;
    if (demo === 'turntable') {
      if (t >= 9.2 && t < 11.75) {
        deckDragging = true;
        const p = (t - 9.2) / 2.55;
        const targetAngle =
          p < 0.72
            ? 240 * easeInOut(p / 0.72)
            : 240 - 65 * easeInOut((p - 0.72) / 0.28);
        const delta = targetAngle - prevDeckTarget;
        prevDeckTarget = targetAngle;
        deckAngle += delta;
        const instVel = (delta / 360) / dt;
        deckVel = deckVel * 0.65 + instVel * 0.35;

        const rad = ((deckAngle - 90) * Math.PI) / 180;
        finger = {
          x: 134 + Math.cos(rad) * 62,
          y: 282 + Math.sin(rad) * 62,
          visible: true,
          pressed: true,
        };
      } else if (t >= 11.75) {
        const targetNotch = Math.round(deckAngle / 15) * 15;
        const dist = targetNotch - deckAngle;
        deckVel = deckVel * Math.exp(-5.4 * dt) + (dist / 360) * 14 * dt;
        deckAngle += deckVel * 360 * dt;
      }

      if (Math.abs(deckAngle - deckDetent * 15) > 9.9) {
        deckDetent = Math.round(deckAngle / 15);
        const isMajor = ((deckDetent % 6) + 6) % 6 === 0;
        const pitch = 0.94 + Math.min(0.28, Math.abs(deckVel) * 0.16);
        audioEvents.push({ t, kind: isMajor ? 'major' : 'detent', pitch });
        pulseTimes.push(t);
      }
      deckPhase += 0.045 + Math.min(2.6, Math.abs(deckVel)) * 0.24;
    }

    // ACT V: Cross-Screen Spatial Card Throw (iPhone -> Desktop!)
    let phoneThrow = { topIndex: 0, dragX: 0, dragY: 0, rot: 0 };
    const thrownCards = [];

    if (demo === 'throw') {
      // Determine current top card on phone and whether it's mid-flick off the left edge
      let topIdx = 0;
      for (const th of THROWS) {
        if (t >= th.launchT + 0.1) topIdx = th.id + 1;
      }
      phoneThrow.topIndex = topIdx;

      const activeTh = THROWS.find((th) => t >= th.startDrag && t < th.launchT + 0.1);
      if (activeTh) {
        phoneThrow.topIndex = activeTh.id;
        if (t < activeTh.launchT) {
          // Finger drags card rapidly left across iPhone screen
          const u = easeInOut((t - activeTh.startDrag) / (activeTh.launchT - activeTh.startDrag));
          const dx = -170 * u;
          const dy = -18 * Math.sin(u * Math.PI);
          phoneThrow.dragX = dx;
          phoneThrow.dragY = dy;
          phoneThrow.rot = dx * 0.085;
          finger = { x: 162 + dx * 0.82, y: 286 + dy, visible: true, pressed: true };
        } else {
          // Card shoots completely off the left edge of the iPhone screen!
          const u = clamp((t - activeTh.launchT) / 0.1);
          phoneThrow.dragX = -170 - 170 * u;
          phoneThrow.dragY = -12 * u;
          phoneThrow.rot = -15 - 10 * u;
          finger = null;
        }
      }

      // Compute every card that has launched onto the desktop table with spring settle
      for (const th of THROWS) {
        const flyT = t - (th.launchT + 0.03);
        if (flyT < 0) continue;
        const p = clamp(flyT / 0.44);
        const move = easeOutBack(p);
        const sc = 1.0 + 0.08 * (1 - easeOutCubic(p));
        thrownCards.push({
          id: th.id,
          kind: th.kind,
          x: 1.24 + (th.landX - 1.24) * move,
          y: 0.48 + (th.landY - 0.48) * easeOutCubic(p),
          rot: -18 + (th.landRot + 18) * easeOutCubic(p),
          scale: sc,
          opacity: clamp(flyT / 0.06),
        });
      }
    }

    frames.push({
      f,
      t,
      demo,
      slideIndex,
      laser,
      laserTrail,
      orbit: { yaw: orbitYaw, pitch: orbitPitch, zoom: 1.0 },
      deck: { angle: deckAngle, velocity: deckVel, detent: deckDetent, phase: deckPhase, dragging: deckDragging },
      thrownCards,
      phoneThrow,
      pairingStage,
      finger,
    });
  }

  return { frames, audioEvents, pulseTimes };
}
