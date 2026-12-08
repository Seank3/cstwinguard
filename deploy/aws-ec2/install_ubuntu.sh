#!/usr/bin/env bash
# ==============================================================================
# CST - Connected Systems Technology · AWS EC2 Installer (Ubuntu 24.04 LTS)
# Stack: Python venv + FastAPI/Uvicorn (systemd) + Nginx + Basic Auth + Certbot
# Domain: cst.ddns.net (override via CST_DOMAIN=...)
#
# Usage:
#   sudo ./deploy/aws-ec2/install_ubuntu.sh
#   sudo ./deploy/aws-ec2/install_ubuntu.sh --rebuild-frontend
#   sudo ./deploy/aws-ec2/install_ubuntu.sh --skip-certbot
#
# Optional non-interactive environment variables:
#   CST_DOMAIN="cst.ddns.net"
#   CST_AUTH_USER="admin"
#   CST_AUTH_PASS="StrongPasswordHere"
#   LETSENCRYPT_EMAIL="you@example.com"
# ==============================================================================
set -euo pipefail

DOMAIN="${CST_DOMAIN:-cst.ddns.net}"
APP_DIR="/opt/cst-platform"
STATE_DIR="/var/lib/cst-platform"
BACKUP_DIR="/var/backups/cst-platform"
HTPASSWD_FILE="/etc/nginx/.htpasswd-cst"
REBUILD_FRONTEND=false
SKIP_CERTBOT=false

for arg in "$@"; do
  case "$arg" in
    --rebuild-frontend) REBUILD_FRONTEND=true ;;
    --skip-certbot)     SKIP_CERTBOT=true ;;
    -h|--help)
      sed -n '2,18p' "$0"
      exit 0
      ;;
    *)
      echo "[ERROR] Unknown argument: $arg" >&2
      exit 1
      ;;
  esac
done

if [[ "${EUID}" -ne 0 ]]; then
  echo "[ERROR] Please run this script with sudo: sudo $0 $*" >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SRC_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"

if [[ ! -f "${SRC_ROOT}/backend/main.py" ]]; then
  echo "[ERROR] Expected backend/main.py inside ${SRC_ROOT}. Run from inside the extracted cst-platform directory." >&2
  exit 1
fi

echo "=================================================================="
echo " CST Platform · AWS EC2 Setup (Ubuntu 24.04 + Nginx + systemd)"
echo " Domain : ${DOMAIN}"
echo " Source : ${SRC_ROOT}"
echo " Target : ${APP_DIR}"
echo "=================================================================="

# 1. System packages
echo "[1/9] Installing OS dependencies..."
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq \
  python3 python3-venv python3-pip \
  nginx certbot python3-certbot-nginx \
  apache2-utils sqlite3 rsync curl dnsutils \
  ufw fail2ban

# 2. Dedicated unprivileged service user
echo "[2/9] Ensuring service user 'cst'..."
if ! id -u cst >/dev/null 2>&1; then
  useradd --system --home-dir "${APP_DIR}" --shell /usr/sbin/nologin cst
fi

# 3. Sync application code to /opt/cst-platform (exclude node_modules, caches, local scratch DBs)
echo "[3/9] Installing application files into ${APP_DIR}..."
mkdir -p "${APP_DIR}" "${STATE_DIR}" "${BACKUP_DIR}"
rsync -a --delete \
  --exclude 'frontend/node_modules' \
  --exclude 'backend/.venv' \
  --exclude 'backend/__pycache__' \
  --exclude 'backend/*.db' \
  --exclude 'backend/*.db-wal' \
  --exclude 'backend/*.db-shm' \
  --exclude '.git' \
  "${SRC_ROOT}/" "${APP_DIR}/"

# 4. Optional frontend build (uses pre-compiled backend/static_web by default)
if [[ "${REBUILD_FRONTEND}" == true ]] || [[ ! -f "${APP_DIR}/backend/static_web/index.html" ]]; then
  echo "[4/9] Building React/TypeScript frontend (installing Node.js 20 LTS if needed)..."
  if ! command -v node >/dev/null 2>&1 || [[ "$(node -v | tr -d 'v' | cut -d. -f1)" -lt 20 ]]; then
    curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
    apt-get install -y -qq nodejs
  fi
  (
    cd "${APP_DIR}/frontend"
    npm ci --no-audit --no-fund 2>/dev/null || npm install --no-audit --no-fund
    npm run build
  )
else
  echo "[4/9] Using pre-compiled frontend bundle in ${APP_DIR}/backend/static_web/ (pass --rebuild-frontend to recompile)."
fi

