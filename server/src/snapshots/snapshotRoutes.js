/**
 * KS Sentinel 2.0 — Snapshot & Recovery REST Routes
 * Module 17: Snapshots / Recovery
 *
 * Read endpoints:
 * - GET /api/snapshots
 * - GET /api/snapshots/:id/diff
 *
 * Mutation endpoints (enqueue in ExecutionBroker -> 202 PENDING_APPROVAL):
 * - POST   /api/snapshots
 * - POST   /api/snapshots/:id/keep
 * - POST   /api/snapshots/:id/rollback (HIGH-risk -> requires stepUpPassword)
 * - DELETE /api/snapshots/:id
 */

const express = require('express');
const {
  snapshotIdParamSchema,
  snapshotBaseQuerySchema,
  snapshotCreateSchema,
  snapshotActionBodySchema,
  snapshotRollbackBodySchema,
  validateParams,
  validateQuery,
  validateBody
} = require('../security/validators');

function handleSnapshotError(res, title, err) {
  const status = Number.isInteger(err?.status) && err.status >= 400 && err.status <= 599
    ? err.status
    : (Number.isInteger(err?.statusCode) && err.statusCode >= 400 && err.statusCode <= 599 ? err.statusCode : 500);
  return res.status(status).json({
    error: title,
    code: err?.code || 'SNAPSHOT_OPERATION_FAILED',
    message: status >= 500 && !err?.code ? 'Internal snapshot service error.' : err.message
  });
}

function createSnapshotRouter(snapshotService, { requireOperatorAuth, requireCsrfSafeOrigin }) {
  const router = express.Router();

  router.use(requireOperatorAuth);
  router.use(requireCsrfSafeOrigin);

  router.get('/', validateQuery(snapshotBaseQuerySchema, 'Snapshot List Failed'), async (req, res) => {
    try {
      const data = await snapshotService.listSnapshots({
        ...req.validatedQuery,
        actor: req.auth?.username
      });
      res.status(200).json(data);
    } catch (err) {
      handleSnapshotError(res, 'Snapshot List Failed', err);
    }
  });

  router.get(
    '/:id/diff',
    validateParams(snapshotIdParamSchema),
    validateQuery(snapshotBaseQuerySchema, 'Snapshot Diff Failed'),
    async (req, res) => {
      try {
        const data = await snapshotService.diffSnapshot({
          snapshotId: req.params.id,
          ...req.validatedQuery,
          actor: req.auth?.username
        });
        res.status(200).json(data);
      } catch (err) {
        handleSnapshotError(res, 'Snapshot Diff Failed', err);
      }
    }
  );

  router.post('/', validateBody(snapshotCreateSchema, 'Snapshot Creation Failed'), (req, res) => {
    try {
      const result = snapshotService.requestMutation('workspace.snapshot.create', {
        workspaceId: req.body.workspaceId,
        projectId: req.body.projectId,
        actor: req.auth?.username || 'operator',
        source: 'human',
        reason: req.body.reason || 'Pre-action recovery snapshot requested by operator',
        params: {
          label: req.body.label || 'Pre-Action Recovery Snapshot',
          ...(req.body.reason ? { reason: req.body.reason } : {})
        }
      });
      res.status(result.requiresApproval ? 202 : 200).json(result);
    } catch (err) {
      handleSnapshotError(res, 'Snapshot Creation Failed', err);
    }
  });

  router.post(
    '/:id/keep',
    validateParams(snapshotIdParamSchema),
    validateBody(snapshotActionBodySchema, 'Snapshot Keep Failed'),
    (req, res) => {
      try {
        const result = snapshotService.requestMutation('workspace.snapshot.keep', {
          workspaceId: req.body.workspaceId,
          projectId: req.body.projectId,
          actor: req.auth?.username || 'operator',
          source: 'human',
          reason: req.body.reason || `Mark snapshot '${req.params.id}' verified and kept`,
          params: { snapshotId: req.params.id }
        });
        res.status(result.requiresApproval ? 202 : 200).json(result);
      } catch (err) {
        handleSnapshotError(res, 'Snapshot Keep Failed', err);
      }
    }
  );

  router.post(
    '/:id/rollback',
    validateParams(snapshotIdParamSchema),
    validateBody(snapshotRollbackBodySchema, 'Snapshot Rollback Failed'),
    (req, res) => {
      try {
        const result = snapshotService.requestMutation('workspace.snapshot.rollback', {
          workspaceId: req.body.workspaceId,
          projectId: req.body.projectId,
          actor: req.auth?.username || 'operator',
          source: 'human',
          reason: req.body.reason || `Rollback working tree to snapshot '${req.params.id}'`,
          params: {
            snapshotId: req.params.id,
            ...(req.body.removeAdded !== undefined ? { removeAdded: Boolean(req.body.removeAdded) } : {})
          }
        });
        res.status(result.requiresApproval ? 202 : 200).json(result);
      } catch (err) {
        handleSnapshotError(res, 'Snapshot Rollback Failed', err);
      }
    }
  );

  router.delete(
    '/:id',
    validateParams(snapshotIdParamSchema),
    validateQuery(snapshotBaseQuerySchema, 'Snapshot Delete Failed'),
    (req, res) => {
      try {
        const result = snapshotService.requestMutation('workspace.snapshot.delete', {
          workspaceId: req.validatedQuery.workspaceId,
          projectId: req.validatedQuery.projectId,
          actor: req.auth?.username || 'operator',
          source: 'human',
          reason: `Delete snapshot '${req.params.id}'`,
          params: { snapshotId: req.params.id }
        });
        res.status(result.requiresApproval ? 202 : 200).json(result);
      } catch (err) {
        handleSnapshotError(res, 'Snapshot Delete Failed', err);
      }
    }
  );

  return router;
}

module.exports = {
  createSnapshotRouter
};
