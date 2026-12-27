import React, { useEffect, useRef } from 'react';

export interface TurntableDemoProps {
  angle: number;    // degrees
  velocity: number; // rev/s
}

export const TurntableDemo: React.FC<TurntableDemoProps> = ({ angle, velocity }) => {
  const waveRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef({ angle, velocity });
  stateRef.current = { angle, velocity };

  useEffect(() => {
    let raf = 0;
    let phase = 0;
    let smoothVel = 0;

    const draw = () => {
      const canvas = waveRef.current;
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
          const { angle: ang, velocity: vel } = stateRef.current;
          smoothVel += (vel - smoothVel) * 0.14;
          const speed = Math.min(2.6, Math.abs(smoothVel));
          phase += 0.035 + speed * 0.18;

          const mid = h * 0.5;
          // Hairline baseline
          ctx.beginPath();
          ctx.moveTo(0, mid);
          ctx.lineTo(w, mid);
          ctx.strokeStyle = 'rgba(17, 17, 16, 0.08)';
          ctx.lineWidth = 1 * dpr;
          ctx.stroke();

          // Secondary harmonic shadow trace
          const drawTrace = (ampMul: number, freqMul: number, color: string, lw: number, phOffset: number) => {
            ctx.beginPath();
            const samples = 180;
            const baseAmp = (7 + speed * 26) * dpr * ampMul;
            const freq = (2.6 + (Math.abs(ang) % 360) / 140 + speed * 2.2) * freqMul;

            for (let i = 0; i <= samples; i++) {
              const t = i / samples;
              // Hann window taper so edges rest cleanly on hairline
              const win = Math.sin(t * Math.PI);
              const env = win * win;
              const y =
                mid +
                env *
                  baseAmp *
                  (Math.sin(t * Math.PI * 2 * freq + phase + phOffset) * 0.72 +
                    Math.sin(t * Math.PI * 2 * freq * 2.02 - phase * 1.3) * 0.28);
              const x = t * w;
              if (i === 0) ctx.moveTo(x, y);
              else ctx.lineTo(x, y);
            }
            ctx.strokeStyle = color;
            ctx.lineWidth = lw * dpr;
            ctx.lineCap = 'round';
            ctx.stroke();
          };

          drawTrace(0.62, 1.5, 'rgba(17, 17, 16, 0.18)', 1.25, 0.8);
          drawTrace(1.0, 1.0, '#ff4f00', 2.0, 0);
        }
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, []);

  const tonearmDeg = 22 + Math.sin((angle * Math.PI) / 180) * 1.4 + Math.max(-3, Math.min(3, velocity * 1.8));

  return (
    <div className="turntable-stage" data-demo="turntable">
      {/* Dieter Rams / Teenage Engineering machined platter deck */}
      <div className="deck-plinth">
        <div className="platter-recess">
          {/* Strobe rim */}
          <svg className="platter-strobe" viewBox="0 0 360 360">
            {Array.from({ length: 48 }, (_, i) => (
              <circle
                key={i}
                cx="180"
                cy="9"
                r={i % 4 === 0 ? 1.8 : 1.1}
                fill="rgba(17,17,16,0.22)"
                transform={`rotate(${i * 7.5} 180 180)`}
              />
            ))}
          </svg>

          {/* Rotating machined vinyl record */}
          <div
            className="vinyl-disc"
            style={{ transform: `rotate(${angle.toFixed(2)}deg)` }}
          >
            <div className="vinyl-grooves" />
            <div className="vinyl-sheen" />
            <div className="vinyl-label">
              <div className="vinyl-label-arc" />
              <span className="vinyl-spindle" />
            </div>
          </div>
        </div>

        {/* Articulated brushed aluminum tonearm */}
        <div
          className="tonearm-pivot"
          style={{ transform: `rotate(${tonearmDeg.toFixed(2)}deg)` }}
        >
          <div className="tonearm-base" />
          <div className="tonearm-wand" />
          <div className="tonearm-headshell" />
        </div>
      </div>

      {/* Live 120fps harmonic oscilloscope underneath */}
      <div className="osc-wrap">
        <canvas ref={waveRef} className="osc-canvas" />
      </div>
    </div>
  );
};
