/**
 * KS Sentinel 2.0 — Window Manager
 * Module 1: Web OS Shell
 *
 * Renders all open (non-minimized) windows from centralized state.
 * Maps registered app components into Window frames.
 */

import React, { Suspense } from 'react';
import Window from './Window';
import WindowErrorBoundary from './WindowErrorBoundary';
import { useWindows } from './windowStore';
import { getAppById } from '../registry/appRegistry';
import { LoadingState } from '../ui';

export default function WindowManager() {
  const {
    windows,
    activeWindowId,
    closeWindow,
    focusWindow,
    minimizeWindow,
    maximizeWindow,
    snapWindow,
    moveWindow,
    resizeWindow,
  } = useWindows();

  const visibleWindows = windows.filter((w) => !w.minimized);

  return (
    <div className="window-manager">
      {visibleWindows.map((win) => {
        const app = getAppById(win.appId);
        const AppComponent = app?.component;
        return (
          <Window
            key={win.instanceId}
            windowData={win}
            isActive={win.instanceId === activeWindowId}
            onClose={() => closeWindow(win.instanceId)}
            onMinimize={() => minimizeWindow(win.instanceId)}
            onMaximize={() => maximizeWindow(win.instanceId)}
            onSnap={(side, vp) => snapWindow(win.instanceId, side, vp)}
            onFocus={() => focusWindow(win.instanceId)}
            onMove={(x, y) => moveWindow(win.instanceId, x, y)}
            onResize={(w, h, x, y) => resizeWindow(win.instanceId, w, h, x, y)}
          >
            {AppComponent ? (
              <WindowErrorBoundary appId={win.appId} windowTitle={win.title}>
                <Suspense fallback={<LoadingState label={`Loading ${win.title}...`} />}>
                  <AppComponent />
                </Suspense>
              </WindowErrorBoundary>
            ) : null}
          </Window>
        );
      })}
    </div>
  );
}
