import type { HapticStyle } from './types';

let sw: HTMLLabelElement | null = null;
let ctx: AudioContext | null = null;

declare global {
  interface Window {
    __soundLog?: Array<{ kind: string; pitch: number; t: number }>;
  }
}

function iosSwitch(): void {
  if (typeof document === 'undefined') return;
  try {
    if (!sw) {
      sw = document.createElement('label');
      const i = document.createElement('input');
      i.type = 'checkbox';
      i.setAttribute('switch', '');
      sw.style.cssText = 'position:fixed;top:-99px;opacity:0;pointer-events:none';
      sw.appendChild(i);
      document.body.appendChild(sw);
    }
    sw.click();
  } catch {}
}

// [f0, f1, durMs, gainPct, delayMs, isTriangle]
const TONES: Record<HapticStyle, number[][]> = {
  detent: [
    [980, 380, 16, 14, 0, 1],
    [2400, 1100, 8, 5, 0, 0],
  ],
  major: [
    [1240, 420, 22, 20, 0, 1],
    [540, 240, 24, 12, 0, 0],
  ],
  lock: [
    [840, 460, 20, 18, 0, 1],
    [1320, 1560, 48, 16, 32, 0],
  ],
  switch: [
    [760, 340, 20, 16, 0, 1],
    [1480, 880, 14, 9, 8, 0],
  ],
  boundary: [[310, 150, 34, 20, 0, 0]],
};

const VIB: Record<HapticStyle, number | number[]> = {
  detent: 8,
  major: 14,
  lock: [10, 28, 16],
  switch: 12,
  boundary: [16, 20, 8],
};

export function playTactileClick(style: HapticStyle = 'detent', pitch = 1): void {
  if (typeof window !== 'undefined' && Array.isArray(window.__soundLog)) {
    window.__soundLog.push({ kind: style, pitch, t: performance.now() });
  }
  if (typeof window === 'undefined') return;
  if (!ctx) {
    const C =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!C) return;
    try {
      ctx = new C();
    } catch {
      return;
    }
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  const now = ctx.currentTime;
  for (const [f0, f1, dur, gain, delay, tri] of TONES[style] ?? TONES.detent) {
    const t = now + delay / 1000;
    const d = dur / 1000;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = tri ? 'triangle' : 'sine';
    o.frequency.setValueAtTime(f0 * pitch, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(40, f1 * pitch), t + d);
    g.gain.setValueAtTime(1e-4, t);
    g.gain.linearRampToValueAtTime(gain / 100, t + 0.0014);
    g.gain.exponentialRampToValueAtTime(1e-4, t + d);
    o.connect(g).connect(ctx.destination);
    o.start(t);
    o.stop(t + d + 0.004);
  }
}

export interface HapticTriggerOptions {
  haptics?: boolean;
  audio?: boolean;
  pitch?: number;
}

export function triggerHaptic(style: HapticStyle = 'detent', opts: HapticTriggerOptions = {}): void {
  if (opts.haptics ?? true) {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(VIB[style] ?? 8);
      } catch {
        iosSwitch();
      }
    } else {
      iosSwitch();
    }
  }
  if (opts.audio) playTactileClick(style, opts.pitch ?? 1);
}
