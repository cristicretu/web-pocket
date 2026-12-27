import React from 'react';

export interface ThrownCard {
  id: number;
  kind: 'alpine' | 'studio' | 'spec' | 'braun';
  x: number;     // 0..1 desktop stage normalized X
  y: number;     // 0..1 desktop stage normalized Y
  rot: number;   // degrees
  scale: number; // subtle landing settle scale
  opacity: number;
}

export interface ThrowDemoProps {
  cards: ThrownCard[];
  peekingCard?: ThrownCard | null;
  fullBleed?: boolean;
}

export const THROW_DECK: ReadonlyArray<{ id: number; kind: ThrownCard['kind']; title?: string; sub?: string }> = [
  { id: 0, kind: 'alpine' },
  { id: 1, kind: 'studio' },
  { id: 2, kind: 'spec', title: '120 Hz', sub: 'WebRTC P2P' },
  { id: 3, kind: 'braun', title: '4.9 KB', sub: 'Zero backend' },
];

export const CardFace: React.FC<{ kind: ThrownCard['kind']; compact?: boolean }> = ({ kind, compact = false }) => {
  if (kind === 'alpine') {
    return (
      <div className="throw-card-inner throw-card-photo">
        <img src="/alpine.jpg" alt="Alpine sunrise" draggable={false} />
      </div>
    );
  }
  if (kind === 'studio') {
    return (
      <div className="throw-card-inner throw-card-photo">
        <img src="/studio.jpg" alt="Sunlit studio" draggable={false} />
      </div>
    );
  }
  if (kind === 'spec') {
    return (
      <div className="throw-card-inner throw-card-orange" data-compact={compact}>
        <span className="tc-big tabular">120</span>
        <span className="tc-sub">Hz WebRTC</span>
      </div>
    );
  }
  return (
    <div className="throw-card-inner throw-card-ink" data-compact={compact}>
      <span className="tc-big tabular">4.9</span>
      <span className="tc-sub">KB gzipped</span>
    </div>
  );
};

export const ThrowDemo: React.FC<ThrowDemoProps> = ({ cards, peekingCard = null, fullBleed = false }) => {
  return (
    <div className="throw-stage" data-demo="throw" data-fullbleed={fullBleed}>
      {/* Subtle architectural drop-zone hairlines on pure white desk */}
      <div className="throw-surface">
        {cards.length === 0 && !peekingCard && (
          <div className="throw-empty">
            <svg width="26" height="26" viewBox="0 0 26 26" fill="none">
              <path d="M18 13H6m0 0l4.5-4.5M6 13l4.5 4.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </div>
        )}

        {cards.map((card, i) => (
          <div
            key={`${card.id}-${i}`}
            className="desktop-thrown-card"
            style={{
              left: `${(card.x * 100).toFixed(2)}%`,
              top: `${(card.y * 100).toFixed(2)}%`,
              opacity: card.opacity,
              transform: `translate(-50%, -50%) rotate(${card.rot.toFixed(2)}deg) scale(${card.scale.toFixed(3)})`,
              zIndex: i + 1,
            }}
          >
            <CardFace kind={card.kind} />
          </div>
        ))}

        {peekingCard && (
          <div
            className="desktop-thrown-card desktop-peeking-card"
            style={{
              left: `${(peekingCard.x * 100).toFixed(2)}%`,
              top: `${(peekingCard.y * 100).toFixed(2)}%`,
              opacity: peekingCard.opacity,
              transform: `translate(-50%, -50%) rotate(${peekingCard.rot.toFixed(2)}deg) scale(${peekingCard.scale.toFixed(3)})`,
              zIndex: 99,
            }}
          >
            <CardFace kind={peekingCard.kind} />
          </div>
        )}
      </div>
    </div>
  );
};
