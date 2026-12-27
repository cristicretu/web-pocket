/**
 * Resilient Headless Chrome Metal WebGL2 QHD (2560x1440 @ 60fps) Cinema Renderer
 *
 * Usage:
 *   bun cinema/render.mjs --preview   # Fast key-shot visual QA PNGs into cinema/preview/
 *   bun cinema/render.mjs             # Full chunked 60fps QHD render -> /Users/giga/fun/web-pocket/web-pocket.mp4
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { TOTAL_FRAMES } from './timeline.mjs';

const DIR = import.meta.dirname;
const ROOT = path.resolve(DIR, '..');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const CHUNK_FRAMES = 240; // 4.0s chunks to keep Metal GPU rock-solid
const CONCURRENCY = 2;
const AUDIO_WAV = path.join(DIR, 'score.wav');
const OUT_MP4 = path.join(ROOT, 'web-pocket.mp4');
const PREVIEW = process.argv.includes('--preview');

const PREVIEW_FRAMES = [
  [18,  '01_macro_qr'],
  [192, '03_keynote_laser'],
  [410, '04_3d_sculpture'],
  [630, '05_turntable_macro'],
  [808, '06_throw_midair'],
  [866, '07_throw_spread'],
  [924, '08_pocket_pop'],
  [992, '09_pocket_endcard'],
];

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
};

function startServer() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
      const abs = path.join(ROOT, urlPath.replace(/^\/+/, ''));
      if (!abs.startsWith(ROOT) || !fs.existsSync(abs) || fs.statSync(abs).isDirectory()) {
        res.writeHead(404);
        res.end('not found');
        return;
      }
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(abs)] || 'application/octet-stream',
        'Cache-Control': 'public, max-age=3600',
      });
      fs.createReadStream(abs).pipe(res);
    });
    srv.listen(0, '127.0.0.1', () => resolve({ srv, port: srv.address().port }));
  });
}

async function launchWorker(port, profileDir) {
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
      '--window-size=2560,1440',
      '--remote-debugging-port=0',
      `--user-data-dir=${profileDir}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] }
  );

  const wsBase = await new Promise((ok, fail) => {
    let errBuf = '';
    const timer = setTimeout(() => fail(new Error('Chrome launch timeout: ' + errBuf)), 20000);
    browser.stderr.on('data', (chunk) => {
      const s = chunk.toString();
      errBuf += s;
      const m = /ws:\/\/\S+/.exec(s);
      if (m) {
        clearTimeout(timer);
        ok(m[0]);
      }
    });
    browser.on('exit', (code) => {
      clearTimeout(timer);
      fail(new Error(`Chrome exited ${code}: ${errBuf}`));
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

  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', {
    width: 2560,
    height: 1440,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await send('Page.navigate', { url: `http://127.0.0.1:${port}/cinema/studio.html` });
  for (let i = 0; i < 120; i++) {
    const r = await send('Runtime.evaluate', { expression: 'Boolean(window.__ready)', returnByValue: true });
    if (r?.result?.value === true) break;
    await new Promise((r) => setTimeout(r, 80));
  }

  const close = async () => {
    try { ws.close(); } catch {}
    try { browser.kill('SIGKILL'); } catch {}
    await new Promise((r) => setTimeout(r, 140));
  };
  return { send, close, errors };
}

async function renderFrame(send, f, format = 'jpeg', quality = 95) {
  const ev = await send(
    'Runtime.evaluate',
    { awaitPromise: true, expression: `window.__renderFrame(${f})`, returnByValue: true },
    15000
  );
  if (ev.exceptionDetails) {
    throw new Error(`Frame ${f} JS error: ${ev.exceptionDetails.exception?.description || ev.exceptionDetails.text}`);
  }
  const shot = await send(
    'Page.captureScreenshot',
    format === 'png' ? { format: 'png' } : { format: 'jpeg', quality },
    12000
  );
  return Buffer.from(shot.data, 'base64');
}

async function runPreview(port) {
  const outDir = path.join(DIR, 'preview');
  fs.mkdirSync(outDir, { recursive: true });
  const tmp = await mkdtemp(path.join(tmpdir(), 'wp-cinema-prev-'));
  const w = await launchWorker(port, path.join(tmp, 'p'));
  try {
    for (const [f, name] of PREVIEW_FRAMES) {
      await writeFile(path.join(outDir, `${name}.png`), await renderFrame(w.send, f, 'png'));
      console.log(`preview: ${name}.png (f=${f}, t=${(f / 60).toFixed(2)}s)`);
    }
    if (w.errors.length > 0) throw new Error(`Studio console errors: ${w.errors.join('; ')}`);
  } finally {
    await w.close();
    await rm(tmp, { recursive: true, force: true }).catch(() => {});
  }
}

async function renderChunkOnce(port, segIdx, startFrame, endFrame, outPath, tmpRoot) {
  const prof = path.join(tmpRoot, `c-${segIdx}-${Date.now()}`);
  const w = await launchWorker(port, prof);
  const tmpMp4 = outPath + '.part.mp4';
  const ff = spawn(
    'ffmpeg',
    [
      '-y', '-loglevel', 'error',
      '-f', 'image2pipe', '-vcodec', 'mjpeg', '-framerate', '60', '-i', '-',
      '-vf', 'scale=in_range=full:out_range=tv,format=yuv420p',
      '-c:v', 'libx264', '-preset', 'medium', '-crf', '15', '-maxrate', '28M', '-bufsize', '56M',
      '-profile:v', 'high', '-level:v', '5.1',
      '-pix_fmt', 'yuv420p', '-color_range', 'tv', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709',
      tmpMp4,
    ],
    { stdio: ['pipe', 'inherit', 'inherit'] }
  );

  const ffDone = new Promise((ok, fail) =>
    ff.on('close', (c) => (c === 0 ? ok() : fail(new Error(`ffmpeg seg ${segIdx} exited ${c}`))))
  );
  const t0 = Date.now();
  try {
    for (let f = startFrame; f < endFrame; f++) {
      const jpg = await renderFrame(w.send, f, 'jpeg', 95);
      if (!ff.stdin.write(jpg)) await new Promise((ok) => ff.stdin.once('drain', ok));
    }
    ff.stdin.end();
    await ffDone;
    if (w.errors.length > 0) throw new Error(`Console errors: ${w.errors.join('; ')}`);
    fs.renameSync(tmpMp4, outPath);
    console.log(
      `[chunk ${String(segIdx).padStart(2, '0')}] ${startFrame}..${endFrame - 1} (${(
        (endFrame - startFrame) /
        ((Date.now() - t0) / 1000)
      ).toFixed(1)} fps)`
    );
  } catch (err) {
    try { ff.kill('SIGKILL'); } catch {}
    throw err;
  } finally {
    await w.close();
    await rm(prof, { recursive: true, force: true }).catch(() => {});
  }
}

async function runFull(port) {
  const segDir = path.join(DIR, '_segments');
  fs.rmSync(segDir, { recursive: true, force: true });
  fs.mkdirSync(segDir, { recursive: true });
  const tmp = await mkdtemp(path.join(tmpdir(), 'wp-cinema-render-'));
  const t0 = Date.now();

  const jobs = [];
  for (let s = 0, idx = 0; s < TOTAL_FRAMES; s += CHUNK_FRAMES, idx++) {
    jobs.push({
      idx,
      s,
      e: Math.min(TOTAL_FRAMES, s + CHUNK_FRAMES),
      path: path.join(segDir, `seg-${String(idx).padStart(2, '0')}.mp4`),
    });
  }

  let cursor = 0;
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      while (cursor < jobs.length) {
        const j = jobs[cursor++];
        for (let a = 1; a <= 3; a++) {
          try {
            await renderChunkOnce(port, j.idx, j.s, j.e, j.path, tmp);
            break;
          } catch (err) {
            console.error(`[chunk ${j.idx}] try ${a}: ${err.message}`);
            if (a === 3) throw err;
          }
        }
      }
    })
  );

  const listPath = path.join(tmp, 'concat.txt');
  await writeFile(listPath, jobs.map((j) => `file '${j.path}'`).join('\n'));

  const ffArgs = ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', listPath];
  if (fs.existsSync(AUDIO_WAV)) {
    ffArgs.push('-i', AUDIO_WAV, '-c:v', 'copy', '-c:a', 'aac', '-b:a', '256k', '-ar', '48000', '-shortest');
  } else {
    ffArgs.push('-c:v', 'copy');
  }
  ffArgs.push('-movflags', '+faststart', OUT_MP4);
  execFileSync('ffmpeg', ffArgs, { stdio: 'inherit' });

  await rm(tmp, { recursive: true, force: true }).catch(() => {});
  await rm(segDir, { recursive: true, force: true }).catch(() => {});
  console.log(
    `DONE: ${OUT_MP4} (${(fs.statSync(OUT_MP4).size / 1048576).toFixed(1)} MB, 2560x1440@60fps QHD) in ${(
      (Date.now() - t0) /
      1000
    ).toFixed(1)}s`
  );
}

const { srv, port } = await startServer();
try {
  if (PREVIEW) await runPreview(port);
  else await runFull(port);
} finally {
  srv.close();
}
process.exit(0);
