# KS SENTINEL 2.0 — COMPLETE PRODUCT AND IMPLEMENTATION SPECIFICATION

**Document Type:** Authoritative Product Discovery, Architecture Assessment & Implementation Specification  
**Audit Mode:** Strictly Read-Only Repository & Runtime Verification  
**Repository:** `D:\.vscode\Coding\Projects\antigravity\KS_Sentinel_2.0` (`ks-sentinel-2.0` v2.0.0)  
**Git Branch / HEAD:** `main` at `e60cbe3` (`feat(health): implement Module 16 Project Health diagnostics across Agent, Gateway, and Client`), 9 commits ahead of `origin/main`  
**Working Tree State:** Dirty — 16 modified tracked files and 6 untracked files/directories corresponding to **Module 17 (Snapshots / Recovery)** in progress  
**Assessment Date:** 2026-12-22  

---

## 1. Executive Summary

**KS Sentinel 2.0** is a three-tier, capability-bounded **Web Virtual Operating Environment ("Web OS")** designed to give an authenticated human operator secure, structured remote access to their personal Windows/local development machines, workspaces, projects, read-only files, Git repositories, host telemetry, recovery snapshots, and policy-mediated AI assistance from any browser.

Contrary to earlier prototype stages (when `PROJECT_AUDIT/MASTER_AUDIT_REPORT.md` at `453cc4c` recorded unauthenticated routes and a localhost-only topology), the repository at `e60cbe3` (+ uncommitted Module 17) has undergone **Phases 0 through 5** of security, transport, and UX hardening:
- **Zero-shell, capability-based execution:** No `/api/execute` or arbitrary shell endpoint exists anywhere in Gateway or Agent.
- **Authenticated Control Plane:** Operator sessions use `scrypt`-hashed credentials, `HttpOnly; SameSite=Strict` cookies, CSRF origin validation, and password step-up re-entry (`requireStepUpAuth`) for high-risk or policy-critical actions.
- **Outbound Authenticated WebSocket Tunnel:** The Local Sentinel Agent initiates an outbound `ws://` / `wss://` (enforced in production) connection to `/ws/agent` using bidirectional HMAC-SHA256 authentication with timestamp skew (`±60s`) and nonce replay protection, eliminating the cloud-to-localhost reachability gap.
- **Policy Engine & Execution Broker:** Every capability is evaluated deterministically (`ALLOW`, `REQUIRE_APPROVAL`, `DENY`) across `LOW`, `MEDIUM`, `HIGH`, and `CRITICAL` risk tiers, with `standard`, `strict`, and `emergency` policy modes. Mutating capabilities (`workspace.git.*` writes, `workspace.snapshot.*` writes) require an in-memory Broker approval and a **15s–30s HMAC-signed single-use execution grant** (`GrantVerifier`) verified independently by the Local Sentinel Agent.
- **AI != Authority:** The Gateway-side AI Center (OpenAI-compatible HTTPS & Gemini REST API) receives a 48 KB sanitized, untrusted-data-delimited workspace context and can only queue `PENDING_APPROVAL` Broker proposals—never execute actions directly.

**Current Implementation Coverage:**
- **Implemented & Verified:** Modules 0–8, 11, 14–16, 21–22, 24–27 (core foundations), plus **15 registered Web OS applications** and **236 passing automated tests across 7 suites** (`npm test` exit code `0`, `0` failures).
- **Implemented (Uncommitted in Working Tree):** Module 17 (`Snapshots / Recovery`) across Agent, Gateway, Client, and tests.
- **Missing / Deferred:** Module 9 (GitHub), Module 10 (Notes), Module 12 (Deep Workspace Context beyond 48 KB/5-file slice), Module 13 (Autonomous AI Agents), Local Ollama provider, and Modules 18–20 & 23 (Rakshak / Trinetra / Kavach / Sarathi / Chakravyuha cybersecurity subsystem).

---

## 2. Product Identity

- **Product Name:** KS Sentinel 2.0 (`ks-sentinel-2.0`, v2.0.0)
- **Category:** Policy-Controlled Remote Workspace & Machine Control Plane / Web Virtual Operating System
- **Core Metaphor:**
  - **Dashboard** = *"What is happening?"* (high-level situational awareness: machine status, active workspace/project, policy posture, AI readiness, recent activity).
  - **OS Windows** = *"What do I want to work with?"* (focused, multi-window applications registered in `appRegistry.js` with drag, resize, minimize, maximize, snap, tile, and cascade).
- **Core Principles (Locked Baseline in `KS_Sentinel_2.0_Master_Plan.md` & `docs/SECURITY_BOUNDARY.md`):**
  1. **Local-first:** Host data and execution remain on the user's machine under explicit `ALLOWED_WORKSPACE_ROOTS`.
  2. **Least privilege & explicit authorization:** Directory roots and capabilities are explicitly scoped; sensitive files (`.env*`, private keys, `.git`, credentials) are blocked at the Agent.
  3. **Capability-based access over arbitrary execution:** Strictly typed capability IDs (e.g., `workspace.git.status`, `system.processes.list`) instead of shell strings.
  4. **AI is not authority:** `AI != Authority`, `AI != Root`, `AI != Owner`. AI outputs are untrusted proposals requiring human Broker approval.
  5. **Independent Agent verification:** Even if the Gateway is compromised, the Agent independently enforces `ALLOWED_WORKSPACE_ROOTS`, `sensitiveFilePolicy`, and single-use HMAC `GrantVerifier` signatures on mutations.

---

## 3. Motivation and Problem Statement

### Why KS Sentinel 2.0 Is Being Built
A developer or power user away from their physical workstation often needs to inspect repository state, review files, run Git operations, check machine health/processes, or ask an AI assistant about a project—without leaving an exposed RDP/VNC port, SSH daemon, or unrestricted web shell open to the internet.

