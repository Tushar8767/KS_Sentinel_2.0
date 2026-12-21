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
  validateBody,
  validateQuery,
  validateParams
};
