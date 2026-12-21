/**
 * KS Sentinel 2.0 — Agent WebSocket Client Unit Tests
 * Phase 1 / Group 1
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');

const {
  AgentWsClient,
  resolveWebSocketUrl,
  buildWebSocketOptions,
  calculateBackoffDelay
} = require('../src/transport/agentWsClient');
const { CapabilityRegistry } = require('../src/capabilities');
const { AgentIdentity } = require('../src/identity');

test('AgentWsClient: WSS enforcement, TLS validation, backoff jitter, and capability allowlist', async (t) => {
  await t.test('resolveWebSocketUrl maps http/https to ws/wss and refuses ws:// in production', () => {
    assert.equal(
      resolveWebSocketUrl('http://localhost:5000', { nodeEnv: 'development' }),
      'ws://localhost:5000/ws/agent'
    );
    assert.equal(
      resolveWebSocketUrl('https://ks-sentinel-gateway.onrender.com', { nodeEnv: 'production' }),
      'wss://ks-sentinel-gateway.onrender.com/ws/agent'
    );

    assert.throws(() => {
      resolveWebSocketUrl('http://ks-sentinel-gateway.onrender.com', { nodeEnv: 'production' });
    }, (err) => err.code === 'WSS_REQUIRED');
  });

  await t.test('buildWebSocketOptions enables strict certificate verification on wss://', () => {
    const wssOpts = buildWebSocketOptions({
      headers: {},
      wsUrl: 'wss://gateway.example.com/ws/agent'
    });
    assert.equal(wssOpts.rejectUnauthorized, true);
  });

  await t.test('calculateBackoffDelay applies exponential backoff with bounded jitter', () => {
    const minSample = calculateBackoffDelay(0, 1000, 30000, () => 0);
    const maxSample = calculateBackoffDelay(0, 1000, 30000, () => 1);
    assert.equal(minSample, 500);
    assert.equal(maxSample, 1000);

    const capped = calculateBackoffDelay(10, 1000, 30000, () => 1);
    assert.equal(capped, 30000);
  });

  await t.test('handleMessage blocks arbitrary shell/unregistered capabilities and enforces agentId', async () => {
    const identity = new AgentIdentity({ agentId: 'ws-local-01', agentName: 'WS Test' });
    const capabilities = new CapabilityRegistry({ includeFileCapabilities: true });

    let executed = false;
    const client = new AgentWsClient(
      {
        gatewayUrl: 'http://localhost:5000',
        agentSecret: 'agent-ws-unit-secret-32chars-min',
        allowedWorkspaceRoots: [],
        nodeEnv: 'development'
      },
      identity,
      capabilities,
      {
        fileExecutor: async () => {
          executed = true;
          return { ok: true };
        }
      }
    );

    const sent = [];
    const fakeWs = {
      readyState: 1,
      send: (str) => sent.push(JSON.parse(str))
    };

    const reqId1 = crypto.randomUUID();
    await client.handleMessage(fakeWs, JSON.stringify({
      type: 'capability.request',
      requestId: reqId1,
      agentId: 'ws-local-01',
      capability: 'system.shell.execute',
      params: { command: 'whoami' }
    }));
    assert.equal(executed, false);
    assert.equal(sent[0].success, false);
    assert.equal(sent[0].code, 400);

    const reqId2 = crypto.randomUUID();
    await client.handleMessage(fakeWs, JSON.stringify({
      type: 'capability.request',
      requestId: reqId2,
      agentId: 'different-agent',
      capability: 'workspace.file.list',
      params: {}
    }));
    assert.equal(executed, false);
    assert.equal(sent[1].success, false);
    assert.equal(sent[1].code, 403);

    await client.stop();
  });
});