### Problems Solved
1. **Browser Sandbox Isolation:** Web browsers cannot read local filesystems, inspect OS processes/services, or run `git` CLI commands. KS Sentinel bridges this safely via the outbound Local Sentinel Agent.
2. **All-or-Nothing Remote Access Risk:** Traditional remote desktop (RDP/TeamViewer/VNC) or SSH grants full interactive OS control. KS Sentinel exposes only discrete, risk-tiered, auditable capabilities.
3. **Cloud-to-Home NAT Traversal:** Home/workstation machines sit behind NAT/firewalls. The Agent's outbound WebSocket tunnel (`/ws/agent`) connects to a cloud-hosted Gateway (e.g., Render) without inbound port forwarding.
4. **Unsafe AI Tool Execution:** Giving LLMs direct tool-execution authority risks prompt-injection-driven data exfiltration or destructive edits. KS Sentinel's `ContextBuilder` + `ExecutionBroker` + `GrantVerifier` enforces human-in-the-loop approval and step-up authentication.

### Why a Web OS Approach Is Appropriate
- **Multi-context workflows:** Developers simultaneously compare Git diffs, file previews, project health diagnostics, Broker approvals, and AI chat. A windowing shell (`WindowProvider`, `Desktop`, `Dock`, `CommandBar`) supports side-by-side snapping (`Alt+Shift+←/→`), tiling, and cascading without page reloads.
- **Zero-install client:** Accessible from any modern browser behind a single authenticated Gateway URL.

---

## 4. Product Vision and Objectives

1. **Anywhere Control Plane:** Operate personal machines (`Desktop`, `Laptop`, `Home Server`) from a unified browser OS, clearly distinguishing `SERVER ONLINE`, `AGENT CONNECTED`, and `MACHINE ONLINE` vs `OFFLINE`/`REVOKED`.
2. **Flagship Remote Development & Diagnostics:** Full read/write Git mediation, read-only sandboxed file inspection, 6-dimension Project Health diagnostics, 8-section System Center telemetry, and SHA-256 Snapshot/Rollback safety.
3. **Defense-in-Depth Governance:** Deterministic Policy Engine (`standard` / `strict` / `emergency`), Execution Broker approval queue, step-up password verification, and append-only redacted JSONL audit trail (`Activity Center`).
4. **Ecosystem Integration Readiness:** Clean boundaries to integrate external cybersecurity telemetry (**Rakshak**) and external personal assistant workflows without surrendering authority.

---

## 5. Intended Users

- **Primary Operator:** Single authenticated human operator (`role: 'operator'`, configured via `AUTH_USERNAME` / `AUTH_PASSWORD_HASH`) who owns the workstation(s) and manages personal development environments remotely.
- **Explicit Non-Goals (Current Architecture):** Multi-tenant SaaS RBAC, arbitrary team user management, or unauthenticated public sharing.

---

## 6. Product Scope

### In Scope (Current Codebase)
- Authenticated Web OS Shell (Login, Desktop, TopBar, Dock, CommandBar, NotificationCenter, WindowManager).
- Multi-machine Agent enrollment, revocation, status, and routing (`MachineManager`, `AgentCredentialStore`, `GatewayAgentRegistry`).
- Workspace & Project logical management (`WorkspaceStore`, `ProjectStore`).
- Sandboxed read-only File Manager (`FileService`, `fileProvider.js`, `pathPolicy.js`, `sensitiveFilePolicy.js`).
- Controlled Git Center (5 read capabilities + 7 Broker-gated write capabilities).
- Gateway-side AI Center (OpenAI-compatible & Gemini REST, 48 KB `ContextBuilder`, Broker proposal queuing).
- System Center (8 read-only telemetry sections).
- Activity Center (unified 7-domain audit timeline).
- Project Health (6-dimension diagnostics + AI/deterministic warning explanations).
- Snapshots / Recovery (uncommitted Module 17: SHA-256 snapshots, working-tree diff, keep, delete, step-up rollback).

### Out of Scope / Deferred
- Arbitrary remote terminal/shell execution (`POST /api/execute` permanently prohibited).
- Full IDE / VS Code replacement or in-browser arbitrary file editing.
- GitHub API integration (Module 9), Workspace Notes (Module 10), Autonomous AI Agents (Module 13), Local Ollama, and Rakshak/Trinetra/Kavach/Sarathi/Chakravyuha (Modules 18–20, 23).

---

## 7. Application Inventory

All **15 applications** registered in `client/src/registry/appRegistry.js` were inspected. Every application is lazy-loaded via `React.lazy`.

| App ID | Name | Group | Purpose & User Problem Solved | Backend APIs & Capabilities | Auth / Step-Up | Implementation Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `file-manager` | File Manager | `workspace` | Browse authorized workspace/project directories and preview text/code files (<= 2 MB) without host exposure. | `/api/files/list`, `/api/files/stat`, `/api/files/content` → `workspace.file.{list,stat,read}` | Operator session | **VERIFIED** (Genuine; read-only) |
| `workspace-manager` | Workspaces | `workspace` | Create, activate, close, update, and delete logical workspaces bound to host `rootPath` and `agentId`. | `/api/workspaces*` | Operator + CSRF | **VERIFIED** (Genuine) |
| `project-manager` | Projects | `workspace` | Manage development projects scoped to the active workspace and switch active project context. | `/api/projects*` | Operator + CSRF | **VERIFIED** (Genuine) |
| `project-health` | Project Health | `workspace` | Inspect 6 project health dimensions (Git, Dependencies, Build, Tests, Environment, Security) + explain warnings. | `/api/projects/:id/health`, `/api/projects/:id/health/explain` → `project.health.read` | Operator + CSRF | **VERIFIED** (Genuine; Module 16) |
| `snapshot-manager` | Snapshots | `workspace` | Capture SHA-256 recovery snapshots, diff against live tree, mark kept, delete, or roll back. | `/api/snapshots*` → `workspace.snapshot.{list,diff,create,keep,delete,rollback}` | Operator + Broker (+ Step-Up on rollback/strict) | **IMPLEMENTED (UNCOMMITTED)** (Module 17) |
| `dashboard` | Dashboard | `workspace` | High-level operational command center ("What is happening?") aggregating machine, workspace, project, policy, and recent events. | `/api/workspaces/active`, `/api/projects/active`, `/api/agent/status`, `/api/policy/rules`, `/api/activity`, `telemetryStore` | Operator session | **VERIFIED** (Genuine) |
| `broker-policy` | Policy & Broker | `control` | View Policy Engine rules, switch mode (`standard`/`strict`/`emergency`), and approve/reject pending Execution Broker requests. | `/api/policy/rules`, `/api/policy/mode`, `/api/broker/requests*` | Operator + CSRF + Step-Up (mode switch, HIGH/strict approvals) | **VERIFIED** (Genuine) |
| `machine-manager` | Machines | `control` | View connected/enrolled machines, switch active telemetry target, enroll new agents (one-time secret), and revoke credentials. | `/api/machines*` | Operator + CSRF + Step-Up (enroll & revoke) | **VERIFIED** (Genuine) |
| `git-center` | Git Center | `control` | Flagship Git UI: view status, diffs, commits, branches, remotes; request stage, unstage, commit, branch create, checkout, pull, push. | `/api/git/*` → `workspace.git.*` (5 reads, 7 Broker-gated writes) | Operator + Broker (+ Step-Up on pull/push/strict) | **VERIFIED** (Genuine) |
| `ai-center` | AI Center | `control` | Chat with Gateway AI (OpenAI/Gemini) using bounded workspace context; review and approve AI-proposed Broker actions. | `/api/ai/status`, `/api/ai/conversations*`, `/api/ai/chat`, `/api/broker/requests/*` | Operator + CSRF (+ Broker/Step-Up for proposals) | **VERIFIED** (Genuine; Ollama deferred) |
| `system-center` | System Center | `control` | 8-tab host telemetry inspector: Overview, CPU, Memory, Storage, Network, Processes, Applications, Services. | `/api/system/*` → `system.{overview,cpu,memory,storage,network}.read`, `system.{processes,applications,services}.list` | Operator session | **VERIFIED** (Genuine; Module 14) |
| `activity-center` | Activity Center | `control` | Unified chronological timeline across 7 domains (`system`, `git`, `workspace`, `ai`, `security`, `machine`, `agent`) with filtering & search. | `/api/activity` | Operator session | **VERIFIED** (Genuine; Module 15) |
| `sentinel-home` | Sentinel Home | `system` | Welcome, architecture diagram, and module/phase readiness summary. | None (static) | Operator session | **VERIFIED** (Static info app) |
| `system-overview` | System Overview | `system` | Compact live host telemetry card (`telemetryStore`, `dockHidden: true`). | `/api/machine/info` (`telemetryStore`) | Operator session | **VERIFIED** (Genuine) |
| `demo-app` | Demo Application | `system` | Module 1 window interactivity proof (counter + accent theme switcher, `dockHidden: true`). | None (local React state) | Operator session | **VERIFIED** (Intentional Module 1 proof) |

