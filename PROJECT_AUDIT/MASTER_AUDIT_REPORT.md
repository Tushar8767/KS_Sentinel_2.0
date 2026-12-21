# KS Sentinel 2.0 — Master Engineering Audit Report

**Audit Mode:** MODE A — Read-Only Deep Inspection  
**Audit Date:** 2026-12-20  
**Repository:** `KS_Sentinel_2.0` (`main` branch, HEAD `453cc4c`)  
**Deliverable Scope:** Single combined master report covering Sections A through O (Stages 0–15).

> [!IMPORTANT]
> **Read-Only Audit Guarantee:** No existing source files, configuration files, Git history, dependencies, or JSON persistence files (`server/data/workspaces.json`, `server/data/projects.json`) were modified during this inspection. Potentially mutating server test suites (`workspace.test.js`, `project.test.js`, `files.test.js`) were inspected and intentionally **not executed** to preserve persistence integrity.

---

## A. Executive Summary

### Project Identity & Purpose
- **Project Name:** KS Sentinel 2.0 (`ks-sentinel-2.0`, v2.0.0)
- **Stated Purpose:** A web-based Virtual Operating Environment ("Web Virtual OS") providing structured, capability-bounded remote access to authorized local-machine resources, workspaces, projects, read-only files, and host telemetry via a three-tier architecture (`Client -> Secure Server Gateway -> Local Sentinel Agent`).
- **Primary Category:** Agent-Mediated Remote Control Plane / Browser-Hosted Virtual Workspace Shell.
- **Secondary Categories:** Lightweight Endpoint Telemetry Monitor, Sandboxed Read-Only File Explorer.
- **Intended Users:** Individual developers or power users seeking controlled remote visibility into their personal Windows workstation/repositories from an external browser without exposing an unrestricted shell or full RDP stream.

### Actual Maturity & Technical Score
- **Assigned Maturity Level:** **L2 — Functional Application** (early L2; Modules 0–7A out of the 28-module roadmap 0–27 are implemented as working vertical slices on localhost, while core security, authentication, execution broker, and cross-network agent transport required for real-world remote use are absent).
- **Weighted Technical Score:** **51 / 100** (**Basic** band: 40–59; provisional where runtime load/remote Render behavior could not be benchmarked).

### Top Five Strengths
1. **Clean Three-Tier Architectural Separation:** Strict module boundaries between React/Vite `client/`, Express `server/`, and Node.js `agent/` (`server/src/fileService.js` contains zero `fs` or `child_process` imports, delegating all host filesystem access to `agent/src/filesystem/fileProvider.js`).
2. **Typed Capability Abstraction Without Arbitrary Shell Execution:** Unlike naive remote dashboards, there is no `/api/execute` or shell-spawning endpoint; host telemetry uses `os` and `fs.statfsSync` (`agent/src/machine/machineInfo.js`), and file access uses explicit typed capabilities (`workspace.file.list`, `workspace.file.stat`, `workspace.file.read`).
3. **Thoughtful Local Path Sandbox Mechanics (`fileProvider.js`):** `resolveSafePath()` (`agent/src/filesystem/fileProvider.js:47-168`) checks null bytes, UNC paths (`\\`, `//`), encoded traversal (`%2e`, `%2f`, `%5c`, `%25`), Windows drive switching, `path.relative` escape, case-insensitive prefix containment, and `fs.realpathSync` symlink escape, plus a 2 MB preview cap and binary null-byte heuristic.
4. **Cohesive Desktop/Window Shell UX (`client/src/window/`, `client/src/shell/`):** Centralized `WindowProvider` reducer (`windowStore.jsx`) cleanly handles open/close/focus/minimize/restore/maximize/drag/resize, z-index stacking, an `EventBus`, and a `Ctrl+K` `CommandBar`.
5. **Clear Governance & Architectural Documentation:** `KS_Sentinel_2.0_Master_Plan.md` and `docs/` (`ARCHITECTURE.md`, `SECURITY_BOUNDARY.md`, `MODULES.md`, `DEVELOPMENT_RULES.md`) unambiguously articulate system boundaries and threat principles ("AI is not authority", capability-based access).

### Top Five Weaknesses
1. **Zero Authentication, Authorization, or Agent Verification (`SEC-001`, `SEC-002`, `SEC-003`):** All Gateway HTTP endpoints (`/api/workspaces*`, `/api/projects*`, `/api/files/*`, `/api/agent/*`, `/api/machine/info`) are completely unauthenticated; `AGENT_SECRET` in `agent/.env.example` is never parsed or verified; `CapabilityServer` on `127.0.0.1` has no auth check. Any caller can create a workspace pointing to `C:\` and read arbitrary text/dotfiles or register a malicious `endpoint` for Gateway-side SSRF.
2. **Broken Remote Topology for Cloud Deployment (`ARCH-001`):** `render.yaml` deploys the Gateway to Render (`https://ks-sentinel-server.onrender.com/`), yet `agent/src/transport/capabilityServer.js:35` listens only on `127.0.0.1:<ephemeralPort>` and `gatewayClient.js:46` advertises `http://127.0.0.1:<port>`. A cloud-hosted Gateway cannot reach a user's local `127.0.0.1` agent—there is no reverse WebSocket/tunnel or polling command queue—rendering Module 7A File Manager non-functional outside single-host localhost.
3. **Sensitive `.env` / Dotfile Exposure in Default Workspace (`SEC-004`):** `fileProvider.js:26,293,308` explicitly whitelists `.env` and all dotfiles (`baseName.startsWith('.')`) for preview, while the seeded default workspace/project (`server/data/workspaces.json:11`) points to the repository root containing `agent/.env`.
4. **Tests Mutate Tracked Persistence & Zero Frontend/Security-Hardening Tests (`TEST-001`, `DATA-001`):** `tests/server/workspace.test.js`, `project.test.js`, and `files.test.js` mutate the tracked `server/data/workspaces.json` and `server/data/projects.json` files (leaving 5 orphaned test records and dirty Git status in the repo). Client UI has zero automated tests.
5. **Unimplemented Security Pipeline & Majority of Roadmap (`ARCH-002`):** Modules 8–27 (Git, GitHub, Notes, AI Center, System Center, Activity Center, Rakshak/Trinetra/Kavach/Sarathi/Chakravyuha, Trust/Policy Engine, Execution Broker, Auth/Sessions, Security Hardening) do not exist in code. Permissive CORS (`origin: true`, `credentials: true`), disabled CSP (`helmet({ contentSecurityPolicy: false })`), and lack of rate limiting leave even the existing gateway unsafe for public exposure.

### Industry-Readiness Assessment
**Not industry-ready / Not safe for public or remote internet deployment.** It is an early-stage localhost prototype demonstrating UI shell mechanics and read-only capability delegation, but exposing the current Gateway (as configured in `render.yaml`) with a connected agent allows unauthenticated filesystem browsing, workspace tampering, and SSRF.

### Audit Limitations
- **Mutating Server Tests Not Executed:** `workspace.test.js`, `project.test.js`, and `files.test.js` write to tracked `server/data/*.json` files and were excluded from execution under read-only audit rules.
- **No Live End-to-End Browser or Render Inspection:** Live UI interaction in a browser, live Render deployment behavior, and `agent/.env` contents (excluded per secret-handling rule) were not executed/read.
- **No Load/Concurrency Benchmarks:** Throughput, latency under concurrent file reads, and memory leak profiling over extended uptime were not executed.

---

## B. Project Architecture Report

### Stage 0 — Repository & Environment Baseline
| Attribute | Observed Value (Evidence: Git & FS Inspection) |
| :--- | :--- |
| **Root Path** | `D:\.vscode\Coding\Projects\antigravity\KS_Sentinel_2.0` |
| **Git Branch / HEAD** | `main`, HEAD `453cc4c` (`docs: finalize live demo and mirror URLs in README`) |
| **Git Working Tree** | Dirty (unstaged): `server/data/projects.json`, `server/data/workspaces.json` (timestamps updated `2026-12-20T11:36:36Z`, plus 5 leftover temp workspace/project test entries from `2026-09-20`/`2026-09-25`). Note: `git` requires `-c safe.directory=...` due to Windows account ownership (`KING/Tushar` vs `KING/works`). |
| **Languages & Frameworks** | JavaScript (ES Modules in `client/`, CommonJS in `server/` and `agent/`), React `^18.3.1`, Vite `^6.0.1`, React Router `^6.28.0`, Express `^4.21.2`, Helmet `^8.0.0`, CORS `^2.8.5`, dotenv `^16.4.7`. |
| **Package Manager / Runtime** | npm workspaces (`client`, `server`, `agent`), Node.js `v22.17.1`, npm `10.9.2`. |
| **Build & Test Scripts** | Root `package.json`: `start`, `dev`, `build` (`vite build`), `build:server` (`node --check server/src/index.js`), `test` (`node --test tests/server/*.test.js agent/tests/*.test.js`), `git:repair`. |
| **Environment Files** | `.env.example`, `client/.env.example`, `server/.env.example`, `agent/.env.example`, and untracked `agent/.env` (contents NOT read). |
| **Deployment / External** | `render.yaml` (Render Node web service on port `10000`), Google Fonts CDN in `client/index.html:7-9` (`Inter`, `JetBrains Mono`). |
| **CI/CD & Containerization** | None (no `.github/workflows/`, no `Dockerfile`). |

