# KS Sentinel 2.0

**KS Sentinel 2.0** is a web-based Virtual Operating Environment designed to provide secure, controlled remote access to authorized local-machine resources, development environments, system state, AI services, and cybersecurity capabilities.

🔗 **[Live Demo](https://ks-sentinel-server.onrender.com/)** *(Active instance: [ks-sentinel-2-0.onrender.com](https://ks-sentinel-2-0.onrender.com/))* · **[GitHub Repository](https://github.com/Tushar8767/KS_Sentinel_2.0)**

> [!IMPORTANT]
> **Status:** v2.0.0 Stable Release Baseline  
> Phases 0–5 implemented and verified (Modules 0–8, 11, 14–17, 21–22, 24–27 core foundations) with 15 Web OS applications, outbound authenticated WebSocket Agent tunnel, Policy Engine, Execution Broker, and 237 passing automated tests.

---

## High-Level Architecture

```text
CLIENT (React + Vite)
        ↓ HTTP / API
SERVER GATEWAY (Node.js + Express)
        ↓ Secure Capability Broker (IPC / WS)
LOCAL SENTINEL AGENT (Windows Service / App)
        ↓
AUTHORIZED LOCAL MACHINE CAPABILITIES
```

---

## Directory Structure

```text
KS_Sentinel_2.0/
├── client/          # Frontend React + Vite Virtual OS application
├── server/          # Express API & Secure Gateway
├── agent/           # Local Sentinel Agent (Windows host application space)
├── docs/            # Architectural & Governance Documentation
├── scripts/         # Development and build helper scripts
├── tests/           # Integration & automated test scripts
├── .env.example     # Environment template
├── .gitignore       # Git ignore specifications
├── package.json     # Workspace root configuration
└── README.md        # Project landing page
```

---

## Core Principles

1. **Local-first** — Control remains on the user's host machine.
2. **Least privilege** — Grant only explicit, granular access.
3. **Explicit authorization** — User defines exactly what paths and operations are permitted.
4. **No unrestricted filesystem access** — Sandboxed access to authorized folders only.
5. **No unrestricted shell execution** — Pre-defined capability APIs instead of arbitrary terminal commands.
6. **AI is not authority** — AI cannot self-grant permissions or execute administrative actions.
7. **Sensitive actions require policy and authorization** — Multistep validation for non-trivial actions.
8. **Modular architecture** — 28 strict modules (0 through 27) built sequentially.
9. **Clear frontend/backend/agent boundaries** — Distinct responsibilities and network boundaries.
10. **Every major module must be independently testable** — End-to-end and unit testing required per module.

---

## Documentation

Comprehensive documentation is available in the [`docs/`](./docs/) directory:

- [KS_SENTINEL_PRODUCT_AND_IMPLEMENTATION_SPECIFICATION.md](./KS_SENTINEL_PRODUCT_AND_IMPLEMENTATION_SPECIFICATION.md) — Complete product specification, implemented feature inventory, and security verification baseline.
- [ARCHITECTURE.md](./docs/ARCHITECTURE.md) — System boundaries, components, execution broker, trust pipeline.
- [MODULES.md](./docs/MODULES.md) — The locked 0–27 module roadmap.
- [SECURITY_BOUNDARY.md](./docs/SECURITY_BOUNDARY.md) — Sandbox limits, Local Agent rationale, capability model.
- [DEVELOPMENT_RULES.md](./docs/DEVELOPMENT_RULES.md) — Governance lifecycle: `DESIGN → IMPLEMENT → TEST → SECURITY TEST → BUILD → GIT COMMIT → LOCK MODULE → NEXT MODULE`.

---

## Getting Started

### Prerequisites
- Node.js (v18+)
- npm (v9+)

### Installation

Install dependencies across workspace packages:
```bash
npm install
```

### Running the Project

#### 1. Start Backend & Frontend (Gateway + Web OS Client)
```bash
npm run dev
```
- **Frontend (Client Web OS):** `http://localhost:5173`
- **Backend (Server Gateway):** `http://localhost:5000` (`http://localhost:5000/api/health`)

#### 2. Start Local Sentinel Agent (separate terminal)
```bash
npm run agent
```

#### Individual Services (Optional)
- **Client only:** `npm run dev:client` (`http://localhost:5173`)
- **Server only:** `npm run dev:server` (`http://localhost:5000/api/health`)

### Build & Production Start
```bash
npm run build
npm start
```

### Testing & Verification
```bash
npm test
```

