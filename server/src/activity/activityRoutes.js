/**
 * KS Sentinel 2.0 — Unified Activity Timeline REST Routes
 * Module 15: Activity Center
 *
 * Exposes read-only timeline endpoints protected by operator auth + CSRF guard:
 * - GET /api/activity
 * - GET /api/activity/summary
 */

const express = require('express');
const {
  activityQuerySchema,
  activitySummaryQuerySchema,
  validateQuery
} = require('../security/validators');

function createActivityRouter(activityService, { requireOperatorAuth, requireCsrfSafeOrigin }) {
  const router = express.Router();

  router.use(requireOperatorAuth);
  router.use(requireCsrfSafeOrigin);

  router.get('/', validateQuery(activityQuerySchema, 'Activity Query Failed'), (req, res) => {
    try {
      const data = activityService.queryActivity(req.validatedQuery || {});
      res.status(200).json(data);
    } catch {
      res.status(500).json({
        error: 'Activity Query Failed',
        code: 'ACTIVITY_QUERY_FAILED',
        message: 'Failed to retrieve unified activity timeline.'
      });
    }
  });

  router.get('/summary', validateQuery(activitySummaryQuerySchema, 'Activity Summary Failed'), (req, res) => {
    try {
      const data = activityService.getSummary(req.validatedQuery || {});
      res.status(200).json(data);
    } catch {
      res.status(500).json({
        error: 'Activity Summary Failed',
        code: 'ACTIVITY_SUMMARY_FAILED',
        message: 'Failed to retrieve activity summary.'
      });
    }
  });

  return router;
}

module.exports = {
  createActivityRouter
};
