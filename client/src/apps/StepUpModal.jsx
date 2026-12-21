/**
 * KS Sentinel 2.0 — Reusable Step-Up Password Confirmation Modal
 * Phase 4 / P4-7
 */

import React, { useState, useEffect } from 'react';

export default function StepUpModal({
  open,
  title = 'Confirm Privileged Operation',
  description = '',
  requirePassword = true,
  confirmLabel = 'Approve',
  busy = false,
  error = null,
  onConfirm,
  onCancel
}) {
  const [password, setPassword] = useState('');

  useEffect(() => {
    if (!open) {
      setPassword('');
      return;
    }
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && !busy) {
        onCancel?.();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, busy, onCancel]);

  if (!open) return null;

  const handleSubmit = (e) => {
    e.preventDefault();
    onConfirm?.(password);
  };

  return (
    <div className="p4-modal-backdrop" role="presentation" onClick={() => !busy && onCancel?.()}>
      <div
        className="p4-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="p4-stepup-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div id="p4-stepup-title" className="p4-title">{title}</div>
        {description ? <div className="p4-subtitle">{description}</div> : null}
        {error ? <div className="p4-error" role="alert">{error}</div> : null}

        <form onSubmit={handleSubmit} className="p4-list">
          {requirePassword ? (
            <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '11px' }}>
              <span>Operator Password (Step-Up Verification)</span>
              <input
                type="password"
                className="p4-input"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Re-enter operator password"
                autoFocus
                required
              />
            </label>
          ) : null}

          <div className="p4-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="p4-btn" disabled={busy} onClick={onCancel}>
              Cancel
            </button>
            <button
              type="submit"
              className="p4-btn p4-btn-primary"
              disabled={busy || (requirePassword && !password)}
            >
              {busy ? 'Processing...' : confirmLabel}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
