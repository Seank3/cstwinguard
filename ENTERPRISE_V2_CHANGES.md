# CST Platform Enterprise V2.0 — Changes, Security Model & Handover Notes

**Baseline:** `v1.0-prototype` (= `7d28847`, the original single-commit prototype)
**This release:** branch `v2-enterprise`, built strictly as an in-place upgrade of the
original codebase — same `frontend/` + `backend/` + `deploy/aws-ec2/` structure, same
12 views, same visual identity ("Calm Operational Precision"), same seeded demo dataset,
same audit hash format. **No component was rebuilt from scratch**; nothing was renamed
cosmetically. The original phenomenon is recognisably the same CST Platform, hardened.

> Telemetry and operational data remain **simulated** in this deployment and are labelled
> `source: "SIMULATED"` in APIs and UI. V2.0 makes the *platform around* that simulation
> production-shaped (auth, DB, approvals, audit, deployment). It does not fabricate live
> integrations: Advancis/WinGuard, SAP/ServiceNow, cameras and actuators are still not
> connected, and the software says so at every point where the prototype already did.

---

## 1. What was found in v1.0 (Stage 1–2 audit, summarised)

The prototype's demo logic was real code (FastAPI + SQLite + React/TS + Three.js), but it had
**no authentication or authorisation at all**: identity was self-asserted `actor` strings in
request bodies (trusted and written to the audit log), the "4-Eyes/FIDO2" check accepted any
string ≠ initiator plus any 4-character PIN, RBAC was an editable matrix anyone could PATCH,
and destructive demo endpoints (`/api/demo/reset`, simulated alarm-storm) were open.
CORS defaulted to `*`, the WebSocket was unauthenticated, the audit chain lived in a writable
SQLite file any DB writer could rewrite wholesale, and there were no tests.

## 2. Backend changes (`backend/`)

### New modules
| File | Purpose |
|---|---|
| `config.py` | Fail-closed env config. Production refuses to start with demo mode on, wildcard CORS, SQLite, missing audit/TOTP keys, or insecure cookies. |
| `security.py` | Argon2id password hashing; hashed-token helpers; TOTP enrol/verify with secrets encrypted at rest (Fernet). |
| `auth.py` | Sessions (httpOnly cookie / Bearer), login + throttling/lockout, TOTP MFA login, WebAuthn registration/login, password change/reset, user administration, WS tickets, permission derivation. |
| `approvals.py` | Genuine four-eyes workflow + Tier-3 execution (below). |
| `realtime.py` | WebSocket hub extracted from `main.py` (behaviour preserved). |
| `migrations/{sqlite,postgres,common}/*.sql` | Versioned migrations `0001` initial schema → `0002` auth/approvals → `0002b` autoincrement tables → `0003` indexes → `0004` audit append-only triggers. Tracked in `schema_versions`. |
| `tests/test_enterprise_v2.py` | 24 pytest tests (see §7). |
| `.env.example`, `requirements-dev.txt` | Documented configuration; dev-only test deps. |

### `database.py` — PostgreSQL + migrations, SQLite preserved
- Dialect adapter: `CST_DATABASE_URL=postgresql://…` selects PostgreSQL (psycopg); otherwise
  the original SQLite file behaviour is unchanged. Existing `?`-placeholder SQL is translated
  for PostgreSQL; rows normalise to dicts. Handler code is dialect-agnostic.
- Inline `CREATE TABLE` replaced by the migration runner; seed-if-empty data loading retained
  (identical seed rows). Added FKs the prototype implied but never declared, plus indexes
  (audit by time/actor/action, assets/incidents filtering, sessions/approvals lookups).
- `append_audit()` unchanged in hash format (**v1 audit chains remain verifiable**), gain­ing
  an optional `tenant_id`; PostgreSQL uses `RETURNING seq_id`.
- `seed_users()`: idempotent first-boot accounts — bootstrap CISO admin from
  `CST_BOOTSTRAP_ADMIN_*`, plus demo users **only** in demo mode (`CST_SEED_PASSWORD`).

