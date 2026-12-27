import { spawn } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const SLOW = 2.0; // 2x time-dilation -> >= 700 unique QHD frames -> locked 60.000fps!
const URL = `http://localhost:5210/?clean=1&slow=${SLOW}`;
const PORT = 9258;
const TMP = '/tmp/web-pocket-frames';
const USER_DATA = `/tmp/chrome-rec-wp-${Date.now()}`;
const OUT = '/Users/giga/fun/web-pocket/web-pocket.mp4';

rmSync(TMP, { recursive: true, force: true });
mkdirSync(TMP, { recursive: true });

// Pure PCM 48kHz stereo WAV synthesizer matching src/lib/haptics.ts encoder clicks (crisp, non-clipping)
function synthesizeWav(events, totalSeconds) {
  const sampleRate = 48000;
  const totalSamples = Math.ceil((totalSeconds + 0.4) * sampleRate);
  const buf = new Float32Array(totalSamples);

  const specs = {
    detent: [
      { type: 'triangle', f0: 980, f1: 380, dur: 0.02, amp: 0.62, delay: 0 },
      { type: 'sine', f0: 2400, f1: 1100, dur: 0.011, amp: 0.28, delay: 0 },
    ],
    major: [
      { type: 'triangle', f0: 1240, f1: 420, dur: 0.026, amp: 0.74, delay: 0 },
      { type: 'sine', f0: 540, f1: 240, dur: 0.03, amp: 0.42, delay: 0 },
    ],
    lock: [
      { type: 'triangle', f0: 840, f1: 460, dur: 0.025, amp: 0.66, delay: 0 },
      { type: 'sine', f0: 1320, f1: 1560, dur: 0.058, amp: 0.54, delay: 0.034 },
    ],
    switch: [
      { type: 'triangle', f0: 760, f1: 340, dur: 0.025, amp: 0.64, delay: 0 },
      { type: 'sine', f0: 1480, f1: 880, dur: 0.018, amp: 0.36, delay: 0.008 },
    ],
    boundary: [{ type: 'sine', f0: 310, f1: 150, dur: 0.038, amp: 0.6, delay: 0 }],
  };

  for (const ev of events) {
    const partials = specs[ev.kind] || specs.detent;
    const pitch = ev.pitch || 1;

    for (const sp of partials) {
      const startSample = Math.round((ev.sec + (sp.delay || 0)) * sampleRate);
      if (startSample < 0 || startSample >= totalSamples) continue;

      const len = Math.floor(sp.dur * sampleRate);
      let phase = 0;
      for (let i = 0; i < len && startSample + i < totalSamples; i++) {
        const p = i / len;
        const freq = sp.f0 * pitch * Math.pow(sp.f1 / sp.f0, p);
        phase += (2 * Math.PI * freq) / sampleRate;

        const attack = Math.min(1, i / (0.0014 * sampleRate));
        const decay = Math.pow(0.001, p);
        const env = attack * decay * sp.amp;

        let sample;
        if (sp.type === 'triangle') {
          const norm = (((phase / (2 * Math.PI)) % 1) + 1) % 1;
          sample = 4 * Math.abs(norm - 0.5) - 1;
        } else {
          sample = Math.sin(phase);
        }
        buf[startSample + i] += sample * env;
      }
    }
  }

  // Soft limiter + 16-bit PCM stereo WAV (guaranteed non-clipping below -1.5 dBFS)
  const numChannels = 2;
  const dataSize = totalSamples * numChannels * 2;
  const wav = Buffer.alloc(44 + dataSize);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + dataSize, 4);
  wav.write('WAVE', 8);
  wav.write('fmt ', 12);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(numChannels, 22);
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(sampleRate * numChannels * 2, 28);
  wav.writeUInt16LE(numChannels * 2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(dataSize, 40);

  let offset = 44;
  for (let i = 0; i < totalSamples; i++) {
    const clipped = Math.tanh(buf[i]) * 0.82;
    const int16 = Math.max(-32767, Math.min(32767, Math.round(clipped * 32767)));
    wav.writeInt16LE(int16, offset);
    wav.writeInt16LE(int16, offset + 2);
    offset += 4;
  }
  return wav;
}

const chrome = spawn(
  CHROME,
  [
    '--headless=new',
    `--remote-debugging-port=${PORT}`,
    '--window-size=1280,720',
    '--force-device-scale-factor=2',
    '--enable-webgl',
    '--use-gl=angle',
    '--use-angle=metal',
    '--ignore-gpu-blocklist',
    '--disable-gpu-sandbox',
    '--hide-scrollbars',
    '--disable-gpu-vsync',
    '--autoplay-policy=no-user-gesture-required',
    `--user-data-dir=${USER_DATA}`,
    'about:blank',
  ],
  { stdio: 'ignore' }
);

async function waitForWs() {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      const tabs = await res.json();
      const page = tabs.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) return page.webSocketDebuggerUrl;
    } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('Chrome CDP did not start');
}

