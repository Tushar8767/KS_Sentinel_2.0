const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const { rateLimit } = require('express-rate-limit');
const fs = require('fs');
const path = require('path');

const { agentRegistry: defaultAgentRegistry } = require('./agentRegistry');
const { workspaceStore: defaultWorkspaceStore } = require('./workspaceStore');
const { projectStore: defaultProjectStore } = require('./projectStore');
const { FileService, fileService: defaultFileService } = require('./fileService');
const { attachAgentWebSocketServer } = require('./transport/agentWsServer');
const { AuthService } = require('./security/authService');
const { createAuthMiddleware } = require('./security/authMiddleware');
const { createAuthRouter } = require('./security/authRoutes');
const { AgentAuthService, createAgentAuthMiddleware } = require('./security/agentAuth');
const { AgentCredentialStore } = require('./security/agentCredentialStore');
const { createMachineRouter } = require('./security/machineRoutes');
const { AuditLogger, auditLogger: defaultAuditLogger } = require('./security/auditLog');
const { PolicyStore, policyStore: defaultPolicyStore } = require('./policy/policyStore');
const { PolicyEngine } = require('./policy/policyEngine');
const { createPolicyRouter } = require('./policy/policyRoutes');
const { ExecutionBroker } = require('./broker/executionBroker');
const { createBrokerRouter } = require('./broker/brokerRoutes');
const { GitService } = require('./git/gitService');
const { createGitRouter } = require('./git/gitRoutes');
const { ContextBuilder } = require('./ai/contextBuilder');
const { AiService } = require('./ai/aiService');
const { createAiRouter } = require('./ai/aiRoutes');
const { SystemService } = require('./system/systemService');
const { createSystemRouter } = require('./system/systemRoutes');
const { ActivityService } = require('./activity/activityService');
const { createActivityRouter } = require('./activity/activityRoutes');
const { ProjectHealthService } = require('./health/projectHealthService');
const { createProjectHealthRouter } = require('./health/projectHealthRoutes');
const { SnapshotService } = require('./snapshots/snapshotService');
const { createSnapshotRouter } = require('./snapshots/snapshotRoutes');
const {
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
  machineInfoQuerySchema,
  validateBody,
  validateQuery,
  validateParams
} = require('./security/validators');

function parseCorsAllowlist(rawCors) {
  const allowed = new Set();
  if (rawCors && rawCors !== 'true' && rawCors !== '*') {
    for (const entry of String(rawCors).split(',')) {
      const trimmed = entry.trim();
      if (!trimmed) continue;
      try {
        allowed.add(new URL(trimmed).origin);
      } catch {
        // Ignore malformed origin entries
      }
    }
  } else if ((process.env.NODE_ENV || 'development') !== 'production') {
    allowed.add('http://localhost:5173');
    allowed.add('http://127.0.0.1:5173');
  }
  return allowed;
}

function createLimiter({ windowMs, max, code, message }) {
  return rateLimit({
    windowMs,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_req, res) => {
      res.status(429).json({
        error: 'Too Many Requests',
        code,
        message
      });
    }
  });
}

function parseTrustProxySetting(rawValue) {
  if (rawValue === undefined || rawValue === null || rawValue === false) {
    return false;
  }
  if (typeof rawValue === 'number') {
    return Number.isInteger(rawValue) && rawValue >= 0 ? rawValue : false;
  }

  const trimmed = String(rawValue).trim();
  if (!trimmed || trimmed.toLowerCase() === 'false' || trimmed === '0') {
    return false;
  }
  if (trimmed.toLowerCase() === 'true' || trimmed === '*') {
    console.warn('[KS Sentinel Gateway] Ignoring permissive TRUST_PROXY setting; configure an explicit hop count (e.g. 1) or trusted proxy IP/CIDR.');
    return false;
  }
  if (/^\d+$/.test(trimmed)) {
    const hops = Number.parseInt(trimmed, 10);
    return hops > 0 ? hops : false;
  }

  const entries = trimmed.split(',').map((entry) => entry.trim()).filter(Boolean);
  if (entries.length === 0) return false;
  return entries.length === 1 ? entries[0] : entries;
}

