const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');

const config = require('../src/config');
const { AgentIdentity, AGENT_VERSION, PROTOCOL_VERSION } = require('../src/identity');
const { AgentLifecycle, LifecycleState } = require('../src/lifecycle');
const { CapabilityRegistry } = require('../src/capabilities');
const { AgentHealth } = require('../src/health');
const { GatewayClient } = require('../src/transport/gatewayClient');
const { LocalSentinelAgent } = require('../src/agent');

test('Agent Identity', () => {
  const identity = new AgentIdentity({ agentId: 'test_id_123', agentName: 'Test Sentinel' });
  const json = identity.toJSON();

  assert.equal(json.agentId, 'test_id_123');
  assert.equal(json.agentName, 'Test Sentinel');
  assert.equal(json.agentVersion, AGENT_VERSION);
  assert.equal(json.protocolVersion, PROTOCOL_VERSION);
  assert.equal(json.platform, process.platform);
  assert.equal(json.arch, process.arch);
  assert.ok(json.nodeVersion);
  assert.ok(json.createdAt);

  // Security check: ensure no sensitive paths or secrets leaked in identity
  assert.equal(json.password, undefined);
  assert.equal(json.token, undefined);
  assert.equal(json.secret, undefined);
});

test('Agent Lifecycle State Machine', () => {
  const lifecycle = new AgentLifecycle();
  assert.equal(lifecycle.state, LifecycleState.STARTING);

  // Valid transition sequence
  lifecycle.transitionTo(LifecycleState.READY);
  assert.equal(lifecycle.state, LifecycleState.READY);

  lifecycle.transitionTo(LifecycleState.CONNECTING);
  assert.equal(lifecycle.state, LifecycleState.CONNECTING);

  lifecycle.transitionTo(LifecycleState.CONNECTED);
  assert.equal(lifecycle.state, LifecycleState.CONNECTED);

  lifecycle.transitionTo(LifecycleState.STOPPING);
  assert.equal(lifecycle.state, LifecycleState.STOPPING);

  lifecycle.transitionTo(LifecycleState.STOPPED);
  assert.equal(lifecycle.state, LifecycleState.STOPPED);

  // Invalid transition from STOPPED
  assert.throws(() => {
    lifecycle.transitionTo(LifecycleState.READY);
  }, /Invalid lifecycle transition/);
});

test('Capability Registry (Module 4 Boundary)', () => {
  const registry = new CapabilityRegistry();
  assert.equal(registry.count, 1);
  assert.equal(registry.hasCapability('machine.info.read'), true);
  const descriptors = registry.getCapabilityDescriptors();
  assert.equal(descriptors.length, 1);
  assert.equal(descriptors[0].id, 'machine.info.read');
  assert.equal(descriptors[0].enabled, true);

  // Security assertion: verify no dangerous executor methods exist
  assert.equal(registry.execute, undefined);
  assert.equal(registry.runShell, undefined);
  assert.equal(registry.runProcess, undefined);
});

test('Agent Health Report', () => {
  const identity = new AgentIdentity({ agentId: 'health_test_id' });
  const lifecycle = new AgentLifecycle();
  const capabilities = new CapabilityRegistry();
  const health = new AgentHealth(identity, lifecycle, capabilities, null);

  const report = health.getHealthReport();
  assert.equal(report.status, 'ok');
  assert.equal(report.agentId, 'health_test_id');
  assert.equal(report.lifecycleState, LifecycleState.STARTING);
  assert.equal(typeof report.uptimeSeconds, 'number');
  assert.equal(report.capabilitiesCount, 1);
  assert.equal(report.connected, false);

  // Health vs Machine Telemetry boundary check
  assert.equal(report.cpu, undefined);
  assert.equal(report.memory, undefined);
  assert.equal(report.disk, undefined);
  assert.equal(report.processes, undefined);
});

