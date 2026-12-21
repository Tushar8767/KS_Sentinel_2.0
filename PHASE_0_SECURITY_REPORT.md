# KS Sentinel 2.0 — Phase 0: Security Foundation Report

**Date:** 2026-12-20  
**Scope:** Phase 0 Security Hardening (`Client -> Express Gateway -> Local Sentinel Agent`)  
**Status:** Implemented and Verified (Pending Operator Review & Approval before Phase 1)

---

## 1. Executive Summary

Phase 0 strengthened the security foundation of **KS Sentinel 2.0** across all seven target areas while preserving the existing 3-tier architecture (`Client -> Express Gateway -> Local Sentinel Agent`), REST contracts, and upcoming Phase 1 WebSocket compatibility:

- **Operator Authentication & CSRF Protection (`SEC-AUTH-01`):** Replaced open API access with opaque server-side sessions (`HttpOnly`, `SameSite=Strict` cookies), scrypt/timing-safe password verification, origin checks, and React session/401 handling.
- **Gateway <-> Agent Authentication & Anti-Hijack (`SEC-AUTH-02`):** Added HMAC-SHA256 request signing, nonce replay protection, payload `agentId` verification, HTTP `413` body-size guards (>1 MB), and `409 AGENT_SLOT_OCCUPIED` anti-hijack protection on agent registration.
- **Workspace Path Security & Symlink Hardening (`SEC-PATH-01`, `SEC-PATH-02`):** Enforced `ALLOWED_WORKSPACE_ROOTS` independently on the Agent host (fail-closed when empty), added canonical `realpathSync`/`lstatSync` containment checks, blocked directory traversal, external symlinks/junctions, drive roots, UNC paths, NTFS ADS, and reserved device names, and enforced project containment within its parent workspace root.
- **Sensitive File Protection (`SEC-FILE-01`):** Enforced a default-deny sensitive file policy on the Agent across `listDirectory`, `statPath`, and `readFileContent` (blocking `.env` / `.env.*` / `*.env`, `.git`, `.ssh`, `.aws`, `.kube`, `.docker`, `.npmrc`, `.pypirc`, `.netrc`, private keys, credentials, and OS hives) while allowing safe templates such as `.env.example`, `.env.sample`, `.env.template` and ordinary project files.
- **SSRF Protection (`SEC-SSRF-01`):** Restricted registered Agent callback endpoints to clean loopback URLs (`127.0.0.1`, `::1`, `localhost`) on ports `1024..65535` (excluding the Gateway port), blocked redirects (`redirect: 'error'`), and added request timeouts (`AbortSignal.timeout(10000)` -> `504`/`502`).
- **Express API Hardening (`SEC-API-01/02/03`):** Configured Helmet Content Security Policy (allowing `'self'` plus `fonts.googleapis.com` and `fonts.gstatic.com`), strict CORS allowlist/same-origin handling, `100kb` strict JSON parsing, tiered `express-rate-limit` protection, `zod` schema validation across API routes, and sanitized error responses (`400 INVALID_JSON`, `413 PAYLOAD_TOO_LARGE`, safe `500` errors).
- **Dependency Security (`SEC-DEP-01`):** Eliminated all **Critical** and **High** vulnerabilities from the baseline audit (which had 8 vulnerabilities: 2 critical, 3 high, 3 moderate) down to **0 Critical, 0 High, 2 Moderate** (`qs@6.15.5` under `express@4.22.2`), with documented justification for deferring the Express 4 -> 5 major upgrade.

---

## 2. Initial Findings & Security Improvements

| Issue ID | Component | Initial Vulnerability / Gap | Implemented Improvement |
|---|---|---|---|
| **SEC-AUTH-01** | Gateway & Client | Operator UI and Gateway APIs (`/api/workspaces`, `/api/projects`, `/api/files`, `/api/machine`, `/api/agent`) were accessible without authentication. | Added opaque server-side sessions (`server/src/security/authService.js`), `requireOperatorAuth` & `requireCsrfSafeOrigin` middleware (`authMiddleware.js`), `/api/auth/*` routes (`authRoutes.js`), password hashing CLI/helper (`hashPassword.js`), and React Login/Session/401 UI (`AuthContext.jsx`, `LoginScreen.jsx`, `apiClient.js`). |
| **SEC-AUTH-02** | Gateway & Agent | Agent registration, heartbeats, disconnect calls, and Gateway-to-Agent capability dispatches lacked cryptographic authentication, allowing spoofing or slot hijacking. | Added shared HMAC-SHA256 request authentication with nonce/timestamp checks (`server/src/security/agentAuth.js`, `agent/src/security/hmacAuth.js`), `req.rawBody` verification on `/api/agent/register`, `/heartbeat`, `/disconnect`, `409 AGENT_SLOT_OCCUPIED` anti-hijack in `agentRegistry.js`, `payload.agentId` verification, and >1 MB abort guard in `capabilityServer.js`. |
| **SEC-PATH-01** / **SEC-PATH-02** | Agent & Gateway | Agent lacked independent `ALLOWED_WORKSPACE_ROOTS` enforcement; traversal, external symlinks, Windows UNC/ADS/reserved names, drive roots, and out-of-workspace project roots needed host-level blocking. | Added `agent/src/filesystem/pathPolicy.js` (fail-closed `ALLOWED_WORKSPACE_ROOTS`, drive-root/UNC/ADS/reserved-name checks) and hardened `fileProvider.js` (`lstatSync` + `realpathSync`, omitting external symlinks in directory listings). Added Gateway pre-checks in `server/src/security/pathValidation.js`, `workspaceStore.js`, `projectStore.js`, and `fileService.js`. |
| **SEC-FILE-01** | Agent Filesystem | File listing, stat, and content preview APIs needed strict host-side blocking for `.env` secrets, private keys, VCS metadata, and credential files. | Added `agent/src/filesystem/sensitiveFilePolicy.js` enforced in `fileProvider.js` across `listDirectory`, `statPath`, and `readFileContent`. Blocks `.env`, `.env.*`, `*.env`, `.git`, `.ssh`, `.aws`, `.kube`, `.docker`, `.npmrc`, `.pypirc`, `.netrc`, key/keystore extensions, credential files, and OS hives, while permitting `.env.example`, `.env.sample`, `.env.template`, and safe dotfiles. |
| **SEC-SSRF-01** | Gateway Registry | User/agent-supplied callback URLs in Agent registration could expose the Gateway to SSRF against internal network services or redirect chains. | Added `server/src/security/ssrfGuard.js` (`validateAgentEndpoint`: loopback-only `127.0.0.1`/`::1`/`localhost`, `http:`/`https:`, port `1024..65535` excluding Gateway `PORT`, no credentials/path/query/hash, configurable `ALLOW_AGENT_HTTP_ENDPOINTS=false`). Applied at both register and dispatch in `agentRegistry.js` with `redirect: 'error'`, `AbortSignal.timeout(10000)` (`504`/`502`), and clamped status `400..599`. |
| **SEC-API-01 / 02 / 03** | Express Gateway | Gateway lacked Helmet CSP tuning, strict CORS origin enforcement, tiered rate limits, comprehensive `zod` input validation, `100kb` JSON body limits, and error sanitization. | Hardened `server/src/app.js` with Helmet CSP (`'self'`, `fonts.googleapis.com`, `fonts.gstatic.com`), strict CORS allowlist/same-origin policy, `100kb` JSON parser limit, tiered `express-rate-limit` middleware, `zod` v4 schemas (`server/src/security/validators.js`) across routes, and clean `400 INVALID_JSON` / `413 PAYLOAD_TOO_LARGE` / sanitized `500` handlers. |
| **SEC-DEP-01** | Workspace Dependencies | Baseline `npm audit` reported 8 vulnerabilities (2 critical, 3 high, 3 moderate). | Ran `npm audit fix` and upgraded `client` `react-router-dom` to `^7.18.8`. Eliminated all Critical and High advisories; 2 Moderate `qs` advisories remain documented below. |

