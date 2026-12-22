/**
 * KS Sentinel 2.0 — System Center REST Routes
 * Module 14: System Center
 *
 * Protected read-only endpoints:
 * - GET /api/system/overview
 * - GET /api/system/cpu
 * - GET /api/system/memory
 * - GET /api/system/storage
 * - GET /api/system/network
 * - GET /api/system/processes
 * - GET /api/system/applications
 * - GET /api/system/services
 */

const express = require('express');
const {
  systemBaseQuerySchema,
  systemListQuerySchema,
  validateQuery
} = require('../security/validators');

function handleSystemError(res, title, err) {
  const status = Number.isInteger(err?.status) && err.status >= 400 && err.status <= 599
    ? err.status
    : (Number.isInteger(err?.statusCode) && err.statusCode >= 400 && err.statusCode <= 599 ? err.statusCode : 500);
  return res.status(status).json({
    error: title,
    code: err?.code || 'SYSTEM_QUERY_FAILED',
    message: status >= 500 && !err?.code ? 'Internal system telemetry error.' : err.message
  });
}

function createSystemRouter(systemService, { requireOperatorAuth, requireCsrfSafeOrigin }) {
  const router = express.Router();

  router.use(requireOperatorAuth);
  router.use(requireCsrfSafeOrigin);

  const baseRoutes = [
    { path: '/overview', title: 'System Overview Failed', handler: (q, actor) => systemService.getOverview({ ...q, actor }) },
    { path: '/cpu', title: 'System CPU Failed', handler: (q, actor) => systemService.getCpu({ ...q, actor }) },
    { path: '/memory', title: 'System Memory Failed', handler: (q, actor) => systemService.getMemory({ ...q, actor }) },
    { path: '/storage', title: 'System Storage Failed', handler: (q, actor) => systemService.getStorage({ ...q, actor }) },
    { path: '/network', title: 'System Network Failed', handler: (q, actor) => systemService.getNetwork({ ...q, actor }) }
  ];

  const listRoutes = [
    { path: '/processes', title: 'System Processes Failed', handler: (q, actor) => systemService.listProcesses({ ...q, actor }) },
    { path: '/applications', title: 'System Applications Failed', handler: (q, actor) => systemService.listApplications({ ...q, actor }) },
    { path: '/services', title: 'System Services Failed', handler: (q, actor) => systemService.listServices({ ...q, actor }) }
  ];

  for (const route of baseRoutes) {
    router.get(route.path, validateQuery(systemBaseQuerySchema, route.title), async (req, res) => {
      try {
        const data = await route.handler(req.validatedQuery, req.auth?.username);
        res.status(200).json(data);
      } catch (err) {
        handleSystemError(res, route.title, err);
      }
    });
  }

  for (const route of listRoutes) {
    router.get(route.path, validateQuery(systemListQuerySchema, route.title), async (req, res) => {
      try {
        const data = await route.handler(req.validatedQuery, req.auth?.username);
        res.status(200).json(data);
      } catch (err) {
        handleSystemError(res, route.title, err);
      }
    });
  }

  return router;
}

module.exports = {
  createSystemRouter
};
