/**
 * KS Sentinel 2.0 — Policy Engine REST Routes
 * Phase 4 / P4-1
 *
 * Exposes:
 * - GET  /api/policy/rules
 * - POST /api/policy/evaluate
 * - PUT  /api/policy/mode   (Protected: Operator auth + CSRF + Step-Up Password)
 */

const express = require('express');
const {
  policyEvaluateSchema,
  policyModeUpdateSchema,
  validateBody
} = require('../security/validators');

function createPolicyRouter(policyEngine, {
  requireOperatorAuth,
  requireCsrfSafeOrigin,
  requireStepUpAuth,
  auditLogger = null
}) {
  const router = express.Router();

  router.use(requireOperatorAuth);
  router.use(requireCsrfSafeOrigin);

  router.get('/rules', (_req, res) => {
    res.status(200).json(policyEngine.getRulesSummary());
  });

  router.post('/evaluate', validateBody(policyEvaluateSchema, 'Policy Evaluation Failed'), (req, res) => {
    const result = policyEngine.evaluate({
      actor: req.auth?.username || 'operator',
      source: req.body.source,
      capability: req.body.capability,
      workspaceId: req.body.workspaceId,
      projectId: req.body.projectId,
      agentId: req.body.agentId
    });

    if (auditLogger && typeof auditLogger.record === 'function') {
      auditLogger.record({
        event: 'policy.evaluate',
        actor: req.auth?.username || 'operator',
        role: 'operator',
        outcome: result.decision === 'DENY' ? 'denied' : 'success',
        target: req.body.capability,
        status: 200,
        detail: {
          decision: result.decision,
          riskTier: result.riskTier,
          ruleId: result.ruleId,
          source: result.source,
          posture: result.posture
        }
      });
    }

    res.status(200).json(result);
  });

  router.put(
    '/mode',
    validateBody(policyModeUpdateSchema, 'Policy Mode Update Failed'),
    requireStepUpAuth,
    (req, res) => {
      try {
        const updated = policyEngine.setMode(req.body.mode, {
          actor: req.auth?.username || 'operator',
          reason: req.body.reason || ''
        });
        return res.status(200).json({
          status: 'updated',
          policy: updated,
          mutationGateOpen: policyEngine.mutationDispatchEnabled
        });
      } catch (err) {
        const status = Number.isInteger(err?.status) && err.status >= 400 && err.status <= 599 ? err.status : 500;
        if (auditLogger && typeof auditLogger.record === 'function') {
          auditLogger.record({
            event: 'policy.mode.error',
            actor: req.auth?.username || 'operator',
            role: 'operator',
            outcome: 'error',
            target: req.body?.mode || null,
            status,
            detail: { code: err?.code || 'POLICY_MODE_ERROR' }
          });
        }
        return res.status(status).json({
          error: 'Policy Mode Update Failed',
          code: err?.code || 'POLICY_MODE_ERROR',
          message: status >= 500 ? 'Internal persistence error.' : err.message
        });
      }
    }
  );

  return router;
}

module.exports = {
  createPolicyRouter
};