---

## 3. Approved Design Decisions

1. **Opaque Server-Side Operator Sessions (`SEC-AUTH-01`):** Chose server-side opaque session tokens in `HttpOnly`, `SameSite=Strict` cookies instead of client-readable JWTs or signed stateless cookies, enabling immediate server-side session revocation on logout, simpler secret rotation, and defense against XSS token exfiltration.
2. **Defense-in-Depth Dual Enforcement (`SEC-AUTH-02`, `SEC-PATH-01/02`, `SEC-FILE-01`):** Both the Express Gateway and the Local Sentinel Agent enforce boundaries independently. Even if Gateway checks were bypassed or misconfigured, the Agent independently validates HMAC signatures, `ALLOWED_WORKSPACE_ROOTS`, canonical paths, symlinks, and sensitive file policies.
3. **Fail-Closed Path & Environment Policies:** `ALLOWED_WORKSPACE_ROOTS` on the Agent fails closed when unset or empty rather than granting unrestricted drive access. Gateway SSRF validation restricts HTTP callbacks exclusively to loopback addresses and supports `ALLOW_AGENT_HTTP_ENDPOINTS=false` ahead of Phase 1.
4. **Strict Zod Schemas & Non-Polluting Test Isolation (`createApp`):** Added `createApp(options)` in `server/src/app.js` so all automated server tests use temporary OS directories (`os.tmpdir()`) rather than touching tracked `server/data/workspaces.json` or `server/data/projects.json`.
5. **Conservative Dependency Remediation:** Applied non-breaking patch updates via `npm audit fix` and explicitly upgraded `react-router-dom` to `^7.18.8` rather than running `npm audit fix --force`, avoiding an unapproved Express 4 -> Express 5 breaking rewrite during Phase 0.

---

## 4. Modified & Newly Created Files

### Created Files
- **Gateway Security:**
  - `server/src/security/authService.js`
  - `server/src/security/authMiddleware.js`
  - `server/src/security/authRoutes.js`
  - `server/src/security/hashPassword.js`
  - `server/src/security/agentAuth.js`
  - `server/src/security/pathValidation.js`
  - `server/src/security/ssrfGuard.js`
  - `server/src/security/validators.js`
- **Agent Security & Policies:**
  - `agent/src/security/hmacAuth.js`
  - `agent/src/filesystem/pathPolicy.js`
  - `agent/src/filesystem/sensitiveFilePolicy.js`
- **Client Auth UI:**
  - `client/src/auth/apiClient.js`
  - `client/src/auth/AuthContext.jsx`
  - `client/src/auth/LoginScreen.jsx`
  - `client/src/auth/auth.css`
- **Automated Tests:**
  - `tests/server/testHelpers.js`
  - `tests/server/auth.test.js`
  - `tests/server/agentAuth.test.js`
  - `tests/server/pathSecurity.test.js`
  - `tests/server/ssrf.test.js`
  - `tests/server/apiSecurity.test.js`
  - `agent/tests/capabilityServer.test.js`
- **Report:**
  - `PHASE_0_SECURITY_REPORT.md`

### Modified Files
- **Gateway:** `server/src/app.js`, `server/src/agentRegistry.js`, `server/src/workspaceStore.js`, `server/src/projectStore.js`, `server/src/fileService.js`, `server/package.json`, `server/.env.example`
- **Agent:** `agent/src/config.js`, `agent/src/agent.js`, `agent/src/transport/gatewayClient.js`, `agent/src/transport/capabilityServer.js`, `agent/src/filesystem/fileProvider.js`, `agent/.env.example`
- **Client:** `client/src/App.jsx`, `client/src/shell/TopBar.jsx`, `client/src/apps/dashboard/Dashboard.jsx`, `client/src/apps/SystemOverview.jsx`, `client/src/apps/workspace/WorkspaceManager.jsx`, `client/src/apps/projects/ProjectManager.jsx`, `client/src/apps/files/FileManager.jsx`, `client/package.json`
- **Root & Tests:** `.env.example`, `package-lock.json`, `tests/server/agent.test.js`, `tests/server/machineInfo.test.js`, `tests/server/workspace.test.js`, `tests/server/project.test.js`, `tests/server/files.test.js`, `agent/tests/agent.test.js`, `agent/tests/fileProvider.test.js`

---

## 5. Dependencies Added or Changed

### Added (`server/package.json`)
- **`express-rate-limit` (`^8.7.6`):** Tiered request rate limiting across operator authentication and API endpoints.
- **`zod` (`^4.6.7`):** Declarative schema validation for auth, agent, workspace, project, and file API payloads/parameters.

