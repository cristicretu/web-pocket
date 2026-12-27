/**
 * Deterministic 60fps 2x-Retina frame capturer for BOTH real desktop & real iPhone screens.
 * Captures frames 0..CAPTURE_END_FRAME in parallel across 2 Chrome Metal workers.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildTimeline, CAPTURE_END_FRAME } from './timeline.mjs';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = 'http://127.0.0.1:5210';
const DIR = import.meta.dirname;
const DESKTOP_DIR = join(DIR, 'captures', 'desktop');
const PHONE_DIR = join(DIR, 'captures', 'phone');

mkdirSync(DESKTOP_DIR, { recursive: true });
mkdirSync(PHONE_DIR, { recursive: true });

const pad4 = (n) => String(n).padStart(4, '0');
const { frames, audioEvents, pulseTimes } = buildTimeline();

// Persist pulseTimes & audioEvents so studio.html and compose_audio.mjs share exact sync
await writeFile(
  join(DIR, 'captures', 'meta.json'),
  JSON.stringify({ totalFrames: frames.length, captureEndFrame: CAPTURE_END_FRAME, pulseTimes, audioEvents })
);

async function launchCaptureWorker(target, width, height, scale, profileDir) {
  const browser = spawn(
    CHROME,
    [
      '--headless=new',
      '--no-first-run',
      '--no-default-browser-check',
      '--use-angle=metal',
      '--enable-webgl',
      '--ignore-gpu-blocklist',
      '--hide-scrollbars',
      `--window-size=${width},${height}`,
      '--remote-debugging-port=0',
      `--user-data-dir=${profileDir}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] }
  );

  const wsBase = await new Promise((ok, fail) => {
    let err = '';
    const timer = setTimeout(() => fail(new Error('Chrome launch timeout: ' + err)), 20000);
    browser.stderr.on('data', (chunk) => {
      const s = chunk.toString();
      err += s;
      const m = /ws:\/\/\S+/.exec(s);
      if (m) {
        clearTimeout(timer);
        ok(m[0]);
      }
    });
    browser.on('exit', (code) => {
      clearTimeout(timer);
      fail(new Error(`Chrome exited ${code}: ${err}`));
    });
  });

  const tabs = await (await fetch(wsBase.replace('ws://', 'http://').replace(/\/devtools.*/, '/json'))).json();
  const ws = new WebSocket(tabs.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((ok, fail) => {
    ws.onopen = ok;
    ws.onerror = fail;
  });

  let id = 0;
  const pending = new Map();
  const errors = [];
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { ok, fail, timer } = pending.get(msg.id);
      clearTimeout(timer);
      pending.delete(msg.id);
      if (msg.error) fail(new Error(msg.error.message));
      else ok(msg.result);
    } else if (msg.method === 'Runtime.exceptionThrown') {
      errors.push(msg.params?.exceptionDetails?.text || 'exception');
    } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
      errors.push(msg.params.args?.map((a) => a.value || a.description).join(' '));
    }
  };

  const send = (method, params = {}, timeoutMs = 15000) =>
    new Promise((ok, fail) => {
      const mid = ++id;
      const timer = setTimeout(() => {
        pending.delete(mid);
        fail(new Error(`CDP timeout on ${method}`));
      }, timeoutMs);
      pending.set(mid, { ok, fail, timer });
      ws.send(JSON.stringify({ id: mid, method, params }));
    });

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: scale,
    mobile: false,
  });

  await send('Page.navigate', { url: `${BASE}/?capture=${target}` });
  for (let i = 0; i < 80; i++) {
    const r = await send('Runtime.evaluate', { expression: 'Boolean(window.__captureReady)', returnByValue: true });
    if (r?.result?.value === true) break;
    await new Promise((r) => setTimeout(r, 80));
  }
  await send('Runtime.evaluate', {
    expression: `Promise.all([
      document.fonts ? document.fonts.ready : Promise.resolve(),
      ...Array.from(document.images).map(i => i.complete ? 1 : new Promise(r => { i.onload = r; i.onerror = r; }))
    ])`,
    awaitPromise: true,
  });

  const close = async () => {
    try { ws.close(); } catch {}
    try { browser.kill('SIGKILL'); } catch {}
    await new Promise((r) => setTimeout(r, 120));
  };

  return { send, close, errors };
}

async function captureTarget(target, outDir, width, height, scale, tmpRoot) {
  const t0 = Date.now();
  const todo = [];
  for (let f = 0; f <= CAPTURE_END_FRAME; f += 2) {
    const outPath = join(outDir, `f-${pad4(f)}.jpg`);
    if (existsSync(outPath) && !process.argv.includes('--force')) continue;
    todo.push({ f, outPath });
  }
  if (todo.length === 0) {
    console.log(`[capture:${target}] all frames cached`);
    return;
  }

  // Recycle Chrome every 140 captured frames to prevent headless GPU stalls
  const BATCH = 140;
  for (let start = 0; start < todo.length; start += BATCH) {
    const slice = todo.slice(start, start + BATCH);
    const prof = join(tmpRoot, `${target}-${start}-${Date.now()}`);
    const w = await launchCaptureWorker(target, width, height, scale, prof);
    try {
      for (const { f, outPath } of slice) {
        const st = frames[f];
        await w.send('Runtime.evaluate', {
          expression: `(() => { window.__setCaptureState(${JSON.stringify(st)}); return new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); })()`,
          awaitPromise: true,
        });
        const { data } = await w.send('Page.captureScreenshot', { format: 'jpeg', quality: 94 });
        await writeFile(outPath, Buffer.from(data, 'base64'));
        if (f % 120 === 0) {
          console.log(`[capture:${target}] f=${f}/${CAPTURE_END_FRAME} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
        }
      }
      if (w.errors.length > 0) {
        throw new Error(`${target} console errors: ${w.errors.join('; ')}`);
      }
    } finally {
      await w.close();
      await rm(prof, { recursive: true, force: true }).catch(() => {});
    }
  }
  console.log(`[capture:${target}] DONE in ${((Date.now() - t0) / 1000).toFixed(1)}s (0 console errors)`);
}

const tmpRoot = await mkdtemp(join(tmpdir(), 'wp-cap-'));
try {
  // Capture Desktop (1920x1200 @ 1.5x of 1280x800 -> crisp 16:10 Retina!)
  // and Phone (670x1410 @ 2.5x of 268x564 -> crisp 3x-grade iPhone Retina!) IN PARALLEL!
  await Promise.all([
    captureTarget('desktop', DESKTOP_DIR, 1280, 800, 1.5, tmpRoot),
    captureTarget('phone', PHONE_DIR, 268, 564, 2.5, tmpRoot),
  ]);
} finally {
  await rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
}
process.exit(0);
