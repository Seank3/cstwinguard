#!/usr/bin/env bash
# ==============================================================================
# CST Platform · Safe In-Place Update Script (AWS EC2 Ubuntu 24.04)
# Usage:
#   sudo /opt/cst-platform/deploy/aws-ec2/update_app.sh /path/to/new/cst-platform
#   sudo /opt/cst-platform/deploy/aws-ec2/update_app.sh /path/to/new/cst-platform --rebuild-frontend
# ==============================================================================
set -euo pipefail

if [[ "${EUID}" -ne 0 ]]; then
  echo "[ERROR] Run with sudo." >&2
  exit 1
fi

SRC_DIR="${1:-}"
REBUILD_FRONTEND=false
if [[ "${2:-}" == "--rebuild-frontend" ]]; then
  REBUILD_FRONTEND=true
fi

if [[ -z "${SRC_DIR}" || ! -f "${SRC_DIR}/backend/main.py" ]]; then
  echo "Usage: sudo $0 /path/to/extracted/cst-platform [--rebuild-frontend]" >&2
  exit 1
fi

APP_DIR="/opt/cst-platform"
STATE_DIR="/var/lib/cst-platform"
BACKUP_DIR="/var/backups/cst-platform"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"

# 1. Pre-update database backup (PostgreSQL in V2; legacy SQLite fallback)
mkdir -p "${BACKUP_DIR}"
if [[ -f /etc/cst-platform.env ]] && grep -q '^CST_DATABASE_URL=postgresql' /etc/cst-platform.env; then
  echo "[1/5] Backing up PostgreSQL to ${BACKUP_DIR}/cst_pg_pre_${STAMP}.sql.gz..."
  set -a
  # shellcheck disable=SC1091
  . /etc/cst-platform.env
  set +a
  pg_dump "${CST_DATABASE_URL}" --no-owner --no-privileges | gzip -9 > "${BACKUP_DIR}/cst_pg_pre_${STAMP}.sql.gz"
  sha256sum "${BACKUP_DIR}/cst_pg_pre_${STAMP}.sql.gz" > "${BACKUP_DIR}/cst_pg_pre_${STAMP}.sql.gz.sha256"
elif [[ -f "${STATE_DIR}/cst_demo.db" ]]; then
  echo "[1/5] Backing up legacy SQLite database to ${BACKUP_DIR}/cst_demo_pre_${STAMP}.db.gz..."
  sqlite3 "${STATE_DIR}/cst_demo.db" ".backup '${BACKUP_DIR}/cst_demo_pre_${STAMP}.db'"
  gzip -f "${BACKUP_DIR}/cst_demo_pre_${STAMP}.db"
else
  echo "[1/5] No existing database found to back up (fresh install path)."
fi

# 2. Sync updated code (preserving venv & state DB)
echo "[2/5] Syncing code into ${APP_DIR}..."
rsync -a --delete \
  --exclude 'frontend/node_modules' \
  --exclude 'backend/.venv' \
  --exclude 'backend/__pycache__' \
  --exclude 'backend/*.db*' \
  --exclude '.git' \
  "${SRC_DIR}/" "${APP_DIR}/"

# 3. Optional frontend rebuild
if [[ "${REBUILD_FRONTEND}" == true ]]; then
  echo "[3/5] Rebuilding frontend SPA..."
  (cd "${APP_DIR}/frontend" && npm ci --no-audit --no-fund && npm run build)
else
  echo "[3/5] Keeping pre-compiled frontend bundle in backend/static_web/."
fi

# 4. Refresh Python deps & file permissions
echo "[4/5] Updating Python dependencies..."
"${APP_DIR}/backend/.venv/bin/pip" install --quiet -r "${APP_DIR}/backend/requirements.txt"
chown -R root:cst "${APP_DIR}"
chmod -R u=rwX,g=rX,o=rX "${APP_DIR}"

# 5. Restart systemd service & verify health
echo "[5/5] Restarting cst-platform.service..."
systemctl restart cst-platform.service
sleep 2
curl -fsS http://127.0.0.1:8000/healthz
echo ""
echo "[OK] Update completed cleanly."