**Assessment of Placeholders:** None of the 12 primary `workspace`/`control` applications are placeholders; all are backed by real Gateway routes, services, and Agent capabilities. `demo-app` and `sentinel-home` are intentional shell/reference apps.

---

## 8. Complete Feature Inventory

1. **Web OS Desktop Shell & Window Manager** — `Desktop`, `TopBar`, `Dock`, `CommandBar` (`Ctrl+K`), `WindowManager`, `Window`, `WindowErrorBoundary`, `NotificationCenter`, `EventBus`, `telemetryStore`.
2. **Operator Authentication & Step-Up** — `AuthService`, `LoginScreen`, `StepUpModal`, `authRoutes.js`, `authMiddleware.js`.
3. **Agent Transport & Multi-Machine Lifecycle** — `AgentWsClient`, `agentWsServer.js`, `GatewayClient`, `CapabilityServer`, `GatewayAgentRegistry`, `AgentCredentialStore`, `machineRoutes.js`.
4. **Policy Engine & Execution Broker** — `PolicyEngine`, `PolicyStore`, `ExecutionBroker`, `GrantVerifier`, `policyRoutes.js`, `brokerRoutes.js`.
5. **Workspace & Project Management** — `WorkspaceStore`, `ProjectStore`, `jsonFileStore.js`.
6. **Sandboxed Read-Only File Manager** — `FileService`, `fileProvider.js`, `pathPolicy.js`, `sensitiveFilePolicy.js`.
7. **Controlled Git Integration** — `GitService`, `gitRoutes.js`, `gitProvider.js`.
8. **Gateway AI Center & Context Builder** — `AiService`, `aiRoutes.js`, `ContextBuilder`.
9. **System Center Telemetry** — `SystemService`, `systemRoutes.js`, `systemProvider.js`, `machineInfo.js`.
10. **Activity Center & Audit Logging** — `ActivityService`, `activityRoutes.js`, `AuditLogger`.
11. **Project Health Diagnostics** — `ProjectHealthService`, `projectHealthRoutes.js`, `projectHealthProvider.js`.
12. **Snapshots & Recovery (Uncommitted Module 17)** — `SnapshotService`, `snapshotRoutes.js`, `snapshotProvider.js`, `SnapshotManager.jsx`.

---

## 9. Detailed Feature Specifications

### 9.1 Web OS Shell & Window Manager
- **Purpose & Responsibility:** Multi-window browser desktop environment decoupling UI layout from business logic.
- **User Interaction:** Launch apps from Dock, Desktop grid, or `Ctrl+K` `CommandBar` (`open <app>`, `close <app>`, `tile`, `cascade`, `apps`, `help`). Drag titlebars, resize edges, double-click titlebar to maximize, `Alt+Shift+←/→/↑` to snap/maximize.
- **Internal Operation:** `windowStore.jsx` reducer manages `windows[]`, `activeWindowId`, `nextZIndex`, clamping bounds via `windowBounds.js`. `WindowErrorBoundary` isolates app crashes per window. `telemetryStore.js` deduplicates `/api/machine/info` polling (5s) and pauses when `document.hidden` is true.
- **Security & Limitations:** `CommandBar` maps strictly to registered `appRegistry` IDs and window layouts—zero shell/OS commands. Layout state is in-memory (resets on page reload).
- **Verification:** `tests/client/p5ShellWindow.test.mjs`, `errorBoundary.test.mjs`, `p5CodeSplit.test.mjs` — **VERIFIED**.

