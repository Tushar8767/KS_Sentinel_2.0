import React from 'react';

export default function SplitPane({ sidebar, main, sidebarWidth = '280px', className = '' }) {
  return (
    <div
      className={`ui-split ${className}`.trim()}
      style={{ '--ui-split-sidebar': sidebarWidth }}
    >
      <div className="ui-split-sidebar">{sidebar}</div>
      <div className="ui-split-main">{main}</div>
    </div>
  );
}
