/**
 * KS Sentinel 2.0 — Phase 4 Client Integration & Component Tests
 * Phase 4 / P4-7
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import esbuild from 'esbuild';
import React from 'react';

import { createTelemetryStore } from '../../client/src/services/telemetryStore.js';
import { EVENT_LABELS, getEventDescription } from '../../client/src/notifications/notificationUtils.js';
import { EventTypes } from '../../client/src/events/eventBus.js';
import { setUnauthorizedHandler, apiFetch, readJsonSafe } from '../../client/src/auth/apiClient.js';

test('P4-7 Client Phase 4 Event Labels, Telemetry Switching & App Compilation', async (t) => {
  await t.test('EVENT_LABELS covers every Phase 4 EventTypes entry', () => {
    for (const [key, val] of Object.entries(EventTypes)) {
      assert.ok(EVENT_LABELS[val], `Missing EVENT_LABELS entry for EventTypes.${key} (${val})`);
    }
    assert.equal(
      getEventDescription({ type: EventTypes.POLICY_MODE_UPDATED, payload: { title: 'strict' } }),
      'Policy Mode Updated: strict'
    );
  });

  await t.test('telemetryStore.setAgentId routes refresh to selected agentId', async () => {
    const requested = [];
    const store = createTelemetryStore({
      doc: { hidden: false, addEventListener() {}, removeEventListener() {} },
      fetcher: async (agentId) => {
        requested.push(agentId);
        return { available: true, agent: { agentId: agentId || 'default' } };
      }
    });

    const unsub = store.subscribe(() => {});
    await new Promise((r) => setTimeout(r, 15));
    assert.deepEqual(requested, [null]);

    store.setAgentId('laptop-02');
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(store.getAgentId(), 'laptop-02');
    assert.deepEqual(requested, [null, 'laptop-02']);

    store.setAgentId(null);
    await new Promise((r) => setTimeout(r, 15));
    assert.deepEqual(requested, [null, 'laptop-02', null]);
    unsub();
  });

  await t.test('skipUnauthorizedHandler prevents wrong step-up 401 from triggering session logout', async () => {
    let loggedOut = 0;
    setUnauthorizedHandler(() => {
      loggedOut += 1;
    });
    try {
      await apiFetch('/api/policy/mode', {
        method: 'PUT',
        skipUnauthorizedHandler: true,
        fetchImpl: async () => new Response(JSON.stringify({ code: 'INVALID_CREDENTIALS' }), { status: 401 })
      });
      assert.equal(loggedOut, 0);

      await apiFetch('/api/policy/rules', {
        fetchImpl: async () => new Response(JSON.stringify({ code: 'SESSION_EXPIRED' }), { status: 401 })
      });
      assert.equal(loggedOut, 1);
    } finally {
      setUnauthorizedHandler(null);
    }
  });

  await t.test('All P4 JSX modules bundle cleanly without syntax errors and register in appRegistry', async () => {
    const tmpDir = fs.mkdtempSync(path.resolve('tests/client/.tmp-p4-bundle-'));
    const outFile = path.join(tmpDir, 'registry.mjs');
    try {
      await esbuild.build({
        entryPoints: [path.resolve('client/src/registry/appRegistry.js')],
        bundle: true,
        format: 'esm',
        platform: 'browser',
        outfile: outFile,
        external: ['react', 'react-dom'],
        loader: { '.css': 'empty' }
      });

      // Inject stub window/document globals cleanly for ESM inspection
      const mod = await import(pathToFileURL(outFile).href);
      const ids = mod.appRegistry.map((a) => a.id);
      assert.ok(ids.includes('broker-policy'));
      assert.ok(ids.includes('machine-manager'));
      assert.ok(ids.includes('git-center'));
      assert.ok(ids.includes('ai-center'));
      assert.ok(React.isValidElement(React.createElement(mod.getAppById('broker-policy').component)));
      assert.ok(React.isValidElement(React.createElement(mod.getAppById('machine-manager').component)));
      assert.ok(React.isValidElement(React.createElement(mod.getAppById('git-center').component)));
      assert.ok(React.isValidElement(React.createElement(mod.getAppById('ai-center').component)));
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  await t.test('readJsonSafe returns parsed payloads directly and throws structured error on HTTP errors', async () => {
    const wsArray = await readJsonSafe(
      new Response(JSON.stringify([{ id: 'ws-1', name: 'Default Workspace' }]), { status: 200 }),
      'Workspaces failed'
    );
    assert.ok(Array.isArray(wsArray));
    assert.equal(wsArray[0].id, 'ws-1');

    const machinesObj = await readJsonSafe(
      new Response(JSON.stringify({ multiAgentEnabled: true, machines: [{ agentId: 'sentinel-local-agent-01' }] }), { status: 200 }),
      'Machines failed'
    );
    assert.equal(machinesObj.multiAgentEnabled, true);
    assert.equal(machinesObj.machines.length, 1);

    await assert.rejects(
      readJsonSafe(new Response(JSON.stringify({ message: 'Invalid operator password.' }), { status: 401 }), 'Step-up failed'),
      (err) => err.status === 401 && err.message === 'Invalid operator password.'
    );
  });
});