### Repository Structure Summary
```text
KS_Sentinel_2.0/
├── client/                     # React 18 + Vite Web OS frontend
│   ├── dist/                   # Pre-built gitignored static assets (2026-09-25)
│   └── src/
│       ├── apps/               # Dashboard, FileManager, WorkspaceManager, ProjectManager, SystemOverview, SentinelHome, DemoApp
│       ├── events/             # Pub/sub EventBus (eventBus.js)
│       ├── notifications/      # NotificationCenter overlay
│       ├── registry/           # Centralized appRegistry.js
│       ├── shell/              # Desktop, TopBar, Dock, CommandBar
│       └── window/             # WindowProvider/reducer (windowStore.jsx), WindowManager, Window
├── server/                     # Express Secure Gateway API
│   ├── data/                   # JSON persistence: workspaces.json, projects.json (tracked in Git)
│   └── src/                    # index.js, app.js, agentRegistry.js, workspaceStore.js, projectStore.js, fileService.js
├── agent/                      # Local Sentinel Agent (host process)
│   ├── src/
│   │   ├── filesystem/         # Sandboxed read-only fileProvider.js
│   │   ├── machine/            # Host telemetry machineInfo.js
│   │   └── transport/          # gatewayClient.js (outbound), capabilityServer.js (loopback HTTP)
│   └── tests/                  # agent.test.js, fileProvider.test.js, machineInfo.test.js
├── tests/server/               # Gateway tests: health, agent, machineInfo, workspace, project, files
├── scripts/                    # start-dev.js (concurrent runner), repair-index.js (.git/index recovery)
├── docs/                       # ARCHITECTURE.md, DEVELOPMENT_RULES.md, MODULES.md, SECURITY_BOUNDARY.md
├── KS_Sentinel_2.0_Master_Plan.md
├── render.yaml
└── package.json
```

### Architecture Diagram
```mermaid
flowchart TB
    subgraph Browser["Web OS Client (React 18 + Vite)"]
        Shell["Desktop Shell (TopBar, Dock, CommandBar, WindowManager)"]
        Apps["Apps: Dashboard, SystemOverview, WorkspaceManager, ProjectManager, FileManager"]
        Bus["Client EventBus + NotificationCenter"]
        Shell --> Apps
        Apps <--> Bus
    end

    subgraph Gateway["Server Gateway (Express on :5000 / Render :10000)"]
        API["REST API (server/src/app.js)"]
        Reg["GatewayAgentRegistry (in-memory single slot)"]
        WS["WorkspaceStore (JSON: workspaces.json)"]
        PS["ProjectStore (JSON: projects.json)"]
        FSvc["FileService (root resolver, no fs import)"]
        Static["Static client/dist handler"]
        API --> Reg
        API --> WS
        API --> PS
        API --> FSvc
        FSvc --> WS
        FSvc --> PS
        FSvc --> Reg
    end

    subgraph Agent["Local Sentinel Agent (Node.js Host Process)"]
        GC["GatewayClient (register/heartbeat/disconnect)"]
        CapSrv["CapabilityServer (127.0.0.1:ephemeral)"]
        CapReg["CapabilityRegistry"]
        Mach["machineInfo.js (os + fs.statfsSync)"]
        FProv["fileProvider.js (realpath + sandbox)"]
        GC --> Mach
        CapSrv --> CapReg
        CapSrv --> FProv
    end

    Apps -- "HTTP /api/* (Vite proxy in dev, same-origin in prod; NO AUTH)" --> API
    GC -- "Outbound POST /api/agent/* (every 5s; NO AUTH)" --> API
    Reg -. "POST http://127.0.0.1:port/api/capability/execute\n(FAILS across cloud-to-local boundary)" .-> CapSrv
```

### Module Inventory & Dependency Map
| Module / File | Responsibility | Entry / Export | Dependencies | Inputs -> Outputs | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `client/src/window/windowStore.jsx` | Centralized window lifecycle reducer | `WindowProvider`, `useWindows` | `appRegistry`, `eventBus` | Window actions -> state + EventBus events | Implemented (untested) |
| `client/src/shell/*` | Desktop compositor, TopBar, Dock, CommandBar | `Desktop`, `TopBar`, `Dock`, `CommandBar` | `windowStore`, `appRegistry`, `eventBus`, `/api/workspaces/active`, `/api/projects/active` | User input -> window/app state | Implemented (untested) |
| `client/src/apps/dashboard/Dashboard.jsx` | Polls 5 gateway APIs every 5s; shows readiness & EventBus | `Dashboard` | `windowStore`, `appRegistry`, `eventBus` | Gateway JSON -> HUD cards | Implemented (untested) |
| `client/src/apps/workspace/WorkspaceManager.jsx` | Workspace CRUD + activation UI | `WorkspaceManager` | `/api/workspaces*`, `eventBus` | Form/actions -> workspace JSON | Implemented (untested) |
| `client/src/apps/projects/ProjectManager.jsx` | Project CRUD scoped to active workspace | `ProjectManager` | `/api/workspaces/active`, `/api/projects*`, `eventBus` | Form/actions -> project JSON | Implemented (untested) |
| `client/src/apps/files/FileManager.jsx` | Sandboxed directory browser & 2 MB text preview | `FileManager` | `/api/workspaces`, `/api/projects`, `/api/files/*`, `eventBus` | Navigation/clicks -> file list/preview | Implemented (untested; has state bug) |
| `server/src/app.js` | Express app, Helmet, CORS, REST routes, static serving | `app` | `express`, `cors`, `helmet`, `agentRegistry`, `workspaceStore`, `projectStore`, `fileService` | HTTP requests -> JSON / SPA `index.html` | Partially verified |
| `server/src/agentRegistry.js` | Single-agent state, stale timeout (15s), capability dispatch | `agentRegistry` | Native `fetch` | Agent payloads -> status / telemetry / capability result | Partially verified |
| `server/src/workspaceStore.js` | Workspace CRUD, `rootPath` regex check, JSON persistence | `workspaceStore` | `fs`, `path`, `crypto` | Workspace ops -> `workspaces.json` | Implemented (tests unsafe to run) |
| `server/src/projectStore.js` | Project CRUD, workspace scoping, cascade delete | `projectStore` | `fs`, `path`, `crypto` | Project ops -> `projects.json` | Implemented (tests unsafe to run) |
| `server/src/fileService.js` | Resolves `rootPath` from stores; delegates to agent | `fileService` | `agentRegistry`, `workspaceStore`, `projectStore` | `{workspaceId, projectId, path}` -> agent result | Implemented (tests unsafe to run) |
| `agent/src/agent.js` | Orchestrates lifecycle, capability server, gateway client | `LocalSentinelAgent` | All `agent/src/*` modules | Config -> running agent process | Verified (mock gateway) |
| `agent/src/transport/gatewayClient.js` | Registration, 5s heartbeat loop, disconnect | `GatewayClient` | `LifecycleState`, `fetch` | Telemetry + endpoint -> HTTP POSTs | Verified (mock gateway) |
| `agent/src/transport/capabilityServer.js` | Loopback HTTP `127.0.0.1` capability server | `CapabilityServer` | `http`, `fileProvider` | `POST /api/capability/execute` -> JSON | Implemented (untested directly) |
| `agent/src/filesystem/fileProvider.js` | Path sandbox, `readdirSync`, `statSync`, `readFileSync` | `executeFileCapability`, `resolveSafePath` | `fs`, `path` | `{rootPath, subPath/filePath}` -> sanitized JSON | Verified (14 unit tests) |
| `agent/src/machine/machineInfo.js` | Read-only host CPU/RAM/storage/network collection | `getMachineInfo` | `os`, `fs.statfsSync` | Identity -> normalized telemetry JSON | Verified (1 unit test) |

### Application Execution & Data Flow (File Preview Trace)
```mermaid
sequenceDiagram
    participant U as User (FileManager.jsx)
    participant G as Gateway (app.js + fileService.js)
    participant S as Stores (workspaceStore / projectStore)
    participant R as agentRegistry.js
    participant C as Agent CapabilityServer (127.0.0.1)
    participant F as fileProvider.js

    U->>G: GET /api/files/content?workspaceId=...&filePath=...
    G->>S: resolveAuthorizedRoot(workspaceId, projectId)
    S-->>G: rootPath (e.g., D:\...\KS_Sentinel_2.0)
    G->>R: executeCapability("workspace.file.read", { rootPath, filePath })
    R->>R: Check activeAgent connected & capability enabled
    R->>C: POST {endpoint}/api/capability/execute
    C->>F: executeFileCapability("workspace.file.read", params)
    F->>F: resolveSafePath() -> statSync() -> size <= 2MB -> readFileSync()
    F-->>C: { name, relativePath, extension, size, modifiedAt, content }
    C-->>R: HTTP 200 { success: true, data }
    R-->>G: data
    G-->>U: HTTP 200 JSON
```

---

## C. Implementation Coverage Report