### 9.2 Operator Authentication & Step-Up
- **Purpose:** Gate all `/api/*` endpoints (except `/api/health`, `/api/auth/login`, `/api/auth/status`, and HMAC-authenticated `/api/agent/*`).
- **Internal Operation:** `AuthService` (`server/src/security/authService.js`) hashes passwords with `crypto.scryptSync` (16-byte random salt, `N=16384, r=8, p=1, keylen=64`) and compares with `crypto.timingSafeEqual`. Issues 256-bit random tokens (`base64url`), storing only SHA-256 digests in an in-memory `Map` (`AUTH_SESSION_TTL_MS` 8h default, `AUTH_IDLE_TIMEOUT_MS` 30m default). Cookie: `ks_sentinel_session; Path=/; HttpOnly; SameSite=Strict`.
- **Step-Up (`requireStepUpAuth`):** Re-verifies `stepUpPassword` via `authService.authenticate()` before policy mode changes, machine enrollment/revocation, or HIGH-risk/strict Broker approvals.
- **Limitations:** Single-operator model (`AUTH_USERNAME`); sessions are in-memory (lost on Gateway restart).
- **Verification:** `tests/server/auth.test.js` — **VERIFIED**.

### 9.3 Agent Transport & Multi-Machine Lifecycle
- **Purpose:** Maintain persistent, authenticated communication with one or more Local Sentinel Agents behind NAT.
- **Internal Operation:**
  - **WebSocket Tunnel (`/ws/agent`):** `AgentWsClient` connects outbound (`wss://` enforced in production). Upgrade request is signed with HMAC-SHA256 (`X-Agent-Id`, `X-Agent-Timestamp`, `X-Agent-Nonce`, `X-Agent-Signature`) verified by `AgentAuthService.verifyAgentRequest()`.
  - **Multiplexing & Liveness:** `agentWsServer.js` tracks `pendingRequests` (UUID v4 `requestId`, max 64 concurrent, 256 KB outbound frame cap, 3 MB inbound max payload, 10s–30s timeout) and 15s ping/pong liveness.
  - **Loopback HTTP Fallback:** `CapabilityServer` on `127.0.0.1` is disabled in production (`ALLOW_AGENT_HTTP_ENDPOINTS=false` in `render.yaml`) and validated by `ssrfGuard.js` when enabled in dev.
  - **Multi-Machine Enrollment & Revocation:** `AgentCredentialStore` supports static `AGENT_CREDENTIALS` and dynamic enrollment (`POST /api/machines/enroll` with step-up), sealing enrolled secrets at rest in `server/data/agents.json` with AES-256-GCM (`scryptSync` key from `AGENT_MASTER_KEY`). `POST /api/machines/:agentId/revoke` immediately closes WebSocket sessions (`1008`) and blocks future handshakes (`403 AGENT_REVOKED`).
- **Verification:** `tests/server/agentWs.test.js`, `agentAuth.test.js`, `multiMachine.test.js`, `agent/tests/agentWsClient.test.js` — **VERIFIED**.

### 9.4 Policy Engine & Execution Broker
- **Purpose:** Deterministic risk evaluation and human-gated approval for all capabilities.
- **Internal Operation:**
  - `PolicyEngine` (`server/src/policy/policyEngine.js`) catalogs **32 capabilities** across `LOW`, `MEDIUM`, `HIGH`, and `CRITICAL` tiers.
  - Evaluates `source` (`human` | `ai`), `mode` (`standard` | `strict` | `emergency`), and `rakshakPosture` (`UNKNOWN` | `HEALTHY` | `WARNING` | `ELEVATED` | `LOCKDOWN`).
  - `ExecutionBroker` (`server/src/broker/executionBroker.js`) queues `REQUIRE_APPROVAL` requests in memory (`PENDING_APPROVAL`, 5-minute TTL, max 200 entries). On human approval (`POST /api/broker/requests/:id/approve`), it re-evaluates live policy, verifies `stepUpVerified` if required, mints a **15-second (max 30s) HMAC-SHA256 signed single-use grant** bound to `grantId`, `agentId`, `capability`, `paramsHash` (canonical SHA-256), `actor`, and `exp`, and dispatches to `agentRegistry.executeCapability`.
  - **Agent GrantVerifier:** `agent/src/security/grantVerifier.js` independently verifies the grant signature, `agentId`, `capability`, `paramsHash`, expiration, and single-use `grantId` replay cache before any mutating capability runs.
- **Verification:** `tests/server/policyEngine.test.js`, `executionBroker.test.js`, `agent/tests/grantVerifier.test.js` — **VERIFIED**.

### 9.5 Workspace & Project Management
- **Purpose:** Logical grouping of authorized host `rootPath` directories and associated `agentId`.
- **Internal Operation:** `WorkspaceStore` and `ProjectStore` persist to `server/data/workspaces.json` and `server/data/projects.json` using `jsonFileStore.js` (atomic temp-file + rename writes, `.corrupt.<ts>.bak` recovery on malformed JSON). `FileService.resolveAuthorizedRoot()` enforces that a project's `rootPath` never escapes its parent workspace's `rootPath`.
- **Limitations:** `server/data/workspaces.json` and `server/data/projects.json` are tracked in Git and contain historical test artifacts from `2026-09-20`/`2026-09-25`.
- **Verification:** `tests/server/workspace.test.js`, `project.test.js` — **VERIFIED**.

### 9.6 Sandboxed Read-Only File Manager
- **Purpose:** Safe directory listing, stat, and text preview (<= 2 MB) within authorized workspace/project roots.
- **Internal Operation:** Gateway `FileService` has zero `fs` imports. Agent `fileProvider.js` + `pathPolicy.js` + `sensitiveFilePolicy.js` enforce: `ALLOWED_WORKSPACE_ROOTS` containment, `fs.realpathSync` symlink escape rejection, UNC/ADS/Windows reserved name (`CON`, `PRN`, `NUL`, etc.) blocking, encoded traversal rejection, binary null-byte detection, and blocking of `.env*` (except `.env.example`/`.sample`/`.template`), `.git`, `.ssh`, `.pem`, `.key`, `credentials.json`, etc.
- **Verification:** `tests/server/files.test.js`, `pathSecurity.test.js`, `agent/tests/fileProvider.test.js` — **VERIFIED**.

### 9.7 Controlled Git Integration
- **Purpose:** Real Git CLI inspection and Broker-gated mutations without shell injection.
- **Internal Operation:** `gitService.js` dispatches 5 read capabilities (`status`, `diff`, `log`, `branches`, `remotes`) directly after `PolicyEngine` check, and routes 7 write capabilities (`stage`, `unstage`, `commit`, `branch.create`, `checkout`, `pull`, `push`) through `ExecutionBroker`. Agent `gitProvider.js` executes `git` via `execFile(..., { shell: false })` with scrubbed `SECRET_ENV_KEYS`, `GIT_TERMINAL_PROMPT=0`, 512 KB diff cap, credential scrubbing on remote URLs, and rejection of `-` flag injection, force-push, and arbitrary refspecs.
- **Verification:** `tests/server/gitService.test.js`, `agent/tests/gitProvider.test.js` — **VERIFIED**.