# 5. Python virtual environment & FastAPI backend packages
echo "[5/9] Creating Python virtual environment and installing backend packages..."
python3 -m venv "${APP_DIR}/backend/.venv"
"${APP_DIR}/backend/.venv/bin/pip" install --quiet --upgrade pip
"${APP_DIR}/backend/.venv/bin/pip" install --quiet -r "${APP_DIR}/backend/requirements.txt"

# Set clean read-only ownership on app code (readable by nginx www-data for /assets/)
chown -R root:cst "${APP_DIR}"
chmod -R u=rwX,g=rX,o=rX "${APP_DIR}"
chown -R cst:cst "${STATE_DIR}"
chmod 0750 "${STATE_DIR}"
chmod 0750 "${BACKUP_DIR}"

# 6. HTTP Basic Auth credentials for Nginx
echo "[6/9] Configuring HTTP Basic Auth (${HTPASSWD_FILE})..."
if [[ ! -f "${HTPASSWD_FILE}" ]]; then
  AUTH_USER="${CST_AUTH_USER:-}"
  AUTH_PASS="${CST_AUTH_PASS:-}"

  if [[ -z "${AUTH_USER}" ]]; then
    read -rp "Enter initial demo login username [cst-admin]: " AUTH_USER
    AUTH_USER="${AUTH_USER:-cst-admin}"
  fi

  if [[ -z "${AUTH_PASS}" ]]; then
    while true; do
      read -rsp "Enter strong password for '${AUTH_USER}' (min 10 chars): " AUTH_PASS
      echo
      if [[ "${#AUTH_PASS}" -lt 10 ]]; then
        echo "  Please use at least 10 characters."
        continue
      fi
      read -rsp "Confirm password: " AUTH_PASS_CONFIRM
      echo
      if [[ "${AUTH_PASS}" != "${AUTH_PASS_CONFIRM}" ]]; then
        echo "  Passwords did not match. Try again."
        continue
      fi
      break
    done
  fi

  htpasswd -bcB "${HTPASSWD_FILE}" "${AUTH_USER}" "${AUTH_PASS}"
  unset AUTH_PASS AUTH_PASS_CONFIRM
  chown root:www-data "${HTPASSWD_FILE}"
  chmod 0640 "${HTPASSWD_FILE}"
  echo "  Created Basic Auth user '${AUTH_USER}' (bcrypt hashed)."
else
  echo "  Keeping existing ${HTPASSWD_FILE} (add more users anytime with: sudo htpasswd -B ${HTPASSWD_FILE} <username>)."
fi

# 7. Install and start systemd service
echo "[7/9] Enabling cst-platform.service (systemd)..."
sed "s|https://cst\.ddns\.net|https://${DOMAIN}|g" \
  "${APP_DIR}/deploy/aws-ec2/cst-platform.service" > /etc/systemd/system/cst-platform.service
chmod 0644 /etc/systemd/system/cst-platform.service
systemctl daemon-reload
systemctl enable --now cst-platform.service

# Wait up to 15s for backend /healthz
for i in $(seq 1 15); do
  if curl -fsS http://127.0.0.1:8000/healthz >/dev/null 2>&1; then
    echo "  Backend healthy on 127.0.0.1:8000"
    break
  fi
  sleep 1
  if [[ "$i" -eq 15 ]]; then
    echo "[ERROR] Backend failed to start. Recent logs:" >&2
    journalctl -u cst-platform -n 40 --no-pager >&2
    exit 1
  fi
done

# 8. Configure Nginx + UFW + Fail2Ban + daily SQLite backup
echo "[8/9] Configuring Nginx, UFW firewall, Fail2Ban, and daily SQLite backups..."
install -m 0644 "${APP_DIR}/deploy/aws-ec2/nginx-ratelimit.conf" /etc/nginx/conf.d/cst-ratelimit.conf
sed "s|cst\.ddns\.net|${DOMAIN}|g" \
  "${APP_DIR}/deploy/aws-ec2/nginx-cst.conf" > "/etc/nginx/sites-available/${DOMAIN}"
chmod 0644 "/etc/nginx/sites-available/${DOMAIN}"

ln -sf "/etc/nginx/sites-available/${DOMAIN}" "/etc/nginx/sites-enabled/${DOMAIN}"
rm -f /etc/nginx/sites-enabled/default
mkdir -p /var/www/html

nginx -t
systemctl enable --now nginx
systemctl reload nginx

# UFW: allow SSH + HTTP + HTTPS only (port 8000 stays strictly localhost-only)
ufw --force default deny incoming >/dev/null
ufw --force default allow outgoing >/dev/null
ufw allow OpenSSH >/dev/null
ufw allow 'Nginx Full' >/dev/null
ufw --force enable >/dev/null