function createApp(options = {}) {
  const app = express();
  const trustProxySetting = parseTrustProxySetting(
    options.trustProxy !== undefined ? options.trustProxy : process.env.TRUST_PROXY
  );
  app.set('trust proxy', trustProxySetting);

  const agentRegistry = options.agentRegistry || defaultAgentRegistry;
  const workspaceStore = options.workspaceStore || defaultWorkspaceStore;
  const projectStore = options.projectStore || defaultProjectStore;
  const auditLogger = options.auditLogger || (
    options.auditLogPath
      ? new AuditLogger({ logPath: options.auditLogPath })
      : defaultAuditLogger
  );
  const authService = options.authService || new AuthService(options.authConfig || {});
  const agentCredentialStore = options.agentCredentialStore || new AgentCredentialStore({
    storagePath: options.agentStoragePath,
    agentCredentials: options.agentAuthConfig?.agentCredentials,
    masterKey: options.agentAuthConfig?.masterKey,
    devFallbackKey: options.agentAuthConfig?.agentSecret
  });
  const agentAuthService = options.agentAuthService || new AgentAuthService({
    ...(options.agentAuthConfig || {}),
    agentCredentialStore
  });
  if (typeof agentAuthService.setCredentialStore === 'function' && !agentAuthService.credentialStore) {
    agentAuthService.setCredentialStore(agentCredentialStore);
  }
  const policyStore = options.policyStore || (
    options.policyStoragePath
      ? new PolicyStore(options.policyStoragePath)
      : defaultPolicyStore
  );
  // Unlock privileged mutation dispatch once P4-1 (Policy), P4-2 (Broker+GrantVerifier), and P4-3 (Per-Agent Routing) are wired
  const mutationDispatchEnabled = options.mutationDispatchEnabled !== undefined
    ? Boolean(options.mutationDispatchEnabled)
    : true;
  const policyEngine = options.policyEngine || new PolicyEngine({
    policyStore,
    auditLogger,
    postureProvider: options.postureProvider,
    mutationDispatchEnabled
  });
  const executionBroker = options.executionBroker || new ExecutionBroker({
    policyEngine,
    agentRegistry,
    agentAuthService,
    workspaceStore,
    auditLogger
  });
  const fileService = options.fileService || (
    options.agentRegistry || options.workspaceStore || options.projectStore
      ? new FileService(agentRegistry, workspaceStore, projectStore, policyEngine)
      : defaultFileService
  );
  if (typeof fileService.setPolicyEngine === 'function' && (!fileService.policyEngine || options.policyEngine || options.policyStore || options.policyStoragePath)) {
    fileService.setPolicyEngine(policyEngine);
  }
  const gitService = options.gitService || new GitService({
    fileService,
    policyEngine,
    executionBroker,
    agentRegistry
  });
  const contextBuilder = options.contextBuilder || new ContextBuilder({
    fileService,
    gitService,
    agentRegistry,
    policyEngine
  });
  const aiService = options.aiService || new AiService({
    ...(options.aiConfig || {}),
    storagePath: options.aiStoragePath,
    contextBuilder,
    executionBroker,
    auditLogger
  });
  const systemService = options.systemService || new SystemService({
    agentRegistry,
    policyEngine
  });
  if (typeof systemService.setPolicyEngine === 'function' && (!systemService.policyEngine || options.policyEngine || options.policyStore || options.policyStoragePath)) {
    systemService.setPolicyEngine(policyEngine);
  }
  const activityService = options.activityService || new ActivityService({
    auditLogger
  });
  const projectHealthService = options.projectHealthService || new ProjectHealthService({
    projectStore,
    fileService,
    policyEngine,
    agentRegistry,
    activityService,
    aiService,
    auditLogger
  });
  const snapshotService = options.snapshotService || new SnapshotService({
    fileService,
    policyEngine,
    executionBroker,
    agentRegistry
  });
  if (typeof agentRegistry.setAgentAuthService === 'function') {
    agentRegistry.setAgentAuthService(agentAuthService);
  }
  if (typeof agentRegistry.setCredentialStore === 'function') {
    agentRegistry.setCredentialStore(agentCredentialStore);
  }
  if (typeof agentRegistry.setAuditLogger === 'function') {
    agentRegistry.setAuditLogger(auditLogger);
  }

  function sendMutationError(res, errorTitle, fallbackStatus, err, auditEntry = null) {
    const status = Number.isInteger(err?.status) && err.status >= 400 && err.status <= 599
      ? err.status
      : fallbackStatus;
    const message = status >= 500 ? 'Internal persistence error.' : err.message;
    if (auditEntry) {
      auditLogger.record({
        ...auditEntry,
        outcome: 'error',
        status,
        detail: {
          ...(auditEntry.detail || {}),
          ...(err?.code ? { code: err.code } : {})
        }
      });
    }
    return res.status(status).json({
      error: errorTitle,
      ...(err?.code ? { code: err.code } : {}),
      message
    });
  }
  const { requireOperatorAuth, requireCsrfSafeOrigin, requireStepUpAuth } = createAuthMiddleware(authService, { auditLogger });
  const requireAgentAuth = createAgentAuthMiddleware(agentAuthService);

  // Security Middlewares (SEC-API-01 / SEC-API-02)
  app.disable('x-powered-by');
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com'],
        imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        frameAncestors: ["'none'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"]
      }
    },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' }
  }));

  const allowedOrigins = parseCorsAllowlist(options.corsOrigin ?? process.env.CORS_ORIGIN);
  app.use(cors((req, callback) => {
    const origin = req.headers.origin;
    if (!origin) {
      return callback(null, { origin: false, credentials: true });
    }
    const host = req.get('host');
    const proto = req.protocol || 'http';
    const sameOrigin = host ? `${proto}://${host}` : null;
    if (allowedOrigins.has(origin) || (sameOrigin && origin === sameOrigin)) {
      return callback(null, {
        origin: true,
        credentials: true,
        methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS']
      });
    }
    return callback(null, { origin: false });
  }));

  app.use(express.json({
    limit: '100kb',
    strict: true,
    verify: (req, _res, buf) => {
      req.rawBody = buf;
    }
  }));

  const rateCfg = options.rateLimit || {};
  const apiLimiter = createLimiter({
    windowMs: rateCfg.apiWindowMs || 60 * 1000,
    max: rateCfg.apiMax || 300,
    code: 'RATE_LIMIT_EXCEEDED',
    message: 'Too many API requests. Please slow down.'
  });
  const loginLimiter = createLimiter({
    windowMs: rateCfg.loginWindowMs || 15 * 60 * 1000,
    max: rateCfg.loginMax || 15,
    code: 'LOGIN_RATE_LIMIT',
    message: 'Too many login attempts. Please wait before retrying.'
  });
  const fileLimiter = createLimiter({
    windowMs: rateCfg.fileWindowMs || 60 * 1000,
    max: rateCfg.fileMax || 120,
    code: 'FILE_RATE_LIMIT',
    message: 'Too many filesystem requests. Please slow down.'
  });
  const aiLimiter = createLimiter({
    windowMs: rateCfg.aiWindowMs || 60 * 1000,
    max: rateCfg.aiMax || 20,
    code: 'AI_RATE_LIMIT',
    message: 'Too many AI Center requests. Please slow down.'
  });

  app.use('/api', (req, res, next) => {
    if (req.path === '/health') return next();
    return apiLimiter(req, res, next);
  });
  app.use('/api/auth/login', loginLimiter);
  app.use('/api/files', fileLimiter);

  // Gateway Health Endpoint (Public for platform health checks)
  app.get('/api/health', (req, res) => {
    res.status(200).json({
      status: 'ok',
      service: 'KS Sentinel Secure Gateway',
      module: '0 — Architecture Foundation',
      timestamp: new Date().toISOString()
    });
  });

  // --- Operator Authentication Routes (SEC-AUTH-01) ---
  app.use('/api/auth', createAuthRouter(authService, { requireCsrfSafeOrigin, auditLogger }));

  // --- Policy Engine Routes (Phase 4 / P4-1) ---
  app.use('/api/policy/mode', loginLimiter);
  app.use('/api/policy', createPolicyRouter(policyEngine, {
    requireOperatorAuth,
    requireCsrfSafeOrigin,
    requireStepUpAuth,
    auditLogger
  }));

  // --- Execution Broker Routes (Phase 4 / P4-2) ---
  app.use('/api/broker/requests/:id/approve', loginLimiter);
  app.use('/api/broker', createBrokerRouter(executionBroker, {
    requireOperatorAuth,
    requireCsrfSafeOrigin,
    requireStepUpAuth
  }));

  // --- Controlled Git Routes (Phase 4 / P4-4) ---
  app.use('/api/git', fileLimiter);
  app.use('/api/git', createGitRouter(gitService, {
    requireOperatorAuth,
    requireCsrfSafeOrigin
  }));

  // --- AI Center Routes (Phase 4 / P4-5) ---
  app.use('/api/ai/chat', aiLimiter);
  app.use('/api/ai', createAiRouter(aiService, {
    requireOperatorAuth,
    requireCsrfSafeOrigin
  }));

  // --- System Center Routes (Module 14) ---
  app.use('/api/system', fileLimiter);
  app.use('/api/system', createSystemRouter(systemService, {
    requireOperatorAuth,
    requireCsrfSafeOrigin
  }));

  // --- Activity Center Routes (Module 15) ---
  app.use('/api/activity', fileLimiter);
  app.use('/api/activity', createActivityRouter(activityService, {
    requireOperatorAuth,
    requireCsrfSafeOrigin
  }));

  // --- Snapshots & Recovery Routes (Module 17) ---
  app.use('/api/snapshots', fileLimiter);
  app.use('/api/snapshots', createSnapshotRouter(snapshotService, {
    requireOperatorAuth,
    requireCsrfSafeOrigin
  }));

  // --- Multi-Machine & Agent Lifecycle Routes (Phase 4 / P4-3) ---
  app.use('/api/machines/enroll', loginLimiter);
  app.use('/api/machines/:agentId/revoke', loginLimiter);
  app.use('/api/machines', createMachineRouter({
    agentRegistry,
    agentCredentialStore,
    requireOperatorAuth,
    requireCsrfSafeOrigin,
    requireStepUpAuth,
    auditLogger
  }));

  // --- Agent Communication Foundation (Module 3) ---

  // Get Agent Connection Status (Protected: Operator only, optional ?agentId=)
  app.get('/api/agent/status', requireOperatorAuth, validateQuery(machineInfoQuerySchema, 'Invalid Agent Query'), (req, res) => {
    const status = agentRegistry.getStatus(req.validatedQuery?.agentId || null);
    res.status(200).json(status);
  });

  // --- Remote Machine Information (Module 4) ---

  // Safe Read-Only Machine Telemetry (Protected: Operator only, optional ?agentId=)
  app.get('/api/machine/info', requireOperatorAuth, validateQuery(machineInfoQuerySchema, 'Invalid Machine Query'), (req, res) => {
    const machineInfo = agentRegistry.getMachineInfo(req.validatedQuery?.agentId || null);
    res.status(200).json(machineInfo);
  });

  // Agent Handshake / Registration (Protected: Authenticated Agent only)
  app.post('/api/agent/register', requireAgentAuth, validateBody(agentRegisterSchema, 'Registration Failed'), (req, res) => {
    try {
      const result = agentRegistry.registerAgent({
        ...req.body,
        agentId: req.agentAuth.agentId
      });
      auditLogger.record({
        event: 'agent.register',
        actor: req.agentAuth.agentId,
        role: 'agent',
        outcome: 'success',
        target: req.agentAuth.agentId,
        status: 200
      });
      res.status(200).json(result);
    } catch (err) {
      const status = err.status || 400;
      auditLogger.record({
        event: 'agent.register.rejected',
        actor: req.agentAuth.agentId,
        role: 'agent',
        outcome: 'denied',
        target: req.agentAuth.agentId,
        status,
        detail: { code: err.code || 'REGISTRATION_FAILED' }
      });
      res.status(status).json({
        error: 'Registration Failed',
        code: err.code || 'REGISTRATION_FAILED',
        message: err.message
      });
    }
  });

  // Agent Periodic Heartbeat (Protected: Authenticated Agent only)
  app.post('/api/agent/heartbeat', requireAgentAuth, validateBody(agentHeartbeatSchema, 'Heartbeat Failed'), (req, res) => {
    try {
      const result = agentRegistry.processHeartbeat({
        ...req.body,
        agentId: req.agentAuth.agentId
      });
      if (result.status === 'unregistered') {
        return res.status(404).json(result);
      }
      if (result.status === 'revoked') {
        return res.status(403).json({
          error: 'Heartbeat Rejected',
          code: 'AGENT_REVOKED',
          status: 'revoked',
          message: result.message
        });
      }
      if (result.status === 'mismatch') {
        return res.status(409).json({
          error: 'Heartbeat Rejected',
          code: 'AGENT_ID_MISMATCH',
          status: 'mismatch',
          message: result.message
        });
      }
      res.status(200).json(result);
    } catch (err) {
      res.status(400).json({
        error: 'Heartbeat Failed',
        message: err.message
      });
    }
  });

  // Agent Disconnect Notification (Protected: Authenticated Agent only)
  app.post('/api/agent/disconnect', requireAgentAuth, validateBody(agentDisconnectSchema, 'Disconnect Failed'), (req, res) => {
    const { reason } = req.body || {};
    const result = agentRegistry.disconnectAgent(req.agentAuth.agentId, reason);
    auditLogger.record({
      event: 'agent.disconnect',
      actor: req.agentAuth.agentId,
      role: 'agent',
      outcome: 'success',
      target: req.agentAuth.agentId,
      status: 200,
      detail: { reason: reason || null }
    });
    res.status(200).json(result);
  });

  // --- Sentinel Workspace Management (Module 5) ---
  workspaceStore.setAgentRegistry(agentRegistry);
  app.use('/api/workspaces', requireOperatorAuth, requireCsrfSafeOrigin);

  // List All Workspaces
  app.get('/api/workspaces', (req, res) => {
    const list = workspaceStore.listWorkspaces();
    res.status(200).json(list);
  });

  // Get Active Workspace
  app.get('/api/workspaces/active', (req, res) => {
    const active = workspaceStore.getActiveWorkspace();
    if (!active) {
      return res.status(200).json({ active: false, workspace: null });
    }
    res.status(200).json({ active: true, workspace: active });
  });

  // Create Workspace
  app.post('/api/workspaces', validateBody(workspaceCreateSchema, 'Workspace Creation Failed'), (req, res) => {
    const actor = req.auth?.username || 'operator';
    try {
      const ws = workspaceStore.createWorkspace(req.body || {});
      auditLogger.record({
        event: 'workspace.create',
        actor,
        role: 'operator',
        outcome: 'success',
        target: ws.id,
        status: 201,
        detail: { rootPath: ws.rootPath }
      });
      res.status(201).json(ws);
    } catch (err) {
      sendMutationError(res, 'Workspace Creation Failed', 400, err, {
        event: 'workspace.create',
        actor,
        role: 'operator',
        target: req.body?.rootPath || 'unknown'
      });
    }
  });

  // Get Workspace by ID
  app.get('/api/workspaces/:id', validateParams(idParamSchema), (req, res) => {
    const ws = workspaceStore.getWorkspace(req.params.id);
    if (!ws) {
      return res.status(404).json({
        error: 'Workspace Not Found',
        message: `No workspace exists with id: ${req.params.id}`
      });
    }
    res.status(200).json(ws);
  });

  // Open / Activate Workspace
  app.post('/api/workspaces/:id/open', validateParams(idParamSchema), (req, res) => {
    const actor = req.auth?.username || 'operator';
    try {
      const ws = workspaceStore.openWorkspace(req.params.id);
      auditLogger.record({
        event: 'workspace.open',
        actor,
        role: 'operator',
        outcome: 'success',
        target: ws.id,
        status: 200
      });
      res.status(200).json(ws);
    } catch (err) {
      sendMutationError(res, 'Cannot Open Workspace', 404, err, {
        event: 'workspace.open',
        actor,
        role: 'operator',
        target: req.params.id
      });
    }
  });

  // Alternate alias for activate
  app.post('/api/workspaces/:id/activate', validateParams(idParamSchema), (req, res) => {
    const actor = req.auth?.username || 'operator';
    try {
      const ws = workspaceStore.switchWorkspace(req.params.id);
      auditLogger.record({
        event: 'workspace.activate',
        actor,
        role: 'operator',
        outcome: 'success',
        target: ws.id,
        status: 200
      });
      res.status(200).json(ws);
    } catch (err) {
      sendMutationError(res, 'Cannot Activate Workspace', 404, err, {
        event: 'workspace.activate',
        actor,
        role: 'operator',
        target: req.params.id
      });
    }
  });

  // Close Workspace
  app.post('/api/workspaces/:id/close', validateParams(idParamSchema), (req, res) => {
    const actor = req.auth?.username || 'operator';
    try {
      const ws = workspaceStore.closeWorkspace(req.params.id);
      auditLogger.record({
        event: 'workspace.close',
        actor,
        role: 'operator',
        outcome: 'success',
        target: ws.id,
        status: 200
      });
      res.status(200).json(ws);
    } catch (err) {
      sendMutationError(res, 'Cannot Close Workspace', 404, err, {
        event: 'workspace.close',
        actor,
        role: 'operator',
        target: req.params.id
      });
    }
  });

  // Update Workspace Metadata
  app.patch('/api/workspaces/:id', validateParams(idParamSchema), validateBody(workspaceUpdateSchema, 'Workspace Update Failed'), (req, res) => {
    const actor = req.auth?.username || 'operator';
    try {
      const ws = workspaceStore.updateWorkspace(req.params.id, req.body || {});
      auditLogger.record({
        event: 'workspace.update',
        actor,
        role: 'operator',
        outcome: 'success',
        target: ws.id,
        status: 200
      });
      res.status(200).json(ws);
    } catch (err) {
      sendMutationError(res, 'Workspace Update Failed', 400, err, {
        event: 'workspace.update',
        actor,
        role: 'operator',
        target: req.params.id
      });
    }
  });

  // Delete Workspace
  app.delete('/api/workspaces/:id', validateParams(idParamSchema), (req, res) => {
    const actor = req.auth?.username || 'operator';
    try {
      const result = workspaceStore.deleteWorkspace(req.params.id);
      auditLogger.record({
        event: 'workspace.delete',
        actor,
        role: 'operator',
        outcome: 'success',
        target: req.params.id,
        status: 200
      });
      res.status(200).json(result);
    } catch (err) {
      sendMutationError(res, 'Workspace Deletion Failed', 400, err, {
        event: 'workspace.delete',
        actor,
        role: 'operator',
        target: req.params.id
      });
    }
  });

  // --- Sentinel Projects Management (Module 6) ---
  projectStore.setWorkspaceStore(workspaceStore);
  workspaceStore.setProjectStore(projectStore);
  app.use('/api/projects', requireOperatorAuth, requireCsrfSafeOrigin);
  app.use('/api/projects', createProjectHealthRouter(projectHealthService, {
    requireOperatorAuth,
    requireCsrfSafeOrigin,
    explainLimiter: aiLimiter
  }));

  // List Projects (Scoped to workspace)
  app.get('/api/projects', validateQuery(projectListQuerySchema), (req, res) => {
    const wsId = req.validatedQuery.workspaceId || null;
    const list = projectStore.listProjects(wsId);
    res.status(200).json(list);
  });

  // Get Active Project
  app.get('/api/projects/active', validateQuery(projectListQuerySchema), (req, res) => {
    const wsId = req.validatedQuery.workspaceId || null;
    const active = projectStore.getActiveProject(wsId);
    if (!active) {
      return res.status(200).json({ active: false, project: null });
    }
    res.status(200).json({ active: true, project: active });
  });

  // Create Project
  app.post('/api/projects', validateBody(projectCreateSchema, 'Project Creation Failed'), (req, res) => {
    const actor = req.auth?.username || 'operator';
    try {
      const proj = projectStore.createProject(req.body || {});
      auditLogger.record({
        event: 'project.create',
        actor,
        role: 'operator',
        outcome: 'success',
        target: proj.id,
        status: 201,
        detail: { workspaceId: proj.workspaceId, rootPath: proj.rootPath }
      });
      res.status(201).json(proj);
    } catch (err) {
      sendMutationError(res, 'Project Creation Failed', 400, err, {
        event: 'project.create',
        actor,
        role: 'operator',
        target: req.body?.name || 'unknown'
      });
    }
  });

  // Get Project by ID
  app.get('/api/projects/:id', validateParams(idParamSchema), (req, res) => {
    const proj = projectStore.getProject(req.params.id);
    if (!proj) {
      return res.status(404).json({
        error: 'Project Not Found',
        message: `No project exists with id: ${req.params.id}`
      });
    }
    res.status(200).json(proj);
  });

  // Open / Activate Project
  app.post('/api/projects/:id/open', validateParams(idParamSchema), (req, res) => {
    const actor = req.auth?.username || 'operator';
    try {
      const proj = projectStore.openProject(req.params.id);
      auditLogger.record({
        event: 'project.open',
        actor,
        role: 'operator',
        outcome: 'success',
        target: proj.id,
        status: 200
      });
      res.status(200).json(proj);
    } catch (err) {
      sendMutationError(res, 'Cannot Open Project', 404, err, {
        event: 'project.open',
        actor,
        role: 'operator',
        target: req.params.id
      });
    }
  });

  // Alternate alias for activate
  app.post('/api/projects/:id/activate', validateParams(idParamSchema), (req, res) => {
    const actor = req.auth?.username || 'operator';
    try {
      const proj = projectStore.switchProject(req.params.id);
      auditLogger.record({
        event: 'project.activate',
        actor,
        role: 'operator',
        outcome: 'success',
        target: proj.id,
        status: 200
      });
      res.status(200).json(proj);
    } catch (err) {
      sendMutationError(res, 'Cannot Activate Project', 404, err, {
        event: 'project.activate',
        actor,
        role: 'operator',
        target: req.params.id
      });
    }
  });

  // Close Project
  app.post('/api/projects/:id/close', validateParams(idParamSchema), (req, res) => {
    const actor = req.auth?.username || 'operator';
    try {
      const proj = projectStore.closeProject(req.params.id);
      auditLogger.record({
        event: 'project.close',
        actor,
        role: 'operator',
        outcome: 'success',
        target: proj.id,
        status: 200
      });
      res.status(200).json(proj);
    } catch (err) {
      sendMutationError(res, 'Cannot Close Project', 404, err, {
        event: 'project.close',
        actor,
        role: 'operator',
        target: req.params.id
      });
    }
  });

  // Update Project Metadata
  app.patch('/api/projects/:id', validateParams(idParamSchema), validateBody(projectUpdateSchema, 'Project Update Failed'), (req, res) => {
    const actor = req.auth?.username || 'operator';
    try {
      const proj = projectStore.updateProject(req.params.id, req.body || {});
      auditLogger.record({
        event: 'project.update',
        actor,
        role: 'operator',
        outcome: 'success',
        target: proj.id,
        status: 200
      });
      res.status(200).json(proj);
    } catch (err) {
      sendMutationError(res, 'Project Update Failed', 400, err, {
        event: 'project.update',
        actor,
        role: 'operator',
        target: req.params.id
      });
    }
  });

  // Delete Project
  app.delete('/api/projects/:id', validateParams(idParamSchema), (req, res) => {
    const actor = req.auth?.username || 'operator';
    try {
      const result = projectStore.deleteProject(req.params.id);
      auditLogger.record({
        event: 'project.delete',
        actor,
        role: 'operator',
        outcome: 'success',
        target: req.params.id,
        status: 200
      });
      res.status(200).json(result);
    } catch (err) {
      sendMutationError(res, 'Project Deletion Failed', 400, err, {
        event: 'project.delete',
        actor,
        role: 'operator',
        target: req.params.id
      });
    }
  });

  // --- Read-Only Sandboxed File Manager (Module 7A) ---
  app.use('/api/files', requireOperatorAuth);

  // Directory listing bounded to authorized workspace/project root
  app.get('/api/files/list', validateQuery(fileListQuerySchema, 'File Listing Failed'), async (req, res) => {
    try {
      const { workspaceId, projectId, subPath, offset, limit } = req.validatedQuery;
      const result = await fileService.listDirectory({ workspaceId, projectId, subPath, offset, limit });
      res.status(200).json(result);
    } catch (err) {
      const statusCode = err.status || (err.statusCode ? err.statusCode : 500);
      res.status(statusCode).json({
        error: 'File Listing Failed',
        message: statusCode >= 500 ? 'An internal file service error occurred.' : err.message,
        code: statusCode
      });
    }
  });

  // File or directory metadata bounded to authorized root
  app.get('/api/files/stat', validateQuery(fileStatQuerySchema, 'File Stat Failed'), async (req, res) => {
    try {
      const { workspaceId, projectId, filePath, subPath } = req.validatedQuery;
      const result = await fileService.statPath({
        workspaceId,
        projectId,
        filePath: filePath || subPath
      });
      res.status(200).json(result);
    } catch (err) {
      const statusCode = err.status || (err.statusCode ? err.statusCode : 500);
      res.status(statusCode).json({
        error: 'File Stat Failed',
        message: statusCode >= 500 ? 'An internal file service error occurred.' : err.message,
        code: statusCode
      });
    }
  });

  // File content preview bounded to authorized root (text/code only, <= 2MB)
  app.get('/api/files/content', validateQuery(fileContentQuerySchema, 'File Content Read Failed'), async (req, res) => {
    try {
      const { workspaceId, projectId, filePath, maxBytes } = req.validatedQuery;
      const result = await fileService.readFileContent({
        workspaceId,
        projectId,
        filePath,
        maxBytes
      });
      res.status(200).json(result);
    } catch (err) {
      const statusCode = err.status || (err.statusCode ? err.statusCode : 500);
      res.status(statusCode).json({
        error: 'File Content Read Failed',
        message: statusCode >= 500 ? 'An internal file service error occurred.' : err.message,
        code: statusCode
      });
    }
  });

  // --- Static Client Serving (Production / Render) ---
  const clientDistPath = path.resolve(__dirname, '../../client/dist');

  if (fs.existsSync(clientDistPath)) {
    app.use(express.static(clientDistPath));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api')) return next();
      res.sendFile(path.resolve(clientDistPath, 'index.html'));
    });
  }

  // 404 Handler for API endpoints
  app.use((req, res) => {
    res.status(404).json({
      error: 'Endpoint not found',
      message: 'KS Sentinel Gateway only exposes authorized capability endpoints.'
    });
  });

  // Global Error Handler (handles malformed JSON 400 & oversized payload 413 without leaking internals)
  app.use((err, req, res, _next) => {
    if (err && err.type === 'entity.parse.failed') {
      return res.status(400).json({
        error: 'Bad Request',
        code: 'INVALID_JSON',
        message: 'Malformed JSON request body.'
      });
    }
    if (err && err.type === 'entity.too.large') {
      return res.status(413).json({
        error: 'Payload Too Large',
        code: 'PAYLOAD_TOO_LARGE',
        message: 'Request body exceeds maximum allowed size.'
      });
    }
    console.error('[GATEWAY ERROR]:', err && err.message ? err.message : 'Unknown error');
    return res.status(500).json({
      error: 'Internal Server Error',
      message: 'An internal gateway error occurred.'
    });
  });

  app.locals.authService = authService;
  app.locals.agentAuthService = agentAuthService;
  app.locals.agentCredentialStore = agentCredentialStore;
  app.locals.agentRegistry = agentRegistry;
  app.locals.policyStore = policyStore;
  app.locals.policyEngine = policyEngine;
  app.locals.executionBroker = executionBroker;
  app.locals.gitService = gitService;
  app.locals.aiService = aiService;
  app.locals.systemService = systemService;
  app.locals.activityService = activityService;
  app.locals.projectHealthService = projectHealthService;
  app.locals.snapshotService = snapshotService;
  app.locals.auditLogger = auditLogger;
  app.locals.trustProxyFn = app.get('trust proxy fn');
  app.attachWebSocket = (httpServer, wsOptions = {}) => {
    return attachAgentWebSocketServer(httpServer, {
      agentRegistry,
      agentAuthService,
      auditLogger,
      trustProxyFn: app.locals.trustProxyFn,
      ...wsOptions
    });
  };
  return app;
}

const app = createApp();
app.createApp = createApp;

module.exports = app;
