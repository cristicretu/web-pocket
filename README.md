# web-pocket

Turn any iPhone into a 120fps wireless haptic dial, trackpad, or gyroscope controller for desktop websites. Scan a QR code with the native Camera app — no app install, no backend required.

Live demo: [web-pocket.cretu.dev](https://web-pocket.cretu.dev)

- **Edge + P2P WebRTC** — upgrades automatically to direct peer-to-peer WebRTC DataChannel (`ordered: false, maxRetransmits: 0`), with BroadcastChannel for same-device previews and a 45-line self-hostable Cloudflare Durable Object relay (`relay/`) via `relayUrl`
- **20-byte binary frames** with 16-bit sequence wrap protection (`~0.1 µs` decode)
- **iOS Safari haptics** via native `<input type="checkbox" switch>` Taptic trigger, Android `navigator.vibrate()`, and optional Web Audio encoder clicks
- **Built-in ISO/IEC 18004 QR SVG encoder** (`pocket.getQRSvg()`), `0` runtime dependencies

## Install

```bash
npm i @cristicretu/web-pocket
```

## Quick Start

### Desktop Host

```ts
import { createPocket } from '@cristicretu/web-pocket';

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
import { createPocketController } from '@cristicretu/web-pocket';

const room = new URLSearchParams(location.search).get('pocket')!;
const controller = createPocketController({ room, mode: 'dial', detents: 24 });

// Feed pointer deltas into the built-in magnetic detent physics engine
const ev = controller.dial.applyDelta(deltaDeg, dtMs, performance.now());
controller.sendTurn(ev);
```

## API

- `createPocket(options?)` — Creates a desktop host session.
  - `on('turn' | 'scrub' | 'tilt' | 'mode' | 'sync' | 'connect' | 'disconnect', fn)` — Subscribe to real-time controller frames and connection state.
  - `getPairingUrl(origin?)` / `getQRSvg(options?)` — Generate the phone pairing URL and SVG QR code.
  - `setMode('dial' | 'scrub' | 'tilt')` / `sendSync(code)` — Sync mode or custom scene state over the DataChannel.
  - `sendHaptic('detent' | 'major' | 'lock' | 'switch' | 'boundary')` — Trigger haptics on the paired phone.
  - `setAudio(enabled)` / `destroy()`
- `createPocketController(options)` — Creates the phone-side controller with `dial` (`PocketDialEngine`), `scrub` (`PocketScrubEngine`), and `tilt` (`PocketTiltEngine`).

## Local Development

```bash
bun install
bun run dev      # Playground + local LAN QR pairing on http://127.0.0.1:5210
bun test         # Unit tests
bun run bench    # Bundle size & 120Hz frame throughput benchmark
```

## License

MIT