### Upgraded / Patched
- **`react-router-dom` (`client/package.json`):** Upgraded to **`^7.18.8`** (resolved `react-router-dom@7.18.8`), eliminating the `react-router` High and `react-router-dom` Moderate advisories.
- **Patched via `npm audit fix` (`package-lock.json`):** Resolved patched versions verified in the dependency tree include `vite@6.4.6` (with `@vitejs/plugin-react@4.7.0`), `body-parser@1.20.9` (resolving `qs@6.16.3`), `proxy-addr@2.0.8`, `express@4.22.2`, and `helmet@8.3.0`.

---

## 6. Verification & Test Results

All final checks were executed after the last dependency and code changes:

### Automated Test Suite (`npm test`)
- **Command:** `node --test tests/server/*.test.js agent/tests/*.test.js`
- **Result:** Exit code `0` — **126 / 126 tests passed** across 19 top-level test entries (`0 failed`, `0 skipped`, `0 cancelled`, `0 todo`, `4478.82 ms`).
- **Coverage Summary:** Operator auth & session expiry (`auth.test.js`), Agent HMAC auth, nonces & `413` body guard (`agentAuth.test.js`, `capabilityServer.test.js`), workspace/project/path traversal/symlink escapes (`pathSecurity.test.js`, `fileProvider.test.js`), sensitive file blocking (`fileProvider.test.js`, `files.test.js`), Gateway SSRF & redirect blocking (`ssrf.test.js`), Express CSP/CORS/Zod/rate-limit/error hygiene (`apiSecurity.test.js`), and regression coverage for agent lifecycle, machine info, workspaces, projects, and files.
- **Persistence Isolation:** Verified `server/data/workspaces.json` (`updatedAt: "2026-12-20T11:36:35.987Z"`) and `server/data/projects.json` (`updatedAt: "2026-12-20T11:36:36.019Z"`) remained unchanged after the full test run.

### Build Checks
- **`npm run build:server` (`node --check server/src/index.js`):** Exit code `0`.
- **`npm run build:client` (`vite build` with `vite v6.4.6`):** Exit code `0` (`64 modules transformed`, `dist/index.html` `0.73 kB`, `dist/assets/index-EB42B9iE.css` `41.61 kB`, `dist/assets/index-d0vhflau.js` `261.77 kB`, built in `1.43s`).

### Live Application Browser Check (`http://localhost:5173/`)
- Verified Login screen render -> authenticated login (`POST /api/auth/login` -> `200`) -> Desktop & Workspace Manager (`GET /api/workspaces/active`, `/api/projects/active`, `/api/workspaces` -> `200`) -> external Google Fonts (`fonts.googleapis.com`, `fonts.gstatic.com` -> `200`) -> Sign Out (`POST /api/auth/logout` -> `200`).
- Zero browser console errors and zero Content Security Policy violations observed.

### Dependency Audit (`npm audit`)
- **Result:** **0 Critical, 0 High, 2 Moderate** (`total: 2` advisories reported on `qs` / `express`, exit code `1` due to remaining moderate advisories).

---

## 7. Remaining Risks & Documented Exceptions

1. **Documented Moderate Dependency Exception (`qs@6.15.5` under `express@4.22.2`):**
   - `npm audit` flags `qs` `2.2.5 - 6.16.0` (`GHSA-4mjr-xmp4-gh2g` — attacker-controlled `isBuffer`; `GHSA-6pq8-jhm2-2vcw` — `qs.stringify(..., { arrayFormat: 'comma' })` TypeError DoS) because `express@4.22.2` pins `qs ~6.15.1` (`node_modules/express/node_modules/qs` cannot advance to `6.16.x` without switching Express major versions; note that `body-parser@1.20.9` already resolves `qs@6.16.3`).
   - **Justification & Mitigation:** Express 4 uses `qs.parse` for query parsing rather than `qs.stringify(..., { arrayFormat: 'comma' })`; furthermore, JSON body sizes (`100kb`), schema validation (`zod`), authentication (`requireOperatorAuth`), and rate limiting (`express-rate-limit`) bound untrusted input. Upgrading Express 4 -> 5 carries breaking router/middleware changes and is intentionally deferred out of Phase 0.
2. **Default Plaintext Loopback Transport (`http://127.0.0.1`) in Local Mode:**
   - Gateway-to-Agent HTTP callbacks remain permitted strictly on loopback interfaces unless `ALLOW_AGENT_HTTP_ENDPOINTS=false` is set; remote Agent connectivity without TLS is disallowed by `ssrfGuard.js` until Phase 1 introduces the encrypted reverse tunnel.
3. **In-Memory Nonce Cache & Session Store:**
   - Current operator sessions and HMAC nonces live in single-process Gateway/Agent memory; Gateway restarts invalidate active sessions and reset rate-limit/nonce counters (acceptable for single-instance Phase 0 local deployment).
4. **Windows Symlink Creation Privileges in Automated Tests:**
   - Non-privileged Windows environments without Developer Mode restrict `fs.symlinkSync(..., 'dir')` vs `'junction'`; path tests exercise NTFS junctions / realpath containment cleanly on Windows, while Linux symlink testing depends on CI/host permissions.

---

## 8. Phase 1 Prerequisites

Before beginning **Phase 1 (Reverse WebSocket Transport & Cloud-to-Local Tunnel)**:
1. **Review and Explicit Approval:** Operator review and sign-off on Phase 0 changes and this report.
2. **WebSocket Handshake Authentication Reuse:** Reuse the `AgentAuthService` / `AgentHmacAuth` identity and HMAC primitives during Agent-initiated `wss://` WebSocket upgrades rather than introducing unauthenticated socket channels.
3. **Disable Legacy HTTP Callback Path in Cloud Mode:** Set `ALLOW_AGENT_HTTP_ENDPOINTS=false` once capability dispatch migrates from Gateway HTTP POST callbacks (`127.0.0.1`) to the authenticated Agent-initiated WebSocket channel.
4. **Preserve Host-Side Enforcement:** Maintain Agent-owned `ALLOWED_WORKSPACE_ROOTS`, `pathPolicy.js`, `fileProvider.js` symlink checks, and `sensitiveFilePolicy.js` identically behind WebSocket capability messages.
5. **Provision Secrets Safely:** Ensure unique production `AUTH_USERNAME`, `AUTH_PASSWORD_HASH` (scrypt), and per-agent `AGENT_SHARED_SECRET` values are configured outside source control (`.env` / host secret manager).


