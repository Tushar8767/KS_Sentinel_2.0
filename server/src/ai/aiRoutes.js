/**
 * KS Sentinel 2.0 — AI Center REST Routes
 * Phase 4 / P4-5
 *
 * Exposes:
 * - GET  /api/ai/status
 * - POST /api/ai/chat              (Protected + CSRF + aiLimiter + Zod)
 * - GET  /api/ai/conversations
 * - GET  /api/ai/conversations/:id
 */

const express = require('express');
const {
  aiChatSchema,
  uuidParamSchema,
  validateBody,
  validateParams
} = require('../security/validators');

function createAiRouter(aiService, { requireOperatorAuth, requireCsrfSafeOrigin }) {
  const router = express.Router();

  router.use(requireOperatorAuth);
  router.use(requireCsrfSafeOrigin);

  router.get('/status', (_req, res) => {
    res.status(200).json(aiService.getStatus());
  });

  router.get('/conversations', (_req, res) => {
    res.status(200).json({ conversations: aiService.listConversations() });
  });

  router.get('/conversations/:id', validateParams(uuidParamSchema, 'Invalid Conversation ID'), (req, res) => {
    const conv = aiService.getConversation(req.params.id);
    if (!conv) {
      return res.status(404).json({
        error: 'Conversation Not Found',
        code: 'CONVERSATION_NOT_FOUND',
        message: `AI conversation not found: ${req.params.id}`
      });
    }
    return res.status(200).json({ conversation: conv });
  });

  router.post('/chat', validateBody(aiChatSchema, 'AI Chat Request Failed'), async (req, res) => {
    try {
      const result = await aiService.chat({
        actor: req.auth?.username || 'operator',
        prompt: req.body.prompt,
        conversationId: req.body.conversationId,
        workspaceId: req.body.workspaceId,
        projectId: req.body.projectId,
        contextRefs: req.body.contextRefs
      });
      return res.status(200).json(result);
    } catch (err) {
      const status = Number.isInteger(err?.status) && err.status >= 400 && err.status <= 599
        ? err.status
        : (Number.isInteger(err?.statusCode) ? err.statusCode : 500);
      return res.status(status).json({
        error: 'AI Chat Request Failed',
        code: err?.code || 'AI_CHAT_FAILED',
        message: status >= 500 && !err?.code ? 'Internal AI service error.' : err.message
      });
    }
  });

  return router;
}

module.exports = {
  createAiRouter
};
