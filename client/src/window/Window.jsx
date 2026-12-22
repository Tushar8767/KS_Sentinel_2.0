/**
 * KS Sentinel 2.0 — Reusable Window Component
 * Module 1: Web OS Shell
 *
 * OS-level window frame with title bar, controls, drag, and resize.
 * Window behavior is delegated to the centralized Window Store.
 */

import React, { useRef, useCallback, useState, useEffect } from 'react';
import {
  TOPBAR_HEIGHT,
  getViewportDimensions,
  clampWindowPosition,
  computeWindowFrame,
  clampWindowResize
} from './windowBounds';

const RESIZE_HANDLES = ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'];

export default function Window({
  windowData,
  isActive,
  children,
  onClose,
  onMinimize,
  onMaximize,
  onSnap,
  onFocus,
  onMove,
  onResize,
}) {
  const dragRef = useRef(null);
  const resizeRef = useRef(null);
  const [viewport, setViewport] = useState(() => getViewportDimensions());

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const handleResize = () => {
      setViewport(getViewportDimensions());
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const frame = computeWindowFrame(windowData, viewport);

  // --- Drag (title bar) ---
  const handleDragPointerDown = useCallback(
    (e) => {
      if (e.target.closest('.window-control-btn')) return;
      if (windowData.maximized) return;
      e.preventDefault();
      onFocus();
      e.currentTarget.setPointerCapture(e.pointerId);
      dragRef.current = {
        startX: e.clientX,
        startY: e.clientY,
        startWinX: frame.left,
        startWinY: frame.top + TOPBAR_HEIGHT,
        dragWidth: frame.width,
        dragHeight: frame.height,
      };
    },
    [frame.left, frame.top, frame.width, frame.height, windowData.maximized, onFocus]
  );

  const handleDragPointerMove = useCallback(
    (e) => {
      if (!dragRef.current) return;
      const dx = e.clientX - dragRef.current.startX;
      const dy = e.clientY - dragRef.current.startY;
      const { x: newX, y: newY } = clampWindowPosition(
        dragRef.current.startWinX + dx,
        dragRef.current.startWinY + dy,
        dragRef.current.dragWidth,
        viewport,
        dragRef.current.dragHeight
      );

      onMove(newX, newY);
    },
    [viewport, onMove]
  );

  const handleDragPointerUp = useCallback((e) => {
    dragRef.current = null;
    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch {}
  }, []);

  // --- Resize (edge/corner handles) ---
  const handleResizePointerDown = useCallback(
    (e, direction) => {
      if (windowData.maximized) return;
      e.preventDefault();
      e.stopPropagation();
      onFocus();
      e.currentTarget.setPointerCapture(e.pointerId);
      resizeRef.current = {
        direction,
        startX: e.clientX,
        startY: e.clientY,
        startWinX: frame.left,
        startWinY: frame.top + TOPBAR_HEIGHT,
        startWidth: frame.width,
        startHeight: frame.height,
      };
    },
    [frame.left, frame.top, frame.width, frame.height, windowData.maximized, onFocus]
  );

  const handleResizePointerMove = useCallback(
    (e) => {
      if (!resizeRef.current) return;
      const {
        direction, startX, startY,
        startWinX, startWinY, startWidth, startHeight,
      } = resizeRef.current;

      const { width: newW, height: newH, x: newX, y: newY } = clampWindowResize({
        direction,
        startWinX,
        startWinY,
        startWidth,
        startHeight,
        dx: e.clientX - startX,
        dy: e.clientY - startY,
        minWidth: windowData.minWidth,
        minHeight: windowData.minHeight,
        viewport,
      });

      onResize(newW, newH, newX, newY);
    },
    [windowData.minWidth, windowData.minHeight, viewport, onResize]
  );

  const handleResizePointerUp = useCallback((e) => {
    resizeRef.current = null;
    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch {}
  }, []);

  // --- Compute styles ---
  const style = frame.maximized
    ? {
        position: 'absolute',
        left: 0,
        top: 0,
        width: '100%',
        height: `${frame.desktopH}px`,
        zIndex: windowData.zIndex,
      }
    : {
        position: 'absolute',
        left: `${frame.left}px`,
        top: `${frame.top}px`,
        width: `${frame.width}px`,
        height: `${frame.height}px`,
        zIndex: windowData.zIndex,
      };

  const titleId = `win-title-${windowData.instanceId}`;

  return (
    <div
      className={`sentinel-window ${isActive ? 'window-focused' : 'window-unfocused'} ${frame.maximized ? 'window-maximized' : ''}`}
      style={style}
      role="dialog"
      aria-labelledby={titleId}
      onPointerDown={onFocus}
    >
      {/* Title Bar */}
      <div
        className="window-titlebar"
        onDoubleClick={(e) => {
          if (e.target.closest('.window-control-btn')) return;
          onMaximize();
        }}
        onPointerDown={handleDragPointerDown}
        onPointerMove={handleDragPointerMove}
        onPointerUp={handleDragPointerUp}
      >
        <span className="window-icon" aria-hidden="true">{windowData.icon}</span>
        <span id={titleId} className="window-title">{windowData.title}</span>
        <div className="window-controls">
          {onSnap ? (
            <>
              <button
                type="button"
                className="window-control-btn window-control-snap"
                onClick={(e) => { e.stopPropagation(); onSnap('left', viewport); }}
                title="Snap Left (Alt+Shift+←)"
                aria-label={`Snap ${windowData.title} left`}
              >
                ◧
              </button>
              <button
                type="button"
                className="window-control-btn window-control-snap"
                onClick={(e) => { e.stopPropagation(); onSnap('right', viewport); }}
                title="Snap Right (Alt+Shift+→)"
                aria-label={`Snap ${windowData.title} right`}
              >
                ◨
              </button>
            </>
          ) : null}
          <button
            type="button"
            className="window-control-btn window-control-minimize"
            onClick={(e) => { e.stopPropagation(); onMinimize(); }}
            title="Minimize"
            aria-label={`Minimize ${windowData.title}`}
          >
            ─
          </button>
          <button
            type="button"
            className="window-control-btn window-control-maximize"
            onClick={(e) => { e.stopPropagation(); onMaximize(); }}
            title={windowData.maximized ? 'Restore' : 'Maximize'}
            aria-label={`${windowData.maximized ? 'Restore' : 'Maximize'} ${windowData.title}`}
          >
            {windowData.maximized ? '❐' : '□'}
          </button>
          <button
            type="button"
            className="window-control-btn window-control-close"
            onClick={(e) => { e.stopPropagation(); onClose(); }}
            title="Close"
            aria-label={`Close ${windowData.title}`}
          >
            ✕
          </button>
        </div>
      </div>

      {/* Content Area */}
      <div className="window-content">
        {children}
      </div>

      {/* Resize Handles (hidden when maximized) */}
      {!windowData.maximized &&
        RESIZE_HANDLES.map((dir) => (
          <div
            key={dir}
            aria-hidden="true"
            className={`window-resize-handle window-resize-${dir}`}
            onPointerDown={(e) => handleResizePointerDown(e, dir)}
            onPointerMove={handleResizePointerMove}
            onPointerUp={handleResizePointerUp}
          />
        ))}
    </div>
  );
}