---

## Independent Technical Validation

**Validation Date:** 2026-12-20  
**Scope:** Empirical code inspection and live runtime verification across all six target areas (zero source code edits performed during validation).  
**Summary Verdict:** Core Phase 0 security controls work cleanly at runtime (`126/126` tests passing, live `server/src/index.js` + `LocalSentinelAgent` E2E verified, zero Critical/High npm advisories). Three minor-to-moderate fixes and operational hardening items were surfaced for operator approval before or alongside Phase 1: overblocking of project folders named `security`/`system` in `sensitiveFilePolicy.js`, HTTP `200` status on heartbeat `agentId` mismatch, and `trust proxy` / raw `x-forwarded-proto` handling for reverse-proxy deployments.

### Area Classification Summary

| Area | Classification | Key Takeaway |
|---|---|---|
| **1. Agent Lifecycle & Recovery** | `PASS WITH LIMITATIONS` (1 minor sub-item `NEEDS FIX`) | Startup, 409 anti-hijack, disconnect/reconnect, timeout, and Gateway restart recovery pass live; heartbeat `agentId` mismatch returns HTTP `200`. |
| **2. Filesystem Security** | `PASS WITH LIMITATIONS` (1 functional sub-item `NEEDS FIX`) | Junction escapes, broken links, traversal, UNC, ADS, and reserved device names block cleanly (`403`/`400`); `BLOCKED_SEGMENTS` overblocks workspace folders named `security`/`system`. |
| **3. Agent HMAC Authentication** | `PASS WITH LIMITATIONS` | Bidirectional HMAC-SHA256, skew/nonce replay, raw-body binding, identity checks, and operator route isolation all pass; query strings excluded and shared secret limits per-agent isolation. |
| **4. Dependency Security (`qs`)** | `PASS` | `qs@6.15.5` under `express@4.22.2` holds two `qs.stringify` DoS advisories; neither path is reachable via Express query parsing (`qs.parse` only). |
| **5. Production Security Configuration** | `PASS WITH LIMITATIONS` (1 proxy sub-item `NEEDS FIX`) | Fail-closed auth, cookie flags, prod CORS, rate limiters, and error sanitization work; `trust proxy` is `false` while `x-forwarded-proto` is read directly from headers. |
| **6. Server Runtime & Regression Verification** | `PASS` | Full `npm test` (`126/126`), `npm run build:client`, and real `server/src/index.js` + `LocalSentinelAgent` HTTP E2E flows verified cleanly. |

---

### 1. Agent Lifecycle and Recovery — `PASS WITH LIMITATIONS`

**Source Locations Inspected:**
- `server/src/agentRegistry.js` (`registerAgent`, `processHeartbeat`, `disconnectAgent`, `getStatus`, `getMachineInfo`, `HEARTBEAT_TIMEOUT_MS`)
- `server/src/app.js` (`/api/agent/register`, `/api/agent/heartbeat`, `/api/agent/disconnect`)
- `agent/src/agent.js`, `agent/src/transport/gatewayClient.js`, `agent/src/lifecycle.js`

**Observed Runtime Evidence:**
- **Agent startup & registration — `PASS`:** `LocalSentinelAgent.start()` bound `CapabilityServer` on `127.0.0.1:<ephemeral>`, transitioned `STARTING -> READY -> CONNECTING -> CONNECTED`, and populated `agentRegistry.getStatus().connected === true`.
- **Duplicate registration rejection — `PASS`:** Registering a competing `agent-hijack-02` while `agent-primary-01` was fresh and `CONNECTED` returned HTTP **`409`** (`code: "AGENT_SLOT_OCCUPIED"`, `agentRegistry.js:34-42`).
- **Legitimate reconnection after disconnect — `PASS`:** `POST /api/agent/disconnect` marked Gateway `state: "OFFLINE"` (`connected: false`); starting a new agent instance re-registered cleanly (`200`, `CONNECTED`).
- **Gateway restart recovery — `PASS`:** Killing the Gateway server (`CONNECTED -> READY` after missed heartbeat) and starting a fresh `GatewayAgentRegistry` on the same port caused the subsequent heartbeat to receive **`404`** (`app.js:216-218`), triggering `GatewayClient.register()` (`gatewayClient.js:150-154`) and restoring `connected: true` automatically.
- **409 anti-hijack lockout analysis — `PASS WITH LIMITATIONS`:**
  - Re-registering with the **same** `agentId` (`agent-primary-01`) without prior `/disconnect` succeeded immediately (`200`) because `agentRegistry.js:34` checks `this.activeAgent.agentId !== incomingId`. A genuine single-ID agent restart does **not** lock itself out.
  - Switching to a **different** `agentId` after an ungraceful crash is blocked with `409` only until `HEARTBEAT_TIMEOUT_MS` (`15000 ms`) elapses, after which `isStale === true` permits replacement (verified live).
  - *Limitation:* Because `AGENT_SECRET` is a shared symmetric secret (`agentAuth.js:49`), an attacker who compromises `AGENT_SECRET` and reuses the active `agentId` is not stopped by the `409` check alone.
- **Stale registration cleanup & heartbeat timeout — `PASS WITH LIMITATIONS`:** After exceeding `15000 ms` (`HEARTBEAT_TIMEOUT_MS`), `getStatus()` returned `state: "OFFLINE", connected: false`, `getMachineInfo()` returned `available: false, state: "OFFLINE"`, and `executeCapability()` rejected with `409 AGENT_UNAVAILABLE`. However, `GatewayAgentRegistry` performs stale detection lazily on read without a background reaper timer (retaining the last offline `activeAgent` metadata in memory until replaced), and `GatewayClient` outbound `fetch()` calls (`gatewayClient.js:70, 138, 180`) do not set `AbortSignal.timeout(...)`.
- **Heartbeat ID mismatch response — `NEEDS FIX` (Minor):**
  - *Evidence:* Sending a signed heartbeat from `agent-other-99` while `agent-primary-01` was connected returned **HTTP `200`** with `{"status":"mismatch","message":"Agent ID mismatch"}` (`server/src/app.js:212-219`, because only `result.status === 'unregistered'` maps to `404`), and `GatewayClient.sendHeartbeat()` (`gatewayClient.js:144-149`) treats any `response.ok` (`2xx`) as `CONNECTED`.
  - *Proposed Fix:* Map `result.status === 'mismatch'` to HTTP `409` (`AGENT_ID_MISMATCH`) in `server/src/app.js` and require `response.ok && data.status === 'acknowledged'` in `GatewayClient.sendHeartbeat()`. *Impact:* Minimal; prevents a mismatched agent from mistakenly treating its heartbeat as acknowledged while leaving valid matching heartbeats unchanged.

