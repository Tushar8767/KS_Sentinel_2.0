/**
 * KS Sentinel 2.0 — Gateway Snapshot & Recovery Mediation Service
 * Module 17: Snapshots / Recovery
 *
 * STRICT SECURITY BOUNDARIES:
 * - ZERO imports of 'fs' or 'child_process' on Gateway.
 * - Resolves workspace/project root + targetAgentId via FileService.
 * - Read operations check PolicyEngine and dispatch to Agent.
 * - Mutation operations (create, keep, rollback, delete) ALWAYS enqueue through
 *   ExecutionBroker (`202 PENDING_APPROVAL`) and require signed Agent grants.
 */

class SnapshotService {
  constructor({ fileService, policyEngine, executionBroker, agentRegistry }) {
    if (!fileService || !policyEngine || !executionBroker || !agentRegistry) {
      throw new Error('SnapshotService requires fileService, policyEngine, executionBroker, and agentRegistry.');
    }
    this.fileService = fileService;
    this.policyEngine = policyEngine;
    this.executionBroker = executionBroker;
    this.agentRegistry = agentRegistry;
  }

  async _executeRead(capability, { workspaceId, projectId, actor = 'operator', params = {} } = {}) {
    const resolved = this.fileService.resolveAuthorizedRoot(workspaceId, projectId);
    this.policyEngine.assertCapabilityAllowed({
      capability,
      actor,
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
        targetAgentId: resolved.agentId,
        timeoutMs: 12000
      }
    );
  }

  listSnapshots({ workspaceId, projectId, actor } = {}) {
    return this._executeRead('workspace.snapshot.list', { workspaceId, projectId, actor });
  }

  diffSnapshot({ snapshotId, workspaceId, projectId, actor } = {}) {
    return this._executeRead('workspace.snapshot.diff', {
      workspaceId,
      projectId,
      actor,
      params: { snapshotId }
    });
  }

  requestMutation(capability, { workspaceId, projectId, actor = 'operator', source = 'human', reason = '', params = {} } = {}) {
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
  SnapshotService
};
