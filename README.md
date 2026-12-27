# web-pocket

Turn any iPhone into a 120fps wireless haptic dial, trackpad, or gyroscope controller for desktop websites. Scan a QR code — no app install, no backend.

## Install

```bash
npm i web-pocket
```

## Quick Start

```ts
import { createPocket } from 'web-pocket';

const pocket = createPocket({ mode: 'dial', detents: 24, haptics: true });

pocket.on('turn', ({ value, delta, velocity, detent }) => {
  console.log({ value, delta, velocity, detent });
});

// Render a built-in zero-dependency pairing QR SVG
document.querySelector('#qr')!.innerHTML = pocket.getQRSvg({ size: 180 });
```

## Modes

- **Dial** (`mode: 'dial'`) — Configurable magnetic detents with hysteresis, inertial coasting, and per-notch haptics.
- **Scrub** (`mode: 'scrub'`) — Velocity-scaled 2D micro-scrubbing with boundary damping and inertial glide.
- **Tilt** (`mode: 'tilt'`) — Low-pass filtered `DeviceOrientationEvent` gyroscope with deadzone and calibration.

## Transport & Haptics

- **WebRTC DataChannel** (`ordered: false, maxRetransmits: 0`) carrying 20-byte binary frames with 16-bit sequence wrap protection.
- **BroadcastChannel** instant pairing for same-device split-screen or embedded previews.
- **Cross-platform haptics** using iOS Safari `<input type="checkbox" switch>` Taptic trigger, Android `navigator.vibrate()`, and optional desktop Web Audio encoder clicks.

## Local Development

```bash
bun install
bun run dev      # Playground + local LAN QR pairing on http://127.0.0.1:5210
bun test         # Unit tests
bun run bench    # Bundle size & 120Hz frame throughput benchmark
```