### 9.8 Gateway AI Center & Context Builder
- **Purpose:** Workspace-aware AI assistant with strict `AI != Authority` isolation.
- **Internal Operation:** `AiService` supports `openai` (OpenAI-compatible HTTPS) and `gemini` (Google Gemini REST `generateContent`). `ContextBuilder` assembles up to **48 KB** total (`MAX_SINGLE_FILE_BYTES = 12 KB`, max 5 files, plus optional Git status/diff/log and machine telemetry), checking `PolicyEngine` with `source: 'ai'` for each slice and wrapping data in `<<<UNTRUSTED_WORKSPACE_DATA>>>` delimiters. Extracted JSON proposals (`max 5`) are queued strictly as `PENDING_APPROVAL` Broker items. Conversations persist in `server/data/ai-conversations.json` (max 50 conversations, 40 messages each).
- **Limitations:** Local Ollama is explicitly deferred (`ollamaDeferred: true`).
- **Verification:** `tests/server/aiCenter.test.js` — **VERIFIED**.

### 9.9 System Center Telemetry
- **Purpose:** 8-tab live host monitoring (`Overview`, `CPU`, `Memory`, `Storage`, `Network`, `Processes`, `Applications`, `Services`).
- **Internal Operation:** `SystemService` checks `PolicyEngine` and dispatches `system.*` capabilities to `systemProvider.js` on the Agent. Uses native `os` APIs for CPU/memory/network and fixed `execFile(..., { shell: false })` PowerShell/system queries (with `SECRET_ENV_KEYS` scrubbed and pagination `limit <= 500`, no CLI args or env vars exposed) for storage, processes, installed apps, and services.
- **Verification:** `tests/server/systemRoutes.test.js`, `agent/tests/systemProvider.test.js`, `tests/client/systemCenter.test.mjs` — **VERIFIED**.

### 9.10 Activity Center & Audit Logging
- **Purpose:** Unified 7-domain chronological timeline (`system`, `git`, `workspace`, `ai`, `security`, `machine`, `agent`).
- **Internal Operation:** `AuditLogger` appends redacted JSONL entries to `server/data/audit.log` (stripping `password`, `token`, `secret`, `aiApiKey`, `sig`, `content`, etc.). `ActivityService` reads up to the last 2 MB / 1000 entries, classifies category and severity (`info`, `success`, `warn`, `danger`), and supports paginated filtering and search.
- **Verification:** `tests/server/activity.test.js`, `auditAndStore.test.js`, `tests/client/activityCenter.test.mjs` — **VERIFIED**.

### 9.11 Project Health Diagnostics
- **Purpose:** Automated 6-dimension project health check (`Git`, `Dependencies`, `Build`, `Tests`, `Environment`, `Security`) + AI/deterministic warning explanations.
- **Internal Operation:** Agent `projectHealthProvider.js` inspects `package.json`, lockfiles, `node_modules`, build artifacts, bounded test file discovery (depth <= 4, <= 400 entries), `.gitignore` `.env` coverage, and static secret hygiene (never reading `.env` values and executing zero scripts). Gateway `ProjectHealthService` merges `policyMode`, `rakshakPosture`, and recent denied `ActivityService` events. `POST /api/projects/:id/health/explain` uses `AiService` when configured/allowed or falls back to `DETERMINISTIC_GUIDANCE`.
- **Verification:** `tests/server/projectHealth.test.js`, `agent/tests/projectHealth.test.js`, `tests/client/projectHealth.test.mjs` — **VERIFIED**.

### 9.12 Snapshots & Recovery (Module 17 — Uncommitted)
- **Purpose:** Pre-action recovery snapshots, live working-tree checksum diffs, and step-up rollback.
- **Internal Operation:** Agent `snapshotProvider.js` stores bounded non-sensitive snapshots (`<= 500` files, `<= 2 MB/file`, `<= 25 MB/snapshot`, max `25` retained) in an isolated host directory (`agent/data/snapshots` or `AGENT_SNAPSHOT_DIR`) outside the project tree, recording SHA-256 checksums in `manifest.json`. `workspace.snapshot.list` and `workspace.snapshot.diff` are read-only (`LOW`); `create`, `keep`, `delete` are `MEDIUM` Broker-gated; `rollback` is `HIGH` (mandatory step-up) and verifies every stored file's SHA-256 against `manifest.json` before restoring.
- **Verification:** Present in uncommitted working tree (`snapshotProvider.test.js`, `snapshots.test.js`, `snapshotManager.test.mjs`) and passing in `npm test` — **IMPLEMENTED (UNCOMMITTED)**.

---

## 10. System Architecture

```text
┌─────────────────────────────────────────────────────────────────────────┐
│ Web OS Client (React 18.3.1 + Vite 6.0.1 + React Router 7.18.8)         │
│  LoginScreen → Desktop (TopBar, Dock, CommandBar, WindowManager)        │
│  15 Lazy-Loaded Apps + EventBus + telemetryStore + apiClient            │
└──────────────────────────────────┬──────────────────────────────────────┘
                                   │ HTTPS / Same-Origin Cookie (HttpOnly, SameSite=Strict)
                                   │ + CSRF Origin/Referer Check + Rate Limiters
                                   ▼
┌─────────────────────────────────────────────────────────────────────────┐
│ Secure Server Gateway (Node.js + Express 4.21.2 + Helmet 8 + Zod 4)     │
│  AuthService → PolicyEngine → ExecutionBroker → AgentRegistry           │
│  Stores: WorkspaceStore, ProjectStore, AgentCredentialStore,            │
│          PolicyStore, AiService, AuditLogger (JSON / JSONL)             │
└──────────────────────────────────┬──────────────────────────────────────┘
                                   │ Outbound WSS (/ws/agent)
                                   │ Bidirectional HMAC-SHA256 + Nonce Replay Guard
                                   │ + Signed Single-Use Execution Grants (<= 30s)
                                   ▼
┌─────────────────────────────────────────────────────────────────────────┐
│ Local Sentinel Agent (Node.js Host Process)                             │
│  AgentWsClient + GrantVerifier + CapabilityRegistry (32 capabilities)   │
│  Providers: fileProvider, gitProvider, systemProvider,                  │
│             projectHealthProvider, snapshotProvider, machineInfo        │
│  Guards: pathPolicy (ALLOWED_WORKSPACE_ROOTS), sensitiveFilePolicy      │
└─────────────────────────────────────────────────────────────────────────┘
```

