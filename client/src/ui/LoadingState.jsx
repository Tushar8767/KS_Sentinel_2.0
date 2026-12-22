import React from 'react';

export default function LoadingState({ label = 'Loading...' }) {
  return (
    <div className="ui-state-box" role="status" aria-live="polite">
      <span className="ui-state-icon" aria-hidden="true">⚡</span>
      <span>{label}</span>
    </div>
  );
}
