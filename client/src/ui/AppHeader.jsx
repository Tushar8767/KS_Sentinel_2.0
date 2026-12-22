import React from 'react';

export default function AppHeader({
  title,
  subtitle = null,
  badge = null,
  actions = null,
  accent = 'cyan',
  className = ''
}) {
  const accentClass = accent === 'purple'
    ? 'ui-header-accent-purple'
    : accent === 'green'
    ? 'ui-header-accent-green'
    : '';

  return (
    <header className={`ui-header ${accentClass} ${className}`.trim()}>
      <div className="ui-header-titles">
        <div className="ui-header-title-row">
          <span className="ui-header-title">{title}</span>
          {badge}
        </div>
        {subtitle ? <div className="ui-header-subtitle">{subtitle}</div> : null}
      </div>
      {actions ? <div className="ui-header-actions">{actions}</div> : null}
    </header>
  );
}
