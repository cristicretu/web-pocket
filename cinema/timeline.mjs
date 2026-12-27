/**
 * Single deterministic 60fps timeline for the 16.0s (960-frame) web-pocket cinema film.
 * Drives capture.mjs (desktop + phone frames), studio.html (camera + 3D WebRTC arcs),
 * and compose_audio.mjs (frame-exact 48kHz hardware foley + harmonic bed).
 */

export const FPS = 60;
export const TOTAL_SECONDS = 16.0;
export const TOTAL_FRAMES = Math.round(FPS * TOTAL_SECONDS); // 960 frames
export const CAPTURE_END_FRAME = Math.round(14.55 * FPS); // 873 frames (rest is pure endcard)

const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const easeInOut = (t) => {
  const x = clamp(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
};

// Precompute the entire 960-frame state & exact audio event log deterministically!
export function buildTimeline() {
  const frames = [];
  const audioEvents = [];
  const pulseTimes = []; // exact timestamps when glowing photon packets shoot across the 3D arc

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

  let opticsX = 0.5;
  let opticsY = 0.46;
  let opticsVx = 0;
  let opticsVy = 0;
  let lastOpticsNotch = 5;

  const laserHist = [];

  // Key landmark audio events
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

  audioEvents.push({ t: 12.6, kind: 'whoosh', pitch: 1.06 });
  audioEvents.push({ t: 12.62, kind: 'switch', pitch: 1.0 });
  pulseTimes.push(12.62);

  audioEvents.push({ t: 14.32, kind: 'end_chime', pitch: 1.0 });

  const dt = 1 / FPS;

  for (let f = 0; f < TOTAL_FRAMES; f++) {
    const t = f / FPS;

    // 1. Pairing stage (0.00 -> 0.65s scanning, 0.65 -> 0.98s locked, >= 0.98s hidden)
    const pairingStage = t < 0.65 ? 'scanning' : t < 0.98 ? 'locked' : 'hidden';

    // 2. Active demo world
    let demo = 'keynote';
    if (t >= 5.4 && t < 9.0) demo = 'orbit';
    else if (t >= 9.0 && t < 12.6) demo = 'turntable';
    else if (t >= 12.6) demo = 'optics';

    // 3. Keynote slides + glowing laser + finger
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
        // Circle around "120 Hz" cleanly on Slide 2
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

      if (laser.active) {
        laserHist.push({ x: laser.x, y: laser.y, t });
      }
      while (laserHist.length > 0 && t - laserHist[0].t > 0.34) laserHist.shift();
    } else {
      laserHist.length = 0;
    }

    const laserTrail = laserHist.map((pt) => ({
      x: pt.x,
      y: pt.y,
      alpha: clamp(1 - (t - pt.t) / 0.34),
    }));

    // 4. WebGL 3D Sculpture Orbit (5.40 -> 9.00s)
    if (demo === 'orbit') {
      if (t >= 5.6 && t < 8.35) {
        const p = (t - 5.6) / 2.75;
        const tx = 0.5 + Math.sin(p * Math.PI * 1.65) * 0.38;
        const ty = 0.5 + Math.sin(p * Math.PI * 2.15) * 0.24;
        const dx = tx - prevOrbitX;
        const dy = ty - prevOrbitY;
        prevOrbitX = tx;
        prevOrbitY = ty;
        orbitVy = orbitVy * 0.55 + (dx * 6.8) / dt * 0.45;
        orbitVp = orbitVp * 0.55 + (dy * 3.4) / dt * 0.45;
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
        // Silky inertial coasting
        const decay = Math.exp(-3.4 * dt);
        orbitVy *= decay;
        orbitVp *= decay;
        orbitYaw += orbitVy * dt;
        orbitPitch += orbitVp * dt;
        finger = null;
      }
    }

    // 5. Braun Turntable + 24-Detent Jog Wheel (9.00 -> 12.60s)
    let deckDragging = false;
    if (demo === 'turntable') {
      if (t >= 9.22 && t < 11.95) {
        deckDragging = true;
        const p = (t - 9.22) / 2.73;
        let targetAngle;
        if (p < 0.72) {
          targetAngle = 255 * easeInOut(p / 0.72);
        } else {
          targetAngle = 255 - 75 * easeInOut((p - 0.72) / 0.28);
        }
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
      } else if (t >= 11.95) {
        // Magnetic notch snap + viscous decay
        const targetNotch = Math.round(deckAngle / 15) * 15;
        const dist = targetNotch - deckAngle;
        deckVel = (deckVel * Math.exp(-5.4 * dt)) + (dist / 360) * 14 * dt;
        deckAngle += deckVel * 360 * dt;
        finger = null;
      }

      // Hysteresis detent detection -> exact mechanical clicks + 3D arc photon pulses!
      if (Math.abs(deckAngle - deckDetent * 15) > 7.5 + 2.4) {
        deckDetent = Math.round(deckAngle / 15);
        const isMajor = ((deckDetent % 6) + 6) % 6 === 0;
        const pitch = 0.94 + Math.min(0.28, Math.abs(deckVel) * 0.16);
        audioEvents.push({ t, kind: isMajor ? 'major' : 'detent', pitch });
        pulseTimes.push(t);
      }
      deckPhase += 0.045 + Math.min(2.6, Math.abs(deckVel)) * 0.24;
    }

    // 6. Optical Glass Loupe + Split Grade (12.60 -> 14.55s)
    if (demo === 'optics') {
      if (t >= 12.75 && t < 14.05) {
        const p = (t - 12.75) / 1.3;
        let tx, ty;
        if (p < 0.45) {
          const u = easeInOut(p / 0.45);
          tx = 0.5 - 0.26 * u;
          ty = 0.46 - 0.09 * u;
        } else {
          const u = easeInOut((p - 0.45) / 0.55);
          tx = 0.24 + 0.42 * u;
          ty = 0.37 + 0.1 * u;
        }
        opticsVx = (tx - opticsX) / dt;
        opticsVy = (ty - opticsY) / dt;
        opticsX = tx;
        opticsY = ty;
        finger = { x: 20 + opticsX * 228, y: 96 + opticsY * 372, visible: true, pressed: true };

        const notch = Math.round(opticsX * 10);
        if (notch !== lastOpticsNotch) {
          lastOpticsNotch = notch;
          audioEvents.push({ t, kind: 'detent', pitch: 0.9 + opticsX * 0.2 });
          pulseTimes.push(t);
        }
      } else if (t >= 14.05) {
        const decay = Math.exp(-6.5 * dt);
        opticsVx *= decay;
        opticsVy *= decay;
        opticsX = clamp(opticsX + opticsVx * dt, 0.08, 0.92);
        opticsY = clamp(opticsY + opticsVy * dt, 0.14, 0.86);
        finger = null;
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
      optics: { x: opticsX, y: opticsY },
      pairingStage,
      finger,
    });
  }

  return { frames, audioEvents, pulseTimes };
}
