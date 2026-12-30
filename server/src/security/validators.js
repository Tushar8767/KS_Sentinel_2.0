/**
 * KS Sentinel 2.0 — Express Input Validation Schemas & Middleware
 * Phase 0 / SEC-API-03
 */

const { z } = require('zod');

const SAFE_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

const idParamSchema = z.object({
  id: z.string().trim().regex(SAFE_ID_RE, 'Invalid identifier format')
});

const workspaceMetadataSchema = z.object({
  color: z.string().trim().max(32).optional(),
  tags: z.array(z.string().trim().max(40)).max(20).optional()
}).strict();

const projectMetadataSchema = z.object({
  color: z.string().trim().max(32).optional(),
  tags: z.array(z.string().trim().max(40)).max(20).optional(),
  type: z.string().trim().max(40).optional()
}).strict();

const workspaceCreateSchema = z.object({
  name: z.string({
    error: 'Workspace name is required and must be a non-empty string.'
  }).trim().min(1, 'Workspace name is required and must be a non-empty string.').max(80, 'Workspace name cannot exceed 80 characters.'),
  description: z.string().max(500, 'Description cannot exceed 500 characters.').optional(),
  rootPath: z.string().max(512, 'rootPath cannot exceed 512 characters.').optional(),
  agentId: z.string().trim().max(64).nullable().optional(),
  metadata: workspaceMetadataSchema.optional()
}).strict();

const workspaceUpdateSchema = z.object({
  name: z.string().trim().min(1, 'Workspace name must be a non-empty string.').max(80, 'Workspace name cannot exceed 80 characters.').optional(),
  description: z.string().max(500, 'Description cannot exceed 500 characters.').optional(),
  rootPath: z.string().max(512, 'rootPath cannot exceed 512 characters.').optional(),
  agentId: z.string().trim().max(64).nullable().optional(),
  metadata: workspaceMetadataSchema.optional()
}).strict();

const projectListQuerySchema = z.object({
  workspaceId: z.string().trim().regex(SAFE_ID_RE, 'Invalid workspaceId').optional()
});

const projectCreateSchema = z.object({
  workspaceId: z.string().trim().regex(SAFE_ID_RE, 'Invalid workspaceId').nullable().optional(),
  name: z.string({
    error: 'Project name is required and must be a non-empty string.'
  }).trim().min(1, 'Project name is required and must be a non-empty string.').max(80, 'Project name cannot exceed 80 characters.'),
  description: z.string().max(500, 'Description cannot exceed 500 characters.').optional(),
  rootPath: z.string().max(512, 'rootPath cannot exceed 512 characters.').optional(),
  metadata: projectMetadataSchema.optional()
}).strict();

const projectUpdateSchema = z.object({
  name: z.string().trim().min(1, 'Project name must be a non-empty string.').max(80, 'Project name cannot exceed 80 characters.').optional(),
  description: z.string().max(500, 'Description cannot exceed 500 characters.').optional(),
  rootPath: z.string().max(512, 'rootPath cannot exceed 512 characters.').optional(),
  metadata: projectMetadataSchema.optional()
}).strict();

const parseOptionalIntParam = (val) => {
  if (val === undefined || val === '') return undefined;
  const trimmed = typeof val === 'string' ? val.trim() : val;
  if (trimmed === '') return NaN;
  const num = Number(trimmed);
  return Number.isNaN(num) ? NaN : num;
};

const fileListQuerySchema = z.object({
  workspaceId: z.string().trim().regex(SAFE_ID_RE, 'Invalid workspaceId').optional(),
  projectId: z.string().trim().regex(SAFE_ID_RE, 'Invalid projectId').optional(),
  subPath: z.string().max(512).optional(),
  offset: z.preprocess(
    parseOptionalIntParam,
    z.number().int('offset must be an integer').min(0, 'offset must be >= 0').optional()
  ),
  limit: z.preprocess(
    parseOptionalIntParam,
    z.number().int('limit must be an integer').min(1, 'limit must be >= 1').max(1000, 'limit cannot exceed 1000').optional()
  )
});

const fileStatQuerySchema = z.object({
  workspaceId: z.string().trim().regex(SAFE_ID_RE, 'Invalid workspaceId').optional(),
  projectId: z.string().trim().regex(SAFE_ID_RE, 'Invalid projectId').optional(),
  filePath: z.string().max(512).optional(),
  subPath: z.string().max(512).optional()
}).refine((q) => Boolean((q.filePath && q.filePath.length > 0) || (q.subPath && q.subPath.length > 0)), {
  message: 'filePath parameter is required'
});

