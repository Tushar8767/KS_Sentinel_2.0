import React from 'react';

const DEFAULT_ICONS = {
  error: '⚠',
  warn: '⚠',
  info: 'ℹ',
  success: '✓'
};

export default function AlertBanner({
  tone = 'error',
  icon,
  role,
  onDismiss = null,
  className = '',
  children
}) {
  const safeTone = ['error', 'warn', 'info', 'success'].includes(tone) ? tone : 'info';
  const computedRole = role || (safeTone === 'error' || safeTone === 'warn' ? 'alert' : 'status');
  const displayIcon = icon !== undefined ? icon : DEFAULT_ICONS[safeTone];

  return (
    <div className={`ui-banner ui-banner-${safeTone} ${className}`.trim()} role={computedRole}>
      <div className="ui-banner-content">
        {displayIcon ? <span aria-hidden="true">{displayIcon}</span> : null}
        <span>{children}</span>
      </div>
      {onDismiss ? (
        <button
          type="button"
          className="ui-banner-dismiss"
          onClick={onDismiss}
          aria-label="Dismiss message"
        >
          ✕
        </button>
      ) : null}
    </div>
  );
}
