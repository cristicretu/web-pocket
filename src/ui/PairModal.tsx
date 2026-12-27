import React, { useEffect, useState } from 'react';
import type { ConnectionState, TransportKind } from '../lib';

export interface PairModalProps {
  open: boolean;
  url: string;
  qrSvg: string;
  connState: ConnectionState;
  transport: TransportKind;
  onClose: () => void;
}

export const PairModal: React.FC<PairModalProps> = ({
  open,
  url,
  qrSvg,
  connState,
  transport,
  onClose,
}) => {
  const [copied, setCopied] = useState<'url' | 'npm' | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const isRemotePaired =
    connState === 'connected' && (transport === 'webrtc' || transport === 'signal');

  const copy = (text: string, which: 'url' | 'npm') => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopied(which);
    setTimeout(() => setCopied(null), 1500);
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Pair iPhone"
      >
        <div className="modal-head">
          <span className="modal-title">{isRemotePaired ? 'iPhone paired' : 'Pair iPhone'}</span>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
              <path
                d="M3 3l8 8M11 3l-8 8"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </div>

        <div className="modal-qr" dangerouslySetInnerHTML={{ __html: qrSvg }} />

        <div className="modal-url" onClick={() => copy(url, 'url')} title="Click to copy link">
          {copied === 'url' ? 'Link copied' : url}
        </div>

        <button
          type="button"
          className="install-btn"
          onClick={() => copy('npm i @cristicretu/web-pocket', 'npm')}
          style={{ width: '100%', justifyContent: 'center', height: 34 }}
        >
          {copied === 'npm' ? 'Copied' : 'npm i @cristicretu/web-pocket'}
        </button>
      </div>
    </div>
  );
};