---

### 2. Filesystem Security — `PASS WITH LIMITATIONS`

**Source Locations Inspected:**
- `agent/src/filesystem/pathPolicy.js`
- `agent/src/filesystem/fileProvider.js`
- `agent/src/filesystem/sensitiveFilePolicy.js`
- `server/src/security/pathValidation.js`

**Observed Code & Runtime Evidence:**
- **Symlink & junction escape blocking — `PASS`:** Using a live Windows NTFS directory junction pointing outside `ALLOWED_WORKSPACE_ROOTS` (`escape_junction -> outside_secret_dir`), `listDirectory` omitted `escape_junction`, and both `readFileContent('escape_junction')` and `readFileContent('escape_junction\\outside.txt')` failed with HTTP **`403`** via `resolveSafePath` ancestor `lstatSync`/`realpathSync` checks (`fileProvider.js:158-191`) and re-canonicalization (`fileProvider.js:352-370`).
- **Windows path normalization, ADS, reserved device names, UNC — `PASS`:** Live probes verified blocking for `CON` (`403`), `CON.txt` (`403`), `normal.js:ads` (`403`), and `\\?\C:\Windows` (`400`, UNC check). `.env.` returned `403 SENSITIVE_FILE_BLOCKED`, and `.env ` returned `404 ENOENT` (no content leaked). Drive-relative `C:normal.js` resolved inside the workspace sandbox root on C: (`path.resolve(root, 'C:normal.js') -> <root>\normal.js`) and is blocked across drives at `fileProvider.js:121`.
- **Enforcement point & TOCTOU — `PASS WITH LIMITATIONS`:** Host restrictions execute independently in `fileProvider.js` immediately prior to filesystem operations (`Gateway` has zero `fs` access and validates root strings cleanly with `path`-only helpers in `pathValidation.js`). However, `readFileContent` (`fileProvider.js:352-391`) uses path-based `realpathSync` -> `statSync(realTarget)` -> `readFileSync(realTarget)` rather than opening a descriptor once (`fs.openSync` with `O_NOFOLLOW` where supported + `fs.fstatSync(fd)` + bounded read up to `effectiveLimit + 1` bytes), leaving a narrow local race window if another local process modifies or swaps `realTarget` between `statSync` and `readFileSync`.
- **Sensitive file policy coverage (`BLOCKED_SEGMENTS` overblocking & `.envrc`) — `NEEDS FIX` (Functional / Policy):**
  - *Evidence:* In `agent/src/filesystem/sensitiveFilePolicy.js:34-37`, `BLOCKED_SEGMENTS` includes generic segment names `'shadow'`, `'sam'`, `'system'`, and `'security'`, evaluated across every path component (`segments.some(...)` at line 90). Live probes confirmed `listDirectory('src/security')`, `readFileContent('src/security/authService.js')`, and `readFileContent('src/system/health.js')` all fail with **`403 SENSITIVE_FILE_BLOCKED`**, which blocks browsing KS Sentinel's own `server/src/security` source directory inside File Manager. Separately, `.envrc` (direnv secrets) was **allowed** (`READ OK`) because line 64 checks only `.env`, `.env.*`, and `*.env`.
  - *Proposed Fix:* Remove generic directory names (`security`, `system`, `sam`, `shadow`) from `BLOCKED_SEGMENTS` in `agent/src/filesystem/sensitiveFilePolicy.js` (Windows SAM/SYSTEM/SECURITY hives and `/etc/shadow` reside in OS directories already outside `ALLOWED_WORKSPACE_ROOTS`) and add `.envrc` to `BLOCKED_SEGMENTS`. *Impact:* Restores File Manager access to legitimate `src/security` and `src/system` code folders while blocking `.envrc`.

---

### 3. Agent HMAC Authentication — `PASS WITH LIMITATIONS`

**Source Locations Inspected:**
- `server/src/security/agentAuth.js`
- `agent/src/security/hmacAuth.js`
- `agent/src/transport/gatewayClient.js`
- `agent/src/transport/capabilityServer.js`
- `server/src/agentRegistry.js` (`executeCapability`), `server/src/app.js`

**Observed Code & Runtime Evidence:**
- **Bidirectional signing & verification — `PASS`:** Both `Agent -> Gateway` (`/register`, `/heartbeat`, `/disconnect`) and `Gateway -> Agent` (`/api/capability/execute`) build canonical strings `${timestamp}.${nonce}.${METHOD}.${requestPath}.${sha256(rawBody)}` and verify 64-hex SHA-256 HMAC signatures with `crypto.timingSafeEqual`.
- **Timestamp, nonce replay, body, identity, missing secret — `PASS`:** Verified live: valid signed registration returned `200`; exact nonce replay returned `401 AGENT_NONCE_REPLAY`; cross-path signature reuse (`/register` -> `/heartbeat`) returned `401 AGENT_SIGNATURE_INVALID`; missing/malformed headers return `401`; missing `AGENT_SECRET` fails closed with `503`; `ALLOWED_AGENT_IDS` mismatch and `X-Agent-Id !== body.agentId` return `403`. (`CapabilityServer` additionally enforces a 1 MB buffer ceiling with `413` abort.)
- **Operator route isolation — `PASS`:** Runtime requests carrying valid Agent HMAC headers (`X-Agent-Id`, `X-Agent-Timestamp`, `X-Agent-Nonce`, `X-Agent-Signature`) without an operator session cookie returned **`401 AUTH_REQUIRED`** on all six tested operator endpoints (`GET/POST /api/workspaces`, `GET /api/projects`, `GET /api/files/list`, `GET /api/agent/status`, `GET /api/machine/info`).
- **Limitations (`PASS WITH LIMITATIONS`):**
  1. `requestPath` strips query parameters (`split('?')[0]` at `agentAuth.js:152`); safe for current JSON POST endpoints, but query strings would be unsigned if signed GET routes were introduced.
  2. `AGENT_SECRET` is a single shared secret rather than per-agent asymmetric keys (`server/.env.example` also lists `ALLOWED_AGENT_IDS=sentinel-local-agent-01` whereas `agent/.env.example` lists `AGENT_ID=sentinel_agent_primary` — operator misconfiguration risk).
  3. Nonce deduplication stores nonces in single-process memory (`Map`, pruned every 60s, bounded indirectly by `apiLimiter` 300 req/min).
