import React, { useEffect, useRef, useState } from 'react';

export interface OpticsDemoProps {
  x: number; // 0..1
  y: number; // 0..1
  fullBleed?: boolean;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export const OpticsDemo: React.FC<OpticsDemoProps> = ({ x, y, fullBleed = false }) => {
  const frameRef = useRef<HTMLDivElement | null>(null);
  const [dims, setDims] = useState({ w: 800, h: 500 });

  useEffect(() => {
    const el = frameRef.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) setDims({ w: r.width, h: r.height });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const splitPct = clamp(x * 100, 4, 96);
  const lx = clamp(x, 0.1, 0.9);
  const ly = clamp(y, 0.14, 0.86);

  const zoom = 2.35;
  const loupeSize = fullBleed ? 186 : 152;

  return (
    <div className="optics-stage" data-demo="optics" data-fullbleed={fullBleed}>
      <div ref={frameRef} className="optics-frame">
        {/* Base cool dawn alpine photo */}
        <img
          src="/alpine.jpg"
          alt="Alpine range"
          className="optics-img"
          style={{
            filter: 'brightness(0.95) contrast(1.06) saturate(0.84) hue-rotate(-8deg)',
          }}
        />
        {/* Warm sunlit golden split clipped cleanly at x */}
        <img
          src="/alpine.jpg"
          alt=""
          aria-hidden="true"
          className="optics-img"
          style={{
            clipPath: `inset(0 ${(100 - splitPct).toFixed(2)}% 0 0)`,
            filter: 'brightness(1.12) contrast(1.08) saturate(1.24) sepia(0.16)',
          }}
        />

        {/* Razor-sharp vertical optical split line */}
        <div className="optics-split" style={{ left: `${splitPct.toFixed(2)}%` }} />

        {/* Real 2.25x Optical Glass Magnifying Loupe */}
        <div
          className="optics-loupe"
          style={{
            width: loupeSize,
            height: loupeSize,
            left: `${(lx * 100).toFixed(2)}%`,
            top: `${(ly * 100).toFixed(2)}%`,
          }}
        >
          <div
            className="optics-loupe-lens"
            style={{
              backgroundImage: 'url(/alpine.jpg)',
              backgroundSize: `${(zoom * dims.w).toFixed(1)}px ${(zoom * dims.h).toFixed(1)}px`,
              backgroundPosition: `${(loupeSize / 2 - lx * zoom * dims.w).toFixed(1)}px ${(loupeSize / 2 - ly * zoom * dims.h).toFixed(1)}px`,
              filter: 'brightness(1.08) contrast(1.1) saturate(1.16)',
            }}
          />
          <div className="optics-loupe-glint" />
          <svg className="optics-loupe-cross" viewBox="0 0 40 40" fill="none">
            <line x1="20" y1="6" x2="20" y2="15" stroke="rgba(255,255,255,0.88)" strokeWidth="1" />
            <line x1="20" y1="25" x2="20" y2="34" stroke="rgba(255,255,255,0.88)" strokeWidth="1" />
            <line x1="6" y1="20" x2="15" y2="20" stroke="rgba(255,255,255,0.88)" strokeWidth="1" />
            <line x1="25" y1="20" x2="34" y2="20" stroke="rgba(255,255,255,0.88)" strokeWidth="1" />
            <circle cx="20" cy="20" r="2.2" fill="#ff4f00" />
          </svg>
        </div>
      </div>
    </div>
  );
};