const fileContentQuerySchema = z.object({
  workspaceId: z.string().trim().regex(SAFE_ID_RE, 'Invalid workspaceId').optional(),
  projectId: z.string().trim().regex(SAFE_ID_RE, 'Invalid projectId').optional(),
  filePath: z.string({
    error: 'filePath parameter is required for preview'
  }).min(1, 'filePath parameter is required for preview').max(512),
  maxBytes: z.preprocess(
    parseOptionalIntParam,
    z.number().int('maxBytes must be an integer').min(1, 'maxBytes must be >= 1').max(2 * 1024 * 1024, 'maxBytes cannot exceed 2097152').optional()
  )
});

const agentCapabilitySchema = z.union([
  z.string().min(1).max(100),
  z.object({
    id: z.string().min(1).max(100),
    name: z.string().max(120).optional(),
    version: z.string().max(32).optional(),
    description: z.string().max(500).optional(),
    enabled: z.boolean().optional()
  }).passthrough()
]);

const agentRegisterSchema = z.object({
  agentId: z.string().trim().min(1).max(64).optional(),
  agentName: z.string().max(120).optional(),
  agentVersion: z.string().max(32).optional(),
  protocolVersion: z.string({
    error: 'Invalid agent registration payload: agentId and protocolVersion required.'
  }).min(1, 'Invalid agent registration payload: agentId and protocolVersion required.').max(32),
  platform: z.string().max(32).optional(),
  arch: z.string().max(32).optional(),
  nodeVersion: z.string().max(32).optional(),
  capabilities: z.array(agentCapabilitySchema).max(100).optional(),
  machineInfo: z.record(z.unknown()).nullable().optional(),
  endpoint: z.string().max(256).nullable().optional(),
  createdAt: z.string().max(64).optional(),
  timestamp: z.string().max(64).optional()
});

const agentHeartbeatSchema = z.object({
  agentId: z.string().trim().min(1).max(64).optional(),
  state: z.string().max(32).optional(),
  uptimeSeconds: z.number().nonnegative().optional(),
  machineInfo: z.record(z.unknown()).nullable().optional(),
  timestamp: z.string().max(64).optional()
});

const agentDisconnectSchema = z.object({
  agentId: z.string().trim().min(1).max(64).optional(),
  reason: z.string().max(256).optional(),
  timestamp: z.string().max(64).optional()
});

const policyEvaluateSchema = z.object({
  capability: z.string().trim().min(1, 'capability is required').max(100),
  source: z.enum(['human', 'ai']).default('human'),
  workspaceId: z.string().trim().regex(SAFE_ID_RE, 'Invalid workspaceId').optional(),
  projectId: z.string().trim().regex(SAFE_ID_RE, 'Invalid projectId').optional(),
  agentId: z.string().trim().max(64).optional()
}).strict();

const policyModeUpdateSchema = z.object({
  mode: z.enum(['standard', 'strict', 'emergency']),
  reason: z.string().trim().max(256).optional(),
  stepUpPassword: z.string().min(1).max(256).optional(),
  password: z.string().min(1).max(256).optional()
}).strict();

const uuidParamSchema = z.object({
  id: z.string().trim().uuid('Invalid request UUID')
});

const brokerListQuerySchema = z.object({
  status: z.enum(['PENDING_APPROVAL', 'APPROVED', 'EXECUTED', 'REJECTED', 'EXPIRED', 'FAILED']).optional(),
  agentId: z.string().trim().max(64).optional()
});

const brokerRequestCreateSchema = z.object({
  capability: z.string().trim().min(1, 'capability is required').max(100),
  params: z.record(z.unknown()).optional(),
  source: z.enum(['human', 'ai']).default('human'),
  workspaceId: z.string().trim().regex(SAFE_ID_RE, 'Invalid workspaceId').optional(),
  projectId: z.string().trim().regex(SAFE_ID_RE, 'Invalid projectId').optional(),
  agentId: z.string().trim().max(64).optional(),
  reason: z.string().trim().max(256).optional()
}).strict();

const brokerApproveSchema = z.object({
  stepUpPassword: z.string().min(1).max(256).optional(),
  password: z.string().min(1).max(256).optional()
}).strict();

const brokerRejectSchema = z.object({
  reason: z.string().trim().max(256).optional()
}).strict();

const AGENT_SAFE_ID_RE = /^[A-Za-z0-9._-]{1,64}$/;

const agentIdParamSchema = z.object({
  agentId: z.string().trim().regex(AGENT_SAFE_ID_RE, 'Invalid agentId format')
});

const machineInfoQuerySchema = z.object({
  agentId: z.string().trim().regex(AGENT_SAFE_ID_RE, 'Invalid agentId').optional()
});

