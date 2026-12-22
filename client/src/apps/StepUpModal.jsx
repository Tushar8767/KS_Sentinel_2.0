/**
 * KS Sentinel 2.0 — Reusable Step-Up Password Confirmation Modal
 * Phase 4 / P4-7, modernized onto shared ModalDialog in Phase 5 / P5-1
 */

import React, { useState, useEffect } from 'react';
import { ModalDialog, AlertBanner } from '../ui';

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
    }
  }, [open]);

  const handleSubmit = (e) => {
    e.preventDefault();
    onConfirm?.(password);
  };

  return (
    <ModalDialog
      open={open}
      title={title}
      description={description}
      busy={busy}
      onClose={onCancel}
      titleId="p4-stepup-title"
      maxWidth="440px"
    >
      {error ? <AlertBanner tone="error">{error}</AlertBanner> : null}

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
    </ModalDialog>
  );
}
