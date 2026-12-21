/**
 * KS Sentinel 2.0 — Shared Machine Telemetry Store
 * Phase 3 / P3-1: Deduplicated polling + document.hidden pause/resume
 *
 * Shares `/api/machine/info` snapshots across mounted views (Dashboard, SystemOverview),
 * prevents duplicate concurrent requests, pauses polling when the tab is hidden,
 * and resumes with an immediate refresh when the tab becomes visible.
 */

import { apiFetch } from '../auth/apiClient.js';

const DEFAULT_POLL_INTERVAL_MS = 5000;

async function defaultTelemetryFetcher(agentId = null) {
  const url = agentId
    ? `/api/machine/info?agentId=${encodeURIComponent(agentId)}`
    : '/api/machine/info';
  const res = await apiFetch(url);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return await res.json();
}

export function createTelemetryStore(options = {}) {
  const fetcher = options.fetcher || defaultTelemetryFetcher;
  const pollIntervalMs = Math.max(500, Number(options.pollIntervalMs) || DEFAULT_POLL_INTERVAL_MS);
  const doc = options.doc !== undefined ? options.doc : (typeof document !== 'undefined' ? document : null);
  const timeFormatter = options.timeFormatter || (() => new Date().toLocaleTimeString());

  let selectedAgentId = options.agentId ? String(options.agentId) : null;
  let state = {
    data: null,
    isLoading: true,
    lastRefreshed: null
  };

  const subscribers = new Set();
  let inFlight = null;
  let timer = null;
  let visibilityAttached = false;

  function isHidden() {
    return Boolean(doc && doc.hidden);
  }

  function notify() {
    for (const listener of subscribers) {
      try {
        listener(state);
      } catch {
        // Isolate subscriber errors
      }
    }
  }

  async function refresh() {
    if (inFlight) {
      return inFlight;
    }

    state = {
      ...state,
      isLoading: true
    };
    notify();

    inFlight = (async () => {
      try {
        const data = await fetcher(selectedAgentId);
        state = {
          data,
          isLoading: false,
          lastRefreshed: timeFormatter()
        };
      } catch {
        state = {
          data: { available: false, state: 'OFFLINE', message: 'Gateway communication error.' },
          isLoading: false,
          lastRefreshed: timeFormatter()
        };
      } finally {
        inFlight = null;
        notify();
      }
      return state;
    })();

    return inFlight;
  }

  function stopPolling() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  function startPolling() {
    if (timer || subscribers.size === 0 || isHidden()) return;
    timer = setInterval(() => {
      if (!isHidden()) {
        void refresh();
      }
    }, pollIntervalMs);
    if (timer && typeof timer.unref === 'function') {
      timer.unref();
    }
  }

  function handleVisibilityChange() {
    if (isHidden()) {
      stopPolling();
    } else if (subscribers.size > 0) {
      void refresh();
      startPolling();
    }
  }

  function attachVisibilityListener() {
    if (!visibilityAttached && doc && typeof doc.addEventListener === 'function') {
      doc.addEventListener('visibilitychange', handleVisibilityChange);
      visibilityAttached = true;
    }
  }

  function detachVisibilityListener() {
    if (visibilityAttached && doc && typeof doc.removeEventListener === 'function') {
      doc.removeEventListener('visibilitychange', handleVisibilityChange);
      visibilityAttached = false;
    }
  }

  function subscribe(listener) {
    if (typeof listener !== 'function') {
      return () => {};
    }

    const wasEmpty = subscribers.size === 0;
    subscribers.add(listener);
    listener(state);

    if (wasEmpty) {
      attachVisibilityListener();
      if (!isHidden()) {
        void refresh();
        startPolling();
      }
    }

    return () => {
      subscribers.delete(listener);
      if (subscribers.size === 0) {
        stopPolling();
        detachVisibilityListener();
      }
    };
  }

  function setAgentId(agentId) {
    selectedAgentId = agentId ? String(agentId) : null;
    if (!isHidden() && subscribers.size > 0) {
      void refresh();
    }
  }

  function getAgentId() {
    return selectedAgentId;
  }

  function getSnapshot() {
    return state;
  }

  return {
    subscribe,
    refresh,
    setAgentId,
    getAgentId,
    getSnapshot
  };
}

export const telemetryStore = createTelemetryStore();