# Fail2Ban: brute-force protection for SSH & Nginx Basic Auth
cat >/etc/fail2ban/jail.d/cst-platform.local <<'EOF'
[sshd]
enabled = true
maxretry = 5
bantime = 1h

[nginx-http-auth]
enabled = true
port = http,https
logpath = /var/log/nginx/cst-platform.error.log
maxretry = 6
findtime = 10m
bantime = 1h
EOF
systemctl enable --now fail2ban
systemctl restart fail2ban

# Daily WAL-safe SQLite backup cron (02:30 UTC, keeps 14 days)
cat >/etc/cron.d/cst-platform-backup <<EOF
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/sbin:/bin:/usr/sbin:/usr/bin
30 2 * * * root sqlite3 ${STATE_DIR}/cst_demo.db ".backup '${BACKUP_DIR}/cst_demo_\$(date +\%F).db'" && gzip -f "${BACKUP_DIR}/cst_demo_\$(date +\%F).db" && find ${BACKUP_DIR} -name '*.db.gz' -mtime +14 -delete
EOF
chmod 0644 /etc/cron.d/cst-platform-backup

# 9. Let's Encrypt HTTPS certificate via Certbot
echo "[9/9] Checking DNS for ${DOMAIN} & configuring HTTPS (Let's Encrypt)..."
if [[ "${SKIP_CERTBOT}" == true ]]; then
  echo "  Skipped Certbot (--skip-certbot). Run later with:"
  echo "    sudo certbot --nginx -d ${DOMAIN} --redirect --hsts"
else
  # Fetch EC2 public IP via IMDSv2 (falls back to external lookup if not on EC2)
  IMDS_TOKEN="$(curl -fsS -m 2 -X PUT 'http://169.254.169.254/latest/api/token' -H 'X-aws-ec2-metadata-token-ttl-seconds: 60' 2>/dev/null || true)"
  PUBLIC_IP=""
  if [[ -n "${IMDS_TOKEN}" ]]; then
    PUBLIC_IP="$(curl -fsS -m 2 -H "X-aws-ec2-metadata-token: ${IMDS_TOKEN}" 'http://169.254.169.254/latest/meta-data/public-ipv4' 2>/dev/null || true)"
  fi
  if [[ -z "${PUBLIC_IP}" ]]; then
    PUBLIC_IP="$(curl -fsS -m 4 https://checkip.amazonaws.com 2>/dev/null | tr -d '[:space:]' || true)"
  fi
  DNS_IP="$(dig +short A "${DOMAIN}" @1.1.1.1 | tail -n 1 | tr -d '[:space:]' || true)"

  echo "  EC2 Public IP : ${PUBLIC_IP:-unknown}"
  echo "  DNS A Record  : ${DNS_IP:-not found}"

  if [[ -n "${PUBLIC_IP}" && "${DNS_IP}" == "${PUBLIC_IP}" ]]; then
    LE_EMAIL="${LETSENCRYPT_EMAIL:-}"
    if [[ -z "${LE_EMAIL}" ]]; then
      read -rp "Enter email for Let's Encrypt SSL renewal notices: " LE_EMAIL
    fi
    if [[ -n "${LE_EMAIL}" ]]; then
      certbot --nginx \
        -d "${DOMAIN}" \
        --non-interactive \
        --agree-tos \
        -m "${LE_EMAIL}" \
        --redirect \
        --hsts
      echo "  HTTPS enabled! Testing automatic renewal timer..."
      systemctl status certbot.timer --no-pager -l | head -n 5 || true
    else
      echo "  No email provided — run manually when ready:"
      echo "    sudo certbot --nginx -d ${DOMAIN} --redirect --hsts"
    fi
  else
    echo "  [NOTE] ${DOMAIN} does not yet resolve to ${PUBLIC_IP:-this server}."
    echo "  1. Update the No-IP A record for ${DOMAIN} -> ${PUBLIC_IP:-<YOUR_EC2_ELASTIC_IP>}"
    echo "  2. Wait 1-2 minutes and verify: dig +short ${DOMAIN} @1.1.1.1"
    echo "  3. Enable free HTTPS with ONE command:"
    echo "       sudo certbot --nginx -d ${DOMAIN} --redirect --hsts"
  fi
fi

echo ""
echo "=================================================================="
echo " Installation Complete!"
echo "   URL          : https://${DOMAIN}  (or http://${DOMAIN} until Certbot runs)"
echo "   OpenAPI Docs : https://${DOMAIN}/api/docs"
echo "   Health Probe : http://127.0.0.1:8000/healthz"
echo "   Database     : ${STATE_DIR}/cst_demo.db"
echo "   Service Logs : sudo journalctl -u cst-platform -f"
echo "   Add User     : sudo htpasswd -B ${HTPASSWD_FILE} <username>"
echo "=================================================================="