- **What HMAC protects vs. what TLS (`Phase 1 wss://` / `https://`) must add:**
  - *HMAC provides:* payload integrity, authentication of any holder of `AGENT_SECRET`, method/path binding, and replay resistance (`60s` window + nonces). It does **not** encrypt payloads.
  - *TLS must additionally provide:* confidentiality of workspace telemetry, directory listings, and file previews in transit; protection against passive eavesdropping and active MITM/downgrade outside loopback; forward secrecy; and authenticated Gateway server identity via PKI certificates.

---

### 4. Dependency Security (`qs` Advisories) — `PASS`

**Evidence Collected (`npm audit --json`, `npm ls qs --all`, `node_modules` inspection):**
- **Exact advisories & installed versions:**
  - `GHSA-4mjr-xmp4-gh2g` (*"qs: Denial of Service via Attacker Controlled isBuffer"*, CWE-248/CWE-703, CVSS 5.3, affected range `>=2.2.5 <6.16.0`).
  - `GHSA-6pq8-jhm2-2vcw` (*"qs : qs.stringify with arrayFormat 'comma' throws an uncaught TypeError on array elements carrying a non-callable own toString (DoS)"*, CWE-248/CWE-704, CVSS 5.3, affected range `>=6.7.0 <=6.16.0`).
- **Full dependency paths:**
  - `ks-sentinel-server@2.0.0 -> express@4.22.2 -> qs@6.15.5` (**affected**, pinned by `express@4.22.2` `"qs": "~6.15.1"`).
  - `ks-sentinel-server@2.0.0 -> express@4.22.2 -> body-parser@1.20.9 -> qs@6.16.3` (**unaffected**).
- **Reachability & existing mitigations assessment:**
  - Inspection of `node_modules/express/lib/middleware/query.js:27,42`, `node_modules/qs/lib/utils.js:619-625`, `node_modules/qs/lib/stringify.js:160,182`, and `server/src/app.js` confirms Express query middleware **only calls `qs.parse()`**, never `qs.stringify()`, and `utils.isBuffer` is only called in `qs/lib/stringify.js:160` (not `qs/lib/parse.js`). `express.urlencoded` is not mounted in `app.js`.
  - Clarification: the `100kb` JSON body limit does not apply to URL query strings (which Node HTTP limits via HTTP header limits), and unauthenticated routes such as `/api/health` and `/api/auth/*` still pass through Express query middleware; thus safety against both advisories relies strictly on **non-reachability** (`qs.stringify` is never executed), supplemented by `zod` validation on parsed parameters.
