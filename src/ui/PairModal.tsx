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
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const isRemotePaired = connState === 'connected' && (transport === 'webrtc' || transport === 'signal');

  const copyUrl = () => {
    navigator.clipboard?.writeText(url).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Pair iPhone">
        <div className="modal-head">
          <span className="modal-title">Pair your iPhone</span>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
              <path d="M3 3l8 8M11 3l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          </button>
        </div>

        <div className="modal-qr" dangerouslySetInnerHTML={{ __html: qrSvg }} />

        <p className="modal-note">
          {isRemotePaired
            ? `iPhone connected via ${transport === 'webrtc' ? 'WebRTC P2P' : 'local Wi-Fi'}. Turn the dial on your phone.`
            : 'Point your iPhone camera at this code on the same Wi-Fi network. Opens directly in Safari.'}
        </p>

        <div className="modal-url">{url}</div>

        <button type="button" className="install-btn" onClick={copyUrl} style={{ width: '100%', justifyContent: 'center', height: 34 }}>
          {copied ? 'Link copied' : 'Copy pairing link'}
        </button>
      </div>
    </div>
  );
};
