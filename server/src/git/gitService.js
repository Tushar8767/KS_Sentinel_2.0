/**
 * KS Sentinel 2.0 — Gateway Git Service
 * Phase 4 / P4-4: Controlled Git Mediation
 *
 * STRICT SECURITY BOUNDARIES:
 * - ZERO imports of 'fs' or 'child_process' on Gateway.
 * - Reuses FileService workspace/project root + agentId resolution.
 * - Read operations pass through PolicyEngine and route to targetAgentId.
 * - Write operations NEVER execute directly: they enqueue into ExecutionBroker
 *   for explicit operator approval (+ step-up password on HIGH-risk pull/push).
 */

class GitService {
  constructor({ fileService, policyEngine, executionBroker, agentRegistry }) {
    if (!fileService || !policyEngine || !executionBroker || !agentRegistry) {
      throw new Error('GitService requires fileService, policyEngine, executionBroker, and agentRegistry.');
    }
    this.fileService = fileService;
    this.policyEngine = policyEngine;
    this.executionBroker = executionBroker;
    this.agentRegistry = agentRegistry;
  }

  async _executeRead(capability, { workspaceId, projectId, actor = 'operator', params = {} }) {
    const resolved = this.fileService.resolveAuthorizedRoot(workspaceId, projectId);
    this.policyEngine.assertCapabilityAllowed({
      capability,
      source: 'human',
      workspaceId: resolved.workspaceId,
      projectId: resolved.projectId,
      agentId: resolved.agentId
    });

    return await this.agentRegistry.executeCapability(
      capability,
      {
        rootPath: resolved.rootPath,
        ...params
      },
      {
        targetAgentId: resolved.agentId
      }
    );
  }

  getStatus({ workspaceId, projectId, actor }) {
    return this._executeRead('workspace.git.status', { workspaceId, projectId, actor });
  }

  getDiff({ workspaceId, projectId, file, staged = false, actor }) {
    const params = { staged: Boolean(staged) };
    if (file) params.file = file;
    return this._executeRead('workspace.git.diff', { workspaceId, projectId, actor, params });
  }

  getLog({ workspaceId, projectId, limit, offset, actor }) {
    const params = {};
    if (limit !== undefined) params.limit = limit;
    if (offset !== undefined) params.offset = offset;
    return this._executeRead('workspace.git.log', { workspaceId, projectId, actor, params });
  }

  getBranches({ workspaceId, projectId, actor }) {
    return this._executeRead('workspace.git.branches', { workspaceId, projectId, actor });
  }

  getRemotes({ workspaceId, projectId, actor }) {
    return this._executeRead('workspace.git.remotes', { workspaceId, projectId, actor });
  }

  requestMutation(capability, { workspaceId, projectId, actor = 'operator', source = 'human', reason = '', params = {} }) {
    const resolved = this.fileService.resolveAuthorizedRoot(workspaceId, projectId);
    return this.executionBroker.createRequest({
      actor,
      source,
      capability,
      params: {
        rootPath: resolved.rootPath,
        ...params
      },
      workspaceId: resolved.workspaceId,
      projectId: resolved.projectId,
      agentId: resolved.agentId,
      reason
    });
  }
}

module.exports = {
  GitService
};
