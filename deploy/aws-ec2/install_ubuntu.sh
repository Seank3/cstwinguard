#!/usr/bin/env bash
# ==============================================================================
# CST - Connected Systems Technology · AWS EC2 Installer (Ubuntu 24.04 LTS)
# Stack: Python venv + FastAPI/Uvicorn (systemd) + PostgreSQL + Nginx + Certbot (V2: app-level auth replaces Nginx Basic Auth)
# Domain: cst.ddns.net (override via CST_DOMAIN=...)
#
# Usage:
#   sudo ./deploy/aws-ec2/install_ubuntu.sh
#   sudo ./deploy/aws-ec2/install_ubuntu.sh --rebuild-frontend
#   sudo ./deploy/aws-ec2/install_ubuntu.sh --skip-certbot
#
# Optional non-interactive environment variables:
#   CST_DOMAIN="cst.ddns.net"
#   CST_BOOTSTRAP_ADMIN_USERNAME="ciso.admin"
#   CST_BOOTSTRAP_ADMIN_PASSWORD="InitialAdminPasswordMin12Chars"
#   CST_DB_PASSWORD="generated-if-unset"
#   LETSENCRYPT_EMAIL="you@example.com"
# ==============================================================================
set -euo pipefail

DOMAIN="${CST_DOMAIN:-cst.ddns.net}"
APP_DIR="/opt/cst-platform"
STATE_DIR="/var/lib/cst-platform"
BACKUP_DIR="/var/backups/cst-platform"
ENV_FILE="/etc/cst-platform.env"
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
  postgresql postgresql-client openssl \
  rsync curl dnsutils \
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

# 6. PostgreSQL database + production environment file (secrets, V2)
echo "[6/9] Configuring PostgreSQL and ${ENV_FILE}..."
systemctl enable --now postgresql || systemctl start postgresql

DB_NAME="cst_platform"
DB_USER="cst_app"
DB_PASS="${CST_DB_PASSWORD:-$(openssl rand -hex 24)}"
if [[ ! "${DB_PASS}" =~ ^[A-Za-z0-9._-]+$ ]]; then
  echo "[ERROR] CST_DB_PASSWORD contains unsupported characters (use letters/digits/. _ - or leave unset to auto-generate)." >&2
  exit 1
fi

if ! sudo -u postgres psql -tAc "SELECT 1 FROM pg_roles WHERE rolname='${DB_USER}'" | grep -q 1; then
  sudo -u postgres psql -c "CREATE USER ${DB_USER} WITH PASSWORD '${DB_PASS}';"
fi
sudo -u postgres psql -c "ALTER USER ${DB_USER} WITH PASSWORD '${DB_PASS}';"
if ! sudo -u postgres psql -tAc "SELECT 1 FROM pg_database WHERE datname='${DB_NAME}'" | grep -q 1; then
  sudo -u postgres createdb -O "${DB_USER}" "${DB_NAME}"
fi

if [[ ! -f "${ENV_FILE}" ]]; then
  AUDIT_KEY="$(openssl rand -hex 32)"
  TOTP_KEY="$("${APP_DIR}/backend/.venv/bin/python" -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())")"

  BOOT_USER="${CST_BOOTSTRAP_ADMIN_USERNAME:-}"
  BOOT_PASS="${CST_BOOTSTRAP_ADMIN_PASSWORD:-}"
  BOOT_DISPLAY="${CST_BOOTSTRAP_ADMIN_DISPLAY_NAME:-CST Security Administrator}"
  if [[ -z "${BOOT_USER}" ]]; then
    read -rp "Enter initial CISO admin username [ciso.admin]: " BOOT_USER
    BOOT_USER="${BOOT_USER:-ciso.admin}"
  fi
  while [[ -z "${BOOT_PASS}" || "${#BOOT_PASS}" -lt 12 || "${BOOT_PASS}" =~ [[:space:]] ]]; do
    read -rsp "Enter initial admin password (min 12 chars, no spaces; user can change it after first login): " BOOT_PASS
    echo
  done
  unset CST_BOOTSTRAP_ADMIN_PASSWORD

  cat > "${ENV_FILE}" <<EOF
CST_ENV=production
CST_DEMO_MODE=false
CST_DATABASE_URL=postgresql://${DB_USER}:${DB_PASS}@127.0.0.1:5432/${DB_NAME}
CST_ALLOWED_ORIGINS=https://${DOMAIN}
CST_WEBAUTHN_RP_ID=${DOMAIN}
CST_WEBAUTHN_RP_NAME=CST Platform
CST_WEBAUTHN_ORIGINS=https://${DOMAIN}
CST_SESSION_COOKIE_SECURE=true
CST_AUDIT_HMAC_KEY=${AUDIT_KEY}
CST_AUDIT_KEY_ID=ec2-prod-1
CST_TOTP_ENCRYPTION_KEY=${TOTP_KEY}
CST_BOOTSTRAP_ADMIN_USERNAME=${BOOT_USER}
CST_BOOTSTRAP_ADMIN_PASSWORD=${BOOT_PASS}
CST_BOOTSTRAP_ADMIN_DISPLAY_NAME=${BOOT_DISPLAY}
EOF
  chmod 0600 "${ENV_FILE}"
  chown root:root "${ENV_FILE}"
  echo "  Wrote ${ENV_FILE} (0600). After first successful login, REMOVE the CST_BOOTSTRAP_ADMIN_PASSWORD line."
else
  echo "  Keeping existing ${ENV_FILE}."
fi
unset DB_PASS BOOT_PASS || true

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
echo "[8/9] Configuring Nginx, UFW firewall, Fail2Ban, and daily PostgreSQL backups..."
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

# Fail2Ban: SSH brute-force protection. (App login attempts are throttled
# and account-locked in auth.py and recorded in the audit vault/journal;
# Nginx Basic Auth no longer exists in V2, so no nginx-http-auth jail.)
cat >/etc/fail2ban/jail.d/cst-platform.local <<'EOF'
[sshd]
enabled = true
maxretry = 5
bantime = 1h
EOF
systemctl enable --now fail2ban
systemctl restart fail2ban

# Daily PostgreSQL backup cron (02:30 UTC, keeps 14 days + checksums)
install -m 0755 "${APP_DIR}/deploy/aws-ec2/backup_postgres.sh" /usr/local/bin/cst-backup-postgres.sh
cat >/etc/cron.d/cst-platform-backup <<EOF
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/sbin:/bin:/usr/sbin:/usr/bin
30 2 * * * root /usr/local/bin/cst-backup-postgres.sh >>/var/log/cst-backup.log 2>&1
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
echo "   Database     : PostgreSQL ${DB_NAME} (local, user ${DB_USER}) via ${ENV_FILE}"
echo "   Service Logs : sudo journalctl -u cst-platform -f"
echo "   Add Users    : sign in as the bootstrap CISO admin, then use Users & RBAC (IAM) in the UI"
echo "=================================================================="