### Module-by-Module Roadmap Coverage (Master Plan Modules 0–27)
| Roadmap Module | Classification | Actual Implementation Files | Reality vs. Documentation Notes |
| :--- | :--- | :--- | :--- |
| **Mod 0 — Architecture Foundation** | **Implemented & Partially Verified** | `package.json`, `server/src/app.js`, `docs/*`, `tests/server/health.test.js` | Folder separation exists; logging/config/security headers are minimal (`console.log`, no structured logger, CSP disabled). |
| **Mod 1 — Web OS Shell** | **Implemented but Untested** | `client/src/shell/*`, `client/src/window/*`, `registry/appRegistry.js`, `events/eventBus.js`, `NotificationCenter.jsx` | Desktop, Dock, TopBar, CommandBar, draggable/resizable windows work in code. No automated UI tests; `react-router-dom` unused; `NotificationCenter` lacks Mod 5–7A labels. |
| **Mod 2 — Dashboard** | **Implemented but Untested** | `client/src/apps/dashboard/Dashboard.jsx`, `dashboard.css` | Polls health, agent, machine, workspace, project. Hardcodes `"Baseline: Module 6"`; shows `"Security Boundary Enforced"` even though Policy/Broker/Auth are `PENDING`. |
| **Mod 3 — Local Sentinel Agent** | **Implemented & Verified (Mock)** | `agent/src/agent.js`, `identity.js`, `lifecycle.js`, `health.js`, `gatewayClient.js`, `server/src/agentRegistry.js` | Heartbeat/register/disconnect work against mock/local gateway. `AGENT_SECRET` is unimplemented; single global agent slot. |
| **Mod 4 — Remote Machine Info** | **Implemented & Verified** | `agent/src/machine/machineInfo.js`, `client/src/apps/SystemOverview.jsx`, `Dashboard.jsx` | Real CPU/RAM/single-drive storage/IPv4 via Node `os`/`statfsSync`. Missing GPU, disk I/O, per-drive breakdown, traffic, processes/services. |
| **Mod 5 — Sentinel Workspace** | **Implemented (Tests Unsafe)** | `server/src/workspaceStore.js`, `app.js:84-186`, `WorkspaceManager.jsx` | Full CRUD + `workspaces.json` persistence. No auth/path allowlist; `workspaces.json` polluted by test runs; `selectedId` causes extra fetches. |
| **Mod 6 — Projects** | **Implemented (Tests Unsafe)** | `server/src/projectStore.js`, `app.js:194-298`, `ProjectManager.jsx` | Workspace-scoped CRUD + cascade delete. **Missing** all master-plan integrations: no real project discovery, Git status/branch, VS Code/Explorer launch, or AI context binding. |
| **Mod 7A — Read-Only File Manager** | **Partially Implemented** | `agent/src/filesystem/fileProvider.js`, `capabilityServer.js`, `server/src/fileService.js`, `FileManager.jsx` | Listing, stat, and <=2 MB text preview work on localhost. Missing: **explicit duration-limited permission grants**, **file download**, **recursive search**, **write ops (Mod 7B)**, and **cloud-to-local agent routing**. |
| **Mod 7B — Controlled Write File Ops** | **Planned** | None | Mentioned in `KS_Sentinel_2.0_Master_Plan.md:300-308`; zero code. |
| **Mod 8 — Git** | **Planned** | None | Zero code (`project.test.js:303` explicitly asserts `/api/projects/git/commit` is 404). |
| **Mod 9 — GitHub** | **Planned** | None | Zero code. |
| **Mod 10 — Notes** | **Planned** | None | Zero code. |
| **Mod 11–13 — AI Center / Context / Agents** | **Planned** | None | Zero code (despite `AI Core` / `AI Center` mentions in Master Plan). |
| **Mod 14–17 — System/Activity/Health/Snapshots** | **Planned** | None (only shell EventBus in memory) | Zero persistent Activity Center, process/service center, project health diagnostics, or snapshots. |
| **Mod 18–20 — Rakshak / Trinetra / Kavach / Sarathi** | **Planned** | None | Zero cybersecurity monitoring, containment, or explanation modules. |
| **Mod 21–23 — Trust/Policy, Execution Broker, Chakravyuha** | **Planned** | None | Zero policy engine, risk scoring, approval workflow, or broker signing. |
| **Mod 24–25 — Emergency Mode, Multi-Machine** | **Planned** | None | `agentRegistry.js` only holds 1 `activeAgent`; no multi-machine support or emergency mode. |
| **Mod 26–27 — Authentication/Sessions & Final Hardening** | **Planned** | TopBar user button is `title="User (placeholder)"` | Zero authentication, sessions, MFA, rate limiting, or audit logging. |

### Disconnected, Unused, or Hardcoded Artifacts Found
- `react-router-dom` (`client/package.json:14`, `client/src/main.jsx:3,9`): `<BrowserRouter>` wraps `<App />`, but zero `<Routes>` or `<Route>` exist.
- `VITE_API_URL` (`client/.env.example:2`, `.env.example:5`): Completely unused in `client/src/` (all fetches hardcode `/api/...`).
- `AGENT_SECRET` (`agent/.env.example:6`): Unused in `agent/src/config.js` and `server/src/*`.
- `client/src/apps/DemoApp.jsx` & `SentinelHome.jsx`: Static demo/status views; `SystemOverview.jsx` description still says `"(placeholder)"` in `appRegistry.js:83` despite displaying live Module 4 telemetry.
- `client/src/apps/SentinelHome.jsx:62-66`: Duplicate `<span className="app-status-label">` in a single flex row.

---

## D. Technical Weakness Report

| Finding ID | Component & Location | Weakness & Evidence | Severity |
| :--- | :--- | :--- | :--- |
| **ARCH-001** | `agent/src/transport/capabilityServer.js:35`, `gatewayClient.js:46`, `server/src/agentRegistry.js:91-100`, `render.yaml` | **Cloud-to-Local Agent Topology Mismatch:** Gateway calls `fetch(`${this.activeAgent.endpoint}/api/capability/execute`)` where `endpoint` is `http://127.0.0.1:<port>`. When Gateway is hosted on Render (per `render.yaml` & `README.md:5`), `127.0.0.1` resolves to Render's container, not the user's Windows host. Module 7A File Manager fails remotely. | **High** |
| **ARCH-002** | `server/src/` (global), `docs/SECURITY_BOUNDARY.md` | **Unimplemented Security Control Plane:** Trust/Authority/Policy (Mod 21), Execution Broker (Mod 22), Audit Stream, and Auth (Mod 26) are documented as core boundaries but have zero implementation. | **High** |
| **DATA-001** | `server/src/workspaceStore.js:18,75,116-118`, `projectStore.js:19,74,120-122`, `server/data/*.json` | **Tracked Persistence Polluted & Swallowed Save Errors:** `workspaces.json` and `projects.json` are tracked in Git, hardcode developer path `D:\.vscode\Coding\Projects\antigravity\KS_Sentinel_2.0`, contain 5 orphaned temp test workspaces/projects, and `saveToDisk()` catches/logs disk errors without rolling back in-memory mutations. | **High** |
| **API-001** | `server/src/agentRegistry.js:92-109`, `server/src/app.js:310,330,352` | **Missing Timeout & Network Error Handling on Agent Dispatch:** `fetch()` in `executeCapability` has no `AbortSignal.timeout`. A hung agent blocks the HTTP worker indefinitely; `ECONNREFUSED` yields an unhandled fetch error surfaced as HTTP `500` rather than `502`/`503` without updating agent offline state. | **Medium** |
| **API-002** | `server/src/app.js:343`, `agent/src/filesystem/fileProvider.js:282` | **Unvalidated `maxBytes` Query Parameter:** `parseInt(req.query.maxBytes, 10)` allows negative values (`maxBytes=-1` makes `stat.size > -1` reject valid files with HTTP 413) and `NaN` silently falls back to 2 MB. | **Low** |
| **API-003** | `agent/src/transport/capabilityServer.js:67-76` | **Unsafe Body Buffering & UTF-8 Chunk Split:** `rawBody += chunk` decodes chunks independently as strings (can corrupt multi-byte UTF-8 characters across chunk boundaries). On `> 1 MB`, `req.destroy()` may still emit `end` or error events while `res.end()` was already called. | **Medium** |
| **REL-001** | `agent/src/transport/gatewayClient.js:87-89,130-134` | **Unbounded Heartbeat Overlap & No Request Timeout:** `setInterval` invokes async `sendHeartbeat()` without an in-flight mutex or `fetch` timeout; under slow networks, requests pile up and concurrent `404` responses can trigger overlapping `this.register()` lifecycle transitions (`CONNECTING` -> `CONNECTING` is ignored, but interleaved state transitions can occur). | **Medium** |
| **UX-001** | `client/src/apps/files/FileManager.jsx:314-319` | **Stale `selectedProjectId` Race on Workspace Switch:** Changing the Workspace dropdown updates `selectedWorkspaceId` without clearing `selectedProjectId` synchronously, triggering `GET /api/files/list?workspaceId=NEW&projectId=OLD`, causing a transient `400 WORKSPACE_PROJECT_MISMATCH` error banner. | **Medium** |
| **UX-002** | `client/src/apps/workspace/WorkspaceManager.jsx:53` | **Redundant Re-Fetch on Card Selection:** `fetchWorkspaces` includes `selectedId` in its `useCallback` dependency array, causing `useEffect([fetchWorkspaces])` to re-fetch `/api/workspaces` every time a user clicks a different workspace card. | **Low** |
| **UX-003** | `client/src/window/Window.jsx:135`, `Dashboard.jsx:152`, `SentinelHome.jsx:62-66`, `NotificationCenter.jsx:14-22` | **UI Consistency & Viewport Resize Bugs:** Maximized windows don't track browser `resize` events; `Dashboard.jsx` says `Baseline: Module 6`; `SentinelHome.jsx` has 3 spans in one status row; `NotificationCenter` lacks human labels for Mod 5–7A events; zero React `ErrorBoundary`; zero `aria-*` / `@media` mobile rules. | **Medium** |
| **OPS-001** | `.vscode/settings.json:8-14`, `render.yaml` | **Broken Editor Config & Ephemeral Cloud Persistence:** `.vscode/settings.json` contains invalid JSON (missing commas, duplicate keys); Render Free tier (`render.yaml`) wipes `server/data/*.json` on every deploy/sleep cycle; no CI/CD workflows exist. | **Medium** |

---

## E. Security Audit Report

