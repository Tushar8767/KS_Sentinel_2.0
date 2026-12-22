import React from 'react';

export default function EmptyState({ icon = '◇', title, description = '', action = null }) {
  return (
    <div className="ui-state-box">
      {icon ? <span className="ui-state-icon" aria-hidden="true">{icon}</span> : null}
      {title ? <div className="ui-state-title">{title}</div> : null}
      {description ? <div>{description}</div> : null}
      {action ? <div>{action}</div> : null}
    </div>
  );
}
