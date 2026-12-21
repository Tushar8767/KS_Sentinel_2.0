/**
 * KS Sentinel 2.0 — Controlled Git REST Routes
 * Phase 4 / P4-4
 *
 * Read endpoints:
 * - GET /api/git/status
 * - GET /api/git/diff
 * - GET /api/git/log
 * - GET /api/git/branches
 * - GET /api/git/remotes
 *
 * Mutation endpoints (enqueue in Execution Broker -> 202 PENDING_APPROVAL):
 * - POST /api/git/stage
 * - POST /api/git/unstage
 * - POST /api/git/commit
 * - POST /api/git/branch
 * - POST /api/git/checkout
 * - POST /api/git/pull
 * - POST /api/git/push
 */

const express = require('express');
const {
  gitBaseQuerySchema,
  gitDiffQuerySchema,
  gitLogQuerySchema,
  gitStageSchema,
  gitCommitSchema,
  gitBranchCreateSchema,
  gitCheckoutSchema,
  gitRemoteSyncSchema,
  validateQuery,
  validateBody
} = require('../security/validators');

function handleGitError(res, title, err) {
  const status = Number.isInteger(err?.status) && err.status >= 400 && err.status <= 599
    ? err.status
    : (Number.isInteger(err?.statusCode) ? err.statusCode : 500);
  return res.status(status).json({
    error: title,
    code: err?.code || 'GIT_OPERATION_FAILED',
    message: status >= 500 && !err?.code ? 'Internal git service error.' : err.message
  });
}

function createGitRouter(gitService, { requireOperatorAuth, requireCsrfSafeOrigin }) {
  const router = express.Router();

  router.use(requireOperatorAuth);
  router.use(requireCsrfSafeOrigin);

  router.get('/status', validateQuery(gitBaseQuerySchema, 'Git Status Failed'), async (req, res) => {
    try {
      const data = await gitService.getStatus({ ...req.validatedQuery, actor: req.auth?.username });
      res.status(200).json(data);
    } catch (err) {
      handleGitError(res, 'Git Status Failed', err);
    }
  });

  router.get('/diff', validateQuery(gitDiffQuerySchema, 'Git Diff Failed'), async (req, res) => {
    try {
      const data = await gitService.getDiff({ ...req.validatedQuery, actor: req.auth?.username });
      res.status(200).json(data);
    } catch (err) {
      handleGitError(res, 'Git Diff Failed', err);
    }
  });

  router.get('/log', validateQuery(gitLogQuerySchema, 'Git Log Failed'), async (req, res) => {
    try {
      const data = await gitService.getLog({ ...req.validatedQuery, actor: req.auth?.username });
      res.status(200).json(data);
    } catch (err) {
      handleGitError(res, 'Git Log Failed', err);
    }
  });

  router.get('/branches', validateQuery(gitBaseQuerySchema, 'Git Branches Failed'), async (req, res) => {
    try {
      const data = await gitService.getBranches({ ...req.validatedQuery, actor: req.auth?.username });
      res.status(200).json(data);
    } catch (err) {
      handleGitError(res, 'Git Branches Failed', err);
    }
  });

  router.get('/remotes', validateQuery(gitBaseQuerySchema, 'Git Remotes Failed'), async (req, res) => {
    try {
      const data = await gitService.getRemotes({ ...req.validatedQuery, actor: req.auth?.username });
      res.status(200).json(data);
    } catch (err) {
      handleGitError(res, 'Git Remotes Failed', err);
    }
  });

  function mountMutation(routePath, schema, capability, title, extractParams) {
    router.post(routePath, validateBody(schema, title), (req, res) => {
      try {
        const result = gitService.requestMutation(capability, {
          workspaceId: req.body.workspaceId,
          projectId: req.body.projectId,
          actor: req.auth?.username || 'operator',
          source: 'human',
          reason: req.body.reason || `${capability} requested by operator`,
          params: extractParams(req.body)
        });
        return res.status(result.requiresApproval ? 202 : 200).json(result);
      } catch (err) {
        return handleGitError(res, title, err);
      }
    });
  }

  mountMutation('/stage', gitStageSchema, 'workspace.git.stage', 'Git Stage Request Failed', (b) => ({ files: b.files }));
  mountMutation('/unstage', gitStageSchema, 'workspace.git.unstage', 'Git Unstage Request Failed', (b) => ({ files: b.files }));
  mountMutation('/commit', gitCommitSchema, 'workspace.git.commit', 'Git Commit Request Failed', (b) => ({ message: b.message }));
  mountMutation('/branch', gitBranchCreateSchema, 'workspace.git.branch.create', 'Git Branch Request Failed', (b) => ({
    branch: b.branch,
    ...(b.checkout !== undefined ? { checkout: b.checkout } : {})
  }));
  mountMutation('/checkout', gitCheckoutSchema, 'workspace.git.checkout', 'Git Checkout Request Failed', (b) => ({ branch: b.branch }));
  mountMutation('/pull', gitRemoteSyncSchema, 'workspace.git.pull', 'Git Pull Request Failed', (b) => ({
    ...(b.remote ? { remote: b.remote } : {}),
    ...(b.branch ? { branch: b.branch } : {})
  }));
  mountMutation('/push', gitRemoteSyncSchema, 'workspace.git.push', 'Git Push Request Failed', (b) => ({
    ...(b.remote ? { remote: b.remote } : {}),
    ...(b.branch ? { branch: b.branch } : {})
  }));

  return router;
}

module.exports = {
  createGitRouter
};