### Execution Lifecycle
- **Read-Only Operation (e.g., `GET /api/git/status`):**
  1. Browser sends `GET` with `ks_sentinel_session` cookie.
  2. `requireOperatorAuth` verifies session token digest & idle/TTL expiry.
  3. `GitService` resolves authorized `rootPath` and `agentId` via `FileService.resolveAuthorizedRoot()`.
  4. `PolicyEngine.assertCapabilityAllowed()` verifies `LOW` risk, non-mutation, and mode/posture (`LOCKDOWN` denies).
  5. `GatewayAgentRegistry.executeCapability()` dispatches `capability.request` over `/ws/agent` to the target `agentId`.
  6. Agent `AgentWsClient` verifies capability is registered, runs `gitProvider.js` (`execFile`, `shell: false`, `ALLOWED_WORKSPACE_ROOTS`), and returns JSON over WebSocket.
  7. Gateway records `capability.execute` in `AuditLogger` and returns `200 OK`.

- **Mutating Operation (e.g., `POST /api/git/push` or `POST /api/snapshots/rollback`):**
  1. Operator (or AI proposal) submits request → `ExecutionBroker.createRequest()` evaluates `PolicyEngine` (`REQUIRE_APPROVAL`), queues `PENDING_APPROVAL` in memory, and returns `202 Accepted`.
  2. Operator opens `Policy & Broker` (or inline modal) and approves; `HIGH`-risk (or `strict` mode) triggers `requireStepUpAuth` password re-entry.
  3. `ExecutionBroker.approveRequest()` re-evaluates live `PolicyEngine`, mints a 15s HMAC-SHA256 signed single-use `grant` bound to `paramsHash`, and dispatches over `/ws/agent`.
  4. Agent `GrantVerifier.verifyGrant()` validates signature, `agentId`, `capability`, `paramsHash`, `exp`, and single-use `grantId` before executing the provider.
  5. Gateway records `broker.request.approved` and `broker.execute.success`/`failed` in `AuditLogger`.

---

## 11. Gateway and Agent Architecture

- **Gateway (`server/src/`):** Strictly **zero** host filesystem (`fs`) access to user workspaces and **zero** `child_process` imports in `fileService.js`, `gitService.js`, `systemService.js`, `projectHealthService.js`, `snapshotService.js`, and `contextBuilder.js`. Persistence is confined to `server/data/` (`workspaces.json`, `projects.json`, `agents.json`, `policy.json`, `ai-conversations.json`, `audit.log`).
- **Agent (`agent/src/`):** Outbound-first architecture. Connects via `AgentWsClient` (`/ws/agent`) and `GatewayClient` (`/api/agent/register`, `/api/agent/heartbeat`, `/api/agent/disconnect` every 5s; Gateway marks stale after 15s). Loopback HTTP `CapabilityServer` is strictly gated by `ALLOW_AGENT_HTTP_ENDPOINTS` (`false` in production) and `ssrfGuard.js`.

---

## 12. Security and Authorization Model

| Control Area | Implemented Mechanism & Code Evidence |
| :--- | :--- |
| **Operator Auth** | `scrypt` password hashing (`N=16384, r=8, p=1`), `timingSafeEqual`, 256-bit opaque token stored as SHA-256 digest, `HttpOnly; SameSite=Strict` cookie (`authService.js`). |
| **Step-Up Auth** | Fresh password re-entry (`requireStepUpAuth` in `authMiddleware.js`) on policy mode changes, machine enroll/revoke, and HIGH-risk/strict Broker approvals. |
| **CSRF & CORS** | `requireCsrfSafeOrigin` validates `Origin`/`Referer` on mutating requests; `cors()` uses strict allowlist + same-origin check (`app.js`). |
| **Headers & Rate Limits** | `helmet` with strict CSP (`scriptSrc: ["'self'"]`, `frameAncestors: ["'none'"]`), `100kb` JSON limit, `apiLimiter` (300/min), `loginLimiter` (15/15m), `fileLimiter` (120/min), `aiLimiter` (20/min). |
| **Agent Auth & Replay** | Bidirectional HMAC-SHA256 (`X-Agent-Id`, `X-Agent-Timestamp`, `X-Agent-Nonce`, `X-Agent-Signature`) with `±60s` skew and `seenNonces` replay map (`agentAuth.js`, `hmacAuth.js`). |
| **Enrollment & Revocation** | AES-256-GCM sealed secrets in `agents.json` (`agentCredentialStore.js`); immediate WS termination (`1008`) and `403 AGENT_REVOKED` on revocation. |
| **Transport Security** | `wss://` mandatory in production on both `agentWsServer.js` (`426 WSS_REQUIRED`) and `agentWsClient.js` (`rejectUnauthorized: true`). |
| **SSRF Prevention** | `ssrfGuard.js` blocks private/link-local/metadata IPs (`169.254.x.x`, `10.x`, `172.16-31.x`, `192.168.x`, `fc00::/7`, `fe80::/10`), disables HTTP redirects (`redirect: 'error'`), and restricts Agent HTTP endpoints to loopback in non-prod. |
| **Path & Secret Guards** | Agent `pathPolicy.js` enforces `ALLOWED_WORKSPACE_ROOTS` + `realpathSync`; `sensitiveFilePolicy.js` blocks `.env*`, `.git`, `.ssh`, `.pem`/`.key`, `credentials.json`, etc. |
| **Risk & Human Approval** | `PolicyEngine` (4 risk tiers, 3 modes) + `ExecutionBroker` (in-memory `PENDING_APPROVAL`) + Agent `GrantVerifier` (15–30s single-use HMAC grant). |
| **AI Isolation** | `ContextBuilder` checks `source: 'ai'` per slice, caps at 48 KB, wraps in `<<<UNTRUSTED_WORKSPACE_DATA>>>`, and `AiService` only queues `PENDING_APPROVAL` proposals. |
| **Audit Logging** | Append-only JSONL (`auditLog.js`) with `REDACTED_KEYS` stripping all secrets, passwords, tokens, and file contents. |

