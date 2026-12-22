/**
 * KS Sentinel 2.0 — Centralized Window State
 * Module 1: Web OS Shell
 *
 * React Context + useReducer for all window lifecycle operations.
 * All window behavior flows through this single store.
 */

import React, { createContext, useContext, useReducer, useCallback, useRef } from 'react';
import { getAppById } from '../registry/appRegistry';
import { eventBus, EventTypes } from '../events/eventBus';
import { TOPBAR_HEIGHT, getViewportDimensions, computeSnapBounds } from './windowBounds';

const WindowContext = createContext(null);

let instanceCounter = 0;
function generateInstanceId() {
  return `win_${++instanceCounter}_${Date.now()}`;
}

const initialState = {
  windows: [],
  nextZIndex: 1,
  activeWindowId: null,
};

function windowReducer(state, action) {
  switch (action.type) {
    case 'OPEN_WINDOW': {
      const { appId } = action.payload;
      const app = getAppById(appId);
      if (!app) return state;

      const instanceId = generateInstanceId();
      const offset = (state.windows.length % 8) * 30;
      const newWindow = {
        instanceId,
        appId: app.id,
        title: app.name,
        icon: app.icon,
        x: 80 + offset,
        y: 60 + offset,
        width: app.defaultWidth,
        height: app.defaultHeight,
        minWidth: app.minWidth,
        minHeight: app.minHeight,
        minimized: false,
        maximized: false,
        zIndex: state.nextZIndex,
        prevBounds: null,
      };
      return {
        ...state,
        windows: [...state.windows, newWindow],
        nextZIndex: state.nextZIndex + 1,
        activeWindowId: instanceId,
      };
    }

    case 'CLOSE_WINDOW': {
      const { instanceId } = action.payload;
      const remaining = state.windows.filter((w) => w.instanceId !== instanceId);
      const visibleRemaining = remaining.filter((w) => !w.minimized);
      return {
        ...state,
        windows: remaining,
        activeWindowId:
          state.activeWindowId === instanceId
            ? visibleRemaining.length > 0
              ? visibleRemaining.reduce((a, b) => (a.zIndex > b.zIndex ? a : b)).instanceId
              : null
            : state.activeWindowId,
      };
    }

    case 'FOCUS_WINDOW': {
      const { instanceId } = action.payload;
      return {
        ...state,
        windows: state.windows.map((w) =>
          w.instanceId === instanceId
            ? { ...w, zIndex: state.nextZIndex, minimized: false }
            : w
        ),
        nextZIndex: state.nextZIndex + 1,
        activeWindowId: instanceId,
      };
    }

    case 'MINIMIZE_WINDOW': {
      const { instanceId } = action.payload;
      const visible = state.windows.filter(
        (w) => w.instanceId !== instanceId && !w.minimized
      );
      return {
        ...state,
        windows: state.windows.map((w) =>
          w.instanceId === instanceId ? { ...w, minimized: true } : w
        ),
        activeWindowId:
          state.activeWindowId === instanceId
            ? visible.length > 0
              ? visible.reduce((a, b) => (a.zIndex > b.zIndex ? a : b)).instanceId
              : null
            : state.activeWindowId,
      };
    }

    case 'RESTORE_WINDOW': {
      const { instanceId } = action.payload;
      return {
        ...state,
        windows: state.windows.map((w) =>
          w.instanceId === instanceId
            ? { ...w, minimized: false, zIndex: state.nextZIndex }
            : w
        ),
        nextZIndex: state.nextZIndex + 1,
        activeWindowId: instanceId,
      };
    }

    case 'MAXIMIZE_WINDOW': {
      const { instanceId } = action.payload;
      return {
        ...state,
        windows: state.windows.map((w) => {
          if (w.instanceId !== instanceId) return w;
          if (w.maximized) {
            // Restore from maximized state
            return {
              ...w,
              maximized: false,
              x: w.prevBounds?.x ?? w.x,
              y: w.prevBounds?.y ?? w.y,
              width: w.prevBounds?.width ?? w.width,
              height: w.prevBounds?.height ?? w.height,
              prevBounds: null,
              zIndex: state.nextZIndex,
            };
          }
          // Maximize — save current bounds
          return {
            ...w,
            maximized: true,
            prevBounds: { x: w.x, y: w.y, width: w.width, height: w.height },
            zIndex: state.nextZIndex,
          };
        }),
        nextZIndex: state.nextZIndex + 1,
        activeWindowId: instanceId,
      };
    }

    case 'MOVE_WINDOW': {
      const { instanceId, x, y } = action.payload;
      return {
        ...state,
        windows: state.windows.map((w) =>
          w.instanceId === instanceId
            ? { ...w, x, y, maximized: false, prevBounds: null }
            : w
        ),
      };
    }

    case 'RESIZE_WINDOW': {
      const { instanceId, width, height, x, y } = action.payload;
      return {
        ...state,
        windows: state.windows.map((w) => {
          if (w.instanceId !== instanceId) return w;
          return {
            ...w,
            width: Math.max(width, w.minWidth),
            height: Math.max(height, w.minHeight),
            ...(x !== undefined && { x }),
            ...(y !== undefined && { y }),
            maximized: false,
            prevBounds: null,
          };
        }),
      };
    }

    case 'SNAP_WINDOW': {
      const { instanceId, side, viewport } = action.payload;
      const bounds = computeSnapBounds(side, viewport || getViewportDimensions());
      return {
        ...state,
        windows: state.windows.map((w) => {
          if (w.instanceId !== instanceId) return w;
          return {
            ...w,
            maximized: false,
            minimized: false,
            prevBounds: w.prevBounds || { x: w.x, y: w.y, width: w.width, height: w.height },
            x: bounds.x,
            y: bounds.y,
            width: Math.max(bounds.width, Math.min(w.minWidth, bounds.width)),
            height: Math.max(bounds.height, Math.min(w.minHeight, bounds.height)),
            zIndex: state.nextZIndex,
          };
        }),
        nextZIndex: state.nextZIndex + 1,
        activeWindowId: instanceId,
      };
    }

    case 'CASCADE_WINDOWS': {
      const vp = action.payload?.viewport || getViewportDimensions();
      const desktopH = Math.max(200, vp.height - TOPBAR_HEIGHT - 58);
      let visibleIdx = 0;
      return {
        ...state,
        windows: state.windows.map((w) => {
          if (w.minimized) return w;
          const step = (visibleIdx % 6) * 28;
          visibleIdx += 1;
          const app = getAppById(w.appId);
          const width = Math.min(app?.defaultWidth || w.width, Math.max(300, vp.width - 40 - step));
          const height = Math.min(app?.defaultHeight || w.height, Math.max(220, desktopH - 32 - step));
          return {
            ...w,
            maximized: false,
            prevBounds: null,
            x: 24 + step,
            y: TOPBAR_HEIGHT + 16 + step,
            width,
            height,
          };
        }),
      };
    }

    case 'TILE_WINDOWS': {
      const vp = action.payload?.viewport || getViewportDimensions();
      const visible = state.windows.filter((w) => !w.minimized);
      if (visible.length === 0) return state;
      const desktopH = Math.max(200, vp.height - TOPBAR_HEIGHT - 58);
      const cols = visible.length === 1 ? 1 : visible.length <= 4 ? 2 : 3;
      const rows = Math.ceil(visible.length / cols);
      const cellW = Math.floor(vp.width / cols);
      const cellH = Math.floor(desktopH / rows);
      const indexMap = new Map(visible.map((w, idx) => [w.instanceId, idx]));

      return {
        ...state,
        windows: state.windows.map((w) => {
          const idx = indexMap.get(w.instanceId);
          if (idx === undefined) return w;
          const col = idx % cols;
          const row = Math.floor(idx / cols);
          return {
            ...w,
            maximized: false,
            prevBounds: null,
            x: col * cellW,
            y: TOPBAR_HEIGHT + row * cellH,
            width: col === cols - 1 ? vp.width - col * cellW : cellW,
            height: row === rows - 1 ? desktopH - row * cellH : cellH,
          };
        }),
      };
    }

    default:
      return state;
  }
}

