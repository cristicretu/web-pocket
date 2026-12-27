import { gzipSync } from 'node:zlib';
import {
  decodeFrame,
  encodeFrame,
  FRAME_BYTES,
  FrameType,
  PocketDialEngine,
  type PocketFrame,
} from '../src/lib/index';

async function measureBundleSize() {
  // 1. Core host runtime (the 1-line `import { createPocket } from 'web-pocket'` developer entry)
  const coreEntry = '/tmp/web-pocket-core-bench.ts';
  await Bun.write(
    coreEntry,
    `export { createPocket } from '${process.cwd()}/src/lib/index.ts';`
  );
  const coreBuild = await Bun.build({
    entrypoints: [coreEntry],
    target: 'browser',
    format: 'esm',
    minify: true,
  });
  if (!coreBuild.success) throw new Error(coreBuild.logs.map((l) => l.message).join('\n'));
  const coreCode = await coreBuild.outputs[0].text();
  const coreRaw = Buffer.byteLength(coreCode, 'utf8');
  const coreGz = gzipSync(Buffer.from(coreCode, 'utf8'), { level: 9 }).byteLength;

  // 2. Full library (host + phone controller + 3 physics engines + QR + WebRTC + haptics)
  const fullBuild = await Bun.build({
    entrypoints: ['src/lib/index.ts'],
    target: 'browser',
    format: 'esm',
    minify: true,
  });
  if (!fullBuild.success) throw new Error(fullBuild.logs.map((l) => l.message).join('\n'));
  const fullCode = await fullBuild.outputs[0].text();
  const fullRaw = Buffer.byteLength(fullCode, 'utf8');
  const fullGz = gzipSync(Buffer.from(fullCode, 'utf8'), { level: 9 }).byteLength;

  return { coreRaw, coreGz, fullRaw, fullGz };
}

function runFrameBench(iterations: number) {
  const dial = new PocketDialEngine({ detents: 24 });
  const txView = new DataView(new ArrayBuffer(FRAME_BYTES));
  const txFrame: PocketFrame = { type: FrameType.Turn, flags: 0, seq: 0, a: 0, b: 0, c: 0, d: 0 };
  const rxFrame: PocketFrame = { type: FrameType.Turn, flags: 0, seq: 0, a: 0, b: 0, c: 0, d: 0 };

  let sink = 0;

  // Warmup
  for (let i = 0; i < 5000; i++) {
    const ev = dial.applyDelta(2.4, 8.33, i);
    txFrame.flags = ev.crossed ? 1 : 0;
    txFrame.seq = i & 0xffff;
    txFrame.a = ev.value;
    txFrame.b = ev.delta;
    txFrame.c = ev.velocity;
    txFrame.d = ev.detent;
    const buf = encodeFrame(txFrame, txView);
    decodeFrame(buf, rxFrame);
    sink += rxFrame.a + rxFrame.d;
  }

  const batch = 100;
  const batches = Math.floor(iterations / batch);
  const batchUs = new Float64Array(batches);

  for (let b = 0; b < batches; b++) {
    const t0 = performance.now();
    for (let j = 0; j < batch; j++) {
      const i = b * batch + j;
      const ev = dial.applyDelta(2.4, 8.33, i);
      txFrame.flags = ev.crossed ? 1 : 0;
      txFrame.seq = i & 0xffff;
      txFrame.a = ev.value;
      txFrame.b = ev.delta;
      txFrame.c = ev.velocity;
      txFrame.d = ev.detent;
      const buf = encodeFrame(txFrame, txView);
      decodeFrame(buf, rxFrame);
      sink += rxFrame.a + rxFrame.d;
    }
    batchUs[b] = ((performance.now() - t0) * 1000) / batch;
  }

  batchUs.sort();
  return {
    p50: batchUs[Math.floor(batches * 0.5)],
    p95: batchUs[Math.floor(batches * 0.95)],
    p99: batchUs[Math.floor(batches * 0.99)],
    sink,
  };
}

const { coreRaw, coreGz, fullRaw, fullGz } = await measureBundleSize();
console.log(`Bundle size (minified ESM, gzip -9):`);
console.log(`  Core runtime (createPocket + zero-backend WebRTC + QR + Audio): ${coreRaw} B raw | ${coreGz} B gz (${(coreGz / 1024).toFixed(2)} KB)  [target < 6.50 KB]`);
console.log(`  Full library (+ controller + 3 physics + haptics): ${fullRaw} B raw | ${fullGz} B gz (${(fullGz / 1024).toFixed(2)} KB)`);

const runs = 7;
const p50s: number[] = [];
const p95s: number[] = [];
const p99s: number[] = [];
let totalSink = 0;

for (let r = 0; r < runs; r++) {
  const res = runFrameBench(50_000);
  p50s.push(res.p50);
  p95s.push(res.p95);
  p99s.push(res.p99);
  totalSink += res.sink;
}

const median = (arr: number[]) => {
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

const medP50 = median(p50s);
const medP95 = median(p95s);
const medP99 = median(p99s);

console.log(`\n120Hz frame encode + decode + dial physics (N=${runs} runs x 50,000 frames):`);
console.log(`  p50: ${medP50.toFixed(4)} µs/frame (${(medP50 / 1000).toFixed(6)} ms)`);
console.log(`  p95: ${medP95.toFixed(4)} µs/frame (${(medP95 / 1000).toFixed(6)} ms)`);
console.log(`  p99: ${medP99.toFixed(4)} µs/frame (${(medP99 / 1000).toFixed(6)} ms)  [target < 100 µs]`);
console.log(`  checksum: ${totalSink.toFixed(1)}`);

if (coreGz >= 6656) {
  console.error(`FAIL: Core runtime gzipped ${coreGz} B exceeds 6656 B target!`);
  process.exit(1);
}
if (medP99 >= 100) {
  console.error(`FAIL: p99 ${medP99.toFixed(3)} µs exceeds 100 µs (0.1ms) target!`);
  process.exit(1);
}
console.log('\nPASS: All size & perf gates satisfied.');