---

## 13. AI Center

- **Supported Providers:** `openai` (OpenAI-compatible HTTPS `/v1/chat/completions`) and `gemini` (Google Gemini REST `:generateContent`), validated via `ssrfGuard.validateExternalServiceUrl()`.
- **Context Construction:** `ContextBuilder` (`server/src/ai/contextBuilder.js`) accepts up to 5 file paths (`12 KB` max each), `includeGitStatus`, `includeGitDiff`, `includeGitLog` (last 10), and `includeMachineInfo`, capped at **48 KB total** (`MAX_CONTEXT_BYTES`).
- **AI != Authority:** `SYSTEM_PROMPT` instructs the model that it has zero execution authority and workspace data is untrusted. Any JSON `proposals` emitted by the model (max 5, validated by `aiProposalItemSchema`) are routed to `ExecutionBroker.createAiProposal()`, which creates `PENDING_APPROVAL` items—never executing automatically. Under `emergency` mode or `LOCKDOWN` posture, AI queries are denied (`403`).
- **Deferred:** Local Ollama (`ollamaDeferred: true`), autonomous multi-step AI agents (Module 13), and deep/indexed workspace context (Module 12).

---

## 14. System Management

- **System Center (Module 14):** 8 read-only tabs (`Overview`, `CPU`, `Memory`, `Storage`, `Network`, `Processes`, `Applications`, `Services`) powered by `/api/system/*` and Agent `systemProvider.js`.
- **Activity Center (Module 15):** Persisted unified timeline across 7 domains (`system`, `git`, `workspace`, `ai`, `security`, `machine`, `agent`) via `/api/activity`.
- **Note on Mutations:** Process termination, service start/stop, and application launching (`OPEN_VSCODE`, `OPEN_EXPLORER` from Master Plan) are **not implemented**—System Center is strictly read-only.

---

## 15. Workspace and Project Management

- **Workspaces (`WorkspaceStore`):** CRUD + `open`/`activate`/`close`, binding `rootPath` and optional `agentId` for multi-machine routing.
- **Projects (`ProjectStore`):** CRUD + `open`/`activate`/`close` scoped to a parent workspace, with cascade delete and `isGatewayPathWithinRoot()` containment check.
- **Project Health (Module 16):** 6-dimension automated read-only inspection (`git`, `dependencies`, `build`, `tests`, `environment`, `security`) + `explain` endpoint.

---

## 16. Git and Development Tools

- **Git Center (Module 8 / P4-4):** Real host Git CLI via `execFile` (`shell: false`).
  - **Direct Reads (`LOW`):** `status`, `diff` (512 KB cap), `log` (paginated), `branches`, `remotes` (credentials scrubbed).
  - **Broker-Gated Writes (`MEDIUM`):** `stage`, `unstage`, `commit`, `branch.create`, `checkout`.
  - **Step-Up Writes (`HIGH`):** `pull` (fast-forward only), `push` (non-force only).
- **Missing Dev Tools:** GitHub API integration (Module 9) and Workspace Notes (Module 10) are not started.

---

## 17. Snapshot and Recovery

- **Status:** **IMPLEMENTED (UNCOMMITTED)** in working tree (Module 17).
- **Workflow:** `workspace.snapshot.create` (`MEDIUM`, Broker grant) → captures up to 500 non-sensitive files (`<= 2 MB/file`, `<= 25 MB` total) to isolated `agent/data/snapshots` with SHA-256 `manifest.json` → `workspace.snapshot.diff` (`LOW`) compares manifest checksums against live working tree → `workspace.snapshot.keep` / `delete` (`MEDIUM`) or `workspace.snapshot.rollback` (`HIGH`, mandatory step-up password + pre-restore SHA-256 integrity verification).

---

## 18. API and Integration Boundaries

### What KS Sentinel Should Own
- Operator authentication, step-up verification, Policy Engine, Execution Broker, and signed single-use Grant minting.
- Outbound Agent WebSocket tunnel (`/ws/agent`), multi-machine registry, and host-enforced path/sensitive-file sandboxing.
- Workspace, Project, File, Git, System, Activity, Health, and Snapshot capabilities.

### What Should Be Delegated to Rakshak
- Host-level cybersecurity observation (**Trinetra**), active threat containment (**Kavach**: process isolation, network blocking, quarantine), security root-cause intelligence (**Sarathi**), and autonomous threat response (**Chakravyuha**).
- KS Sentinel's `PolicyEngine` already includes a clean `postureProvider` hook (`UNKNOWN | HEALTHY | WARNING | ELEVATED | LOCKDOWN`) so Rakshak can escalate Gateway posture without coupling Rakshak internals into Sentinel.

### What Should Be Exposed to Personal AI Assistant (and What Never Should)
- **Safe to Expose (Authenticated):** Read-only status/telemetry (`/api/machine/info`, `/api/system/*`, `/api/projects/:id/health`, `/api/activity`, `/api/git/status`), sanitized context queries, and `ExecutionBroker.createAiProposal()` (which **only** queues `PENDING_APPROVAL` requests).
- **Never Expose for Direct Execution:** Any mutating capability without human Broker approval (+ step-up on `HIGH`), raw credentials/secrets, `POST /api/policy/mode`, `POST /api/machines/enroll|revoke`, or arbitrary shell execution.

---

## 19. Actual Implementation Evidence

### Automated Test & Build Verification (Executed 2026-12-22)
- **`npm run build:server` (`node --check server/src/index.js`):** Exit code `0` (Pass).
- **`npm run build:client` (`vite build`):** Exit code `0` (`92 modules transformed`, built in `9.35s` to `client/dist/`).
- **`npm test` (`node --test tests/server/*.test.js agent/tests/*.test.js tests/client/*.test.mjs`):**
  - **50 top-level test entries / 236 subtests across 7 suites:** **236 passed, 0 failed, 0 skipped, 0 cancelled** (`duration_ms: 34118.23`).