try {
  const wsUrl = await waitForWs();
  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => {
    ws.onopen = res;
    ws.onerror = rej;
  });

  let nextId = 1;
  const pending = new Map();
  const frames = [];
  const writePromises = [];
  const consoleErrors = [];

  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      if (ws.readyState !== 1) return reject(new Error(`WS closed calling ${method}`));
      const id = nextId++;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });

  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
    } else if (msg.method === 'Page.screencastFrame') {
      const { data, metadata, sessionId } = msg.params;
      const idx = frames.length;
      const file = join(TMP, `f_${String(idx).padStart(5, '0')}.jpg`);
      frames.push({ file, ts: metadata.timestamp });
      writePromises.push(writeFile(file, Buffer.from(data, 'base64')));
      send('Page.screencastFrameAck', { sessionId }).catch(() => {});
    } else if (msg.method === 'Runtime.exceptionThrown') {
      consoleErrors.push(msg.params?.exceptionDetails?.text || 'Runtime exception');
    } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
      consoleErrors.push(msg.params.args?.map((a) => a.value || a.description).join(' '));
    }
  };

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Animation.enable');
  await send('Animation.setPlaybackRate', { playbackRate: 1 / SLOW });
  await send('Emulation.setDeviceMetricsOverride', {
    width: 1280,
    height: 720,
    deviceScaleFactor: 2,
    mobile: false,
  });

  await send('Page.navigate', { url: URL });

  for (let i = 0; i < 60; i++) {
    const ready = await send('Runtime.evaluate', {
      expression: `Boolean(document.querySelector('[data-playground-ready]') && document.querySelector('[data-phone-controller]'))`,
      returnByValue: true,
    });
    if (ready?.result?.value === true) break;
    await new Promise((r) => setTimeout(r, 150));
  }
  await send('Runtime.evaluate', {
    expression: `Promise.all([
      document.fonts ? document.fonts.ready : Promise.resolve(),
      ...Array.from(document.images).map((img) => img.complete ? Promise.resolve() : new Promise((r) => { img.onload = r; img.onerror = r; }))
    ])`,
    awaitPromise: true,
  });
  await new Promise((r) => setTimeout(r, 400));

  await send('Runtime.evaluate', { expression: `window.__soundLog = [];` });
  await new Promise((r) => setTimeout(r, 150));

  await send('Page.startScreencast', {
    format: 'jpeg',
    quality: 92,
    maxWidth: 2560,
    maxHeight: 1440,
    everyNthFrame: 1,
  });

  await new Promise((r) => setTimeout(r, 120 * SLOW));

  const syncEval = await send('Runtime.evaluate', {
    expression: `
      (() => {
        const nowEpoch = Date.now() / 1000;
        const nowPerf = performance.now();
        window.__soundLog = [];
        window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', key: ' ', bubbles: true }));
        return JSON.stringify({ nowEpoch, nowPerf });
      })()
    `,
    returnByValue: true,
  });
  const { nowEpoch, nowPerf } = JSON.parse(syncEval.result.value);

  const totalWaitMs = Math.round(14350 * SLOW);
  let waited = 0;
  while (waited < totalWaitMs) {
    const chunk = Math.min(3500, totalWaitMs - waited);
    await new Promise((r) => setTimeout(r, chunk));
    waited += chunk;
    if (waited < totalWaitMs) {
      await send('Runtime.evaluate', { expression: '1' });
    }
  }

  const logEval = await send('Runtime.evaluate', {
    expression: `JSON.stringify(window.__soundLog || [])`,
    returnByValue: true,
  });
  const soundEvents = JSON.parse(logEval.result.value);

  await send('Page.stopScreencast');
  await Promise.all(writePromises);
  ws.close();

  console.log(`Captured ${frames.length} unique QHD frames, ${soundEvents.length} tactile sound events, ${consoleErrors.length} console errors`);
  if (consoleErrors.length > 0) {
    console.error('Console errors:', consoleErrors);
    throw new Error(`Found ${consoleErrors.length} console errors`);
  }
  if (frames.length < 700) {
    console.warn(`Note: captured ${frames.length} frames (target >= 700)`);
  }

  const lines = [];
  let totalDur = 0;
  const firstFrameTs = frames[0].ts;
  for (let i = 0; i < frames.length; i++) {
    const rawDur =
      i < frames.length - 1
        ? Math.max(0.008, Math.min(3.0 * SLOW, frames[i + 1].ts - frames[i].ts))
        : 0.45 * SLOW;
    const dur = rawDur / SLOW;
    totalDur += dur;
    lines.push(`file '${frames[i].file}'`);
    lines.push(`duration ${dur.toFixed(6)}`);
  }
  lines.push(`file '${frames[frames.length - 1].file}'`);
  const listFile = join(TMP, 'list.txt');
  writeFileSync(listFile, lines.join('\n'));

  const alignedEvents = soundEvents.map((e) => {
    const eventEpoch = nowEpoch + (e.t - nowPerf) / 1000;
    return { kind: e.kind, pitch: e.pitch || 1, sec: (eventEpoch - firstFrameTs) / SLOW };
  });

  const wavFile = join(TMP, 'audio.wav');
  writeFileSync(wavFile, synthesizeWav(alignedEvents, totalDur));

  const ff = spawn(
    'ffmpeg',
    [
      '-y',
      '-f', 'concat',
      '-safe', '0',
      '-i', listFile,
      '-i', wavFile,
      '-vf', 'scale=2560:1440:flags=lanczos,fps=60,setsar=1',
      '-c:v', 'libx264',
      '-preset', 'slow',
      '-crf', '12',
      '-pix_fmt', 'yuv420p',
      '-c:a', 'aac',
      '-b:a', '192k',
      '-ar', '48000',
      '-shortest',
      '-movflags', '+faststart',
      OUT,
    ],
    { stdio: 'inherit' }
  );

  await new Promise((res, rej) => {
    ff.on('exit', (code) => (code === 0 ? res() : rej(new Error(`ffmpeg exited ${code}`))));
  });
  console.log(`Saved ${OUT} (${totalDur.toFixed(2)}s, 2560x1440@60fps QHD + 48kHz AAC)`);
} finally {
  chrome.kill('SIGTERM');
  rmSync(TMP, { recursive: true, force: true });
  rmSync(USER_DATA, { recursive: true, force: true });
}