### `main.py` — every route authenticated & authorised
- All `/api/*` handlers now require a session (`Depends(get_current_user)`) and check a
  server-side permission derived from the user's `rbac_roles` row: tier0 read, tier1 SOP,
  tier2 soft actions, tier3 four-eyes, `rbac_admin`, `audit_read`.
- **Body `actor`/`actor_role` fields are ignored for identity and audit** (accepted for
  request-shape compatibility). Audit entries now carry the real username/role.
- CORS: explicit allowlist from config (localhost defaults in dev; production validation
  rejects `*`), credentials only with an explicit list, explicit methods/headers.
- New `SecurityHeadersMiddleware` (CSP, HSTS in prod/https, nosniff, frame, referrer,
  permissions) and `RateLimitMiddleware` (per-IP sliding windows; login additionally
  throttled per-username with account lockout in `auth.py`).
- RBAC PATCH: CISO/Admin only; the column name now goes through a static allowlist map
  (the v1 f-string, though regex-guarded, is gone). EN54-write immutability kept.
- Audit: `GET /api/audit` + exports restricted to `audit_read` (CISO + supervisor roles);
  `GET /api/audit/verify` honours `simulate_tamper_seq` **only** in demo mode and reports
  the latest checkpoint signature status; **new** `POST /api/audit/checkpoint` +
  `GET /api/audit/checkpoints` (HMAC-signed chain heads, `CST_AUDIT_HMAC_KEY`).
- Demo endpoints: `POST /api/demo/reset`, `POST /api/simulate/alarm-storm` return **404**
  unless `CST_DEMO_MODE=true`, and require CISO/Admin even then.
- WebSocket `/ws/telemetry`: requires session cookie **or** 60-second single-use ticket
  (`POST /api/auth/ws-ticket`); Origin allowlist enforced when present; server tracks
  client ping/pong liveness (~45 s idle → close 4408; unauthenticated → 4401, bad origin → 4403);
  payloads labelled `source: "SIMULATED"`.
- Health endpoint reports `env`, `demo_mode`, `database_dialect` honestly.

## 3. Authentication & authorisation (new)

- **Passwords:** Argon2id; ≥12 chars; never stored/logged in plaintext.
- **Sessions:** opaque tokens, SHA-256 hashes stored in `sessions`; httpOnly + Secure
  (config) + SameSite=Lax cookies (or `Authorization: Bearer` for API clients);
  per-session logout and per-user revocation; expiry from `CST_SESSION_TTL_HOURS`.
- **Throttling:** failed-attempt window (10/15 min → 429), lockout after 5 failures
  (15 min), generic errors, dummy-hash timing equalisation for unknown users.
- **TOTP MFA:** enrol/confirm/disable in IAM settings; login becomes password → pending
  challenge (5 min) → TOTP. Secrets Fernet-encrypted (required key in production;
  dev fallback is explicitly marked and warned).
- **WebAuthn/FIDO2:** registration, passwordless login, and four-eyes step-up assertions
  (pywebauthn `>=2,<4`); server-side single-use challenges (5 min), sign-count tracking,
  RP ID/origins from config. **Requires an HTTPS origin** (or localhost) and a real
  authenticator to exercise end-to-end — option generation is covered by tests; the full
  ceremony must be validated on your domain with a hardware/platform key (see §8).
- **Password reset:** single-use hashed tokens (60 min), delivery via configured SMTP
  (`CST_SMTP_*`); resets revoke all sessions. Without SMTP configured, tokens are created
  and audit-logged but not delivered (demo mode shows them locally, labelled demo-only).
- **User administration:** CISO/Admin creates/updates/disables users, changes roles,
  revokes sessions — all audit-logged. You cannot deactivate yourself.

## 4. Four-eyes approvals (new, `approvals.py`)

1. Initiator (tier-3) creates an approval bound to a SHA-256 payload hash of
   asset+command+justification+incident+initiator (15-min request expiry).
2. Approver must be a **different** tier-3 user; self-approval is rejected by user ID at
   step-up, approval and execution. Approver completes fresh step-up **bound to this
   approval**: WebAuthn assertion (UV required), TOTP, or password re-entry.
