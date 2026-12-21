/**
 * KS Sentinel 2.0 — Isolated Server Test Helpers
 * Phase 0 / SEC-AUTH-01
 *
 * Provides isolated temporary storage and Gateway instances so automated
 * tests never mutate tracked server/data/*.json persistence files.
 */

if (!process.env.NODE_ENV) {
  process.env.NODE_ENV = 'development';
}

const fs = require('fs');
const path = require('path');
const os = require('os');

const crypto = require('crypto');

const { createApp } = require('../../server/src/app');
const { WorkspaceStore } = require('../../server/src/workspaceStore');
const { ProjectStore } = require('../../server/src/projectStore');
const { GatewayAgentRegistry } = require('../../server/src/agentRegistry');
const { FileService } = require('../../server/src/fileService');
const { hashPassword } = require('../../server/src/security/authService');
const { signHmac } = require('../../server/src/security/agentAuth');

async function createIsolatedTestContext(options = {}) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ks-sentinel-test-'));
  const wsStore = new WorkspaceStore(path.join(tmpDir, 'workspaces.json'));
  const projStore = new ProjectStore(path.join(tmpDir, 'projects.json'), wsStore);
  const registry = new GatewayAgentRegistry();
  const fileService = new FileService(registry, wsStore, projStore);

  const testPassword = options.password || 'test-operator-passphrase';
  const authConfig = options.authConfig !== undefined
    ? options.authConfig
    : {
        username: 'operator',
        passwordHash: hashPassword(testPassword)
      };

  const testAgentSecret = options.agentSecret || 'test-agent-secret-32chars-minimum!';
  const agentAuthConfig = options.agentAuthConfig !== undefined
    ? options.agentAuthConfig
    : {
        agentSecret: testAgentSecret
      };

  const auditLogPath = options.auditLogPath || path.join(tmpDir, 'audit.log');

  const app = createApp({
    workspaceStore: wsStore,
    projectStore: projStore,
    agentRegistry: registry,
    fileService,
    authConfig,
    agentAuthConfig,
    auditLogPath
  });

  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;
  const agentWsServer = options.attachWebSocket === false
    ? null
    : app.attachWebSocket(server, { nodeEnv: options.nodeEnv ?? 'development' });

  function signAgentHeaders(agentId, requestPath, bodyObj = {}, overrideOpts = {}) {
    const rawBody = typeof bodyObj === 'string' ? bodyObj : JSON.stringify(bodyObj);
    const timestamp = overrideOpts.timestamp || String(Date.now());
    const nonce = overrideOpts.nonce || crypto.randomBytes(16).toString('hex');
    const secret = overrideOpts.secret || testAgentSecret;
    const signature = signHmac({
      secret,
      timestamp,
      nonce,
      method: overrideOpts.method || 'POST',
      requestPath,
      rawBody
    });
    return {
      'Content-Type': 'application/json',
      'X-Agent-Id': agentId,
      'X-Agent-Timestamp': timestamp,
      'X-Agent-Nonce': nonce,
      'X-Agent-Signature': signature
    };
  }

  async function loginAsOperator(username = 'operator', password = testPassword) {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    });
    if (!res.ok) {
      throw new Error(`Test operator login failed with HTTP ${res.status}`);
    }
    const setCookie = res.headers.get('set-cookie');
    if (!setCookie) {
      throw new Error('Login did not return Set-Cookie header');
    }
    return setCookie.split(';')[0];
  }

  function cleanup() {
    if (agentWsServer) {
      agentWsServer.close();
    }
    if (app.locals.authService) {
      app.locals.authService.destroy();
    }
    if (app.locals.agentAuthService) {
      app.locals.agentAuthService.destroy();
    }
    server.close();
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // Ignore temp cleanup error
    }
  }

  return {
    app,
    server,
    baseUrl,
    tmpDir,
    wsStore,
    projStore,
    registry,
    fileService,
    auditLogPath,
    auditLogger: app.locals.auditLogger,
    testPassword,
    testAgentSecret,
    loginAsOperator,
    signAgentHeaders,
    cleanup
  };
}

module.exports = {
  createIsolatedTestContext
};
