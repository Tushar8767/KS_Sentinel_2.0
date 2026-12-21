/**
 * KS Sentinel 2.0 — Phase 3 Group 1 (P3-1) Client Unit Tests
 * Tests VITE_API_URL resolution in apiClient.js and deduplicated, visibility-aware telemetryStore.js.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  apiFetch,
  readJsonSafe,
  createLatestRequestGuard,
  resolveApiUrl,
  resolveFetchCredentials,
  setUnauthorizedHandler
} from '../../client/src/auth/apiClient.js';
import { createTelemetryStore } from '../../client/src/services/telemetryStore.js';
import {
  computeWindowFrame,
  clampWindowPosition,
  clampWindowResize,
  TOPBAR_HEIGHT,
  DOCK_HEIGHT
} from '../../client/src/window/windowBounds.js';
import { EVENT_LABELS, getEventDescription } from '../../client/src/notifications/notificationUtils.js';
import { EventTypes } from '../../client/src/events/eventBus.js';

function createMockDocument(initialHidden = false) {
  const listeners = new Map();
  return {
    hidden: initialHidden,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatch(type) {
      for (const fn of listeners.get(type) || []) {
        fn();
      }
    },
    listenerCount(type) {
      return listeners.get(type)?.size || 0;
    }
  };
}

test('P3-1 Client API & Telemetry Store', async (t) => {
  await t.test('resolveApiUrl and apiFetch honor VITE_API_URL base and credentials policy', async () => {
    assert.equal(resolveApiUrl('/api/workspaces', ''), '/api/workspaces');
    assert.equal(resolveFetchCredentials('/api/workspaces', ''), 'same-origin');

    assert.equal(
      resolveApiUrl('/api/workspaces', 'https://gateway.example.com/'),
      'https://gateway.example.com/api/workspaces'
    );
    assert.equal(
      resolveApiUrl('api/health', 'https://gateway.example.com///'),
      'https://gateway.example.com/api/health'
    );
    assert.equal(
      resolveApiUrl('https://other.example/status', 'https://gateway.example.com'),
      'https://other.example/status'
    );
    assert.equal(
      resolveFetchCredentials('https://gateway.example.com/api/workspaces', 'https://gateway.example.com'),
      'include'
    );

    const calls = [];
    let unauthorizedCount = 0;
    setUnauthorizedHandler(() => {
      unauthorizedCount += 1;
    });

    try {
      const mockFetch = async (url, init) => {
        calls.push({ url, init });
        return { status: calls.length === 1 ? 200 : 401 };
      };

      const okRes = await apiFetch('/api/machine/info', {
        apiBase: 'https://gateway.example.com/',
        fetchImpl: mockFetch
      });
      assert.equal(okRes.status, 200);
      assert.equal(calls[0].url, 'https://gateway.example.com/api/machine/info');
      assert.equal(calls[0].init.credentials, 'include');

      const unauthRes = await apiFetch('/api/workspaces', {
        apiBase: '',
        fetchImpl: mockFetch
      });
      assert.equal(unauthRes.status, 401);
      assert.equal(calls[1].url, '/api/workspaces');
      assert.equal(calls[1].init.credentials, 'same-origin');
      assert.equal(unauthorizedCount, 1);

      await apiFetch('/api/auth/session', {
        apiBase: '',
        skipUnauthorizedHandler: true,
        fetchImpl: mockFetch
      });
      assert.equal(unauthorizedCount, 1, 'skipUnauthorizedHandler should suppress 401 callback');
    } finally {
      setUnauthorizedHandler(null);
    }
  });

  await t.test('createTelemetryStore deduplicates concurrent subscribers and in-flight refreshes', async () => {
    let fetchCount = 0;
    let resolvePending;
    const mockDoc = createMockDocument(false);

    const store = createTelemetryStore({
      doc: mockDoc,
      pollIntervalMs: 60000,
      timeFormatter: () => '12:00:00',
      fetcher: () => {
        fetchCount += 1;
        return new Promise((resolve) => {
          resolvePending = () => resolve({ available: true, sample: fetchCount });
        });
      }
    });

    const snapshotsA = [];
    const snapshotsB = [];
    const unsubA = store.subscribe((s) => snapshotsA.push(s));
    const unsubB = store.subscribe((s) => snapshotsB.push(s));

    assert.equal(fetchCount, 1, 'Two mounted subscribers should share a single initial fetch');

    const concurrentRefresh = store.refresh();
    assert.equal(fetchCount, 1, 'Concurrent refresh while request is in-flight should reuse the same request');

    resolvePending();
    await concurrentRefresh;

    assert.equal(snapshotsA[snapshotsA.length - 1].data.sample, 1);
    assert.equal(snapshotsB[snapshotsB.length - 1].data.sample, 1);
    assert.equal(mockDoc.listenerCount('visibilitychange'), 1);

    unsubA();
    unsubB();
    assert.equal(mockDoc.listenerCount('visibilitychange'), 0, 'Detaches visibility listener on final unsubscribe');
  });

  await t.test('createTelemetryStore pauses polling when document.hidden is true and resumes on visible', async () => {
    let fetchCount = 0;
    const mockDoc = createMockDocument(true);

    const store = createTelemetryStore({
      doc: mockDoc,
      pollIntervalMs: 500,
      fetcher: async () => {
        fetchCount += 1;
        return { available: true, seq: fetchCount };
      }
    });

    const unsub = store.subscribe(() => {});
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(fetchCount, 0, 'Hidden tab should defer initial fetch and polling');

    // Tab becomes visible -> immediate fetch + polling active
    mockDoc.hidden = false;
    mockDoc.dispatch('visibilitychange');
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(fetchCount, 1, 'Becoming visible should trigger an immediate refresh');

    // Tab hides again -> polling paused even past pollIntervalMs
    mockDoc.hidden = true;
    mockDoc.dispatch('visibilitychange');
    const countWhenHidden = fetchCount;
    await new Promise((r) => setTimeout(r, 600));
    assert.equal(fetchCount, countWhenHidden, 'Hidden tab must not execute background poll intervals');

    // Tab becomes visible again -> resumes immediately
    mockDoc.hidden = false;
    mockDoc.dispatch('visibilitychange');
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(fetchCount, countWhenHidden + 1, 'Visible tab resumes with immediate refresh');

    unsub();
  });

  await t.test('P3-2 computeWindowFrame, drag from clamped frame, and clampWindowResize enforce viewport bounds', () => {
    const win = { x: 900, y: 650, width: 760, height: 520, maximized: false };

    const desktopFrame = computeWindowFrame(win, { width: 1440, height: 900 });
    assert.equal(desktopFrame.width, 760);
    assert.equal(desktopFrame.height, 520);
    assert.equal(desktopFrame.left, 680);
    assert.ok(desktopFrame.left + desktopFrame.width <= 1440);
    assert.ok(desktopFrame.top + desktopFrame.height <= 900 - TOPBAR_HEIGHT - DOCK_HEIGHT);

    const mobileFrame = computeWindowFrame(win, { width: 480, height: 640 });
    const expectedDesktopH = 640 - TOPBAR_HEIGHT - DOCK_HEIGHT;
    assert.equal(mobileFrame.width, 472);
    assert.equal(mobileFrame.left, 8);
    assert.ok(mobileFrame.left + mobileFrame.width <= 480, 'Window right edge must stay within 480px viewport');
    assert.equal(mobileFrame.height, Math.min(520, expectedDesktopH));
    assert.ok(mobileFrame.top >= 0 && mobileFrame.top + mobileFrame.height <= expectedDesktopH, 'Window bottom edge must stay above dock');

    // Dragging horizontally starting from rendered clamped frame moves smoothly within [0..vw - frame.width]
    const draggedLeft = clampWindowPosition(
      mobileFrame.left - 4,
      mobileFrame.top + TOPBAR_HEIGHT,
      mobileFrame.width,
      { width: 480, height: 640 },
      mobileFrame.height
    );
    assert.equal(draggedLeft.x, 4);
    assert.equal(draggedLeft.y, TOPBAR_HEIGHT + mobileFrame.top);

    const tabletFrame = computeWindowFrame({ x: 114.67, y: 172.67, width: 760, height: 494, maximized: false }, { width: 768, height: 600 });
    assert.equal(tabletFrame.left, 8);
    assert.equal(tabletFrame.width, 760);
    assert.ok(tabletFrame.left + tabletFrame.width <= 768);
    assert.ok(tabletFrame.top + tabletFrame.height <= 600 - TOPBAR_HEIGHT - DOCK_HEIGHT);

    const negativeFrame = computeWindowFrame({ x: -85.33, y: 72, width: 760, height: 480, maximized: false }, { width: 480, height: 640 });
    assert.equal(negativeFrame.left, 0, 'Negative X offset must clamp inside viewport');

    const maxFrame = computeWindowFrame({ ...win, maximized: true }, { width: 640, height: 480 });
    assert.equal(maxFrame.left, 0);
    assert.equal(maxFrame.top, 0);
    assert.equal(maxFrame.desktopH, 480 - TOPBAR_HEIGHT - DOCK_HEIGHT);

    const clampedDrag = clampWindowPosition(-900, 10, 400, { width: 800, height: 600 }, 300);
    assert.equal(clampedDrag.y, TOPBAR_HEIGHT);
    assert.equal(clampedDrag.x, 0);

    // Resize boundary enforcement: S/E cannot exceed desktop bottom/right, N/W cannot cross TOPBAR_HEIGHT/left=0
    const seClamped = clampWindowResize({
      direction: 'se',
      startWinX: 100,
      startWinY: 90,
      startWidth: 700,
      startHeight: 500,
      dx: 1000,
      dy: 800,
      minWidth: 360,
      minHeight: 240,
      viewport: { width: 1280, height: 800 }
    });
    assert.equal(seClamped.width, 1180);
    assert.equal(seClamped.height, 800 - DOCK_HEIGHT - 90);

    const nwClamped = clampWindowResize({
      direction: 'nw',
      startWinX: 100,
      startWinY: 90,
      startWidth: 500,
      startHeight: 400,
      dx: -400,
      dy: -200,
      minWidth: 360,
      minHeight: 240,
      viewport: { width: 1280, height: 800 }
    });
    assert.equal(nwClamped.x, 0);
    assert.equal(nwClamped.y, TOPBAR_HEIGHT);
    assert.equal(nwClamped.width, 600);
    assert.equal(nwClamped.height, 450);
  });

  await t.test('P3-2 readJsonSafe handles empty and non-JSON HTTP error payloads safely', async () => {
    await assert.rejects(
      () => readJsonSafe({ ok: false, status: 500, text: async () => '' }, 'Directory read failed'),
      (err) => err.message === 'Directory read failed (HTTP 500)' && err.status === 500
    );

    await assert.rejects(
      () => readJsonSafe({ ok: false, status: 502, text: async () => '<html>Bad Gateway</html>' }, 'Preview failed'),
      (err) => err.message === 'Preview failed (HTTP 502)' && err.status === 502
    );

    await assert.rejects(
      () => readJsonSafe(
        { ok: false, status: 403, text: async () => JSON.stringify({ message: 'Blocked sensitive file' }) },
        'Preview failed'
      ),
      (err) => err.message === 'Blocked sensitive file' && err.status === 403
    );

    await assert.rejects(
      () => readJsonSafe({ ok: true, status: 200, text: async () => '' }, 'Directory read failed'),
      (err) => err.message.includes('invalid or empty JSON')
    );

    const valid = await readJsonSafe({ ok: true, status: 200, text: async () => '{"items":[]}' });
    assert.deepEqual(valid, { items: [] });
  });

  await t.test('P3-2 createLatestRequestGuard rejects stale or invalidated preview responses', () => {
    const guard = createLatestRequestGuard();
    const first = guard.next();
    const second = guard.next();

    assert.equal(guard.isCurrent(first), false, 'Older preview request token must be treated as stale');
    assert.equal(guard.isCurrent(second), true, 'Latest preview request token must be active');

    guard.invalidate();
    assert.equal(guard.isCurrent(second), false, 'Directory change invalidation must drop pending preview');
  });

  await t.test('P3-2 EVENT_LABELS covers every EventTypes entry and formats notification descriptions', () => {
    for (const eventKey of Object.values(EventTypes)) {
      assert.ok(EVENT_LABELS[eventKey], `Missing friendly NotificationCenter label for ${eventKey}`);
    }

    assert.equal(
      getEventDescription({ type: EventTypes.WORKSPACE_SWITCHED, payload: { name: 'Core' } }),
      'Workspace Switched: Core'
    );
    assert.equal(
      getEventDescription({ type: EventTypes.FILE_PREVIEWED, payload: { path: 'src/app.js' } }),
      'File Previewed: src/app.js'
    );
    assert.equal(
      getEventDescription({ type: EventTypes.FILE_ACCESS_DENIED, payload: { error: 'Forbidden' } }),
      'File Access Denied: Forbidden'
    );
  });
});
