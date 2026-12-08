# Deploying CST Platform on AWS EC2 (`cst.ddns.net`)

**Stack:** Ubuntu 24.04 LTS · Python `venv` + FastAPI/Uvicorn (`systemd`) · Nginx reverse proxy (with WebSocket upgrade & rate limiting) · **HTTP Basic Auth** (bcrypt) · Free **Let's Encrypt HTTPS** (`certbot`) · **No-IP** Dynamic DNS (`cst.ddns.net`) · UFW + Fail2Ban · Daily SQLite WAL backups.

> **No Docker required.** Everything is included and pre-compiled inside `/home/user/cst-platform-aws-bundle.tar.gz` (so you do **not** need to install Node.js or run heavy builds on EC2 unless you choose `--rebuild-frontend`).

---

## Architecture on EC2

```
Browser (https://cst.ddns.net + wss://cst.ddns.net/ws/telemetry)
   │  Ports 80 / 443 only (UFW + AWS Security Group)
   ▼
Nginx (Let's Encrypt TLS · HTTP Basic Auth · Rate Limits · Fail2Ban · Static /assets/ cache)
   │  Localhost only (127.0.0.1:8000 — never exposed publicly)
   ▼
systemd: cst-platform.service (unprivileged user `cst`, --workers 1, ProtectSystem=strict)
   │  FastAPI REST (/api/*) · OpenAPI (/api/docs) · WebSocket (/ws/telemetry) · React SPA
   ▼
SQLite WAL DB + SHA-256 Hash-Chained WORM Audit Log (/var/lib/cst-platform/cst_demo.db)
   └─ Automated daily .backup -> /var/backups/cst-platform/ (14-day retention)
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
1. Installs Python `venv`, Nginx, Certbot, `apache2-utils`, `sqlite3`, UFW, and Fail2Ban.
2. Creates an isolated system user `cst` and installs the app into `/opt/cst-platform` (read-only) with persistent SQLite state in `/var/lib/cst-platform/cst_demo.db`.
3. Prompts you for your **HTTP Basic Auth username and password** (stored as bcrypt hash in `/etc/nginx/.htpasswd-cst`).
4. Installs and starts **`cst-platform.service`** (`systemd`, bound strictly to `127.0.0.1:8000`, auto-restart enabled).
5. Installs **Nginx** with WebSocket upgrade headers (`/ws/telemetry`), rate limiting, gzip compression, and security headers.
6. Enables **UFW** (ports `22`, `80`, `443` only) and **Fail2Ban** (blocks repeated failed SSH or Basic Auth brute-force attempts for 1 hour).
7. Schedules daily crash-consistent SQLite backups to `/var/backups/cst-platform/` (14-day retention).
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
2. Enter the **Basic Auth** username and password you set during installation.
3. Confirm in the bottom-left sidebar that **`WS STREAM LIVE`** turns green (proving `wss://cst.ddns.net/ws/telemetry` WebSocket proxying works over HTTPS + Basic Auth).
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
