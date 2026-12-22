import React from 'react';

const VALID_TONES = new Set(['ok', 'warn', 'danger', 'info', 'purple', 'muted']);

export default function StatusBadge({ tone = 'muted', children, className = '' }) {
  const safeTone = VALID_TONES.has(tone) ? tone : 'muted';
  return (
    <span className={`ui-badge ui-badge-${safeTone} ${className}`.trim()}>
      {children}
    </span>
  );
}