3. Approve requires step-up ≤5 min old. Execute requires `APPROVED`, payload-hash match,
   executor = initiator or approver, within 5 min of approval, and consumes the approval
   exactly once (status-conditional UPDATE — replay/race-safe).
4. EN54/life-safety assets never enter the flow: execution attempts are hard-blocked
   (403 `EN54_READ_ONLY_INTERLOCK`, v1 response shape) and audit-logged P1.
5. Legacy fields (`actor_1`, `actor_2`, `fido2_pin`) are accepted but **ignored** — a
   PIN-only request now fails with "approval required" (covered by test).
   Actuation remains simulated and says so (`EXECUTED_SIMULATED`).

Frontend: the modal now drives the real two-person flow (request → hand over by signing
out → second user steps up + approves + executes, polling for status). In **static demo
mode only**, the old simulated modal remains, bannered as providing no real authentication.

## 5. Audit Vault — tamper-evidence, honestly stated

- Hash chain (`prev_hash|tenant|ts|actor|approver|action|target|payload`, SHA-256) is
  **byte-compatible with v1.0**; verification recomputes every row.
- DB-level append-only: SQLite triggers / PostgreSQL trigger reject UPDATE/DELETE on
  `audit_log_worm` (migration `0004`).
- HMAC-signed checkpoints (`CST_AUDIT_HMAC_KEY`, key-id tracked) let you anchor chain heads
  **outside** the database (recommended: S3 Object Lock — runbook in the AWS guide).
  Tampering with DB *and* keys can still forge history; the design goal is that tampering
  is **detectable and attributable**, not a claim of absolute immutability.
- Audit reads are permission-gated; audit-proof export wording corrected accordingly.

## 6. Frontend changes (`frontend/src/`)

Preserved: all 12 views, layout, theme, Three.js twin, charts, command palette, exports.
- `api.ts`: cookies on all requests; public `/healthz` mode probe (overview is now
  authenticated); `401 → cst:unauthorized` event; auth/MFA/WebAuthn/user-admin/approval/
  WS-ticket/checkpoint methods; WebSocket URL accepts the single-use ticket.
- `App.tsx`: persona dropdown **removed** — header shows the real signed-in user + sign-out;
  unauthenticated live mode renders the new login screen; static mode synthesises a clearly
  labelled demo identity. WebSocket connects only when authenticated, sends 15 s pings,
  answers server pings, reconnects with a fresh ticket.
- New `components/LoginView.tsx` (password, TOTP second factor, WebAuthn sign-in, reset flow)
  and `components/webauthn.ts` (browser credential JSON plumbing).
- `FourEyesModal.tsx`: genuine flow above (live) / legacy simulation (static, labelled).
- IAM view: honest copy, plus **Security settings** (TOTP enrol via provisioning URI/secret,
  security-key registration/removal) and **User administration** for CISO/Admins
  (create user, enable/disable, revoke sessions).
- Alarm-storm button now explains the demo/admin gating instead of failing silently.

## 7. Tests & verification (Stage 8 — actually run)

```text
backend/.venv/bin/python -m pytest backend/tests -q     → 24 passed
frontend: npx tsc --noEmit                              → clean
frontend: npm run build                                 → success (bundle into backend/static_web)
PostgreSQL DDL: every migration parsed by libpg_query (pglast) → OK
Bash deploy scripts: bash -n                            → OK ; compose YAML parses
```

Coverage highlights: unauthenticated 401s, generic login errors, session revocation,
RBAC denials (operator vs CISO), EN54 immutability, body-actor spoofing ignored in audit,
admin user lifecycle + password policy, single-use password reset, TOTP enrol→MFA login,
full four-eyes flow (SoD, step-up gate, payload-binding, exactly-once + replay 409),
legacy-PIN rejection, EN54 block logged, checkpoint signing/verification, WS ticket
auth + single-use, WebAuthn options gating/RP resolution, PG placeholder translation,
production-config fail-closed validation, demo-endpoint gating.