const systemBaseQuerySchema = z.object({
  agentId: z.string().trim().regex(AGENT_SAFE_ID_RE, 'Invalid agentId').optional()
}).strict();

const systemListQuerySchema = systemBaseQuerySchema.extend({
  search: z.string().trim().max(100, 'search query cannot exceed 100 characters').optional(),
  offset: z.preprocess(
    parseOptionalIntParam,
    z.number().int('offset must be an integer').min(0, 'offset must be >= 0').optional()
  ),
  limit: z.preprocess(
    parseOptionalIntParam,
    z.number().int('limit must be an integer').min(1, 'limit must be >= 1').max(500, 'limit cannot exceed 500').optional()
  )
}).strict();

const activityQuerySchema = z.object({
  category: z.enum(['all', 'system', 'git', 'workspace', 'ai', 'security', 'machine', 'agent']).optional(),
  outcome: z.enum(['all', 'success', 'denied', 'error']).optional(),
  search: z.string().trim().max(100, 'search query cannot exceed 100 characters').optional(),
  offset: z.preprocess(
    parseOptionalIntParam,
    z.number().int('offset must be an integer').min(0, 'offset must be >= 0').optional()
  ),
  limit: z.preprocess(
    parseOptionalIntParam,
    z.number().int('limit must be an integer').min(1, 'limit must be >= 1').max(200, 'limit cannot exceed 200').optional()
  )
}).strict();

const activitySummaryQuerySchema = z.object({
  limit: z.preprocess(
    parseOptionalIntParam,
    z.number().int('limit must be an integer').min(1, 'limit must be >= 1').max(25, 'limit cannot exceed 25').optional()
  )
}).strict();

const SNAPSHOT_SAFE_ID_RE = /^snap_[A-Za-z0-9_-]{8,64}$/;

const snapshotIdParamSchema = z.object({
  id: z.string().trim().regex(SNAPSHOT_SAFE_ID_RE, 'Invalid snapshotId format')
});

const snapshotBaseQuerySchema = z.object({
  workspaceId: z.string().trim().regex(SAFE_ID_RE, 'Invalid workspaceId').optional(),
  projectId: z.string().trim().regex(SAFE_ID_RE, 'Invalid projectId').optional()
}).strict();

const snapshotCreateSchema = z.object({
  workspaceId: z.string().trim().regex(SAFE_ID_RE, 'Invalid workspaceId').optional(),
  projectId: z.string().trim().regex(SAFE_ID_RE, 'Invalid projectId').optional(),
  label: z.string().trim().min(1, 'label must not be empty').max(120, 'label cannot exceed 120 characters').optional(),
  reason: z.string().trim().max(256).optional()
}).strict();

const snapshotActionBodySchema = z.object({
  workspaceId: z.string().trim().regex(SAFE_ID_RE, 'Invalid workspaceId').optional(),
  projectId: z.string().trim().regex(SAFE_ID_RE, 'Invalid projectId').optional(),
  reason: z.string().trim().max(256).optional()
}).strict();

const snapshotRollbackBodySchema = snapshotActionBodySchema.extend({
  removeAdded: z.boolean().optional()
}).strict();

const machineEnrollSchema = z.object({
  agentId: z.string().trim().regex(AGENT_SAFE_ID_RE, 'Invalid agentId format'),
  agentName: z.string().trim().min(1).max(120).optional(),
  stepUpPassword: z.string().min(1).max(256).optional(),
  password: z.string().min(1).max(256).optional()
}).strict();

const machineRevokeSchema = z.object({
  reason: z.string().trim().max(256).optional(),
  stepUpPassword: z.string().min(1).max(256).optional(),
  password: z.string().min(1).max(256).optional()
}).strict();

const gitBaseQuerySchema = z.object({
  workspaceId: z.string().trim().regex(SAFE_ID_RE, 'Invalid workspaceId').optional(),
  projectId: z.string().trim().regex(SAFE_ID_RE, 'Invalid projectId').optional()
});

const gitDiffQuerySchema = gitBaseQuerySchema.extend({
  file: z.string().max(512).optional(),
  staged: z.preprocess(
    (v) => (v === 'true' || v === true ? true : (v === 'false' || v === false || v === undefined ? false : v)),
    z.boolean()
  ).optional()
});

const gitLogQuerySchema = gitBaseQuerySchema.extend({
  offset: z.preprocess(
    parseOptionalIntParam,
    z.number().int('offset must be an integer').min(0).optional()
  ),
  limit: z.preprocess(
    parseOptionalIntParam,
    z.number().int('limit must be an integer').min(1).max(100).optional()
  )
});

