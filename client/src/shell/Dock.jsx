/**
 * KS Sentinel 2.0 — Dock / Launcher
 * Module 1: Web OS Shell, grouped layout & status indicators in Phase 5 / P5-2
 */

import React from 'react';
import { appRegistry } from '../registry/appRegistry';
import { useWindows } from '../window/windowStore';

export default function Dock() {
  const { windows, activeWindowId, openApp, minimizeWindow, restoreWindow, focusWindow } = useWindows();

  const handleDockClick = (appId) => {
    const existing = windows.find((w) => w.appId === appId);
    if (!existing) {
      openApp(appId);
    } else if (existing.minimized) {
      restoreWindow(existing.instanceId);
    } else if (existing.instanceId === activeWindowId) {
      minimizeWindow(existing.instanceId);
    } else {
      focusWindow(existing.instanceId);
    }
  };

  const dockApps = appRegistry.filter((app) => !app.dockHidden);

  return (
    <nav className="dock" aria-label="Application launcher">
      <div className="dock-apps" role="toolbar" aria-label="Open and launch applications">
        {dockApps.map((app, index) => {
          const prevApp = index > 0 ? dockApps[index - 1] : null;
          const showDivider = prevApp && app.group && prevApp.group && app.group !== prevApp.group;
          const win = windows.find((w) => w.appId === app.id);
          const isOpen = Boolean(win);
          const isActive = win?.instanceId === activeWindowId;
          const isMinimized = Boolean(win?.minimized);

          return (
            <React.Fragment key={app.id}>
              {showDivider ? <span className="dock-divider" aria-hidden="true" /> : null}
              <button
                type="button"
                className={`dock-item ${isActive ? 'dock-item-active' : ''} ${isMinimized ? 'dock-item-minimized' : ''}`}
                onClick={() => handleDockClick(app.id)}
                title={`${app.name} — ${app.description}`}
                aria-label={`${isMinimized ? 'Restore' : isOpen ? 'Focus' : 'Launch'} ${app.name}`}
                aria-pressed={isActive}
              >
                <span className="dock-icon" aria-hidden="true">{app.icon}</span>
                <span className="dock-label">{app.name}</span>
                {isOpen && (
                  <span
                    className={`dock-indicator ${isMinimized ? 'dock-indicator-minimized' : ''}`}
                    aria-hidden="true"
                  />
                )}
              </button>
            </React.Fragment>
          );
        })}
      </div>
    </nav>
  );
}