**Not verified here (no server in the build sandbox — stated plainly):** a live PostgreSQL
server run (only client tools were installed; no sudo/apt server). The PG path is covered by
DDL parsing + adapter unit tests + the identical-logic SQLite suite, and
`deploy/docker/docker-compose.yml` + the AWS runbook give the one-command live-PG smoke
test to run before operating on real PostgreSQL. WebAuthn ceremonies likewise need a real
authenticator on an HTTPS origin.

## 8. API changes (complete list — everything else is compatible)

| Change | Detail |
|---|---|
| **Auth required** | All `/api/*` (except `/healthz`, login/MFA/reset endpoints) now return 401 without a session, 403 without the permission. Frontend sends the cookie automatically. |
| `actor*` fields ignored | `actor`, `actor_role`, `actor_1/2`, `fido2_pin` remain accepted in request schemas but no longer establish identity. Audit actors are the session user. |
| `POST /api/commands/execute` | Now requires `approval_id` for non-EN54 assets (see §4). Response gains `approval_id`; EN54 403 shape unchanged. |
| New endpoints | `/api/auth/*` (login, MFA, WebAuthn, reset, users, WS ticket), `/api/commands/approvals*`, `/api/audit/checkpoint(s)`. |
| `/api/audit/verify` | `simulate_tamper_seq` honoured only with `CST_DEMO_MODE=true`; adds `latest_checkpoint`, `simulated_tamper_honoured`, optional `warning`. |
| Demo endpoints | 404 unless demo mode; CISO/Admin only even then. |
| Copilot/health/telemetry | Additive `source`/`env`/`demo_mode`/`database_dialect` fields; Copilot actor is now the session user. |

## 9. Deployment (AWS EC2 kit updated)

`install_ubuntu.sh` now installs PostgreSQL, creates the `cst_platform` DB/`cst_app` role,
generates secrets + bootstrap admin into `/etc/cst-platform.env` (0600), installs the systemd
unit with `EnvironmentFile`, daily `pg_dump` backups (`backup_postgres.sh`, SHA-256 sidecars,
14-day retention) and drops Nginx Basic Auth (retired) and the sudo-password auth jail.
`update_app.sh` backs up PostgreSQL before updating. `nginx-cst.conf` keeps WS upgrade +
rate-limit zones. Full procedure, checkpoint anchoring, restore drill and rollback:
**`deploy/aws-ec2/AWS_DEPLOY_GUIDE.md` → "Enterprise V2.0 production runbook"**.
Local PostgreSQL dev stack: `deploy/docker/docker-compose.yml`.

## 10. Known limits (no unverified claims)

- **Single-process hub:** `--workers 1` retained (in-memory WS hub + simulator). Multi-instance
  needs an external fan-out (e.g. Redis) — future work, not claimed now.
- **Single-tenant model:** `tenant_id` exists on users/sessions/approvals/audit and site-scope
  text is preserved, but cross-customer row-level tenancy is not implemented in V2.0.
- **Simulated operations:** telemetry, Copilot (rule-based), predictive curves, workflow traces,
  CMMS tickets, cameras and actuation are simulations, labelled as such. No live Advancis/SAP/
  ServiceNow/RTSP integration exists; the Advancis connector remains blocked-by-design.
- **WebAuthn/PG live verification** must be run on your infrastructure (§7) before operational reliance.
- Static Netlify demo remains **unauthenticated by design** (browser-only); never use it for real operations.

## 11. Exporting to GitHub

This workspace has no GitHub write access (the Arena GitHub connector is unsupported here and
no credentials may be shared in chat). The upgraded tree is delivered as a git bundle/archive
containing the original history (`v1.0-prototype` tag preserved) plus `v2-enterprise` commits.
Push it yourself, e.g.:

```bash
git clone cst-platform-enterprise-v2.bundle cst-v2 && cd cst-v2
git remote add origin https://github.com/Seank3/cstwinguard.git
git push origin v2-enterprise          # review, then merge to main on GitHub
git push origin v1.0-prototype         # optional: preserve the baseline tag remotely
```
