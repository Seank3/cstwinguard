# Deploying CST Platform on AWS EC2 (`cst.ddns.net`)

**Stack (Enterprise V2.0):** Ubuntu 24.04 LTS · Python `venv` + FastAPI/Uvicorn (`systemd`) · **PostgreSQL** (production DB, versioned migrations) · Nginx reverse proxy (WebSocket upgrade & rate limiting) · **Application-level authentication** (Argon2id accounts, server-side sessions, TOTP + WebAuthn/FIDO2 MFA, server-side RBAC — Nginx Basic Auth retired) · Free **Let's Encrypt HTTPS** (`certbot`) · **No-IP** Dynamic DNS (`cst.ddns.net`) · UFW + Fail2Ban · Daily `pg_dump` backups with SHA-256 checksums.

> **Upgrading from the v1.0 prototype guide?** Read the [Enterprise V2.0 runbook](#enterprise-v20-production-runbook--read-this-first) at the end of this document — it supersedes the Basic Auth / SQLite steps below wherever they conflict.

> **No Docker required.** Everything is included and pre-compiled inside `/home/user/cst-platform-aws-bundle.tar.gz` (so you do **not** need to install Node.js or run heavy builds on EC2 unless you choose `--rebuild-frontend`).

---

## Architecture on EC2

```
Browser (https://cst.ddns.net + wss://cst.ddns.net/ws/telemetry)
   │  Ports 80 / 443 only (UFW + AWS Security Group)
   ▼
Nginx (Let's Encrypt TLS · Rate Limits · Fail2Ban · Static /assets/ cache)
   │  Localhost only (127.0.0.1:8000 — never exposed publicly)
   ▼
systemd: cst-platform.service (unprivileged user `cst`, --workers 1, ProtectSystem=strict)
   │  FastAPI REST (/api/*, authenticated) · OpenAPI (/api/docs, authenticated) · WebSocket (/ws/telemetry, ticket-authenticated) · React SPA
   ▼
PostgreSQL (cst_platform DB) + SHA-256 Hash-Chained WORM Audit Log
   ├─ Secrets/config only in /etc/cst-platform.env (0600)
   └─ Automated daily pg_dump -> /var/backups/cst-platform/ (14-day retention, SHA-256 sidecars)
```

---

## Step 1 — Launch an AWS EC2 Instance

In the **AWS Console → EC2 → Launch instance**:

| Setting | Recommended Value | Notes |
|---|---|---|
| **Region** | `eu-central-1` (Frankfurt) or `af-south-1` (Cape Town) | `eu-central-1` aligns with DACH/EU demo narrative & low pricing; `af-south-1` is closer if most viewers are in East/Southern Africa. |
| **Name** | `cst-platform-demo` | |
| **AMI** | **Ubuntu Server 24.04 LTS (HVM), 64-bit (x86)** | |
| **Instance Type** | **`t3.small`** (2 vCPU, 2 GB RAM) | Recommended. `t3.micro` (1 GB RAM) also works when using the pre-compiled frontend bundle. |
| **Key Pair** | Create/select `.pem` key (e.g. `cst-ec2.pem`) | Run `chmod 400 cst-ec2.pem` on your laptop. |
| **Storage** | **20 GB `gp3`** | Plenty for OS, logs, Python venv, and 14-day DB backups. |
| **Security Group** | Inbound rules: | **Do NOT open port 8000.** |
| | • **SSH (`22`)** → **My IP** | Lock SSH to your IP only. |
| | • **HTTP (`80`)** → `0.0.0.0/0` (and `::/0` if IPv6) | Needed for Let's Encrypt renewal & redirect to HTTPS. |
| | • **HTTPS (`443`)** → `0.0.0.0/0` (and `::/0` if IPv6) | Main encrypted site access (gated by Basic Auth). |

### Allocate & Associate an Elastic IP (Strongly Recommended)
Without an Elastic IP, stopping and starting your EC2 instance assigns a new public IP and breaks `cst.ddns.net`.
1. Go to **EC2 → Network & Security → Elastic IPs → Allocate Elastic IP address**.
2. Select the new Elastic IP → **Actions → Associate Elastic IP address** → choose `cst-platform-demo`.
3. Copy that IP (referred to below as `<YOUR_ELASTIC_IP>`).

*(Estimated monthly cost in `eu-central-1`: `t3.small` ~$17/mo + 20 GB gp3 ~$1.90/mo + public IPv4 ~$3.60/mo ≈ **$22–$24/mo**; `t3.micro` ≈ **$13–$15/mo**.)*

---

## Step 2 — Point `cst.ddns.net` in No-IP

1. Log in to **https://my.noip.com** → **Dynamic DNS → No-IP Hostnames**.
2. Click **Modify** next to **`cst.ddns.net`**.
3. Set **Record Type** = `DNS Host (A)` and **IPv4 Address** = `<YOUR_ELASTIC_IP>`.
4. Save changes. Wait ~60 seconds and verify from your terminal:
   ```bash
   dig +short cst.ddns.net @1.1.1.1
   ```
   It should return `<YOUR_ELASTIC_IP>`.

> **No-IP Free Plan Reminder:** Free `.ddns.net` hostnames require clicking a confirmation link emailed by No-IP every **30 days** to stay active (or upgrade to Enhanced Dynamic DNS to disable expiry).
>
> **If you skip Elastic IP:** Install the official No-IP DUC v3 client on Ubuntu (`https://www.noip.com/download?page=linux`) so the instance auto-updates `cst.ddns.net` whenever its dynamic IP changes.

---

## Step 3 — Upload the Deployment Bundle to EC2

Download **`cst-platform-aws-bundle.tar.gz`** from this workspace to your computer, then upload it to your EC2 instance:

```bash
# 1. Restrict SSH key permissions (macOS/Linux)
chmod 400 ~/Downloads/cst-ec2.pem

# 2. Upload the pre-built deployment bundle
scp -i ~/Downloads/cst-ec2.pem \
  ~/Downloads/cst-platform-aws-bundle.tar.gz \
  ubuntu@<YOUR_ELASTIC_IP>:~/

# 3. SSH into your EC2 server
ssh -i ~/Downloads/cst-ec2.pem ubuntu@<YOUR_ELASTIC_IP>
```

*(Windows users can run the exact same `scp` and `ssh` commands in PowerShell, or upload with WinSCP.)*

---

## Step 4 — Run the One-Command Installer

On the EC2 instance:

```bash
tar -xzf ~/cst-platform-aws-bundle.tar.gz
cd ~/cst-platform
sudo ./deploy/aws-ec2/install_ubuntu.sh
```

The script automatically:
1. Installs Python `venv`, PostgreSQL, Nginx, Certbot, UFW, and Fail2Ban.
2. Creates an isolated system user `cst`, the PostgreSQL database/role (`cst_platform` / `cst_app` own instance), and installs the app into `/opt/cst-platform` (read-only).
3. Prompts you for the **initial CISO admin username/password** (used once to seed the first account), generates database/audit/TOTP secrets, and writes `/etc/cst-platform.env` (mode `0600`). There is no `.htpasswd` in V2 — users are managed in the app's Users & RBAC screen.
4. Installs and starts **`cst-platform.service`** (`systemd`, bound strictly to `127.0.0.1:8000`, auto-restart enabled).
5. Installs **Nginx** with WebSocket upgrade headers (`/ws/telemetry`), rate limiting, gzip compression, and security headers.
6. Enables **UFW** (ports `22`, `80`, `443` only) and **Fail2Ban** (SSH brute-force; application logins are throttled/locked out in `auth.py` and audit-logged).
7. Schedules daily PostgreSQL backups (`pg_dump`, gzipped + SHA-256 sidecar) to `/var/backups/cst-platform/` (14-day retention).
8. Checks whether `cst.ddns.net` resolves to your EC2 IP and automatically runs **Certbot** to issue and enable a free **Let's Encrypt HTTPS** certificate with automatic renewal!

> **Note:** If DNS hadn't finished propagating during Step 4, just run this single command a few minutes later:
> ```bash
> sudo certbot --nginx -d cst.ddns.net --redirect --hsts
> ```
>
> **Want to compile React directly on EC2 instead of using the pre-built bundle?**
> Add `--rebuild-frontend` (requires `t3.small` / ≥2 GB RAM, or a 2 GB swap file on `t3.micro`).

---

## Step 5 — Verify Your Live Site

1. Open **`https://cst.ddns.net`** in your browser.
2. Sign in with the **bootstrap CISO admin** account created by the installer (then change the password and remove the bootstrap password from `/etc/cst-platform.env`).
3. Confirm in the bottom-left sidebar that **`WS STREAM LIVE`** turns green (proving `wss://cst.ddns.net/ws/telemetry` WebSocket proxying works over HTTPS with the short-lived ticket issued after sign-in).
4. Optional checks on the EC2 server:
   ```bash
   # Service status & live logs
   sudo systemctl status cst-platform
   sudo journalctl -u cst-platform -n 30 --no-pager

   # Verify Nginx config & HTTPS certificate auto-renewal
   sudo nginx -t
   sudo certbot renew --dry-run

   # Verify port 8000 is bound ONLY to 127.0.0.1 (not publicly reachable)
   ss -tlnp | grep 8000
   ```

---

## Day-2 Operations Cheat Sheet

| Task | Command |
|---|---|
| **Add another demo viewer login** | `sudo htpasswd -B /etc/nginx/.htpasswd-cst viewer2` |
| **Change an existing user's password** | `sudo htpasswd -B /etc/nginx/.htpasswd-cst cst-admin` |
| **Remove a user** | `sudo htpasswd -D /etc/nginx/.htpasswd-cst viewer2` |
| **View live app logs** | `sudo journalctl -u cst-platform -f` |
| **View Nginx auth/error logs** | `sudo tail -f /var/log/nginx/cst-platform.error.log` |
| **Check Fail2Ban blocked IPs** | `sudo fail2ban-client status nginx-http-auth` |
| **Unban an IP locked out by wrong password** | `sudo fail2ban-client set nginx-http-auth unbanip <IP>` |
| **Restart backend** | `sudo systemctl restart cst-platform` |
| **Reset demo database from CLI** | `curl -X POST http://127.0.0.1:8000/api/demo/reset` |
| **List daily SQLite backups** | `ls -lh /var/backups/cst-platform/` |
| **Deploy a newer bundle** | `tar -xzf new.tar.gz && sudo /opt/cst-platform/deploy/aws-ec2/update_app.sh ~/cst-platform` |

### Optional: Disable Public `/api/demo/reset`
If you want stakeholders to browse without resetting each other's actions, add `deny all;` inside a dedicated `location = /api/demo/reset` block in `/etc/nginx/sites-available/cst.ddns.net` and run `sudo nginx -t && sudo systemctl reload nginx`. You can still reset locally via SSH (`curl -X POST http://127.0.0.1:8000/api/demo/reset`).

---

## Troubleshooting

- **Certbot fails with `Connection refused` or `Timeout`:** Confirm AWS Security Group allows inbound **TCP 80** from `0.0.0.0/0` and `dig +short cst.ddns.net @1.1.1.1` matches your EC2 Elastic IP.
- **Browser shows `RECONNECTING…` in sidebar:** Check `/var/log/nginx/cst-platform.error.log`; confirm `/etc/nginx/conf.d/cst-ratelimit.conf` exists (it defines `$connection_upgrade`) and restart Nginx (`sudo systemctl reload nginx`). Note: Safari on strict private mode occasionally omits cached Basic Auth headers on sub-resource WebSockets — Chrome, Edge, and Firefox handle same-origin `wss://` Basic Auth automatically.
- **SQLite `database is locked`:** Ensure `cst-platform.service` keeps `--workers 1` (multi-worker Uvicorn is incompatible with in-memory WebSocket broadcast + single SQLite writer).
- **Locked out after 6 mistyped passwords:** Unban yourself via SSH with `sudo fail2ban-client set nginx-http-auth unbanip <YOUR_IP>`.

---

## Enterprise V2.0 production runbook — read this first

This section supersedes conflicting v1.0 steps above (SQLite state file, HTTP Basic Auth, `.htpasswd`).

### What changed on the server

| Area | v1.0 prototype | Enterprise V2.0 |
|---|---|---|
| Database | SQLite file, schema created inline, seed-if-empty | PostgreSQL, versioned SQL migrations (`backend/migrations/`, tracked in `schema_versions`), indexes + FKs. SQLite remains a dev/demo fallback only. |
| Authentication | Shared Nginx Basic Auth password | Per-user accounts (Argon2id), httpOnly server-side sessions with revocation, login throttling + lockout, TOTP MFA, WebAuthn/FIDO2 registration/login/step-up, password reset |
| Authorization | "Persona" dropdown; any caller could PATCH RBAC | Server-side RBAC on every endpoint (derived from the session user's role); RBAC policy changes need the CISO/Admin role; EN54 write remains immutable |
| Four-eyes | Any second name string + 4-char PIN | Approval record bound to the command payload; a *different* tier-3 user must complete step-up (WebAuthn/TOTP/password) and approve; 5-minute windows; exactly-once execution |
| Audit vault | SHA-256 chain in a writable SQLite file | Same chain format (v1-compatible) + DB append-only triggers + HMAC-signed checkpoints (`POST /api/audit/checkpoint`) for anchoring **outside** the DB (see below) |
| Secrets | Two env vars, domain hard-coded in the unit | `/etc/cst-platform.env` (0600): DB URL, audit HMAC key, TOTP Fernet key, CORS/WebAuthn origins, bootstrap admin (first boot only) |
| Demo endpoints | Open to anyone | `/api/demo/reset` + `/api/simulate/alarm-storm` + tamper simulation: **404 unless `CST_DEMO_MODE=true`**, CISO/Admin only even then. Production config validation refuses to start with demo mode on. |

### First-boot checklist (after `install_ubuntu.sh`)

1. Open `https://<your-domain>`, sign in as the bootstrap CISO admin, **change the password** (Users & RBAC → security settings; also enrol TOTP and register a security key).
2. Remove the `CST_BOOTSTRAP_ADMIN_PASSWORD` line from `/etc/cst-platform.env` (`sudo nano /etc/cst-platform.env`), then `sudo systemctl restart cst-platform` — the account persists in PostgreSQL; the bootstrap variable is only read while the `users` table is empty.
3. Create operator/supervisor/facilities accounts in **Users & RBAC** (10 · Users & RBAC). Share initial passwords securely (in person / password manager — never email/chat).
4. Verify production fail-closed posture: `journalctl -u cst-platform` must show **no** config warnings; `curl -s http://127.0.0.1:8000/healthz` locally; unauthenticated `curl https://<domain>/api/overview` must return **401**.
5. WebAuthn: works only from the HTTPS origin whose host is `CST_WEBAUTHN_RP_ID` (= your domain). Test registration + a four-eyes step-up with a real security key / platform authenticator before relying on it operationally.

### Audit checkpoints → immutable external anchoring

The hash chain makes tampering *detectable*; it does not by itself guarantee immutability (anyone who can rewrite the DB and the keys can recompute it). For independence:

```bash
# On the server (CISO session cookie required — do it via the UI's audit
# verifier flow or an authenticated API client):
curl -b cookies.txt -X POST https://<your-domain>/api/audit/checkpoint
# cp the returned {seq_head, head_hash, merkle_root, signature, key_id} to:
aws s3 cp checkpoint.json s3://<your-bucket>/cst-audit-checkpoints/ \
  --object-lock-retain-until-date <future-iso8601-date>
```

Checkpoint cadence recommendation: after every incident closure and at least daily (cron with an admin API token/session is an operational choice — protect it like a credential). `GET /api/audit/verify` reports whether the latest checkpoint signature validates. **Back up `CST_AUDIT_HMAC_KEY` with the same care as a signing key; rotating it changes `key_id` and invalidates cross-rotation comparisons unless old keys are retained for verification.**

### Backups & restore drill (do this once before go-live)

```bash
# Manual backup now (the cron installs the same script daily at 02:30 UTC):
sudo /usr/local/bin/cst-backup-postgres.sh
ls -lh /var/backups/cst-platform/

# Restore drill against a THROWAWAY database (never the live one first):
sudo -u postgres createdb -O cst_app cst_restore_test
gunzip -c /var/backups/cst-platform/cst_pg_$(date +%F).sql.gz | \
  psql "postgresql://cst_app:<db-password-from-env>@127.0.0.1:5432/cst_restore_test"
# Then start a throwaway app instance pointed at cst_restore_test and sign in.
sudo -u postgres dropdb cst_restore_test

# Copy backups OFF this instance (instance-local dumps do not survive
# instance loss): e.g. aws s3 sync /var/backups/cst-platform \
#   s3://<your-bucket>/cst-backups/ --storage-class STANDARD_IA
```

### Update & rollback

Update (backs up PostgreSQL first, then syncs code/deps, restarts, health-checks):

```bash
sudo /opt/cst-platform/deploy/aws-ec2/update_app.sh /path/to/extracted/cst-platform
```

Rollback: stop the service, restore the previous code tree (previous `git` tag — the V2.0 exports keep `v1.0-prototype` at the original commit), restore the pre-update `pg_dump` (see drill above), restart, verify `/healthz` + sign-in + `/api/audit/verify`. Schema migrations are forward-only (`schema_versions`); a rollback across a migration boundary therefore uses the database restore, not a downgrade migration.

### Live-PostgreSQL smoke test (required before calling a deployment "production-verified")

The V2.0 build environment had PostgreSQL *client* tools but no server, so the PostgreSQL path was validated by (a) parsing every PG migration with libpg_query, (b) adapter unit tests, and (c) the full SQLite suite exercising identical application logic. Before operating a real deployment, run once against real PostgreSQL:

```bash
cd deploy/docker && docker compose up --build        # local dev stack, demo mode
# sign in as a seeded demo user, run a four-eyes flow end-to-end,
# POST /api/audit/checkpoint, then down the stack.
# On EC2: the installer above + the first-boot checklist is the equivalent.
```

### Known limits (honest list)

- Single application process (`--workers 1`): the WebSocket hub + telemetry simulator are in-memory. PostgreSQL removes the old SQLite write bottleneck, but multi-instance scale-out needs an external hub (e.g. Redis pub/sub) — not silently claimed here.
- All operational telemetry remains **simulated** in this deployment (`source: "SIMULATED"` on every payload); no live sensor/CMMS/Advancis integration is connected. The Advancis AOP connector remains blocked as CONCEPTUAL by design.
- Single-tenant deployment model: `tenant_id` is carried on identity/audit/approval records and the RBAC `scope_sites` text is preserved, but row-level multi-tenancy across customers is not implemented in V2.0.
- Password-reset e-mail needs real SMTP (`CST_SMTP_*`) configured; without it tokens are created and audit-logged but not delivered (except demo mode, which shows them locally).