export function WindowProvider({ children }) {
  const [state, dispatch] = useReducer(windowReducer, initialState);

  return (
    <WindowContext.Provider value={{ state, dispatch }}>
      {children}
    </WindowContext.Provider>
  );
}

/**
 * Hook providing centralized window state and action dispatchers.
 * All window operations publish events to the shell EventBus.
 */
export function useWindows() {
  const context = useContext(WindowContext);
  if (!context) {
    throw new Error('useWindows must be used within a WindowProvider');
  }

  const { state, dispatch } = context;
  const stateRef = useRef(state);
  stateRef.current = state;

  const openApp = useCallback(
    (appId) => {
      const existing = stateRef.current.windows.find((w) => w.appId === appId);
      if (existing) {
        if (existing.minimized) {
          dispatch({ type: 'RESTORE_WINDOW', payload: { instanceId: existing.instanceId } });
          eventBus.publish(EventTypes.WINDOW_RESTORED, { instanceId: existing.instanceId, appId });
        } else {
          dispatch({ type: 'FOCUS_WINDOW', payload: { instanceId: existing.instanceId } });
          eventBus.publish(EventTypes.WINDOW_FOCUSED, { instanceId: existing.instanceId, appId });
        }
        return;
      }
      dispatch({ type: 'OPEN_WINDOW', payload: { appId } });
      eventBus.publish(EventTypes.APP_OPENED, { appId });
    },
    [dispatch]
  );

  const closeWindow = useCallback(
    (instanceId) => {
      const win = stateRef.current.windows.find((w) => w.instanceId === instanceId);
      dispatch({ type: 'CLOSE_WINDOW', payload: { instanceId } });
      if (win) {
        eventBus.publish(EventTypes.APP_CLOSED, { instanceId, appId: win.appId, title: win.title });
      }
    },
    [dispatch]
  );

  const focusWindow = useCallback(
    (instanceId) => {
      dispatch({ type: 'FOCUS_WINDOW', payload: { instanceId } });
      eventBus.publish(EventTypes.WINDOW_FOCUSED, { instanceId });
    },
    [dispatch]
  );

  const minimizeWindow = useCallback(
    (instanceId) => {
      dispatch({ type: 'MINIMIZE_WINDOW', payload: { instanceId } });
      eventBus.publish(EventTypes.WINDOW_MINIMIZED, { instanceId });
    },
    [dispatch]
  );

  const restoreWindow = useCallback(
    (instanceId) => {
      dispatch({ type: 'RESTORE_WINDOW', payload: { instanceId } });
      eventBus.publish(EventTypes.WINDOW_RESTORED, { instanceId });
    },
    [dispatch]
  );

  const maximizeWindow = useCallback(
    (instanceId) => {
      dispatch({ type: 'MAXIMIZE_WINDOW', payload: { instanceId } });
      eventBus.publish(EventTypes.WINDOW_MAXIMIZED, { instanceId });
    },
    [dispatch]
  );

  const moveWindow = useCallback(
    (instanceId, x, y) => {
      dispatch({ type: 'MOVE_WINDOW', payload: { instanceId, x, y } });
    },
    [dispatch]
  );

  const resizeWindow = useCallback(
    (instanceId, width, height, x, y) => {
      dispatch({ type: 'RESIZE_WINDOW', payload: { instanceId, width, height, x, y } });
    },
    [dispatch]
  );

  const snapWindow = useCallback(
    (instanceId, side, viewport) => {
      dispatch({ type: 'SNAP_WINDOW', payload: { instanceId, side, viewport } });
    },
    [dispatch]
  );

  const cascadeWindows = useCallback(
    (viewport) => {
      dispatch({ type: 'CASCADE_WINDOWS', payload: { viewport } });
    },
    [dispatch]
  );

  const tileWindows = useCallback(
    (viewport) => {
      dispatch({ type: 'TILE_WINDOWS', payload: { viewport } });
    },
    [dispatch]
  );

  return {
    windows: state.windows,
    activeWindowId: state.activeWindowId,
    openApp,
    closeWindow,
    focusWindow,
    minimizeWindow,
    restoreWindow,
    maximizeWindow,
    moveWindow,
    resizeWindow,
    snapWindow,
    cascadeWindows,
    tileWindows,
  };
}