const gitMutationBase = {
  workspaceId: z.string().trim().regex(SAFE_ID_RE, 'Invalid workspaceId').optional(),
  projectId: z.string().trim().regex(SAFE_ID_RE, 'Invalid projectId').optional(),
  reason: z.string().trim().max(256).optional()
};

const gitStageSchema = z.object({
  ...gitMutationBase,
  files: z.array(z.string().trim().min(1).max(512)).min(1).max(100)
}).strict();

const gitCommitSchema = z.object({
  ...gitMutationBase,
  message: z.string().trim().min(1, 'Commit message is required').max(2000)
}).strict();

const gitBranchCreateSchema = z.object({
  ...gitMutationBase,
  branch: z.string().trim().min(1).max(100),
  checkout: z.boolean().optional()
}).strict();

const gitCheckoutSchema = z.object({
  ...gitMutationBase,
  branch: z.string().trim().min(1).max(100)
}).strict();

const gitRemoteSyncSchema = z.object({
  ...gitMutationBase,
  remote: z.string().trim().min(1).max(64).optional(),
  branch: z.string().trim().min(1).max(100).optional()
}).strict();

const aiContextRefsSchema = z.object({
  files: z.array(z.string().trim().min(1).max(512)).max(5).optional(),
  includeGitStatus: z.boolean().optional(),
  includeGitDiff: z.boolean().optional(),
  includeGitLog: z.boolean().optional(),
  includeMachineInfo: z.boolean().optional()
}).strict();

const aiChatSchema = z.object({
  prompt: z.string().trim().min(1, 'Prompt is required').max(4000),
  conversationId: z.string().trim().uuid('Invalid conversationId').optional(),
  workspaceId: z.string().trim().regex(SAFE_ID_RE, 'Invalid workspaceId').optional(),
  projectId: z.string().trim().regex(SAFE_ID_RE, 'Invalid projectId').optional(),
  contextRefs: aiContextRefsSchema.optional()
}).strict();

function formatZodError(error) {
  const first = error.issues && error.issues[0];
  if (!first) return 'Invalid request input.';
  const pathPrefix = first.path && first.path.length > 0 ? `${first.path.join('.')}: ` : '';
  return first.message.includes('required') ? first.message : `${pathPrefix}${first.message}`;
}

function validateBody(schema, errorTitle = 'Validation Failed') {
  return (req, res, next) => {
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: errorTitle,
        code: 'VALIDATION_ERROR',
        message: formatZodError(parsed.error)
      });
    }
    req.body = parsed.data;
    next();
  };
}

function validateQuery(schema, errorTitle = 'Invalid Query Parameters') {
  return (req, res, next) => {
    const parsed = schema.safeParse(req.query || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: errorTitle,
        code: 'VALIDATION_ERROR',
        message: formatZodError(parsed.error)
      });
    }
    req.validatedQuery = parsed.data;
    next();
  };
}

function validateParams(schema, errorTitle = 'Invalid Route Parameters') {
  return (req, res, next) => {
    const parsed = schema.safeParse(req.params || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: errorTitle,
        code: 'VALIDATION_ERROR',
        message: formatZodError(parsed.error)
      });
    }
    req.params = parsed.data;
    next();
  };
}

module.exports = {
  idParamSchema,
  workspaceCreateSchema,
  workspaceUpdateSchema,
  projectListQuerySchema,
  projectCreateSchema,
  projectUpdateSchema,
  fileListQuerySchema,
  fileStatQuerySchema,
  fileContentQuerySchema,
  agentRegisterSchema,
  agentHeartbeatSchema,
  agentDisconnectSchema,
  policyEvaluateSchema,
  policyModeUpdateSchema,
  uuidParamSchema,
  brokerListQuerySchema,
  brokerRequestCreateSchema,
  brokerApproveSchema,
  brokerRejectSchema,
  agentIdParamSchema,
  machineInfoQuerySchema,
  systemBaseQuerySchema,
  systemListQuerySchema,
  activityQuerySchema,
  activitySummaryQuerySchema,
  snapshotIdParamSchema,
  snapshotBaseQuerySchema,
  snapshotCreateSchema,
  snapshotActionBodySchema,
  snapshotRollbackBodySchema,
  machineEnrollSchema,
  machineRevokeSchema,
  gitBaseQuerySchema,
  gitDiffQuerySchema,
  gitLogQuerySchema,
  gitStageSchema,
  gitCommitSchema,
  gitBranchCreateSchema,
  gitCheckoutSchema,
  gitRemoteSyncSchema,
  aiChatSchema,
  validateBody,
  validateQuery,
  validateParams
};
