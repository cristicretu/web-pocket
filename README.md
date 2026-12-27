# web-pocket

Turn any iPhone into a 120fps wireless haptic dial, trackpad, or gyroscope controller for desktop websites. Scan a QR code with the native Camera app — no app install, no backend required.

- **4.98 KB gzipped** core runtime (`0` dependencies)
- **20-byte binary frames** over unreliable WebRTC DataChannel (`ordered: false, maxRetransmits: 0`) with BroadcastChannel & HTTP/SSE fallback
- **iOS Safari haptics** via native `<input type="checkbox" switch>` Taptic trigger, Android `navigator.vibrate()`, and optional Web Audio encoder clicks
- **Built-in ISO/IEC 18004 QR SVG encoder** (`pocket.getQRSvg()`)

## Install

```bash
npm i web-pocket
```

## Quick Start

### Desktop Host

```ts
import { createPocket } from 'web-pocket';

const pocket = createPocket({ mode: 'dial', detents: 24, haptics: true });

pocket.on('turn', ({ value, angle, delta, velocity, detent, crossed }) => {
  console.log({ angle, detent, crossed });
});

pocket.on('scrub', ({ x, y, vx, vy, active }) => {
  console.log({ x, y, active });
});

// Render a zero-dependency pairing QR code anywhere
document.querySelector('#qr')!.innerHTML = pocket.getQRSvg({ size: 180 });
```

### Phone Controller

```ts
import { createPocketController } from 'web-pocket';

const room = new URLSearchParams(location.search).get('pocket')!;
const controller = createPocketController({ room, mode: 'dial', detents: 24 });

// Feed pointer deltas into the built-in magnetic detent physics engine
const ev = controller.dial.applyDelta(deltaDeg, dtMs, performance.now());
controller.sendTurn(ev);
```

## API

- `createPocket(options?)` — Creates a desktop host session.
  - `on('turn' | 'scrub' | 'tilt' | 'mode' | 'connect' | 'disconnect', fn)` — Subscribe to real-time controller frames and connection state.
  - `getPairingUrl(origin?)` / `getQRSvg(options?)` — Generate the phone pairing URL and SVG QR code.
  - `setMode('dial' | 'scrub' | 'tilt')` — Switch active controller surface.
  - `sendHaptic('detent' | 'major' | 'lock' | 'switch')` — Trigger haptics on the paired phone.
  - `setAudio(enabled)` / `destroy()`
- `createPocketController(options)` — Creates the phone-side controller with `dial` (`PocketDialEngine`), `scrub` (`PocketScrubEngine`), and `tilt` (`PocketTiltEngine`).

## Local Playground & Real iPhone Testing

```bash
bun install
bun run dev      # Starts playground + LAN pairing server on http://127.0.0.1:5210
bun test         # 10 unit tests (600 assertions)
bun run bench    # Bundle size & 120Hz frame throughput benchmark
```

Connect your iPhone to the same Wi-Fi network as your computer, open `http://localhost:5210`, and scan the live QR code with the iPhone Camera app.

## License

MIT
