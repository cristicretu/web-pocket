import React, { useEffect, useRef } from 'react';
import { PocketMark } from '../PocketMark';

export interface KeynoteDemoProps {
  slideIndex: number;
  laserX: number;
  laserY: number;
  laserActive: boolean;
  laserTrail?: Array<{ x: number; y: number; alpha: number }>;
  fullBleed?: boolean;
}

export const TOTAL_SLIDES = 4;

export const KeynoteDemo: React.FC<KeynoteDemoProps> = ({
  slideIndex,
  laserX,
  laserY,
  laserActive,
  laserTrail,
  fullBleed = false,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const trailRef = useRef<Array<{ x: number; y: number; t: number }>>([]);
  const smoothPosRef = useRef<{ x: number; y: number; init: boolean }>({ x: 0.5, y: 0.5, init: false });
  const latestRef = useRef({ x: laserX, y: laserY, active: laserActive, externalTrail: laserTrail });
  latestRef.current = { x: laserX, y: laserY, active: laserActive, externalTrail: laserTrail };

  const idx = ((slideIndex % TOTAL_SLIDES) + TOTAL_SLIDES) % TOTAL_SLIDES;

  useEffect(() => {
    let raf = 0;
    const render = () => {
      const canvas = canvasRef.current;
      if (canvas) {
        const rect = canvas.getBoundingClientRect();
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const w = Math.max(1, Math.round(rect.width * dpr));
        const h = Math.max(1, Math.round(rect.height * dpr));
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
        }
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.clearRect(0, 0, w, h);
          const now = performance.now();
          const cur = latestRef.current;

          if (cur.externalTrail) {
            const tr = cur.externalTrail;
            for (let i = 1; i < tr.length; i++) {
              const p0 = tr[i - 1];
              const p1 = tr[i];
              ctx.beginPath();
              ctx.moveTo(p0.x * w, p0.y * h);
              ctx.lineTo(p1.x * w, p1.y * h);
              ctx.strokeStyle = `rgba(255, 79, 0, ${(p1.alpha * p1.alpha * 0.68).toFixed(3)})`;
              ctx.lineWidth = (2.4 + p1.alpha * 5.2) * dpr;
              ctx.lineCap = 'round';
              ctx.stroke();
            }
          } else {
            const sm = smoothPosRef.current;
            if (cur.active) {
              if (!sm.init) {
                sm.x = cur.x;
                sm.y = cur.y;
                sm.init = true;
              } else {
                sm.x += (cur.x - sm.x) * 0.48;
                sm.y += (cur.y - sm.y) * 0.48;
              }
              const px = sm.x * w;
              const py = sm.y * h;
              const trail = trailRef.current;
              const last = trail[trail.length - 1];
              if (!last || Math.hypot(px - last.x, py - last.y) > 1.5 * dpr) {
                trail.push({ x: px, y: py, t: now });
              } else {
                last.t = now;
              }
            } else {
              sm.init = false;
            }
            const maxAge = 280;
            const trail = trailRef.current.filter((p) => now - p.t < maxAge);
            trailRef.current = trail;
            for (let i = 1; i < trail.length; i++) {
              const p0 = trail[i - 1];
              const p1 = trail[i];
              const age = 1 - (now - p1.t) / maxAge;
              if (age <= 0) continue;
              ctx.beginPath();
              ctx.moveTo(p0.x, p0.y);
              ctx.lineTo(p1.x, p1.y);
              ctx.strokeStyle = `rgba(255, 79, 0, ${(age * age * 0.62).toFixed(3)})`;
              ctx.lineWidth = (2.2 + age * 4.8) * dpr;
              ctx.lineCap = 'round';
              ctx.stroke();
            }
          }

          if (cur.active) {
            const px = (cur.externalTrail ? cur.x : smoothPosRef.current.x) * w;
            const py = (cur.externalTrail ? cur.y : smoothPosRef.current.y) * h;
            const glow = ctx.createRadialGradient(px, py, 0, px, py, 32 * dpr);
            glow.addColorStop(0, 'rgba(255, 79, 0, 0.56)');
            glow.addColorStop(0.45, 'rgba(255, 79, 0, 0.16)');
            glow.addColorStop(1, 'rgba(255, 79, 0, 0)');
            ctx.fillStyle = glow;
            ctx.beginPath();
            ctx.arc(px, py, 32 * dpr, 0, Math.PI * 2);
            ctx.fill();

            ctx.fillStyle = '#ff4f00';
            ctx.beginPath();
            ctx.arc(px, py, 6.2 * dpr, 0, Math.PI * 2);
            ctx.fill();

            ctx.fillStyle = '#ffffff';
            ctx.beginPath();
            ctx.arc(px, py, 2.6 * dpr, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
      raf = requestAnimationFrame(render);
    };
    raf = requestAnimationFrame(render);
    return () => cancelAnimationFrame(raf);
  }, []);

  return (
    <div className="keynote-deck" data-demo="keynote" data-fullbleed={fullBleed}>
      <div className="keynote-viewport">
        {/* Slide 1: Architectural Hero Slide with Original web-pocket Emblem */}
        <div className="slide slide-light" data-pos={idx === 0 ? 'active' : idx > 0 ? 'prev' : 'next'}>
          <div className="slide-hero">
            <PocketMark size={64} color="#111110" accent="#ff4f00" className="slide-pocket-mark" />
            <h1 className="slide-h1">web-pocket</h1>
            <p className="slide-lead">Your iPhone is a controller.</p>
          </div>
          <span className="slide-num tabular">01 / 04</span>
        </div>

        {/* Slide 2: Dieter Rams Spec Sheet */}
        <div className="slide slide-paper" data-pos={idx === 1 ? 'active' : idx > 1 ? 'prev' : 'next'}>
          <div className="slide-specs">
            <div className="spec-col">
              <span className="spec-big tabular">4.9</span>
              <span className="spec-unit">KB gzipped</span>
            </div>
            <div className="spec-col">
              <span className="spec-big tabular spec-accent">120</span>
              <span className="spec-unit">Hz WebRTC</span>
            </div>
            <div className="spec-col">
              <span className="spec-big tabular">0</span>
              <span className="spec-unit">apps to install</span>
            </div>
          </div>
          <span className="slide-num tabular">02 / 04</span>
        </div>

        {/* Slide 3: Full-bleed Architectural Studio Interior */}
        <div className="slide slide-photo" data-pos={idx === 2 ? 'active' : idx > 2 ? 'prev' : 'next'}>
          <img src="/studio.jpg" alt="Studio interior" className="slide-photo-img" />
          <span className="slide-num slide-num-inv tabular">03 / 04</span>
        </div>

        {/* Slide 4: Obsidian Install Slide */}
        <div className="slide slide-dark" data-pos={idx === 3 ? 'active' : 'next'}>
          <div className="slide-install">
            <span className="slide-cmd">npm i @cristicretu/web-pocket</span>
            <span className="slide-cursor" />
          </div>
          <span className="slide-num slide-num-inv tabular">04 / 04</span>
        </div>

        <canvas ref={canvasRef} className="laser-canvas" />
      </div>

      {!fullBleed && (
        <div className="slide-dots" aria-hidden="true">
          {Array.from({ length: TOTAL_SLIDES }, (_, i) => (
            <span key={i} className="slide-dot" data-active={i === idx} />
          ))}
        </div>
      )}
    </div>
  );
};
