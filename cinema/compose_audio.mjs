/**
 * Procedural 48kHz Stereo Cinema Audio Synthesizer for web-pocket.
 * Layers:
 *  1. Subtle Teenage Engineering / Braun warm major-9th ambient analog harmonic bed
 *  2. Tactile close-mic physical hardware foley (QR latch, Keynote clicker, rotary detents,
 *     velocity-bent vinyl harmonic swell, velvet air-shutter camera transitions)
 *  3. Soft peak limiter guaranteeing crisp, intimate, zero-clipping output (~ -4.5 dBFS)
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { TOTAL_SECONDS } from './timeline.mjs';

const DIR = import.meta.dirname;
const meta = JSON.parse(readFileSync(join(DIR, 'captures', 'meta.json'), 'utf8'));
const SR = 48000;
const TOTAL_SAMPLES = Math.ceil(TOTAL_SECONDS * SR);

const L = new Float32Array(TOTAL_SAMPLES);
const R = new Float32Array(TOTAL_SAMPLES);

// Deterministic PRNG for warm velvet noise transients
let seed = 1337;
const rand = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return (seed / 0xffffffff) * 2 - 1;
};

// 1. Warm restrained analog Rhodes / Braun studio pad bed (subtle, airy, never cheesy!)
// Chord progression: Fmaj9 (0..5.4s) -> Cmaj9 (5.4..9.0s) -> Dmin9 (9.0..12.6s) -> Fmaj9 resolve (12.6..16.0s)
const CHORDS = [
  { start: 0.0, end: 5.4, freqs: [174.61, 220.0, 261.63, 329.63, 392.0] },
  { start: 5.4, end: 9.0, freqs: [130.81, 196.0, 246.94, 293.66, 329.63] },
  { start: 9.0, end: 12.4, freqs: [146.83, 220.0, 261.63, 329.63, 349.23] },
  { start: 12.4, end: 17.5, freqs: [174.61, 220.0, 261.63, 329.63, 523.25] },
];

for (const chord of CHORDS) {
  const s0 = Math.max(0, Math.floor((chord.start - 0.15) * SR));
  const s1 = Math.min(TOTAL_SAMPLES, Math.floor((chord.end + 0.35) * SR));
  for (let n = 0; n < chord.freqs.length; n++) {
    const fBase = chord.freqs[n];
    const pan = (n / (chord.freqs.length - 1) - 0.5) * 0.45; // subtle stereo width
    const gL = Math.cos(((pan + 1) * Math.PI) / 4);
    const gR = Math.sin(((pan + 1) * Math.PI) / 4);
    const voiceAmp = n === 0 ? 0.055 : 0.032;

    let ph = n * 1.1;
    for (let i = s0; i < s1; i++) {
      const t = i / SR;
      // Smooth crossfade envelope
      const fadeIn = Math.min(1, Math.max(0, (t - chord.start + 0.15) / 0.55));
      const fadeOut = Math.min(1, Math.max(0, (chord.end + 0.25 - t) / 0.65));
      const masterFadeOut = t > 16.1 ? Math.max(0, (17.5 - t) / 1.4) : 1;
      const env = fadeIn * fadeOut * masterFadeOut;

      // Subtle turntable pitch-bend vibrato during Act IV (9.2..12.1s)!
      let bend = 1.0;
      if (t >= 9.22 && t <= 12.1) {
        const u = (t - 9.22) / 2.88;
        bend = 1.0 + Math.sin(u * Math.PI * 2.2) * 0.018;
      }

      ph += (2 * Math.PI * fBase * bend) / SR;
      // Warm Rhodes-like fundamental + gentle 2nd harmonic
      const sig = (Math.sin(ph) * 0.82 + Math.sin(ph * 2) * 0.14 + Math.sin(ph * 3) * 0.04) * env * voiceAmp;
      L[i] += sig * gL;
      R[i] += sig * gR;
    }
  }
}

// 2. Crisp close-mic hardware foley events synced to exact frame timestamps
const SPECS = {
  detent: [
    { type: 'tri', f0: 1080, f1: 390, dur: 0.018, amp: 0.46, delay: 0, pan: 0.18 },
    { type: 'sine', f0: 2600, f1: 1200, dur: 0.009, amp: 0.22, delay: 0, pan: 0.18 },
    { type: 'noise', f0: 3200, f1: 1800, dur: 0.006, amp: 0.12, delay: 0, pan: 0.15 },
  ],
  major: [
    { type: 'tri', f0: 1320, f1: 420, dur: 0.025, amp: 0.56, delay: 0, pan: 0.16 },
    { type: 'sine', f0: 520, f1: 210, dur: 0.028, amp: 0.34, delay: 0, pan: 0.12 },
    { type: 'noise', f0: 3600, f1: 1500, dur: 0.007, amp: 0.14, delay: 0, pan: 0.15 },
  ],
  lock: [
    { type: 'tri', f0: 880, f1: 440, dur: 0.022, amp: 0.52, delay: 0, pan: 0.22 },
    { type: 'sine', f0: 1046.5, f1: 1318.5, dur: 0.14, amp: 0.34, delay: 0.036, pan: -0.05 },
    { type: 'sine', f0: 1568.0, f1: 1568.0, dur: 0.18, amp: 0.18, delay: 0.064, pan: -0.15 },
  ],
  clicker: [
    { type: 'tri', f0: 920, f1: 320, dur: 0.022, amp: 0.54, delay: 0, pan: 0.24 },
    { type: 'sine', f0: 210, f1: 120, dur: 0.032, amp: 0.38, delay: 0.002, pan: 0.2 },
    { type: 'noise', f0: 4200, f1: 2000, dur: 0.008, amp: 0.18, delay: 0, pan: 0.24 },
  ],
  switch: [
    { type: 'tri', f0: 780, f1: 350, dur: 0.024, amp: 0.48, delay: 0, pan: 0.0 },
    { type: 'sine', f0: 1560, f1: 920, dur: 0.018, amp: 0.26, delay: 0.009, pan: 0.0 },
  ],
  whoosh: [
    { type: 'whoosh', f0: 240, f1: 980, dur: 0.34, amp: 0.14, delay: -0.08, pan: 0.0 },
  ],
  flick: [
    { type: 'whoosh', f0: 420, f1: 1800, dur: 0.16, amp: 0.24, delay: 0, pan: 0.28 },
    { type: 'tri', f0: 680, f1: 1120, dur: 0.032, amp: 0.34, delay: 0.01, pan: 0.24 },
  ],
  land: [
    { type: 'sine', f0: 195, f1: 88, dur: 0.055, amp: 0.44, delay: 0, pan: -0.22 },
    { type: 'noise', f0: 2400, f1: 900, dur: 0.022, amp: 0.16, delay: 0, pan: -0.22 },
  ],
  end_chime: [
    { type: 'sine', f0: 523.25, f1: 523.25, dur: 0.72, amp: 0.2, delay: 0, pan: -0.14 },
    { type: 'sine', f0: 659.25, f1: 659.25, dur: 0.82, amp: 0.17, delay: 0.05, pan: 0.14 },
    { type: 'sine', f0: 1046.5, f1: 1046.5, dur: 0.95, amp: 0.13, delay: 0.1, pan: 0.0 },
  ],
};

for (const ev of meta.audioEvents) {
  const partials = SPECS[ev.kind] || SPECS.detent;
  const pitch = ev.pitch || 1.0;

  for (const sp of partials) {
    const startSample = Math.round((ev.t + (sp.delay || 0)) * SR);
    const len = Math.floor(sp.dur * SR);
    const gL = Math.cos(((sp.pan + 1) * Math.PI) / 4);
    const gR = Math.sin(((sp.pan + 1) * Math.PI) / 4);

    let ph = 0;
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const idx = startSample + i;
      if (idx < 0 || idx >= TOTAL_SAMPLES) continue;
      const p = i / len;

      let sample = 0;
      if (sp.type === 'whoosh') {
        const env = Math.sin(p * Math.PI) * Math.sin(p * Math.PI);
        const raw = rand();
        const alpha = 0.02 + 0.06 * Math.sin(p * Math.PI);
        lp += (raw - lp) * alpha;
        sample = lp * env * sp.amp * 2.2;
      } else if (sp.type === 'noise') {
        const decay = Math.pow(0.002, p);
        const raw = rand();
        lp += (raw - lp) * 0.35;
        sample = (raw - lp) * decay * sp.amp;
      } else {
        const freq = sp.f0 * pitch * Math.pow(sp.f1 / sp.f0, p);
        ph += (2 * Math.PI * freq) / SR;
        const attack = Math.min(1, i / (0.0014 * SR));
        const decay = Math.pow(0.0009, p);
        const env = attack * decay * sp.amp;
        if (sp.type === 'tri') {
          const norm = (((ph / (2 * Math.PI)) % 1) + 1) % 1;
          sample = (4 * Math.abs(norm - 0.5) - 1) * env;
        } else {
          sample = Math.sin(ph) * env;
        }
      }
      L[idx] += sample * gL;
      R[idx] += sample * gR;
    }
  }
}

// 3. Soft stereo limiter + 16-bit PCM WAV export
const dataSize = TOTAL_SAMPLES * 4;
const wav = Buffer.alloc(44 + dataSize);
wav.write('RIFF', 0);
wav.writeUInt32LE(36 + dataSize, 4);
wav.write('WAVE', 8);
wav.write('fmt ', 12);
wav.writeUInt32LE(16, 16);
wav.writeUInt16LE(1, 20);
wav.writeUInt16LE(2, 22);
wav.writeUInt32LE(SR, 24);
wav.writeUInt32LE(SR * 4, 28);
wav.writeUInt16LE(4, 32);
wav.writeUInt16LE(16, 34);
wav.write('data', 36);
wav.writeUInt32LE(dataSize, 40);

let off = 44;
for (let i = 0; i < TOTAL_SAMPLES; i++) {
  const sL = Math.tanh(L[i] * 1.05) * 0.78;
  const sR = Math.tanh(R[i] * 1.05) * 0.78;
  wav.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(sL * 32767))), off);
  wav.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(sR * 32767))), off + 2);
  off += 4;
}

const outPath = join(DIR, 'score.wav');
writeFileSync(outPath, wav);
console.log(`Saved ${outPath} (${TOTAL_SECONDS.toFixed(1)}s, 48kHz stereo, ${meta.audioEvents.length} foley events)`);
