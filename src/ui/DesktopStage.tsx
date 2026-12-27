import React from 'react';
import type { PocketMode } from '../lib';

export interface DesktopStageProps {
  mode: PocketMode;
  dialAngle: number;
  dialDetent: number;
  dialVelocity: number;
  scrubX: number;
  scrubY: number;
  tiltPitch: number;
  tiltRoll: number;
  scene: 'alpine' | 'studio';
}

const APERTURE_STOPS = [1.4, 1.8, 2.0, 2.4, 2.8, 3.2, 4.0, 4.8, 5.6, 6.3, 8.0, 11, 16];

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export const DesktopStage: React.FC<DesktopStageProps> = ({
  mode,
  dialAngle,
  dialDetent,
  dialVelocity,
  scrubX,
  scrubY,
  tiltPitch,
  tiltRoll,
  scene,
}) => {
  const imgSrc = scene === 'alpine' ? '/alpine.jpg' : '/studio.jpg';

  // Map dial angle (each 15deg detent = 0.12 EV) cleanly to exposure & aperture
  const ev = clamp((dialAngle / 15) * 0.12, -1.5, 1.5);
  const stopIdx = clamp(Math.round(4 + dialDetent * 0.5), 0, APERTURE_STOPS.length - 1);
  const fStop = APERTURE_STOPS[stopIdx];
  const exposureBrightness = 1 + ev * 0.19;
  const exposureContrast = 1 + ev * 0.05;
  const exposureSaturate = 1 + ev * 0.1;
  const lensScale = 1 + clamp((dialAngle / 360) * 0.1, -0.02, 0.14);

  // Scrub mode: X sweeps optical dawn <-> golden hour split grade, Y adjusts zoom
  const splitPct = clamp(scrubX * 100, 4, 96);
  const kelvin = Math.round(4200 + scrubX * 2600);
  const scrubZoom = 1 + (1 - scrubY) * 0.26;
  const scrubPanX = (0.5 - scrubX) * 18;
  const scrubPanY = (0.5 - scrubY) * 14;

  // Tilt mode: 3D perspective print tilt + realistic specular sheen
  const rotY = clamp(tiltRoll * 14, -15, 15);
  const rotX = clamp(-tiltPitch * 12, -13, 13);
  const sheenX = 50 + tiltRoll * 38;
  const sheenY = 50 + tiltPitch * 38;

  // Calibrated Vernier tick offset (moves 12px per 15deg detent)
  const vernierShift = -(dialAngle / 15) * 12;

  return (
    <div className="stage-frame" data-desktop-stage="true">
      <div className="viewport-box">
        <div
          className="viewport-tilt-wrap"
          style={
            mode === 'tilt'
              ? {
                  transform: `perspective(1100px) rotateX(${rotX.toFixed(2)}deg) rotateY(${rotY.toFixed(2)}deg) scale(1.04)`,
                }
              : undefined
          }
        >
          {mode === 'scrub' ? (
            <>
              {/* Base cool alpine dawn grade */}
              <img
                src={imgSrc}
                alt="Optical reference"
                className="viewport-img"
                style={{
                  transform: `translate3d(${scrubPanX.toFixed(1)}px, ${scrubPanY.toFixed(1)}px, 0) scale(${scrubZoom.toFixed(3)})`,
                  filter: 'brightness(0.95) contrast(1.06) saturate(0.84) hue-rotate(-8deg)',
                }}
              />
              {/* Warm golden grade clipped cleanly by scrubX */}
              <img
                src={imgSrc}
                alt=""
                aria-hidden="true"
                className="viewport-img"
                style={{
                  clipPath: `inset(0 ${(100 - splitPct).toFixed(2)}% 0 0)`,
                  transform: `translate3d(${scrubPanX.toFixed(1)}px, ${scrubPanY.toFixed(1)}px, 0) scale(${scrubZoom.toFixed(3)})`,
                  filter: 'brightness(1.12) contrast(1.09) saturate(1.24) sepia(0.18)',
                }}
              />
              {/* Crisp hairline split bar */}
              <div
                className="vf-split-line"
                style={{ left: `${splitPct.toFixed(2)}%` }}
              >
                <div className="vf-split-handle" />
              </div>
              <div className="vf-pill-left tabular">6800K Warm</div>
              <div className="vf-pill-right tabular">4200K Cool</div>
            </>
          ) : (
            <img
              src={imgSrc}
              alt="Optical viewfinder"
              className="viewport-img"
              style={{
                transform: `scale(${mode === 'dial' ? lensScale.toFixed(4) : '1'})`,
                filter:
                  mode === 'dial'
                    ? `brightness(${exposureBrightness.toFixed(3)}) contrast(${exposureContrast.toFixed(3)}) saturate(${exposureSaturate.toFixed(3)})`
                    : 'brightness(1.02) contrast(1.03)',
              }}
            />
          )}

          {/* Directional specular light reflection in Tilt mode */}
          {mode === 'tilt' && (
            <div
              style={{
                position: 'absolute',
                inset: 0,
                pointerEvents: 'none',
                background: `radial-gradient(circle at ${sheenX.toFixed(1)}% ${sheenY.toFixed(1)}%, rgba(255,255,255,0.22) 0%, rgba(255,255,255,0) 56%)`,
              }}
            />
          )}
        </div>

        {/* Viewfinder corner framing marks (Dial & Tilt modes) */}
        {mode !== 'scrub' && (
          <div className="vf-corners">
            <span className="vf-corner vf-tl" />
            <span className="vf-corner vf-tr" />
            <span className="vf-corner vf-bl" />
            <span className="vf-corner vf-br" />
          </div>
        )}

        {/* Subtle center focus cross in Dial & Tilt */}
        {mode !== 'scrub' && (
          <svg className="vf-center-reticle" viewBox="0 0 28 28" fill="none">
            <line x1="14" y1="2" x2="14" y2="9" stroke="white" strokeWidth="1" />
            <line x1="14" y1="19" x2="14" y2="26" stroke="white" strokeWidth="1" />
            <line x1="2" y1="14" x2="9" y2="14" stroke="white" strokeWidth="1" />
            <line x1="19" y1="14" x2="26" y2="14" stroke="white" strokeWidth="1" />
            <circle cx="14" cy="14" r="2" fill={Math.abs(dialVelocity) > 0.08 ? '#ff4f00' : 'white'} />
          </svg>
        )}

        {/* Calibrated optical vernier ruler along bottom of viewfinder */}
        <div className="vernier-strip">
          <div className="vernier-needle" />
          <div
            className="vernier-track"
            style={{
              transform: `translate3d(${
                mode === 'dial'
                  ? vernierShift.toFixed(2)
                  : mode === 'scrub'
                  ? ((0.5 - scrubX) * 240).toFixed(2)
                  : (-tiltRoll * 160).toFixed(2)
              }px, 0, 0)`,
            }}
          >
            {Array.from({ length: 65 }, (_, i) => (
              <span key={i} className="vernier-tick" data-major={i % 4 === 0} />
            ))}
          </div>
        </div>
      </div>

      {/* Integrated single-row precision instrument readout */}
      {mode === 'dial' && (
        <div className="instrument-bar">
          <div className="metric-cell">
            <span className="metric-label">Aperture</span>
            <span className="metric-value tabular">f/{fStop.toFixed(fStop >= 10 ? 0 : 1)}</span>
          </div>
          <div className="metric-cell">
            <span className="metric-label">Exposure</span>
            <span className="metric-value tabular" data-accent={Math.abs(ev) > 0.02}>
              {ev >= 0 ? `+${ev.toFixed(2)}` : ev.toFixed(2)} EV
            </span>
          </div>
          <div className="metric-cell">
            <span className="metric-label">Detent</span>
            <span className="metric-value tabular">
              {((dialDetent % 24) + 24) % 24} / 24
            </span>
          </div>
          <div className="metric-cell">
            <span className="metric-label">Rotation</span>
            <span className="metric-value tabular">{Math.round(dialAngle)}°</span>
          </div>
        </div>
      )}

      {mode === 'scrub' && (
        <div className="instrument-bar">
          <div className="metric-cell">
            <span className="metric-label">Color Grade</span>
            <span className="metric-value tabular" data-accent="true">
              {kelvin}K
            </span>
          </div>
          <div className="metric-cell">
            <span className="metric-label">Magnification</span>
            <span className="metric-value tabular">{scrubZoom.toFixed(2)}×</span>
          </div>
          <div className="metric-cell">
            <span className="metric-label">Horizontal</span>
            <span className="metric-value tabular">{Math.round(scrubX * 100)}%</span>
          </div>
          <div className="metric-cell">
            <span className="metric-label">Vertical</span>
            <span className="metric-value tabular">{Math.round((1 - scrubY) * 100)}%</span>
          </div>
        </div>
      )}

      {mode === 'tilt' && (
        <div className="instrument-bar">
          <div className="metric-cell">
            <span className="metric-label">Pitch</span>
            <span className="metric-value tabular" data-accent={Math.abs(tiltPitch) > 0.03}>
              {(tiltPitch * 35).toFixed(1)}°
            </span>
          </div>
          <div className="metric-cell">
            <span className="metric-label">Roll</span>
            <span className="metric-value tabular">{(tiltRoll * 35).toFixed(1)}°</span>
          </div>
          <div className="metric-cell">
            <span className="metric-label">Perspective</span>
            <span className="metric-value tabular">1100 mm</span>
          </div>
          <div className="metric-cell">
            <span className="metric-label">Sensor</span>
            <span className="metric-value">Gyroscope</span>
          </div>
        </div>
      )}
    </div>
  );
};