- **Non-breaking remediation options:**
  1. Set `app.set('query parser', 'simple')` in Express to parse query strings with Node's built-in `querystring` instead of `qs.parse` (eliminates runtime execution of `qs`, though `npm audit` continues reporting Express's bundled `qs` dependency).
  2. Add `"overrides": { "qs": "^6.16.3" }` in root `package.json` if a zero-advisory `npm audit` gate is required (reuses `6.16.3` already used by `body-parser@1.20.9`, though overrides `express`'s `~6.15.1` constraint and requires regression testing).
  3. Adopt a future Express `4.x` patch release when upstream relaxes `"qs": "~6.15.1"`.

---

### 5. Production Security Configuration — `PASS WITH LIMITATIONS`

**Source Locations Inspected & Runtime Probed (`NODE_ENV=production`):**
- `server/src/app.js`, `server/src/index.js`, `server/src/security/authService.js`, `server/src/security/authMiddleware.js`, `server/src/security/authRoutes.js`

**Observed Code & Runtime Evidence:**
- **Fail-closed authentication — `PASS`:** Unconfigured `AuthService` and `AgentAuthService` report `isConfigured() === false` and refuse logins/agent calls with `503`.
- **Session cookie flags — `PASS`:** Emits `Path=/; HttpOnly; SameSite=Strict; Max-Age=28800`, adds `; Secure` for remote non-localhost HTTP or `https` requests while preserving local loopback HTTP (`localhost`/`127.0.0.1`), and rotates tokens on login (`authRoutes.js:73-76`).
- **CORS allowlist — `PASS`:** In `NODE_ENV=production` with `CORS_ORIGIN` unset, dev origins (`http://localhost:5173`) are excluded (verified `Access-Control-Allow-Origin: null`); same-origin requests remain allowed.
- **Rate limiting — `PASS WITH LIMITATIONS`:** `apiLimiter` (`300/min`, excluding `/api/health`), `loginLimiter` (`15/15min`), and `fileLimiter` (`120/min`) active with `429` JSON handlers and `RateLimit-*` standard headers; single-process memory store resets on restart.
- **CSP & Production error handling — `PASS WITH LIMITATIONS`:** Helmet sets `script-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`, allowing `fonts.googleapis.com` and `fonts.gstatic.com`. Helmet default `upgrade-insecure-requests` is present (`upgrade-insecure-requests`), which means non-localhost plain-HTTP deployments in production would require disabling that directive or terminating TLS. Global error handler sanitizes `400`, `413`, and `500` responses; route-level `catch` blocks on non-file endpoints (`app.js:200, 221, 259, 324, 337, 372, 436, 449`) forward `err.message` when `err.status` is unset.
- **CSRF checks — `PASS WITH LIMITATIONS`:** Cross-origin `POST` with `Origin: https://evil.example` returned **`403`** (`CSRF_ORIGIN_MISMATCH`). Requests with neither `Origin` nor `Referer` pass `requireCsrfSafeOrigin` (`201` observed) to support CLI callers, relying on `SameSite=Strict` cookies in browsers.
- **Reverse-proxy trust & `x-forwarded-proto` — `NEEDS FIX` (Deployment Hardening):**
  - *Evidence:* `app.get('trust proxy')` evaluates to **`false`** (`server/src/app.js` never configures `trust proxy`), yet `server/src/security/authService.js:225`, `server/src/security/authMiddleware.js:27`, and `server/src/app.js:115` read `req.headers['x-forwarded-proto']` directly. Behind a TLS-terminating proxy (e.g., Render per `render.yaml`), `express-rate-limit` falls back to the single proxy IP for all clients (`req.ip` ignores `X-Forwarded-For`), risking shared rate-limit exhaustion; conversely, if reachable directly without a sanitizing proxy, a client can spoof `X-Forwarded-Proto`.
  - *Proposed Fix:* Support `TRUST_PROXY` env configuration in `server/src/app.js` (e.g., `app.set('trust proxy', 1)` for single-hop cloud proxies) and derive scheme via Express's `req.protocol` / `req.secure` instead of raw `req.headers['x-forwarded-proto']`. *Impact:* Enables accurate per-client rate limiting behind Render/reverse proxies without trusting spoofed headers on direct connections.

---

### 6. Server Runtime and Regression Verification — `PASS`

**Executed Commands & Live Observations (Post-Phase 0 State):**
- **Full automated test suite (`npm test`):** Exited `0` — **126 / 126 tests passed** across 19 top-level suites (`0 failed`, `0 skipped`, `0 cancelled`, `4365.83 ms`).
- **Client production build (`npm run build:client`):** Exited `0` — `vite v6.4.6` transformed `64` modules (`dist/index.html` `0.73 kB`, CSS `41.61 kB`, JS `261.77 kB` in `1.55s`).
- **Live Gateway (`server/src/index.js`) + `LocalSentinelAgent` runtime check (`PORT=5505`, `NODE_ENV=production`):**
  - Gateway booted cleanly (`[KS Sentinel Gateway] Server running on http://localhost:5505 | Module 0: Architecture Foundation Active`).
  - `GET /api/health` -> **`200`** (`{"status":"ok","service":"KS Sentinel Secure Gateway",...}`).
  - Unauthenticated `GET /api/workspaces` -> **`401`**.
  - `POST /api/auth/login` -> **`200`** (`Set-Cookie: ...; Path=/; HttpOnly; SameSite=Strict; Max-Age=28800`).
  - Authenticated `GET /api/workspaces` -> **`200`**.
  - Real `LocalSentinelAgent` registered & heartbeated -> `GET /api/agent/status` returned **`200`** (`connected: true`, `agentId: "sentinel-local-agent-01"`); `GET /api/files/list?workspaceId=ws_default_01` returned **`200`** (`17` items, `.env` omitted).
  - `POST /api/auth/logout` -> **`200`**, followed by `GET /api/workspaces` returning **`401`**.
- **Tracked runtime store integrity:** Confirmed `server/data/workspaces.json` (`updatedAt: "2026-12-20T11:36:35.987Z"`) and `server/data/projects.json` (`updatedAt: "2026-12-20T11:36:36.019Z"`) remained completely unchanged throughout validation.


---

## Phase 0 Final Corrections & Closure

**Completion Date:** 2026-12-20  
**Status:** Implemented, Live-Verified, and Complete (Awaiting Operator Approval before Phase 1)

### 1. Implemented Corrections

1. **Sensitive-File Policy Correction (`agent/src/filesystem/sensitiveFilePolicy.js`)**
   - Removed ordinary source-directory names (`security`, `system`, `sam`, `shadow`) from `BLOCKED_SEGMENTS` so legitimate project directories such as `server/src/security` can be listed, statted, and read.
   - Added `.envrc` to `BLOCKED_SEGMENTS` (case-insensitively enforced via `segment.toLowerCase()` across all nested path segments in `listDirectory`, `statPath`, and `readFileContent`).
   - Preserved existing blocks for `.env`, `.env.*`, `*.env` (allowing `.env.example`, `.env.sample`, `.env.template`), `.git`, `.ssh`, `.aws`, `.kube`, `.docker`, `.npmrc`, `.pypirc`, `.netrc`, private key files/extensions, and credential JSON/YAML patterns.

2. **Reverse-Proxy Trust & Forwarded-Protocol Handling (`server/src/app.js`, `server/src/security/authService.js`, `server/src/security/authMiddleware.js`)**
   - Added `parseTrustProxySetting()` in `server/src/app.js` and configured `app.set('trust proxy', ...)` from `TRUST_PROXY` (`options.trustProxy ?? process.env.TRUST_PROXY`).
   - Supported values: `'false'`/`'0'`/unset -> `false` (safe default for direct HTTP), positive integer hop count (e.g., `'1'` behind Render/Nginx), or comma-separated explicit trusted proxy IPs/CIDRs/presets (`'loopback'`, etc.). Wildcard `'true'` / `'*'` is rejected fail-closed to `false` with a startup warning.
   - Replaced raw `req.headers['x-forwarded-proto']` reads in `authService.js` (`shouldUseSecureCookie`), `authMiddleware.js` (`getAllowedOriginsForRequest`), and `app.js` (CORS same-origin check) with Express-derived `req.secure` / `req.protocol`. `express-rate-limit` now honors trusted `X-Forwarded-For` client IPs only when `TRUST_PROXY` explicitly trusts the proxy.
   - Documented `TRUST_PROXY` and safe defaults in `.env.example` and `server/.env.example`.

3. **Agent Heartbeat Identity Mismatch (`server/src/app.js`, `agent/src/transport/gatewayClient.js`)**
   - Updated `POST /api/agent/heartbeat` in `server/src/app.js` to return **HTTP `409`** (`{ error: 'Heartbeat Rejected', code: 'AGENT_ID_MISMATCH', status: 'mismatch', message }`) when `processHeartbeat()` detects a mismatched `agentId`.
   - Updated `GatewayClient.sendHeartbeat()` in `agent/src/transport/gatewayClient.js` to require `response.ok && data && data.status === 'acknowledged'` before marking the Agent connected (`LifecycleState.CONNECTED`), treating `409` or unacknowledged responses as failures (`connected = false`, `LifecycleState.READY`) while preserving automatic `404` -> `register()` recovery after Gateway restarts.

4. **Example Configuration Consistency (`agent/.env.example`, `server/.env.example`, `.env.example`)**
   - Aligned `AGENT_ID=sentinel-local-agent-01` in `agent/.env.example` with `ALLOWED_AGENT_IDS=sentinel-local-agent-01` in `server/.env.example` and `.env.example`. Actual `.env` files were not modified.

---

### 2. Files Changed in This Correction Pass

- **Application Code:**
  - `agent/src/filesystem/sensitiveFilePolicy.js`
  - `agent/src/transport/gatewayClient.js`
  - `server/src/app.js`
  - `server/src/security/authService.js`
  - `server/src/security/authMiddleware.js`
- **Example Configurations:**
  - `agent/.env.example`
  - `server/.env.example`
  - `.env.example`
- **Automated Tests:**
  - `agent/tests/fileProvider.test.js`
  - `agent/tests/agent.test.js`
  - `tests/server/files.test.js`
  - `tests/server/apiSecurity.test.js`
  - `tests/server/agentAuth.test.js`

---

### 3. Before / After Live Behaviour Comparison

| Workflow / Probe | Before Corrections | After Corrections (Verified Live) |
|---|---|---|
| **File Manager: `/server/src` listing** | Showed `6` files and `0` directories (`security` hidden). | Shows `7` items including the `security` directory alongside server files. |
| **File Manager: `server/src/security`** | `GET /api/files/list?...&subPath=server/src/security` returned **`403`** (`SENSITIVE_FILE_BLOCKED`). | `GET /api/files/list?...&subPath=server/src/security` returned **`200 OK`** listing all 8 files; previewing `authService.js` returned **`200 OK`** with source content rendered in UI. |
| **`.env` & `.envrc` access** | `.env` blocked (`403`); `.envrc` readable (`200`). | Both `.env` and `.envrc` (case-insensitive & nested) rejected with **`403 SENSITIVE_FILE_BLOCKED`** across list, stat, and read. |
| **`X-Forwarded-Proto: https` on HTTP** | Untrusted header forced `; Secure` cookie flag and `https://` same-origin CORS even without a proxy (`trust proxy: false`). | With `TRUST_PROXY=false` (live Gateway `:5000` & tests), forged `X-Forwarded-Proto: https` is ignored (`Set-Cookie` omits `; Secure`; spoofed `https://` Origin gets `403`); with `TRUST_PROXY=1`, trusted HTTPS sets `; Secure` and rate limits isolate by `X-Forwarded-For` client IP; `TRUST_PROXY=true` fails closed to `false`. |
| **Mismatched Agent heartbeat** | Returned **HTTP `200`** `{ status: "mismatch" }`, which `GatewayClient` accepted as healthy. | Returns **HTTP `409`** `AGENT_ID_MISMATCH`; `GatewayClient.sendHeartbeat()` transitions `CONNECTED -> READY` (`connected = false`) on `409` or unacknowledged `200`, while `404` still triggers Gateway-restart re-registration. |

---

### 4. Final Verification Results

- **Complete Automated Test Suite (`npm test`):** Exited `0` — **130 / 130 tests passed** across 20 top-level suites (`0 failed`, `0 skipped`, `0 cancelled`, `4539.22 ms`).
  - Newly added coverage: `security`/`system` directory browsing & `.envrc`/`.ENVRC` blocking (`agent/tests/fileProvider.test.js`, `tests/server/files.test.js`), `TRUST_PROXY` fail-closed/direct/hop/rate-limit/CSRF tests (`tests/server/apiSecurity.test.js`), `409 AGENT_ID_MISMATCH` Gateway & `GatewayClient` state tests (`tests/server/agentAuth.test.js`, `agent/tests/agent.test.js`).
- **Server Syntax Check (`npm run build:server`):** `node --check server/src/index.js` exited `0`.
- **Client Production Build (`npm run build:client`):** `vite v6.4.6` exited `0` (`64` modules transformed, `dist/index.html` `0.73 kB`, `dist/assets/index-EB42B9iE.css` `41.61 kB`, `dist/assets/index-d0vhflau.js` `261.77 kB` in `1.44s`).
- **Live Stack & Browser UI (`http://localhost:5173/` + Gateway `:5000` + `LocalSentinelAgent`):**
  - Gateway logged clean startup on `http://localhost:5000`; `LocalSentinelAgent` logged `Capability server listening on http://127.0.0.1:53208` -> `CONNECTED` -> `Registered with Gateway at http://localhost:5000. Heartbeat active.`
  - Browser session verified login -> `File Manager` -> `/server/src` -> `/server/src/security` -> `authService.js` preview (`200 OK`) and `.env`/`.envrc` blocking (`403 Forbidden`) with `0` browser console errors.
- **Tracked Data Integrity:** `server/data/workspaces.json` (`updatedAt: "2026-12-20T11:36:35.987Z"`) and `server/data/projects.json` (`updatedAt: "2026-12-20T11:36:36.019Z"`) remained unchanged.
- **Dependency Audit (`npm audit`):** Exited `1` due to **2 remaining Moderate advisories** on `qs` (`2.2.5 - 6.16.0`: `GHSA-4mjr-xmp4-gh2g` and `GHSA-6pq8-jhm2-2vcw` under `express@4.22.2`); **0 Critical** and **0 High** vulnerabilities remain.

---

### 5. Remaining Limitations, Risks & Final Phase 0 Status

- **Documented Dependency Exception (`qs@6.15.5` under `express@4.22.2`):** Two moderate DoS advisories remain in `qs.stringify` / `utils.isBuffer`; Express query middleware invokes only `qs.parse()`, making the affected paths non-reachable in KS Sentinel without rewriting Express 4 -> 5.
- **In-Memory Session, Nonce, Rate-Limit, and Lazy Stale State:** Operator sessions, HMAC replay nonces, `express-rate-limit` counters, and `GatewayAgentRegistry` stale evaluation live in single-process memory; `GatewayClient` `fetch()` calls remain without an explicit abort timeout, and shared symmetric `AGENT_SECRET` assumes single-tenant trusted local agent processes until Phase 1 mTLS/per-agent credentials.
- **Descriptor-Level TOCTOU (`fileProvider.js`):** `readFileContent` still uses path-based `realpathSync` -> `statSync` -> `readFileSync` rather than `openSync`/`fstatSync`/`readSync`.
- **Plain-HTTP Production CSP:** Helmet's default `upgrade-insecure-requests` directive remains enabled.

**Final Phase 0 Status:** **COMPLETE & VERIFIED** — All approved security foundation controls and follow-up corrections are implemented, tested (`130/130` passing), and observed running cleanly on the live KS Sentinel 2.0 application. Phase 1 work has **not** started and awaits explicit operator approval.
