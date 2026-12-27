import React, { useId } from 'react';

/**
 * Original humane web-pocket emblem:
 * A soft single-line patch pocket with a tilted iPhone peeking out from behind
 * the curved lip and two tactile wireless haptic arcs.
 */
export const POCKET_PATH =
  'M 28 52 Q 60 56 92 52 C 95.5 51.6 97 53.6 97 57 L 97 73 C 97 92 80 107 60 107 C 40 107 23 92 23 73 L 23 57 C 23 53.6 24.5 51.6 28 52 Z';

export const POCKET_CLIP_PATH =
  'M 0 0 L 120 0 L 120 52 L 92 52 Q 60 56 28 52 L 0 52 Z';

export const POCKET_WAVE_INNER = 'M 78 24 C 85 27 89 33 88 40';
export const POCKET_WAVE_OUTER = 'M 86 14 C 96.5 18.5 102 28 100.5 40';

export const PocketMark: React.FC<{
  size?: number;
  color?: string;
  accent?: string;
  className?: string;
}> = ({ size = 24, color = 'currentColor', accent = '#ff4f00', className }) => {
  const clipId = useId();
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 120 120"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <clipPath id={clipId}>
          <path d={POCKET_CLIP_PATH} />
        </clipPath>
      </defs>

      {/* Tilted iPhone peeking from behind the pocket lip */}
      <g clipPath={`url(#${clipId})`}>
        <g transform="rotate(-12 54 54)">
          <rect
            x="37"
            y="15"
            width="35"
            height="58"
            rx="8.5"
            stroke={color}
            strokeWidth="6.2"
            strokeLinejoin="round"
          />
          <path
            d="M 49.5 25 H 59.5"
            stroke={color}
            strokeWidth="4.4"
            strokeLinecap="round"
          />
        </g>
      </g>

      {/* Soft rounded patch pocket */}
      <path
        d={POCKET_PATH}
        stroke={color}
        strokeWidth="6.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Tactile wireless haptic arcs */}
      <path
        d={POCKET_WAVE_INNER}
        stroke={accent}
        strokeWidth="5.6"
        strokeLinecap="round"
      />
      <path
        d={POCKET_WAVE_OUTER}
        stroke={accent}
        strokeOpacity="0.52"
        strokeWidth="5.2"
        strokeLinecap="round"
      />
    </svg>
  );
};
