# CST – Connected Systems Technology (Interactive Demo / Prototype v1.0)

> **Provisional Working Title · Clean-Room Prototype · Simulated Telemetry**  
> CST is an independent, original software concept. All sensor readings, camera feeds, and incident records in this prototype are **simulated**. CST is **not** currently integrated with Advancis WinGuard and assumes zero access to private APIs or proprietary SDKs; the conceptual AOP coexistence card explicitly observes Clause 4.7 non-substitution terms.

## CST Platform Enterprise V2.0 (branch `v2-enterprise`)

The prototype above was upgraded **in place** (same codebase, views, branding and APIs where practical) into a production-shaped platform. The original release is preserved as git tag **`v1.0-prototype`**. Start with **[ENTERPRISE_V2_CHANGES.md](ENTERPRISE_V2_CHANGES.md)** for the full change list, security model and honest limitations.

**What is real in V2.0:** per-user accounts (Argon2id), server-side sessions with revocation, login throttling/lockout, TOTP MFA, WebAuthn/FIDO2 (registration, passwordless login, step-up), server-side RBAC on every endpoint, PostgreSQL with versioned migrations (SQLite retained for dev/demo), genuine four-eyes approvals (second authenticated user + step-up, self-approval rejected, exactly-once execution), append-only audit triggers + HMAC-signed checkpoints, authenticated WebSocket (short-lived ticket + heartbeat + origin check), fail-closed CORS/config, in-app rate limiting/security headers, and a pytest suite (`backend/tests/`, 24 tests).

**What remains simulated (labelled as such in the UI and APIs):** all telemetry/incident/asset data, the Copilot (rule-based), predictive curves, workflow dry-runs, CMMS ticket numbers, camera tiles — and the physical actuation itself (`EXECUTED_SIMULATED`). The Advancis AOP connector remains **CONCEPTUAL / NOT INTEGRATED** and hard-blocked. Static (Netlify) mode remains a browser-only demo: unauthenticated, with simulated four-eyes, and is clearly bannered as such.

**Run (live backend, demo accounts):**
```bash
cd backend && python3 -m venv .venv && .venv/bin/pip install -r requirements-dev.txt
cd ../frontend && npm ci && npm run build          # bundles into backend/static_web
cd ../backend && CST_DEMO_MODE=true CST_SEED_PASSWORD='ChangeMe-Demo-2026!' \
  CST_AUDIT_HMAC_KEY="$(openssl rand -hex 32)" \
  .venv/bin/uvicorn main:app --host 0.0.0.0 --port 8000   # → http://localhost:8000
# Demo logins (demo mode only): k.weber (operator) · s.hartmann (supervisor) ·
# e.vogel (CISO) · m.lindner (facilities) · exec.viewer — password = CST_SEED_PASSWORD.
# Production: CST_ENV=production + CST_DATABASE_URL=postgresql://… (see backend/.env.example);
# local PostgreSQL stack: deploy/docker/docker-compose.yml. Tests: backend/.venv/bin/python -m pytest backend/tests -q
```

## Architecture (Dual-Mode Ready)
- **Standalone Static Mode (Netlify):** Configured via `netlify.toml`. When hosted without a Python backend, the React SPA automatically activates its built-in browser simulation engine (`frontend/src/staticBackend.ts` with pure-JS SHA-256 WORM hash-chaining, `localStorage` state persistence, prompt-injection firewall, 4-Eyes SoD validation, EN54 interlock, and client-side XML/CSV/JSON exports).
- **Full-Stack Live Mode (AWS EC2 / Local):** Python 3 + **FastAPI** (OpenAPI 3.1 at `/api/docs`, authenticated in V2) + authenticated WebSocket `/ws/telemetry` + **PostgreSQL** in production (SQLite WAL for local dev) with a server-side SHA-256 hash-chained `audit_log_worm` table, append-only DB triggers and HMAC-signed checkpoints. See the Enterprise V2.0 section above.
- **Frontend (`/frontend`):** **React 18 + TypeScript + Vite 6 + Tailwind CSS + Three.js (WebGL2) + Recharts + Lucide** implementing all **12 primary enterprise interfaces** in the *Calm Operational Precision* dark operational design system (`#0B1220` / `#111C2E` / `#0EA5A4`) plus a Daylight tablet mode toggle.