- **Git State (`git -c safe.directory=... status`):**
  - Branch `main`, HEAD `e60cbe3` (9 commits ahead of `origin/main`).
  - Uncommitted modifications (Module 17): `agent/src/agent.js`, `agent/src/capabilities.js`, `agent/src/config.js`, `agent/src/security/grantVerifier.js`, `agent/src/transport/agentWsClient.js`, `agent/src/transport/capabilityServer.js`, `client/src/events/eventBus.js`, `client/src/notifications/notificationUtils.js`, `client/src/registry/appRegistry.js`, `server/data/projects.json`, `server/data/workspaces.json`, `server/src/activity/activityService.js`, `server/src/app.js`, `server/src/policy/policyEngine.js`, `server/src/security/validators.js`, `tests/client/p5ShellWindow.test.mjs`.
  - Untracked (Module 17): `agent/src/project/snapshotProvider.js`, `agent/tests/snapshotProvider.test.js`, `client/src/apps/snapshots/`, `server/src/snapshots/`, `tests/client/snapshotManager.test.mjs`, `tests/server/snapshots.test.js`.

### Module Status Matrix
| Module | Name | Status |
| :--- | :--- | :--- |
| 0–8 | Foundation, Web OS Shell, Dashboard, Agent, Machine Info, Workspace, Projects, File Manager (7A), Git | **VERIFIED** |
| 9–10 | GitHub Integration, Notes | **NOT STARTED** |
| 11 | AI Center (OpenAI & Gemini) | **VERIFIED** (Ollama **DEFERRED**) |
| 12 | Deep Workspace Context | **PARTIAL** (48 KB / 5-file `ContextBuilder` **VERIFIED**; full indexing **DEFERRED**) |
| 13 | Autonomous AI Agents | **NOT STARTED** |
| 14–16 | System Center, Activity Center, Project Health | **VERIFIED** |
| 17 | Snapshots / Recovery | **IMPLEMENTED** (Uncommitted in working tree; tests passing) |
| 18–20, 23 | Rakshak / Trinetra, Kavach, Sarathi, Chakravyuha | **DEFERRED** (Policy `postureProvider` hook ready) |
| 21–22 | Trust / Authority / Policy, Execution Broker | **VERIFIED** |
| 24–27 | Emergency Access Mode, Multi-Machine, Auth/Sessions, Security Hardening | **VERIFIED** (2FA/refresh tokens **DEFERRED**) |

---

## 20. Known Defects and Limitations

1. **Uncommitted Module 17 & Dirty Data Files:** Module 17 is uncommitted in the working tree, and `server/data/workspaces.json` / `projects.json` contain 5 leftover test records from `2026-09-20`/`2026-09-25`.
2. **In-Memory Sessions & Broker Queue:** Operator sessions (`AuthService`) and pending Broker approvals (`ExecutionBroker`) live in memory and are lost on Gateway restart.
3. **Single-Operator Model:** No multi-user accounts, RBAC roles beyond `operator`, 2FA/TOTP, or refresh tokens yet.
4. **File Manager Read-Only:** Write operations (`rename`, `move`, `copy`, `upload`, `edit`, `delete` from Module 7B) are not yet implemented.
5. **Host Launcher Capabilities Missing:** `OPEN_VSCODE` and `OPEN_EXPLORER` referenced in `KS_Sentinel_2.0_Master_Plan.md` are not implemented in `CapabilityRegistry`.
6. **External Dependencies:** `client/index.html` references Google Fonts CDN (`Inter`, `JetBrains Mono`); AI Center requires external HTTPS connectivity unless Local Ollama is implemented.

---

## 21. Development Roadmap

1. **Immediate (Stabilize Current Baseline):** Commit Module 17 (`Snapshots / Recovery`), clean historical test entries from `server/data/workspaces.json` and `projects.json`, and run CI verification.
2. **Near-Term Essential Improvements:**
   - File Manager controlled write operations (Module 7B, Broker-gated + automatic pre-edit Snapshot).
   - Persistent session/Broker store or graceful restart handling.
   - Unified Search across workspaces, files, Git, and activity.
3. **New Capabilities:**
   - Module 9 (GitHub API integration: PRs, issues, Actions CI status).
   - Module 10 (Workspace Notes linked to projects/commits).
   - Local Ollama provider option in `AiService` (explicitly opt-in, SSRF-guarded).
   - 2FA / TOTP and session revocation UI (Module 26 completion).
4. **Delegated to Companion Projects:**
   - Modules 18–20 & 23 (Trinetra, Kavach, Sarathi, Chakravyuha) → **Rakshak** subsystem, integrated via signed `postureProvider` telemetry.

---

## 22. Acceptance Criteria

A release of KS Sentinel 2.0 is acceptable when:
1. All automated suites (`npm test`), `npm run build:server`, and `npm run build:client` pass with zero failures.
2. Zero unauthenticated endpoints expose workspace, file, Git, system, AI, or machine state.
3. Every mutating host capability requires an Execution Broker approval and passes Agent `GrantVerifier` single-use HMAC validation.
4. AI-sourced requests can never receive `ALLOW` on mutations or bypass `PENDING_APPROVAL`.
5. Production mode enforces `wss://`, `ALLOW_AGENT_HTTP_ENDPOINTS=false`, strict CORS, and `AGENT_MASTER_KEY` for dynamic enrollment.

---

## 23. Future Capabilities

- **Module 7B:** Broker-gated file edit/upload/rename/delete paired with automatic pre-mutation Snapshot creation.
- **Module 9 & 10:** GitHub PR/CI inspection and workspace-linked Notes.
- **Module 12 & 13:** Expanded workspace indexing and read-only specialized AI Agent profiles (Project Analyst, Git Assistant).
- **Rakshak Bridge:** Authenticated telemetry ingestion feeding `PolicyEngine.postureProvider`.

---

## 24. Unresolved Decisions

1. **GitHub Integration Ownership:** Should Module 9 (GitHub) live inside KS Sentinel Gateway (via OAuth/PAT) or be federated through a shared developer token vault?
2. **Persistence Backend:** Will `server/data/*.json` remain the target for single-operator deployments, or should Gateway migrate to SQLite for sessions, audit logs, and Broker history?
3. **Rakshak Wire Protocol:** Exact HMAC/webhook schema for Rakshak → KS Sentinel `postureProvider` updates (`HEALTHY` / `WARNING` / `ELEVATED` / `LOCKDOWN`).
4. **Local Ollama Trust Boundary:** Whether local Ollama runs on the Gateway host or via a dedicated Agent capability (`ai.local.chat`) when the Gateway is cloud-hosted.