test('Gateway Transport & Agent Lifecycle with Mock Gateway', async (t) => {
  let receivedRegister = false;
  let receivedHeartbeat = false;
  let receivedDisconnect = false;
  let registerSignedHeaders = false;
  let heartbeatSignedHeaders = false;
  let disconnectSignedHeaders = false;

  const mockServer = http.createServer((req, res) => {
    const hasAuthHeaders = Boolean(
      req.headers['x-agent-id'] &&
      req.headers['x-agent-timestamp'] &&
      req.headers['x-agent-nonce'] &&
      req.headers['x-agent-signature']
    );
    if (req.url === '/api/agent/register' && req.method === 'POST') {
      receivedRegister = true;
      registerSignedHeaders = hasAuthHeaders;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'registered', gatewayVersion: '2.0.0', heartbeatIntervalMs: 50 }));
    } else if (req.url === '/api/agent/heartbeat' && req.method === 'POST') {
      receivedHeartbeat = true;
      heartbeatSignedHeaders = hasAuthHeaders;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'acknowledged' }));
    } else if (req.url === '/api/agent/disconnect' && req.method === 'POST') {
      receivedDisconnect = true;
      disconnectSignedHeaders = hasAuthHeaders;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'disconnected' }));
    } else {
      res.writeHead(404);
      res.end();
    }
  });

  await new Promise((resolve) => mockServer.listen(0, resolve));
  const mockPort = mockServer.address().port;
  const mockUrl = `http://localhost:${mockPort}`;

  t.after(() => {
    mockServer.close();
  });

  const agent = new LocalSentinelAgent({
    gatewayUrl: mockUrl,
    agentId: 'mock_agent_01',
    agentSecret: 'mock-agent-secret-32chars-minimum!',
    heartbeatIntervalMs: 50,
    nodeEnv: 'development',
    enableWsTunnel: false
  });

  // Start agent and verify registration
  await agent.start();
  assert.equal(receivedRegister, true);
  assert.equal(registerSignedHeaders, true);
  assert.equal(agent.lifecycle.state, LifecycleState.CONNECTED);
  assert.equal(agent.transport.isConnected(), true);

  // Wait for at least one heartbeat
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(receivedHeartbeat, true);
  assert.equal(heartbeatSignedHeaders, true);

  // Stop agent and verify disconnect
  await agent.stop('Test complete');
  assert.equal(receivedDisconnect, true);
  assert.equal(disconnectSignedHeaders, true);
  assert.equal(agent.lifecycle.state, LifecycleState.STOPPED);
  assert.equal(agent.transport.isConnected(), false);
});

test('GatewayClient sendHeartbeat rejects mismatch/unacknowledged responses and recovers on 404 restart', async (t) => {
  let hbMode = 'acknowledged';
  let registerCalls = 0;

  const mockServer = http.createServer((req, res) => {
    if (req.url === '/api/agent/register' && req.method === 'POST') {
      registerCalls++;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'registered', gatewayVersion: '2.0.0', heartbeatIntervalMs: 60000 }));
    } else if (req.url === '/api/agent/heartbeat' && req.method === 'POST') {
      if (hbMode === 'mismatch409') {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Heartbeat Rejected', code: 'AGENT_ID_MISMATCH', status: 'mismatch' }));
      } else if (hbMode === 'unacknowledged200') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'mismatch' }));
      } else if (hbMode === 'unregistered404') {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'unregistered' }));
      } else {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'acknowledged' }));
      }
    } else if (req.url === '/api/agent/disconnect' && req.method === 'POST') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'disconnected' }));
    } else {
      res.writeHead(404);
      res.end();
    }
  });

  await new Promise((resolve) => mockServer.listen(0, resolve));
  const mockUrl = `http://localhost:${mockServer.address().port}`;
  t.after(() => mockServer.close());

  const agent = new LocalSentinelAgent({
    gatewayUrl: mockUrl,
    agentId: 'hb_test_agent',
    agentSecret: 'mock-agent-secret-32chars-minimum!',
    heartbeatIntervalMs: 60000,
    nodeEnv: 'development',
    enableWsTunnel: false
  });

  await agent.start();
  assert.equal(registerCalls, 1);
  assert.equal(agent.transport.isConnected(), true);
  assert.equal(agent.lifecycle.state, LifecycleState.CONNECTED);

  // 409 mismatch must mark agent disconnected (READY)
  hbMode = 'mismatch409';
  await agent.transport.sendHeartbeat();
  assert.equal(agent.transport.isConnected(), false);
  assert.equal(agent.lifecycle.state, LifecycleState.READY);

  // Even an unexpected 200 without status === 'acknowledged' must NOT mark agent connected
  hbMode = 'unacknowledged200';
  await agent.transport.sendHeartbeat();
  assert.equal(agent.transport.isConnected(), false);
  assert.equal(agent.lifecycle.state, LifecycleState.READY);

  // 404 after Gateway restart triggers automatic re-registration and restores CONNECTED
  hbMode = 'unregistered404';
  await agent.transport.sendHeartbeat();
  assert.equal(registerCalls, 2);
  assert.equal(agent.transport.isConnected(), true);
  assert.equal(agent.lifecycle.state, LifecycleState.CONNECTED);

  await agent.stop('Cleanup');
});

