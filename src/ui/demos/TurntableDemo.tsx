import React, { useEffect, useRef } from 'react';

export interface TurntableDemoProps {
  angle: number;    // degrees
  velocity: number; // rev/s
  phaseOverride?: number;
}

export const TurntableDemo: React.FC<TurntableDemoProps> = ({ angle, velocity, phaseOverride }) => {
  const waveRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef({ angle, velocity, phaseOverride });
  stateRef.current = { angle, velocity, phaseOverride };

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
          const { angle: ang, velocity: vel, phaseOverride: po } = stateRef.current;
          smoothVel += (vel - smoothVel) * 0.18;
          const speed = Math.min(2.8, Math.abs(po !== undefined ? vel : smoothVel));
          const curPhase = po !== undefined ? po : (phase += 0.04 + speed * 0.22);

          const mid = h * 0.5;
          // Calibrated hairline center graticule
          ctx.beginPath();
          ctx.moveTo(0, mid);
          ctx.lineTo(w, mid);
          ctx.strokeStyle = 'rgba(17, 17, 16, 0.08)';
          ctx.lineWidth = 1 * dpr;
          ctx.stroke();

          const drawTrace = (ampMul: number, freqMul: number, color: string, lw: number, phOffset: number) => {
            ctx.beginPath();
            const samples = 200;
            const baseAmp = (6 + speed * 22) * dpr * ampMul;
            const freq = (2.8 + (Math.abs(ang) % 360) / 130 + speed * 2.1) * freqMul;

            for (let i = 0; i <= samples; i++) {
              const t = i / samples;
              const win = Math.sin(t * Math.PI);
              const env = win * win;
              const y =
                mid +
                env *
                  baseAmp *
                  (Math.sin(t * Math.PI * 2 * freq + curPhase + phOffset) * 0.68 +
                    Math.sin(t * Math.PI * 2 * freq * 2.01 - curPhase * 1.35) * 0.32);
              const x = t * w;
              if (i === 0) ctx.moveTo(x, y);
              else ctx.lineTo(x, y);
            }
            ctx.strokeStyle = color;
            ctx.lineWidth = lw * dpr;
            ctx.lineCap = 'round';
            ctx.stroke();
          };

          drawTrace(0.58, 1.5, 'rgba(17, 17, 16, 0.16)', 1.2, 0.9);
          drawTrace(1.0, 1.0, '#ff4f00', 2.0, 0);
        }
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, []);

  const tonearmDeg = 21 + Math.sin((angle * Math.PI) / 180) * 1.4 + Math.max(-3.2, Math.min(3.2, velocity * 2.0));
  const vuDeg = -34 + Math.min(68, Math.abs(velocity) * 54);

  return (
    <div className="turntable-stage" data-demo="turntable">
      {/* Museum-grade Dieter Rams / Teenage Engineering machined aluminum hardware deck */}
      <div className="deck-plinth">
        {/* Corner machined hex screws */}
        <span className="deck-screw ds-tl" />
        <span className="deck-screw ds-tr" />
        <span className="deck-screw ds-bl" />
        <span className="deck-screw ds-br" />

        <div className="platter-recess">
          <svg className="platter-strobe" viewBox="0 0 360 360">
            {Array.from({ length: 60 }, (_, i) => (
              <circle
                key={i}
                cx="180"
                cy="9"
                r={i % 5 === 0 ? 1.85 : 1.05}
                fill={i % 5 === 0 ? 'rgba(17,17,16,0.34)' : 'rgba(17,17,16,0.16)'}
                transform={`rotate(${i * 6} 180 180)`}
              />
            ))}
          </svg>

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

        {/* Right instrument column: Articulated Tonearm + Calibrated Analog VU Meter */}
        <div
          className="tonearm-pivot"
          style={{ transform: `rotate(${tonearmDeg.toFixed(2)}deg)` }}
        >
          <div className="tonearm-base" />
          <div className="tonearm-wand" />
          <div className="tonearm-headshell" />
        </div>

        {/* Mechanical Analog VU Meter Window */}
        <div className="vu-window">
          <svg className="vu-scale-svg" viewBox="0 0 112 58" fill="none">
            <path d="M 14 48 A 46 46 0 0 1 98 48" stroke="rgba(17,17,16,0.18)" strokeWidth="1.2" />
            <path d="M 74 20 A 46 46 0 0 1 98 48" stroke="#ff4f00" strokeWidth="1.8" />
            {[-36, -24, -12, 0, 12, 24, 36].map((deg, idx) => (
              <line
                key={idx}
                x1="56"
                y1="10"
                x2="56"
                y2={idx % 2 === 0 ? '16' : '14'}
                stroke={deg >= 18 ? '#ff4f00' : 'rgba(17,17,16,0.42)'}
                strokeWidth="1.1"
                transform={`rotate(${deg} 56 56)`}
              />
            ))}
          </svg>
          <div
            className="vu-needle"
            style={{ transform: `rotate(${vuDeg.toFixed(1)}deg)` }}
          />
          <span className="vu-pivot-cap" />
        </div>

        {/* Recessed Hardware Oscilloscope Strip */}
        <div className="deck-osc-slot">
          <canvas ref={waveRef} className="osc-canvas" />
        </div>
      </div>
    </div>
  );
};
