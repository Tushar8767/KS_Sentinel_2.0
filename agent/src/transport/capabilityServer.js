/**
 * KS Sentinel 2.0 — Local Sentinel Agent Capability Server
 * Module 7A: Read-Only Sandboxed File Manager
 *
 * Exposes a strictly local loopback (127.0.0.1) HTTP endpoint for
 * capability execution requests dispatched by the Secure Gateway.
 */

const http = require('http');
const { executeFileCapability } = require('../filesystem/fileProvider');
const { executeGitCapability } = require('../git/gitProvider');
const { SystemProvider, executeSystemCapability } = require('../machine/systemProvider');
const { executeProjectCapability } = require('../project/projectHealthProvider');
const { executeSnapshotCapability } = require('../project/snapshotProvider');
const { AgentHmacAuth } = require('../security/hmacAuth');
const { GrantVerifier } = require('../security/grantVerifier');

class CapabilityServer {
  constructor(agentId, capabilities, options = {}) {
    this.agentId = agentId;
    this.capabilities = capabilities;
    this.hmacAuth = new AgentHmacAuth(options.agentSecret);
    this.grantVerifier = options.grantVerifier || new GrantVerifier(options.agentSecret, {
      expectedAgentId: agentId
    });
    this.systemProvider = options.systemProvider || new SystemProvider({
      identity: options.identity || (agentId ? { agentId } : null)
    });
    this.capabilityExecutor = typeof options.capabilityExecutor === 'function' ? options.capabilityExecutor : null;
    this.allowedRoots = options.allowedRoots;
    this.snapshotRootDir = options.snapshotRootDir;
    this.server = null;
    this.port = null;
    this.endpoint = null;
  }

  /**
   * Start listening on loopback (127.0.0.1).
   */
  start(preferredPort = 0) {
    return new Promise((resolve, reject) => {
      this.server = http.createServer((req, res) => {
        this.handleRequest(req, res);
      });

      this.server.on('error', (err) => {
        reject(err);
      });

      // Bind strictly to 127.0.0.1 (never 0.0.0.0 or external network)
      this.server.listen(preferredPort, '127.0.0.1', () => {
        const addr = this.server.address();
        this.port = addr.port;
        this.endpoint = `http://127.0.0.1:${this.port}`;
        resolve(this.endpoint);
      });
    });
  }

  /**
   * Stop capability server.
   */
  stop() {
    this.hmacAuth.destroy();
    this.grantVerifier.destroy();
    return new Promise((resolve) => {
      if (!this.server) return resolve();
      this.server.close(() => {
        this.server = null;
        resolve();
      });
    });
  }

  /**
   * Request handler for capability execution.
   */
  async handleRequest(req, res) {
    // Only accept POST to /api/capability/execute
    if (req.method !== 'POST' || req.url !== '/api/capability/execute') {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'Endpoint Not Found', code: 404 }));
    }

    const chunks = [];
    let totalBytes = 0;
    let aborted = false;

    req.on('data', (chunk) => {
      if (aborted) return;
      totalBytes += chunk.length;
      // Guard against oversized payload (1MB max for JSON request)
      if (totalBytes > 1024 * 1024) {
        aborted = true;
        res.writeHead(413, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, error: 'Payload Too Large', code: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', async () => {
      if (aborted) return;
      try {
        const rawBodyBuf = Buffer.concat(chunks);
        const authResult = this.hmacAuth.verifyGatewayRequest({
          headers: req.headers,
          method: req.method,
          requestPath: '/api/capability/execute',
          rawBody: rawBodyBuf,
          expectedAgentId: this.agentId
        });

        if (!authResult.ok) {
          res.writeHead(authResult.status, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({
            success: false,
            error: authResult.message,
            code: authResult.status,
            authCode: authResult.code
          }));
        }

        const payload = JSON.parse(rawBodyBuf.toString('utf8') || '{}');
        const { agentId, capability, params, grant } = payload;

        if (agentId !== this.agentId) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({
            success: false,
            error: 'Payload agentId does not match this agent instance',
            code: 403
          }));
        }

        if (!capability) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: 'Capability identifier required', code: 400 }));
        }

        // Check if capability is registered and enabled in local registry
        if (!this.capabilities.hasCapability(capability)) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: `Capability not registered or enabled: ${capability}`, code: 400 }));
        }

        this.grantVerifier.assertGrantForCapability(capability, params || {}, grant);

        let result = null;
        if (capability.startsWith('workspace.snapshot.')) {
          result = await executeSnapshotCapability(capability, params || {}, {
            allowedRoots: this.allowedRoots,
            snapshotRootDir: this.snapshotRootDir
          });
        } else if (capability.startsWith('workspace.file.')) {
          result = await executeFileCapability(capability, params, {
            allowedRoots: this.allowedRoots
          });
        } else if (capability.startsWith('workspace.git.')) {
          result = await executeGitCapability(capability, params || {}, {
            allowedRoots: this.allowedRoots
          });
        } else if (capability === 'machine.info.read' || capability.startsWith('system.')) {
          result = await executeSystemCapability(capability, params || {}, {
            identity: this.systemProvider.identity,
            systemProvider: this.systemProvider
          });
        } else if (capability.startsWith('project.')) {
          result = await executeProjectCapability(capability, params || {}, {
            allowedRoots: this.allowedRoots
          });
        } else if (this.capabilityExecutor) {
          result = await this.capabilityExecutor(capability, params || {});
        } else {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: `Execution handler not implemented for: ${capability}`, code: 400 }));
        }

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, data: result }));
      } catch (err) {
        const statusCode = err.status || (err.statusCode ? err.statusCode : 500);
        res.writeHead(statusCode, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          success: false,
          error: err.message || 'Capability execution failed',
          code: statusCode
        }));
      }
    });
  }
}

module.exports = {
  CapabilityServer
};