### Threat Model Summary
- **Assets:** Host filesystem (`D:\`, `C:\`), `agent/.env` and project secrets, Gateway process network access (internal/cloud metadata), Workspace/Project registry state, Agent availability.
- **Trust Boundaries:**
  1. Browser / External Internet <-> Server Gateway (`app.js`)
  2. Server Gateway <-> Local Sentinel Agent (`gatewayClient.js`, `capabilityServer.js`)
  3. Local Sentinel Agent <-> Host OS (`fileProvider.js`, `machineInfo.js`)
- **Primary Threat:** Because Boundary 1 and Boundary 2 currently perform **zero authentication**, any network actor able to reach the Gateway (including Render's public URL) assumes full unauthenticated control over Workspace/Project definitions, Agent registration, and File Manager reads.

### Security Findings Register

| Finding ID | Component & Location | Finding | Evidence | Classification | Severity | Impact & Root Cause | Recommendation & Verification |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **SEC-001** | `server/src/app.js` (all routes), `agent/src/config.js`, `capabilityServer.js:60-114` | **No Authentication or Authorization Across Any Tier** (OWASP A01 / A07) | No auth middleware in `app.js`; `AGENT_SECRET` in `agent/.env.example:6` is never loaded in `config.js`; `capabilityServer.js:81` ignores `agentId` and checks no secret. | **Confirmed** | **Critical** | Unauthenticated users can read host files, mutate workspaces/projects, and spoof/disconnect agents. Root cause: Mod 26 Auth deferred while exposing functional APIs publicly. | Implement session/JWT auth for client<->gateway, HMAC/Bearer token (`AGENT_SECRET`) for agent<->gateway and gateway<->agent. Verify 401/403 on all unauthenticated calls. |
| **SEC-002** | `server/src/workspaceStore.js:125-136`, `projectStore.js:129-139` | **Unrestricted Arbitrary `rootPath` Binding Allows Sandbox Bypass** (OWASP A01) | `validateRootPath()` only rejects `..` and shell metacharacters. `POST /api/workspaces` with `rootPath: "C:\\"` succeeds and grants `FileManager` access to the entire drive. | **Confirmed** | **Critical** | Complete read access to host text/config files. Root cause: Gateway trusts client-supplied `rootPath` without host-side agent allowlist enforcement. | Enforce an explicit local agent allowlist (`ALLOWED_ROOTS` configured locally on host, never writable via remote API) and verify `resolveSafePath` containment against allowed roots. Test `C:\` binding rejection. |
| **SEC-003** | `server/src/agentRegistry.js:35,91-100`, `app.js:44-54` | **Gateway-Side SSRF via Unvalidated Agent `endpoint`** (OWASP A10) | `registerAgent()` stores arbitrary `payload.endpoint`; `executeCapability()` executes `fetch(`${endpoint}/api/capability/execute`)` with no URL/host/scheme check. | **Confirmed** | **Critical** | Remote attacker can register `endpoint: "http://169.254.169.254/..."` or internal VPC targets and trigger POST requests from Gateway via `/api/files/list`. Root cause: missing URL validation and reverse-channel architecture. | Eliminate Gateway-to-Agent outbound `fetch(endpoint)` in favor of authenticated Agent-initiated WebSocket/mTLS channel, or strictly validate loopback/allowlist + agent auth. |
| **SEC-004** | `agent/src/filesystem/fileProvider.js:26,293,308`, `server/data/workspaces.json:11` | **`.env` & Sensitive Dotfile Exposure in Default Workspace** (OWASP A01 / A02) | `TEXT_EXTENSIONS` explicitly contains `.env`, `.ini`, `.cfg`, `.pem`-like dotfiles via `baseName.startsWith('.')`. Default workspace points to repo root containing `agent/.env`. | **Confirmed** | **High** | Any file preview call to `agent/.env` leaks environment secrets. Root cause: overly broad dotfile/extension allowlist + default workspace pointing at repo containing `.env`. | Deny sensitive files (`.env*`, `*.key`, `*.pem`, `.git/config`, credentials) by default via explicit denylist in `fileProvider.js`; change default workspace seed away from live `.env` dir. |
| **SEC-005** | `server/src/app.js:8-13` | **Permissive CORS Reflection, Disabled CSP, No Rate Limiting** (OWASP A05) | `helmet({ contentSecurityPolicy: false })`; `cors({ origin: process.env.CORS_ORIGIN || true, credentials: true })` reflects any origin with credentials when `CORS_ORIGIN` is unset (e.g., `render.yaml`). Zero rate-limit middleware. | **Confirmed** | **High** | Cross-origin credentialed requests allowed from any domain; brute-force/DoS against 2 MB synchronous file reads (`fs.readFileSync`) unthrottled. | Configure strict `CORS_ORIGIN` allowlist, enable Helmet CSP, add `express.json({ limit: '100kb' })` and `express-rate-limit`. Verify headers via `curl`/integration tests. |
| **SEC-006** | `server/src/agentRegistry.js:14,25` | **Unauthenticated Single-Agent Overwrite / Hijack** (OWASP A01) | Any `POST /api/agent/register` replaces `this.activeAgent` unconditionally; `POST /api/agent/disconnect` takes only `{ agentId }`. | **Confirmed** | **Medium** | Attacker can overwrite or disconnect legitimate agent and inject forged telemetry (`machineInfo`). | Require authenticated agent credentials and prevent unauthenticated overwrite of active sessions. |
| **SEC-007** | `agent/src/filesystem/fileProvider.js:196-217` | **Symlink Target Metadata Leak in `listDirectory`** (OWASP A01) | `listDirectory()` calls `fs.statSync(entryFullPath)` (follows symlinks) without checking `realpathSync` containment, and checks `entry.isDirectory()` (`Dirent` does not follow symlinks). | **Suspected** | **Medium** | Directory listing leaks target file existence/size/mtime of symlinks pointing outside sandbox and mislabels symlinked dirs as files. (Read/stat calls do check `realpathSync`). | Use `fs.lstatSync` or validate `realpathSync` inside `listDirectory` and mark/exclude external symlinks. Add symlink-escape unit tests. |
| **SEC-008** | `package-lock.json` (`npm audit` output) | **8 Known Vulnerable Dependencies (2 Critical, 3 High, 3 Moderate)** (OWASP A06) | `npm audit` exit code 1: Critical (`vite <=6.4.5`, `proxy-addr <=2.0.7`), High (`body-parser <1.20.9`, `react-router <=7.18.2`, `source-map-js <=1.2.1`), Moderate (`qs`, `semver`). | **Confirmed** | **High** | Express transitive deps (`body-parser`, `proxy-addr`, `qs`) and frontend routing/tooling (`react-router-dom`, `vite`) carry published DoS, IP-spoofing, and open-redirect/ReDoS CVEs. | Upgrade `express` (4.x latest patches or 5.x), `vite`, and `react-router-dom` after testing compatibility; verify `npm audit` clean. |
| **SEC-009** | `agent/src/filesystem/fileProvider.js:76-90` | **Partial URI Decoding & Double-Encoding Edge Risk** | `containsEncodedTraversal` blocks `%2e`, `%2f`, `%5c`, `%25`, which stops standard double-encoding; however `decodeURIComponent` is still invoked on `%` strings in local filesystem paths, which could misinterpret legitimate filenames containing `%`. | **Theoretical** | **Low** | Legitimate files containing `%20` or `%` may throw `400 Malformed URI encoding` or decode unexpectedly. | Treat `filePath`/`subPath` as literal relative paths (Express already URL-decodes query params once) instead of running a second `decodeURIComponent`. |

---

## F. Failure-State Analysis

> [!NOTE]
> Per audit rules, scenarios are marked **PASS** only when actually executed and observed in automated tests. Scenarios verified only by code inspection or unexecuted tests are marked **UNTESTED**, **PARTIAL**, **FAIL**, **UNKNOWN**, or **NOT APPLICABLE**.

| Scenario | Actual Behaviour | Expected Behaviour | Status | Evidence | Improvement |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Backend Gateway Unavailable** | `Dashboard.jsx:65,79,92` catches `fetch` errors and sets `GATEWAY: OFFLINE`; `FileManager.jsx:160` displays error banner; `SystemOverview.jsx:50` sets offline message. `GatewayClient` retries every 5s. | Clear degraded UI state without crashes; agent auto-reconnects. | **PARTIAL** | Code inspection (`Dashboard.jsx:64-67`, `agent.test.js` offline reconnect logic untested for failure case). | Add UI tests + exponential backoff in `agent.js:78-90` (currently fixed 5s interval forever). |
| **Agent Offline / Disconnected** | `GET /api/agent/status` returns `connected: false`; `GET /api/machine/info` returns `{ available: false }`; `GET /api/files/list` returns HTTP `409`. | Clear unavailable status and `409`/`503` error. | **PASS** (API) / **UNTESTED** (File API) | Executed `tests/server/agent.test.js` & `machineInfo.test.js` (pass); `files.test.js:76-82` inspected only. | Execute isolated `files.test.js`; surface reconnection ETA in UI. |
| **Remote Cloud Gateway -> Local Agent File Request** | `agentRegistry.executeCapability` calls `fetch('http://127.0.0.1:<port>/api/capability/execute')`, which hits Gateway host's own loopback (ECONNREFUSED -> HTTP 500) instead of remote Windows host. | Gateway tunnels capability request to connected remote agent. | **FAIL** (Architectural) | Code inspection (`capabilityServer.js:35`, `gatewayClient.js:46`, `agentRegistry.js:92`, `render.yaml`). | Replace loopback callback with outbound WebSocket/SSE reverse RPC channel from Agent to Gateway. |
| **Agent Hangs Mid-Capability Request** | `agentRegistry.executeCapability` (`agentRegistry.js:92`) uses `fetch` with no timeout (`AbortSignal`). Express request hangs until client/proxy drops it. | Timeout within 5–10s returning HTTP `504` and marking transport degraded. | **PARTIAL** | Code inspection (`agentRegistry.js:92-109`). | Add `AbortSignal.timeout(10000)` and clean `504`/`502` mapping. |
| **JSON Persistence File Corrupted / Missing** | `WorkspaceStore.init()` / `ProjectStore.init()` catches `JSON.parse` error, logs `console.warn`, treats map as empty, seeds `ws_default_01` / `proj_default_01`, and **overwrites corrupted file** via `saveToDisk()`! | Preserve corrupted backup before recovery; alert operator. | **PARTIAL** | Code inspection (`workspaceStore.js:64-88`, `projectStore.js:62-87`). | Back up corrupted JSON (`*.corrupt.<ts>`) before re-seeding to prevent silent data loss. |
| **Disk Write Fails During `saveToDisk()`** | `saveToDisk()` catches error and logs `console.error`, leaving mutated state in RAM out of sync with disk. | Reject mutation or roll back in-memory state on write failure. | **PARTIAL** | Code inspection (`workspaceStore.js:116-118`, `projectStore.js:120-122`). | Throw/rollback on persistence error and return HTTP `500`. |
| **Invalid Request / Missing Fields (Agent/Workspace/Project)** | `registerAgent` returns 400; `createWorkspace` / `createProject` validate non-empty name <= 80 chars and return 400. Malformed JSON body triggers Express global 500 handler (`app.js:383`) instead of 400! | Return HTTP `400 Bad Request` on invalid JSON syntax or missing fields. | **PARTIAL** | Executed `agent.test.js:22-31` (pass); `app.js:383-389` syntax error handling inspected. | Handle `err.type === 'entity.parse.failed'` with HTTP `400` in global error middleware. |
| **Path Traversal (`..`, `..\`, `%2e%2e`, UNC, Null Byte, External Abs)** | `resolveSafePath()` rejects with HTTP 403 / 400. | Reject all sandbox escapes. | **PASS** (Unit) | Executed `agent/tests/fileProvider.test.js` subtests 3–6 (pass). | Also enforce host allowlist in `workspaceStore`/`projectStore` (`SEC-002`). |
| **Oversized File Preview (> 2 MB) & Directory Preview** | `readFileContent()` rejects > 2 MB with HTTP `413` and directory read with HTTP `400`. | Reject oversized/non-file reads safely. | **PASS** (Unit) | Executed `agent/tests/fileProvider.test.js` subtests 12–13 (pass). | Stream size check before `readFileSync`; fix negative `maxBytes` (`API-002`). |
| **Binary File Preview** | `readFileContent()` scans first 8000 bytes for `0x00` unless extension is in `TEXT_EXTENSIONS` or starts with `.`. | Reject binary files; allow text only. | **UNTESTED** | Code inspection (`fileProvider.js:298-312`); no unit test covers binary rejection or `.env` blocking. | Add unit tests for binary files and block sensitive dotfiles. |
| **Concurrent Persistence Writes / Duplicate Requests** | Node event loop serializes sync `writeFileSync`, so no parallel corruption within 1 process; however `createWorkspace` allows duplicate names/paths, and multi-worker clustering would race. | Idempotency / uniqueness checks and file locking or SQLite. | **PARTIAL** | Code inspection (`workspaceStore.js:94-119`). | Migrate to SQLite (better-sqlite3) or mutex-guarded store; prevent duplicate `rootPath` or rapid double-submit in UI. |
| **Expired Auth / Permission Denial / Replay / Privilege Escalation** | **No authentication, tokens, sessions, or permissions exist.** All endpoints accept unauthenticated replayable requests. | Reject unauthenticated/unauthorized requests with 401/403. | **FAIL** | Code inspection (`server/src/app.js`, `agentRegistry.js`). | Implement Mod 26 Auth + Mod 21 Policy + nonces/session expiration. |
| **AI/ML Failures (Empty/OOD/Timeout/Low Confidence)** | No AI/ML models, heuristics, or inference pipelines are implemented. | N/A | **NOT APPLICABLE** | Full repo file inspection (0 AI/ML modules). | N/A until Modules 11–13 are built. |

---

## G. Testing and Verification Report

### Commands Executed & Observed Results
| Command | Environment | Exit Code | Actual Result | Notes |
| :--- | :--- | :---: | :--- | :--- |
| `node --test agent/tests/agent.test.js agent/tests/fileProvider.test.js agent/tests/machineInfo.test.js` | Node `v22.17.1`, Windows 11, read-only | `0` | **21/21 passed** (7 top-level tests / 21 subtests total; 0 failed, 0 skipped, 720.8 ms) | Safe: uses `os.tmpdir()` & mock HTTP server. |
| `node --test tests/server/health.test.js tests/server/agent.test.js tests/server/machineInfo.test.js` | Node `v22.17.1`, Windows 11, read-only | `0` | **14/14 passed** (3 suites / 11 subtests + 3 parent = 14 assertions; 0 failed, 0 skipped, 3597.4 ms) | Safe: does not invoke mutating workspace/project endpoints. |
| `Push-Location client; npx vite build --outDir $tmpDist --emptyOutDir; ...` | Node `v22.17.1`, Vite `6.4.3` | `0` | **Build succeeded** in `1.87s` (52 modules transformed; `index.html` 0.73 kB, CSS 38.48 kB, JS 226.70 kB) | Built to OS temp dir to avoid overwriting `client/dist/`. |
| `Get-ChildItem ... \| node --check` | Node `v22.17.1` | `0` | **Syntax check passed** across all `.js` files in `server/`, `agent/`, `scripts/`, `tests/`. | Static syntax validation only. |
| `npm audit` | npm `10.9.2` | `1` | **8 vulnerabilities** found (`3 moderate`, `3 high`, `2 critical`) across 206 audited packages. | Exit code 1 due to advisories. |
| `tests/server/workspace.test.js`, `project.test.js`, `files.test.js` (and `npm test`) | **NOT EXECUTED** | N/A | **NOT VERIFIED** (Intentionally skipped) | All 3 mutate tracked `server/data/workspaces.json` & `projects.json` via live singleton stores. |

### Component Test Coverage & Risk Matrix
| Component | Existing Tests | Missing Tests | Verification Result | Risk |
| :--- | :--- | :--- | :--- | :--- |
| **Agent Core (`agent.js`, `identity`, `lifecycle`, `health`, `machineInfo`, `fileProvider`)** | `agent.test.js` (5), `fileProvider.test.js` (14), `machineInfo.test.js` (1) — 21 total | `CapabilityServer` HTTP server (`127.0.0.1`), `GatewayClient` 404 re-register / timeout / network drop, binary file rejection, symlink escape in `fileProvider` | **21/21 PASS** | **Medium** |
| **Server Gateway (`health`, `agent`, `machineInfo`)** | `health.test.js` (2), `agent.test.js` (6), `machineInfo.test.js` (3) — 11 subtests | Stale heartbeat timeout (>15s), malformed JSON body, CORS/CSP checks, concurrent agent registration | **14/14 PASS** | **Medium** |
| **Workspace, Project & File Services (`workspaceStore`, `projectStore`, `fileService`)** | `workspace.test.js`, `project.test.js`, `files.test.js` | Isolated temp-DB integration tests (without touching `server/data/*.json`), real HTTP loopback `CapabilityServer` end-to-end test, negative `maxBytes`, unauthorized `rootPath` | **NOT VERIFIED** (Skipped to prevent JSON mutation) | **High** (`TEST-001`) |
| **Client Web OS (`client/src/*`)** | **None (0 tests)** | WindowManager drag/resize/z-index, CommandBar, Dashboard polling/offline, FileManager workspace-switch race, ProjectManager, WorkspaceManager | **NOT VERIFIED** (Build passes, 0 runtime tests) | **High** |
| **Security & Performance** | Basic path traversal & `/api/execute` 404 checks | Auth/AuthZ, SSRF, dotfile `.env` leak, rate limit, concurrency/load tests | **FAIL / MISSING** | **Critical** |

> **Coverage Note:** No code coverage tool (`c8`, `istanbul`, `v8`) is configured or executed in this repository; therefore, no coverage percentage is claimed.

---

## H. Architecture and Technical Debt Report

### Existing Architectural Strengths
- Clear three-tier folder separation (`client/`, `server/`, `agent/`) with zero `fs`/`child_process` imports in `server/src/fileService.js`.
- Clean React state isolation for windows via `windowReducer` (`windowStore.jsx`) and decoupled inter-component signaling via `eventBus`.
- Dependency injection hooks in `WorkspaceStore(storagePath)`, `ProjectStore(storagePath)`, and `FileService(registry, wsStore, projStore)` make isolated testing easy to fix without redesigning the modules.

### Architectural Weaknesses, Coupling & Duplication
| Area | Classification | Evidence & Problem | Proposed Change & Compatibility / Migration | Expected Benefit |
| :--- | :--- | :--- | :--- | :--- |
| **Gateway <-> Agent Transport** | **Significant Refactoring / Redesign of Transport** | `capabilityServer.js:35` + `agentRegistry.js:91-100`: Gateway initiates HTTP to `127.0.0.1`. Fails whenever Gateway is remote (e.g., Render). | Replace outbound Gateway-to-Agent HTTP with an **Agent-initiated persistent WebSocket (`wss://`) tunnel** multiplexed by `requestId` (keeping `fileProvider` & `machineInfo` unchanged). | Enables real remote access across NAT/firewalls and cloud deployments without port forwarding. |
| **Authentication & Policy Pipeline** | **Architectural Addition (Planned Mod 21/22/26)** | `app.js` has zero auth/policy/audit layers; `agent/.env.example` `AGENT_SECRET` is unused. | Add auth middleware (session/JWT), `AGENT_SECRET` handshake + HMAC/token validation, host-local `ALLOWED_ROOTS` config in `agent/`, and append-only audit logger. | Closes Critical findings `SEC-001`, `SEC-002`, `SEC-003`, `SEC-006`. |
| **Persistence Layer (`WorkspaceStore`, `ProjectStore`)** | **Minor Refactoring** (Short-term) / **SQLite** (Mid-term) | `server/data/*.json` is tracked in Git and mutated by dev runs & tests (`DATA-001`). `validateRootPath()` is duplicated identically in `workspaceStore.js:125` and `projectStore.js:129`. `formatBytes`/`formatUptime` are duplicated in `Dashboard.jsx:16-38`, `SystemOverview.jsx:12-34`, `FileManager.jsx:7-14`. | Untrack runtime `server/data/*.json` (keep `.example`/seed templates), pass `os.tmpdir()` in all tests via `process.env.DATA_DIR`, extract shared `validateRootPath` & client formatters (`client/src/utils/format.js`). | Eliminates dirty Git diffs, test pollution, and code duplication with zero breaking API changes. |
| **Client API & Polling Layer** | **Minor Refactoring** | `Dashboard.jsx` & `SystemOverview.jsx` poll `/api/machine/info` independently; `VITE_API_URL` & `react-router-dom` are unused; `FileManager.jsx` races `selectedProjectId` on workspace switch. | Centralize API client (`apiClient.js` honoring `VITE_API_URL`), share telemetry state/context or SSE stream, reset `selectedProjectId` on workspace change, remove unused `react-router-dom` or wire routes. | Cuts redundant polling, fixes `FileManager` 400 error, prepares for auth token injection. |
| **Preserved Unchanged** | **Preserve Unchanged** | `agent/src/lifecycle.js`, `agent/src/identity.js`, `agent/src/machine/machineInfo.js`, `client/src/window/windowStore.jsx`, `client/src/registry/appRegistry.js`. | Clean, cohesive, well-scoped modules requiring no structural changes. | Avoids churn on working core abstractions. |

---

## I. Performance and Reliability Report

### Measured Results & Measurement Limitations
- **Measured Build Performance:** Client Vite production bundle built cleanly in **1.87s** (`index.html` 0.73 kB, CSS 38.48 kB / 6.15 kB gzip, JS 226.70 kB / 66.02 kB gzip).
- **Measured Unit/API Test Timing:** Agent tests (21 assertions) completed in **720.8 ms**; safe server tests (14 assertions) completed in **3597.4 ms**.
- **Limitation:** No runtime load test, memory profiler, or latency benchmark under concurrent requests was executed against a live server/agent pair or the Render deployment.

### Identified Performance Bottlenecks & Reliability Weaknesses
1. **Synchronous Blocking File I/O in Agent (`agent/src/filesystem/fileProvider.js:193-200, 296`):** `listDirectory()` runs synchronous `fs.readdirSync` + per-entry `fs.statSync` + `resolveSafePath()` synchronous `fs.realpathSync`; `readFileContent()` uses `fs.readFileSync()` up to 2 MB and scans 8,000 bytes synchronously. Large directories (e.g., `node_modules` with 30,000+ entries) or concurrent 2 MB file previews will block the agent's single-threaded Node.js event loop, delaying heartbeats past Gateway's 15s `HEARTBEAT_TIMEOUT_MS` and causing spurious `OFFLINE` flaps!
2. **Polling Amplification on Frontend (`Dashboard.jsx:51-125`, `SystemOverview.jsx:41-61`):** With Dashboard + SystemOverview open, the browser issues **6 HTTP requests every 5 seconds** (`1.2 req/s` per open browser tab) with no `document.hidden` visibility pause and no `AbortController` cleanup on unmount.
3. **In-Memory Volatile Agent State (`agentRegistry.js:14`):** Agent registrations and cached `machineInfo` live only in Node process memory. Any Gateway restart loses agent state until the next heartbeat triggers a 404 re-registration (`gatewayClient.js:130-133`).
4. **No Pagination or Entry Limit on `listDirectory()` (`fileProvider.js:193-232`):** Listing a directory with 50,000 files builds and serializes a single unbounded JSON payload.
5. **Lack of Request Timeouts & Backoff (`agentRegistry.js:92`, `gatewayClient.js:51,118`, `agent.js:89`):** Missing `AbortSignal.timeout()` on `fetch()` calls can stall sockets; fixed 5s reconnect interval lacks exponential backoff + jitter.

---

## J. Industry Comparison Report

### Category & Comparable Products
KS Sentinel 2.0 sits at the intersection of **Agent-Based Remote Endpoint Control Planes** and **Browser-Based Web Desktops**:
1. **MeshCentral** ([MeshCentral Docs](https://ylianst.github.io/MeshCentralDocs/) / [GitHub](https://github.com/Ylianst/MeshCentral)) — Open-source Node.js RMM control plane using persistent outbound TLS/WebSocket agents on Windows/Linux/macOS for device telemetry, file transfer, terminal, and remote desktop.
2. **Apache Guacamole** ([Apache Guacamole Manual](https://guacamole.apache.org/doc/gug/)) — Agentless HTML5 clientless remote desktop gateway proxying RDP/VNC/SSH over HTTPS/WebSocket with MFA/LDAP/SAML.
3. **Kasm Workspaces** ([Kasm](https://www.kasmweb.com/) / containerized DaaS) — Zero-trust containerized desktop/browser streaming via KasmVNC/WebRTC with DLP policies.
4. **Teleport** ([Teleport Docs](https://goteleport.com/docs/)) — Identity-aware zero-trust access plane for SSH, desktops, apps, and databases with RBAC, short-lived certificates, and full audit logs.
5. **Puter** ([Puter Docs](https://docs.puter.com/)) — Open-source browser-based Web Desktop OS with window manager, file explorer, and app ecosystem (cloud-backed rather than local-Windows-host control).

### Capability Comparison
| Capability | KS Sentinel 2.0 (Actual Code) | MeshCentral | Apache Guacamole | Teleport | Puter |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Remote Connectivity Across NAT** | **No** (Gateway calls `127.0.0.1`) | Yes (outbound persistent WSS) | Yes (bastion proxy) | Yes (reverse tunnel) | Cloud-hosted |
| **Authentication / RBAC / MFA** | **No** (unauthenticated) | Yes (2FA, ACLs, groups) | Yes (MFA, LDAP, SAML) | Yes (OIDC/SAML, RBAC, cert CA) | Yes (accounts, quotas) |
| **Audit Logging** | **No** (client EventBus only) | Yes (server events/recordings) | Yes (history/recordings) | Yes (structured tamper-evident) | Partial |
| **Host Telemetry** | Read-only CPU/RAM/1-drive/IPv4 | Full hardware/services/power | No (desktop stream only) | Node metadata + session metrics | Cloud quota only |
| **File Access Model** | Sandboxed read-only list/stat/2MB preview | Full file manager (ACL-gated) | Protocol file transfer (RDP/SFTP) | SFTP / SCP over SSH | Virtual cloud FS |
| **Desktop / Window OS UI** | **Yes** (React custom HUD shell) | No (admin web console) | Full OS screen stream | Web terminal / RDP view | **Yes** (Web Desktop OS) |
| **Security Boundary Philosophy** | Capability-only (no raw shell) | Full RMM (shell + desktop) | Full RDP/SSH session | Policy-governed RBAC + session exec | Sandboxed web apps |

### Differentiation & Originality Assessment
- **Classification of Contribution:** **Incremental / Standard Implementation with Concept-Level Architectural Distinction.**
- **What is genuinely differentiated in design:** Combining a **Web Desktop OS window shell** (like Puter) with an **explicitly capability-scoped, non-shell local Windows agent** ("no `/api/execute`", structured JSON capabilities only) rather than exposing full RDP or arbitrary shell RMM.
- **Unsupported / Unimplemented Claims:** Claims in `README.md`, `Dashboard.jsx`, and `KS_Sentinel_2.0_Master_Plan.md` regarding "Secure Gateway", "Security Boundary Enforced", AI services, Git/GitHub orchestration, and Rakshak cybersecurity defense are **planned only**—the currently deployed codebase is strictly weaker in security and connectivity than all mature alternatives listed above.

---

## K. Technical Maturity and Scorecard

### Maturity Classification: **L2 — Functional Application (Early Stage)**
**Evidence:** Core desktop shell, workspace/project persistence, agent heartbeat, host telemetry, and localhost read-only file browsing compile and function end-to-end on a single machine, with 35 passing agent/gateway tests. However, lack of authentication (`SEC-001`), lack of remote agent tunneling (`ARCH-001`), unisolated tests (`TEST-001`), and missing Modules 8–27 prevent L3 ("Engineered application") or L4 ("Production-ready system") classification.

### Weighted Scorecard (Total: 51 / 100 — Basic Band)
| Dimension | Weight | Score | Reasoning & Evidence | Missing / What Improves Score |
| :--- | :---: | :---: | :--- | :--- |
| **Problem Definition** | 10 | **7.5** | Clear product scope, threat model rationale (`docs/SECURITY_BOUNDARY.md`), and phased 28-module plan. | Clarify deployment topology (cloud vs. LAN) and realistic scope for solo vs. fleet usage. |
| **Innovation** | 10 | **5.5** | Combining a browser HUD OS with capability-only (non-shell) host bridging is a sound niche idea, though Web OS shells and agent planes already exist. | Implement the planned Execution Broker & time-bounded capability grants to realize differentiation. |
| **Technical Implementation** | 15 | **8.0** | Clean React/Express/Node code; strong `resolveSafePath` sandbox (`fileProvider.js`); pure `os`/`statfsSync` telemetry; Vite build clean. | Fix sync `fs` blocking, `FileManager` workspace-switch bug, `maxBytes` validation, and `CapabilityServer` buffering. |
| **Architecture** | 10 | **5.0** | Good separation between Client, Gateway, and Agent (`fileService.js` has zero `fs`), **but** Gateway->`127.0.0.1` breaks remote deployment (`ARCH-001`) and Policy/Broker layers are absent. | Replace loopback HTTP callback with Agent-initiated WebSocket reverse tunnel + implement Broker/Policy. |
| **Functionality** | 10 | **4.0** | Modules 0–7A (~7 of 28 modules) implemented; core promised pillars (Git, GitHub, AI, System/Activity, Rakshak, Auth) are completely absent. | Implement Git (Mod 8), Auth (Mod 26), and file download/search/permission expiry (Mod 7). |
| **Security** | 10 | **2.0** | Good path-traversal defense inside `fileProvider.js` is undermined by zero auth (`SEC-001`), unrestricted `rootPath` (`SEC-002`), SSRF via `endpoint` (`SEC-003`), `.env` leak (`SEC-004`), wildcard CORS (`SEC-005`), and 8 `npm audit` CVEs (`SEC-008`). | Add Auth + `AGENT_SECRET`, host root allowlist, eliminate SSRF, block `.env`, tighten CORS/CSP/rate limits, patch deps. |
| **Testing & Reliability** | 10 | **4.5** | 35 unit/gateway tests pass cleanly; **but** 3 server test files mutate tracked `server/data/*.json`, 0 client tests exist, and `CapabilityServer` HTTP path is untested. | Isolate test storage to `os.tmpdir()`, add Vitest/RTL client tests, test `CapabilityServer` & failure timeouts. |
| **Scalability & Performance** | 5 | **2.5** | Lightweight bundle (226 kB JS); **but** sync `fs` calls block agent loop, no pagination on `listDirectory`, 6 req/5s client polling, single-agent volatile map. | Convert `fileProvider` to `fs.promises`, paginate large dirs, replace polling with WebSocket push. |
| **User Experience** | 5 | **3.5** | Polished dark HUD aesthetic, smooth window management, `Ctrl+K` CommandBar; **but** 0 mobile responsiveness (`@media`), 0 ARIA/accessibility, no ErrorBoundary, stale `selectedProjectId` bug. | Add ErrorBoundary, ARIA labels, responsive breakpoints, and fix `FileManager` workspace-switch race. |
| **Real-World Impact** | 10 | **4.5** | Useful today only as a local-machine HUD viewer; unsafe and non-functional as a remote internet tool (`render.yaml` + `127.0.0.1` limitation). | Secure remote tunnel + auth would make it genuinely usable for remote personal workstation access. |
| **Documentation** | 5 | **4.0** | Comprehensive `README.md`, `Master_Plan.md`, and `docs/*`; minor drift (claims `Security Boundary Enforced`, `Module 0` badge in `README`/`/api/health`, `VITE_API_URL`/`AGENT_SECRET` documented but unused). | Align docs/UI badges with actual implemented security posture and remove stale placeholders. |
| **TOTAL** | **100** | **51.0** | **Basic (40–59)** | P0 security + P1 remote transport + isolated testing would lift score into Strong (70+). |

---

## L. Missing Capability Report

| Category | Missing Capability | Why It Matters | Essential? | Status | Complexity | Dependencies | Priority | Risk of Implementation |
| :--- | :--- | :--- | :---: | :--- | :---: | :--- | :---: | :--- |
| **Security** | Client & Agent Authentication (`Mod 26`, `AGENT_SECRET`) | Prevents unauthorized file reads, workspace hijacking, and agent spoofing | **Yes** | Not started | Medium | `app.js`, `agent/config.js`, `gatewayClient.js`, `capabilityServer.js` | **P0** | Misconfigured secrets breaking local dev ergonomics if not auto-generated/documented |
| **Security** | Host-Enforced Root Allowlist & `.env`/Secret Denylist | Prevents `rootPath: "C:\\"` bypass and `agent/.env` leaks | **Yes** | Partial (`fileProvider` sandbox only) | Low | `agent/config.js`, `fileProvider.js`, `workspaceStore.js` | **P0** | Overly strict denylist blocking legitimate developer files if not configurable |
| **Architecture / Core** | Outbound Reverse WebSocket Capability Tunnel | Makes remote Gateway (Render/VPS) actually reach local Windows Agent | **Yes** | Not started | High | `ws` library, `agentRegistry.js`, `gatewayClient.js` | **P1** | Connection drop/reconnection edge cases & backpressure handling |
| **Reliability** | Async `fs.promises`, Timeouts, & Store Rollback | Prevents event-loop freeze on large dirs & hung sockets | **Yes** | Not started | Medium | `fileProvider.js`, `agentRegistry.js`, `workspaceStore.js`, `projectStore.js` | **P1/P2** | Subtle async race conditions if concurrency isn't bounded |
| **Testing** | Isolated DB Fixtures & Frontend/E2E Test Suite | Eliminates repo file mutation and validates UI flows | **Yes** | Partial (3 unsafe server tests) | Medium | `tests/server/*.test.js`, Vitest + React Testing Library | **P1** | Test maintenance overhead |
| **Core Product** | Git Integration (`Mod 8`), File Search/Download (`Mod 7`), Audit Log | Delivers primary stated developer remote-control workflows & accountability | **Yes** (for v2 vision) | Planned | High | Reverse tunnel, Auth, Execution Broker (`Mod 22`) | **P2** | Command-argument injection in Git CLI if parameters aren't strictly validated |
| **Operations** | Structured Logging, CI Pipeline (`.github/workflows`), Persistent DB | Prevents Render data loss on redeploy and catches regressions automatically | **Yes** | Not started | Medium | SQLite/PostgreSQL, GitHub Actions | **P2** | Schema migration effort from JSON files |
| **UX / Accessibility** | React ErrorBoundary, ARIA attributes, Responsive CSS | Prevents blank-screen crashes and supports keyboard/screen-reader/tablet use | No (for MVP) / Yes (for prod) | Not started | Low | `client/src/*` | **P3** | Minor CSS layout regressions |
| **Future** | AI Center (`Mod 11-13`), Rakshak/Kavach (`Mod 18-23`), Multi-Machine (`Mod 25`) | Fulfils long-term vision only after foundation is secure | No | Planned | High | Auth, Policy Engine, Broker, Tunnel | **P4** | Premature complexity before core is hardened |

---

## M. Prioritized Engineering Roadmap

### P0 — Critical Defects & Security Hardening (Immediate Blockers)
1. **P0-1: Enforce Authentication Across Client<->Gateway and Gateway<->Agent (`SEC-001`, `SEC-006`)**
   - **Files:** `server/src/app.js`, `server/src/agentRegistry.js`, `agent/src/config.js`, `agent/src/transport/gatewayClient.js`, `agent/src/transport/capabilityServer.js`, `client/` (login/token header).
   - **Modification:** Wire `AGENT_SECRET` into `agent/src/config.js` and require Bearer/HMAC auth on `/api/agent/*` and `/api/capability/execute` (plus verify `payload.agentId === this.agentId`). Add session/JWT or API-token auth middleware on all `/api/*` routes (except `/api/health` and `/api/auth/login`).
   - **Tests & Acceptance:** Unauthenticated requests to `/api/workspaces`, `/api/projects`, `/api/files/*`, `/api/agent/register`, and loopback `/api/capability/execute` return `401`.
2. **P0-2: Eliminate SSRF & Arbitrary `rootPath` Bypass (`SEC-002`, `SEC-003`)**
   - **Files:** `server/src/agentRegistry.js`, `server/src/workspaceStore.js`, `server/src/projectStore.js`, `agent/src/filesystem/fileProvider.js`, `agent/src/config.js`.
   - **Modification:** Validate `payload.endpoint` (or remove HTTP callback entirely in P1-1) to strictly allow only loopback/allowlisted schemes & hosts. Introduce host-local `ALLOWED_WORKSPACE_ROOTS` in `agent/src/config.js` so the Agent rejects any `rootPath` outside user-configured local roots regardless of what Gateway sends.
   - **Tests & Acceptance:** `registerAgent` rejects non-loopback/metadata URLs (`169.254.169.254`); `executeFileCapability` returns `403` when `rootPath` is outside `ALLOWED_WORKSPACE_ROOTS`.
3. **P0-3: Block Sensitive Files (`.env`, Keys) & Harden HTTP Headers/CORS (`SEC-004`, `SEC-005`, `SEC-008`)**
   - **Files:** `agent/src/filesystem/fileProvider.js`, `server/src/app.js`, `server/src/workspaceStore.js`, `package.json` / `package-lock.json`.
   - **Modification:** Remove `.env` from `TEXT_EXTENSIONS` and add an explicit sensitive-file denylist (`.env*`, `*.pem`, `*.key`, `.git/*`) in `fileProvider.js`. Require explicit `CORS_ORIGIN` in production (fail closed instead of `origin: true`), enable Helmet CSP, add `express.json({ limit: '100kb' })`, add `express-rate-limit`, and run `npm audit fix` / upgrade vulnerable Express/Router/Vite packages.
   - **Tests & Acceptance:** `GET /api/files/content?filePath=agent/.env` returns `403`; `npm audit` reports 0 high/critical runtime vulnerabilities.

### P1 — Core Implementation & Testing Gaps (Depends on P0)
4. **P1-1: Replace Loopback Callback with Outbound Agent WebSocket Tunnel (`ARCH-001`)**
   - **Files:** `server/src/agentRegistry.js`, `server/src/app.js`, `agent/src/transport/gatewayClient.js`, `agent/src/agent.js`.
   - **Modification:** Establish an authenticated outbound WebSocket (`wss://`) from `GatewayClient` to Gateway (`/ws/agent`) with request/response correlation IDs and 10s timeouts (`API-001`). Retire `CapabilityServer`'s Gateway-unreachable `127.0.0.1` callback URL for remote topologies.
   - **Acceptance:** File Manager works end-to-end when Gateway runs on Render and Agent runs behind home NAT on Windows.
5. **P1-2: Isolate Server Persistence Tests & Add Frontend/CapabilityServer Tests (`TEST-001`, `DATA-001`)**
   - **Files:** `tests/server/workspace.test.js`, `project.test.js`, `files.test.js`, `server/src/workspaceStore.js`, `projectStore.js`, `server/data/*.json`, new `client/` tests.
   - **Modification:** Support `DATA_DIR` / test temp paths so tests never touch `server/data/*.json`; clean orphaned test records from `server/data/*.json` and untrack runtime data files; add unit tests for `CapabilityServer`, `GatewayClient` failure modes, binary rejection, and React components (`FileManager`, `windowStore`).
   - **Acceptance:** `npm test` passes with zero `git diff` changes to `server/data/*.json`.
6. **P1-3: Fix `FileManager` Workspace-Switch Race & `maxBytes` Validation (`UX-001`, `API-002`)**
   - **Files:** `client/src/apps/files/FileManager.jsx`, `server/src/app.js`.
   - **Modification:** Reset `selectedProjectId('')` synchronously inside workspace `onChange`; validate `maxBytes` (`Number.isInteger(n) && n > 0`).

### P2 — Architecture, Reliability & Operations (Depends on P1)
7. **P2-1: Async `fileProvider` + Directory Pagination + Symlink Listing Check (`PERF-001`, `SEC-007`)** — Convert `fs.*Sync` to `fs.promises`, validate symlink targets via `lstat`/`realpath` in `listDirectory`, add pagination/entry caps (e.g., 1,000 items), and fix `CapabilityServer` `Buffer.concat` UTF-8 chunking (`API-003`).
8. **P2-2: Store Rollback, Corrupt-File Backup, & Persistent DB / Audit Log (`DATA-001`, `ARCH-002`, `OPS-001`)** — Back up corrupt JSON before re-seeding, propagate `saveToDisk()` errors, deduplicate `validateRootPath`, add append-only audit logging for all capability calls, and move persistence to SQLite/Postgres for Render deployments.
9. **P2-3: CI Workflow & Config Cleanup (`OPS-001`)** — Add `.github/workflows/ci.yml` (`npm test`, `npm run build`, `npm audit`) and fix `.vscode/settings.json` syntax errors.

### P3 — Performance, Scalability & UX Polish
10. **P3-1: Shared Client API Client & Reduced Polling (`UX-002`)** — Honor `VITE_API_URL`, share telemetry polling or push updates over SSE/WebSocket, pause polling when `document.hidden`, fix `WorkspaceManager` `selectedId` dependency loop.
11. **P3-2: Error Boundaries, Accessibility, & Responsive Shell (`UX-003`)** — Wrap OS windows in React `ErrorBoundary`, update `Window.jsx` on viewport resize, add `aria-label`/`role` attributes, add `@media` rules, fix `SentinelHome.jsx` row and `NotificationCenter` labels.

### P4 — Optional Future Enhancements (Roadmap Modules 8–27)
12. **P4-1:** Execution Broker (`Mod 22`) + Policy Engine (`Mod 21`) -> Git Window (`Mod 8`) -> Multi-Machine (`Mod 25`) -> AI Center (`Mod 11–13`) -> Rakshak/Kavach (`Mod 18–20`).

---

## N. Final Engineering Verdict

1. **What is genuinely good about the project?**
   - Disciplined separation between Browser UI, Express Gateway, and Local Agent (`fileService.js` has zero `fs`/`child_process` imports).
   - Principled refusal to implement an arbitrary `/api/execute` shell endpoint; `fileProvider.js`'s `resolveSafePath()` is well-engineered for path-traversal defense, and `machineInfo.js` uses pure `os`/`fs.statfsSync` without spawning PowerShell/wmic.
   - Clean, responsive-feeling Desktop Window Manager (`windowStore.jsx` + `Window.jsx`) with zero external UI bloat.

2. **What is technically weak?**
   - Total absence of authentication/authorization on both Client->Gateway and Gateway->Agent boundaries (`SEC-001`).
   - Gateway calling `http://127.0.0.1:<port>` on `CapabilityServer` breaks the moment Gateway is hosted in the cloud (`render.yaml`) while the agent is on a user's PC (`ARCH-001`).
   - Tests directly mutate tracked `server/data/*.json` files (`TEST-001`).

3. **What is incomplete?**
   - Roughly 21 of the 28 planned modules (Modules 7B through 27: write ops, Git, GitHub, Notes, AI Center, System/Activity/Health/Snapshots, Rakshak security suite, Policy Engine, Execution Broker, Auth/Sessions, Security Hardening) are completely unimplemented.
   - Even within implemented modules: Mod 6 (`Projects`) lacks Git/VS Code/Explorer actions; Mod 7 (`FileManager`) lacks permission expiration, search, and download.

4. **What can fail in real-world usage?**
   - Deploying to Render (`render.yaml`) + running Agent at home: telemetry shows up, but opening File Manager fails with HTTP 500/connection error because Render cannot reach `127.0.0.1` on the user's PC.
   - Exposing the Gateway publicly without auth lets any visitor read `agent/.env` (`SEC-004`), re-bind a workspace to `C:\` (`SEC-002`), or trigger SSRF (`SEC-003`).
   - Opening a huge directory (e.g., `node_modules`) in `FileManager` synchronously blocks the agent event loop (`fileProvider.js`), potentially causing heartbeat timeouts and flipping the agent offline.
   - Switching workspaces while a project is selected in `FileManager` triggers a transient `400 WORKSPACE_PROJECT_MISMATCH` error (`UX-001`).

5. **What is unnecessarily complicated?**
   - `react-router-dom` (`<BrowserRouter>`) is bundled and mounted in `main.jsx` without any routes.
   - `WorkspaceManager` and `ProjectManager` duplicate `validateRootPath` and JSON atomic-save boilerplate across two separate stores instead of sharing one persistence/validation utility.
   - `Dashboard.jsx` and `SystemOverview.jsx` independently poll `/api/machine/info` every 5 seconds.

6. **What should be modified?**
   - Add P0 authentication (`AGENT_SECRET` + client session auth), host-enforced `ALLOWED_WORKSPACE_ROOTS`, sensitive dotfile denylist, and strict CORS/CSP/rate limits.
   - Replace `CapabilityServer` loopback callback with an outbound Agent-initiated WebSocket reverse tunnel (`ARCH-001`).
   - Isolate test data from `server/data/*.json`, untrack runtime JSON files, and convert `fileProvider.js` to async `fs.promises`.

7. **What should not be changed?**
   - Preserve the core 3-tier boundary (`Client -> Gateway -> Agent`) and the strict prohibition on arbitrary shell execution (`/api/execute`).
   - Preserve `agent/src/lifecycle.js`, `agent/src/identity.js`, `agent/src/machine/machineInfo.js`, `client/src/window/windowStore.jsx`, and `client/src/registry/appRegistry.js`.

8. **What prevents industry-grade maturity?**
   - Lack of authentication/authorization/audit logging, non-functional cross-network agent transport, synchronous blocking I/O, volatile JSON-file storage on ephemeral cloud hosting, zero client tests, and 8 unresolved dependency CVEs.

9. **What are the five most important improvements?**
   1. Implement end-to-end authentication (`AGENT_SECRET` + client session/JWT) and host-side `ALLOWED_WORKSPACE_ROOTS` (`SEC-001`, `SEC-002`).
   2. Replace `127.0.0.1` callback with an outbound WebSocket reverse tunnel from Agent to Gateway (`ARCH-001`) + eliminate SSRF (`SEC-003`).
   3. Block `.env`/secret dotfiles in `fileProvider.js`, tighten CORS/CSP/rate limits, and resolve the 8 `npm audit` vulnerabilities (`SEC-004`, `SEC-005`, `SEC-008`).
   4. Isolate test persistence from `server/data/*.json` (`TEST-001`, `DATA-001`) and add client + `CapabilityServer` tests.
   5. Convert `fileProvider.js` to async `fs.promises` with pagination and add request timeouts/backoff (`PERF-001`, `API-001`, `REL-001`).

10. **What would an experienced engineer criticize during a technical review?**
    - *"You deployed a public Render instance and labeled the dashboard 'Security Boundary Enforced' while every API endpoint—including file reading, workspace root binding, and agent endpoint registration—has zero authentication."*
    - *"Your Gateway tries to `fetch('http://127.0.0.1:...')` to reach a local Windows agent—that architecture fundamentally cannot work once the Gateway leaves localhost."*
    - *"Your automated tests pollute tracked Git data files (`server/data/workspaces.json` already has 5 leftover temp workspace entries) and your frontend has zero tests."*

---

## O. Audit Evidence and Limitations

### Files Inspected (Complete Source, Config, Docs & Tests)
- **Root & Docs:** `package.json`, `.env.example`, `.gitignore`, `render.yaml`, `README.md`, `KS_Sentinel_2.0_Master_Plan.md`, `.vscode/settings.json`, `docs/ARCHITECTURE.md`, `docs/DEVELOPMENT_RULES.md`, `docs/MODULES.md`, `docs/SECURITY_BOUNDARY.md`.
- **Scripts:** `scripts/README.md`, `scripts/start-dev.js`, `scripts/repair-index.js`.
- **Server (`server/`):** `.env.example`, `package.json`, `data/workspaces.json`, `data/projects.json`, `src/index.js`, `src/app.js`, `src/agentRegistry.js`, `src/workspaceStore.js`, `src/projectStore.js`, `src/fileService.js`.
- **Agent (`agent/`):** `.env.example`, `package.json`, `README.md`, `src/index.js`, `src/agent.js`, `src/config.js`, `src/identity.js`, `src/lifecycle.js`, `src/capabilities.js`, `src/health.js`, `src/machine/machineInfo.js`, `src/filesystem/fileProvider.js`, `src/transport/capabilityServer.js`, `src/transport/gatewayClient.js`. *(Note: `agent/.env` existence was observed in directory listing; its contents were intentionally NOT read).*
- **Client (`client/`):** `.env.example`, `package.json`, `index.html`, `vite.config.js`, `src/main.jsx`, `src/App.jsx`, `src/index.css` (partial), `src/registry/appRegistry.js`, `src/events/eventBus.js`, `src/notifications/NotificationCenter.jsx`, `src/shell/*` (`Desktop.jsx`, `TopBar.jsx`, `Dock.jsx`, `CommandBar.jsx`), `src/window/*` (`windowStore.jsx`, `WindowManager.jsx`, `Window.jsx`), `src/apps/*` (`DemoApp.jsx`, `SentinelHome.jsx`, `SystemOverview.jsx`, `dashboard/Dashboard.jsx`, `dashboard/dashboard.css`, `files/FileManager.jsx`, `files/fileManager.css`, `projects/ProjectManager.jsx`, `workspace/WorkspaceManager.jsx`).
- **Tests:** `tests/README.md`, `tests/server/health.test.js`, `tests/server/agent.test.js`, `tests/server/machineInfo.test.js`, `tests/server/workspace.test.js`, `tests/server/project.test.js`, `tests/server/files.test.js`, `agent/tests/agent.test.js`, `agent/tests/fileProvider.test.js`, `agent/tests/machineInfo.test.js`.

### Commands Executed & Evidence Summary
- `git -c safe.directory="..." status / branch / log / diff` -> Exit `0` (verified branch `main`, commit `453cc4c`, unstaged modifications in `server/data/projects.json` & `workspaces.json`).
- `node --test agent/tests/agent.test.js agent/tests/fileProvider.test.js agent/tests/machineInfo.test.js` -> Exit `0` (`21/21` pass).
- `node --test tests/server/health.test.js tests/server/agent.test.js tests/server/machineInfo.test.js` -> Exit `0` (`14/14` pass).
- `Push-Location client; npx vite build --outDir $env:TEMP\ks-sentinel-audit-dist --emptyOutDir` (temp dir deleted after verification) -> Exit `0` (`52 modules transformed`, built in `1.87s`).
- `node --check` across all `.js` files in `server/`, `agent/`, `scripts/`, `tests/` -> Exit `0`.
- `npm audit` -> Exit `1` (`8 vulnerabilities`: 3 moderate, 3 high, 2 critical).

### External References (Industry Evaluation)
- MeshCentral Documentation & Repository: https://ylianst.github.io/MeshCentralDocs/ | https://github.com/Ylianst/MeshCentral
- Apache Guacamole Manual: https://guacamole.apache.org/doc/gug/
- Teleport Zero-Trust Access Documentation: https://goteleport.com/docs/
- Puter Developer Documentation: https://docs.puter.com/

### Unverified Areas & Further Investigation Required
- `tests/server/workspace.test.js`, `tests/server/project.test.js`, and `tests/server/files.test.js` (excluded to preserve read-only rule on `server/data/*.json`).
- Live browser UI rendering, pointer drag/resize behavior, and live Render hosted instance (`https://ks-sentinel-server.onrender.com/`) behavior.
- Contents of `agent/.env` (excluded per secret-protection rule) and any untracked runtime environment variables on Render.
- Concurrency, memory stability, and throughput under sustained load.
