/**
 * KS Sentinel 2.0 — Multi-Machine Management & Agent Lifecycle Routes
 * Phase 4 / P4-3
 *
 * Exposes:
 * - GET  /api/machines
 * - GET  /api/machines/:agentId
 * - GET  /api/machines/:agentId/info
 * - POST /api/machines/enroll          (Operator + CSRF + Step-Up Password)
 * - POST /api/machines/:agentId/revoke (Operator + CSRF + Step-Up Password)
 */

const express = require('express');
const {
  agentIdParamSchema,
  machineEnrollSchema,
  machineRevokeSchema,
  validateParams,
  validateBody
} = require('./validators');

function createMachineRouter({
  agentRegistry,
  agentCredentialStore,
  requireOperatorAuth,
  requireCsrfSafeOrigin,
  requireStepUpAuth,
  auditLogger = null
}) {
  const router = express.Router();

  router.use(requireOperatorAuth);
  router.use(requireCsrfSafeOrigin);

  router.get('/', (_req, res) => {
    res.status(200).json({
      machines: agentRegistry.listMachines(),
      multiAgentEnabled: agentRegistry.isMultiAgentMode(),
      timestamp: new Date().toISOString()
    });
  });

  router.post(
    '/enroll',
    validateBody(machineEnrollSchema, 'Agent Enrollment Failed'),
    requireStepUpAuth,
    (req, res) => {
      try {
        const result = agentCredentialStore.enrollAgent({
          agentId: req.body.agentId,
          agentName: req.body.agentName,
          issuedBy: req.auth?.username || 'operator'
        });

        if (auditLogger && typeof auditLogger.record === 'function') {
          auditLogger.record({
            event: 'agent.enrolled',
            actor: req.auth?.username || 'operator',
            role: 'operator',
            outcome: 'success',
            target: result.agent.agentId,
            status: 201,
            detail: { keyFingerprint: result.agent.keyFingerprint }
          });
        }

        // Returned once on enrollment; subsequent reads never disclose agentSecret
        return res.status(201).json(result);
      } catch (err) {
        const status = Number.isInteger(err?.status) && err.status >= 400 && err.status <= 599 ? err.status : 500;
        if (auditLogger && typeof auditLogger.record === 'function') {
          auditLogger.record({
            event: 'agent.enroll.error',
            actor: req.auth?.username || 'operator',
            role: 'operator',
            outcome: 'error',
            target: req.body?.agentId || null,
            status,
            detail: { code: err?.code || 'ENROLL_FAILED' }
          });
        }
        return res.status(status).json({
          error: 'Agent Enrollment Failed',
          code: err?.code || 'ENROLL_FAILED',
          message: status >= 500 && !err?.code ? 'Internal persistence error.' : err.message
        });
      }
    }
  );

  router.get('/:agentId', validateParams(agentIdParamSchema, 'Invalid Agent ID'), (req, res) => {
    const { agentId } = req.params;
    const status = agentRegistry.getStatus(agentId);
    if (status.state === 'NOT_CONNECTED' && !agentCredentialStore.getAgentRecord(agentId)) {
      return res.status(404).json({
        error: 'Machine Not Found',
        code: 'MACHINE_NOT_FOUND',
        message: `No registered or enrolled machine found for '${agentId}'.`
      });
    }
    return res.status(200).json(status);
  });

  router.get('/:agentId/info', validateParams(agentIdParamSchema, 'Invalid Agent ID'), (req, res) => {
    return res.status(200).json(agentRegistry.getMachineInfo(req.params.agentId));
  });

  router.post(
    '/:agentId/revoke',
    validateParams(agentIdParamSchema, 'Invalid Agent ID'),
    validateBody(machineRevokeSchema, 'Agent Revocation Failed'),
    requireStepUpAuth,
    (req, res) => {
      try {
        const revoked = agentCredentialStore.revokeAgent(req.params.agentId, {
          revokedBy: req.auth?.username || 'operator',
          reason: req.body?.reason
        });
        agentRegistry.revokeAgentSession(req.params.agentId, revoked.reason);

        if (auditLogger && typeof auditLogger.record === 'function') {
          auditLogger.record({
            event: 'agent.revoked',
            actor: req.auth?.username || 'operator',
            role: 'operator',
            outcome: 'success',
            target: req.params.agentId,
            status: 200,
            detail: { reason: revoked.reason }
          });
        }

        return res.status(200).json({
          status: 'revoked',
          agent: revoked
        });
      } catch (err) {
        const status = Number.isInteger(err?.status) && err.status >= 400 && err.status <= 599 ? err.status : 500;
        return res.status(status).json({
          error: 'Agent Revocation Failed',
          code: err?.code || 'REVOKE_FAILED',
          message: status >= 500 && !err?.code ? 'Internal persistence error.' : err.message
        });
      }
    }
  );

  return router;
}

module.exports = {
  createMachineRouter
};
