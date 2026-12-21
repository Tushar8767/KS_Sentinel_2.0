/**
 * KS Sentinel 2.0 — Execution Broker REST Routes
 * Phase 4 / P4-2
 *
 * Exposes:
 * - GET  /api/broker/requests
 * - POST /api/broker/requests
 * - POST /api/broker/requests/:id/approve
 * - POST /api/broker/requests/:id/reject
 */

const express = require('express');
const {
  uuidParamSchema,
  brokerListQuerySchema,
  brokerRequestCreateSchema,
  brokerApproveSchema,
  brokerRejectSchema,
  validateParams,
  validateQuery,
  validateBody
} = require('../security/validators');

function createBrokerRouter(executionBroker, {
  requireOperatorAuth,
  requireCsrfSafeOrigin,
  requireStepUpAuth
}) {
  const router = express.Router();

  router.use(requireOperatorAuth);
  router.use(requireCsrfSafeOrigin);

  router.get('/requests', validateQuery(brokerListQuerySchema, 'Invalid Broker Query'), (req, res) => {
    const { status, agentId } = req.validatedQuery;
    res.status(200).json({
      requests: executionBroker.listRequests({ status, agentId })
    });
  });

  router.post('/requests', validateBody(brokerRequestCreateSchema, 'Broker Request Failed'), (req, res) => {
    try {
      const result = executionBroker.createRequest({
        actor: req.auth?.username || 'operator',
        source: req.body.source,
        capability: req.body.capability,
        params: req.body.params || {},
        workspaceId: req.body.workspaceId,
        projectId: req.body.projectId,
        agentId: req.body.agentId,
        reason: req.body.reason
      });

      const statusCode = result.requiresApproval ? 202 : 200;
      return res.status(statusCode).json(result);
    } catch (err) {
      const status = Number.isInteger(err?.status) && err.status >= 400 && err.status <= 599 ? err.status : 400;
      return res.status(status).json({
        error: 'Broker Request Failed',
        code: err?.code || 'BROKER_REQUEST_FAILED',
        message: status >= 500 ? 'Internal broker error.' : err.message
      });
    }
  });

  router.post(
    '/requests/:id/approve',
    validateParams(uuidParamSchema, 'Invalid Broker Request ID'),
    validateBody(brokerApproveSchema, 'Broker Approval Failed'),
    async (req, res) => {
      let requirements;
      try {
        requirements = executionBroker.getApprovalRequirements(req.params.id);
      } catch (err) {
        const status = Number.isInteger(err?.status) && err.status >= 400 && err.status <= 599 ? err.status : 400;
        return res.status(status).json({
          error: 'Broker Approval Failed',
          code: err?.code || 'BROKER_APPROVAL_FAILED',
          message: err.message
        });
      }

      const hasPassword = Boolean(req.body?.stepUpPassword || req.body?.password);
      if (requirements.requireStepUp || hasPassword) {
        let stepUpPassed = false;
        await new Promise((resolve) => {
          requireStepUpAuth(req, res, () => {
            stepUpPassed = true;
            resolve();
          });
          if (res.headersSent) resolve();
        });
        if (!stepUpPassed || res.headersSent) {
          return;
        }
      }

      try {
        const result = await executionBroker.approveRequest(req.params.id, {
          actor: req.auth?.username || 'operator',
          stepUpVerified: Boolean(req.stepUpVerified)
        });
        return res.status(200).json(result);
      } catch (err) {
        const status = Number.isInteger(err?.status) && err.status >= 400 && err.status <= 599 ? err.status : 500;
        return res.status(status).json({
          error: 'Broker Approval Failed',
          code: err?.code || 'BROKER_APPROVAL_FAILED',
          message: status >= 500 && !err.code ? 'Internal broker error.' : err.message
        });
      }
    }
  );

  router.post(
    '/requests/:id/reject',
    validateParams(uuidParamSchema, 'Invalid Broker Request ID'),
    validateBody(brokerRejectSchema, 'Broker Rejection Failed'),
    (req, res) => {
      try {
        const updated = executionBroker.rejectRequest(req.params.id, {
          actor: req.auth?.username || 'operator',
          reason: req.body?.reason
        });
        return res.status(200).json({ request: updated });
      } catch (err) {
        const status = Number.isInteger(err?.status) && err.status >= 400 && err.status <= 599 ? err.status : 400;
        return res.status(status).json({
          error: 'Broker Rejection Failed',
          code: err?.code || 'BROKER_REJECTION_FAILED',
          message: err.message
        });
      }
    }
  );

  return router;
}

module.exports = {
  createBrokerRouter
};
