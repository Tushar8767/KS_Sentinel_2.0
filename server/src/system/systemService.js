/**
 * KS Sentinel 2.0 — Secure Gateway System Center Service
 * Module 14: System Center
 *
 * Mediates read-only host telemetry requests between the Web OS and the
 * target Local Sentinel Agent without ever touching host APIs directly.
 *
 * STRICT SECURITY BOUNDARIES:
 * - ZERO imports of 'os', 'fs', or 'child_process'.
 * - Policy Engine check enforced before every Agent dispatch.
 * - Multi-machine routing handled strictly via `agentRegistry.executeCapability`.
 */

const { agentRegistry: defaultAgentRegistry } = require('../agentRegistry');

const SYSTEM_CAPABILITY_TIMEOUT_MS = 12000;

class SystemService {
  constructor({ agentRegistry = defaultAgentRegistry, policyEngine = null } = {}) {
    this.agentRegistry = agentRegistry;
    this.policyEngine = policyEngine;
  }

  setPolicyEngine(policyEngine) {
    this.policyEngine = policyEngine;
  }

  assertPolicy(capability, { actor = 'operator', agentId = null } = {}) {
    if (this.policyEngine && typeof this.policyEngine.assertCapabilityAllowed === 'function') {
      return this.policyEngine.assertCapabilityAllowed({
        capability,
        actor,
        source: 'human',
        agentId: agentId || null
      });
    }
    return null;
  }

  async _dispatchSystemRead(capability, { agentId = null, actor = 'operator', params = {} } = {}) {
    const cleanAgentId = agentId ? String(agentId).trim() : null;
    this.assertPolicy(capability, { actor, agentId: cleanAgentId });

    return await this.agentRegistry.executeCapability(capability, params, {
      targetAgentId: cleanAgentId,
      timeoutMs: SYSTEM_CAPABILITY_TIMEOUT_MS
    });
  }

  async getOverview({ agentId = null, actor = 'operator' } = {}) {
    return await this._dispatchSystemRead('system.overview.read', { agentId, actor });
  }

  async getCpu({ agentId = null, actor = 'operator' } = {}) {
    return await this._dispatchSystemRead('system.cpu.read', { agentId, actor });
  }

  async getMemory({ agentId = null, actor = 'operator' } = {}) {
    return await this._dispatchSystemRead('system.memory.read', { agentId, actor });
  }

  async getStorage({ agentId = null, actor = 'operator' } = {}) {
    return await this._dispatchSystemRead('system.storage.read', { agentId, actor });
  }

  async getNetwork({ agentId = null, actor = 'operator' } = {}) {
    return await this._dispatchSystemRead('system.network.read', { agentId, actor });
  }

  async listProcesses({ agentId = null, search, offset, limit, actor = 'operator' } = {}) {
    return await this._dispatchSystemRead('system.processes.list', {
      agentId,
      actor,
      params: { search, offset, limit }
    });
  }

  async listApplications({ agentId = null, search, offset, limit, actor = 'operator' } = {}) {
    return await this._dispatchSystemRead('system.applications.list', {
      agentId,
      actor,
      params: { search, offset, limit }
    });
  }

  async listServices({ agentId = null, search, offset, limit, actor = 'operator' } = {}) {
    return await this._dispatchSystemRead('system.services.list', {
      agentId,
      actor,
      params: { search, offset, limit }
    });
  }
}

module.exports = {
  SystemService,
  SYSTEM_CAPABILITY_TIMEOUT_MS
};
