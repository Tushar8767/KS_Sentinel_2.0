/**
 * KS Sentinel 2.0 — Project Health REST Routes
 * Module 16: Project Health
 *
 * Exposes under `/api/projects`:
 * - GET  /api/projects/:id/health
 * - POST /api/projects/:id/health/explain
 */

const express = require('express');
const { idParamSchema, validateParams } = require('../security/validators');

function handleHealthError(res, title, err) {
  const status = Number.isInteger(err?.status) && err.status >= 400 && err.status <= 599
    ? err.status
    : (Number.isInteger(err?.statusCode) && err.statusCode >= 400 && err.statusCode <= 599 ? err.statusCode : 500);
  return res.status(status).json({
    error: title,
    code: err?.code || 'PROJECT_HEALTH_FAILED',
    message: status >= 500 && !err?.code ? 'Internal project health service error.' : err.message
  });
}

function createProjectHealthRouter(
  projectHealthService,
  { requireOperatorAuth, requireCsrfSafeOrigin, explainLimiter = null }
) {
  const router = express.Router();

  router.use(requireOperatorAuth);
  router.use(requireCsrfSafeOrigin);

  router.get('/:id/health', validateParams(idParamSchema), async (req, res) => {
    try {
      const data = await projectHealthService.getProjectHealth({
        projectId: req.params.id,
        actor: req.auth?.username
      });
      res.status(200).json(data);
    } catch (err) {
      handleHealthError(res, 'Project Health Check Failed', err);
    }
  });

  const explainMiddlewares = [validateParams(idParamSchema)];
  if (typeof explainLimiter === 'function') {
    explainMiddlewares.unshift(explainLimiter);
  }

  router.post('/:id/health/explain', ...explainMiddlewares, async (req, res) => {
    try {
      const data = await projectHealthService.explainWarnings({
        projectId: req.params.id,
        actor: req.auth?.username
      });
      res.status(200).json(data);
    } catch (err) {
      handleHealthError(res, 'Project Health Explanation Failed', err);
    }
  });

  return router;
}

module.exports = {
  createProjectHealthRouter
};