## All 12 Primary Interfaces Included
1. **01 · Executive Overview** — Portfolio KPIs, interactive multi-site vector map, 14-day AI noise-reduction chart, governance posture.
2. **02 · Live Ops Command Centre** — Correlated alarm queue, interactive 2D CAD floor plan (`L0`/`L1`/`L2` + domain layers), 3 live procedural Canvas camera tiles, dynamic guided SOP checklist, **4-Eyes FIDO2** modal & **EN54 hard-block** test.
3. **03 · AI Intelligence & Sovereign Copilot** — 24h anomaly + `+4h` forecast chart, Temporal GNN correlation subgraph, grounded RAG Copilot (`Tier 0 Read-Only`) with clickable inline citations & **prompt-injection firewall**.
4. **04 · 3D Digital Twin Explorer** — Real interactive **Three.js WebGL2** 3-floor campus building (drag orbit, wheel zoom, floor slice, Exploded View, heatmap, FOV cones, **3D Blast-Radius arcs**, **24h DVR time-scrubber**, plus 2.5D SVG fallback).
5. **05 · Incident Management Centre** — Live **KRITIS-DachG 24h countdown**, Evidence Vault, and **SHA-256 WORM Audit Chain Verifier** (incl. non-destructive 1-bit tamper test).
6. **06 · Device & Infra Registry** — Faceted filter, inline **Brick v1.4 ontology tagger**, CVE & NDAA §889 badges, EN54 lock test.
7. **07 · Automation Workflow Builder** — Draggable **Temporal DAG** node canvas + live animated **Dry-Run Trace Simulator** (Approved vs. Safe Timeout Halt).
8. **08 · Predictive Maintenance & ESG** — Weibull failure probability + `P10–P90` bands, SHAP feature weights, 1-click simulated SAP PM / ServiceNow ticket sync.
9. **09 · Integration Marketplace** — Sandboxed OCI connector catalog with **CycloneDX SBOM modal** and explicitly marked **CONCEPTUAL / NOT INTEGRATED** Advancis AOP card (Clause 4.7 notice).
10. **10 · Users, Orgs & RBAC Matrix** — Interactive Tier 0–3 permission matrix with immutable EN54 write lock.
11. **11 · Reports & Analytics** — Downloadable KRITIS-DachG XML draft, Incident CSV, Audit Proof JSON, print layout, and OpenAPI docs link (when FastAPI backend is active).
12. **12 · System Health & Admin** — Live throughput/latency telemetry, **Simulate Edge WAN Disconnect (72h WAL Buffer + Zero-Loss Replay)**, and Demo DB Reset.

---

## Deploy on Netlify (Static / Auto-Simulation)
1. In **Netlify → Add new site → Import an existing project → GitHub**, select this repository (`Seank3/cstwinguard`).
2. Netlify reads `netlify.toml` automatically:
   - **Build command:** `cd frontend && npm ci --no-audit --no-fund && npm run build`
   - **Publish directory:** `backend/static_web`
   - **Node version:** `20`
3. Click **Deploy site** — all 12 views, SHA-256 audit verification, 3D Twin, Copilot injection firewall, 4-Eyes modal, and exports work immediately in the browser (`BROWSER SIM LIVE` indicator in sidebar).

*(Optional: To connect your Netlify site to a live FastAPI backend on AWS EC2, uncomment the `/api/*` redirect in `netlify.toml` or set `VITE_API_BASE=https://your-backend-domain`.)*

## Deploy Full-Stack on AWS EC2 (Ubuntu 24.04 + Nginx + systemd)
See **`deploy/aws-ec2/AWS_DEPLOY_GUIDE.md`** for full instructions (includes `install_ubuntu.sh`, Nginx Basic Auth, WebSockets, Let's Encrypt Certbot HTTPS, UFW, Fail2Ban, and daily SQLite WAL backups).

## Local Full-Stack Run Instructions
```bash
# 1. Install backend dependencies
pip install -r backend/requirements.txt

# 2. Build frontend static bundle into backend/static_web
cd frontend && npm ci && npm run build

# 3. Start unified FastAPI server (REST + WebSocket + SPA)
cd ../backend && uvicorn main:app --host 0.0.0.0 --port 8000
```
Open `http://localhost:8000` (Swagger OpenAPI docs at `http://localhost:8000/api/docs`).
