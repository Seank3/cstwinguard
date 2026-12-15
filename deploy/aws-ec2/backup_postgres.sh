#!/usr/bin/env bash
# ==============================================================================
# CST Platform Enterprise V2.0 — PostgreSQL backup (EC2, local PostgreSQL)
#
# Reads CST_DATABASE_URL from /etc/cst-platform.env, runs pg_dump, gzips the
# result with a SHA-256 checksum sidecar, and prunes backups older than
# CST_BACKUP_RETENTION_DAYS (default 14). Install via install_ubuntu.sh
# (cron: /etc/cron.d/cst-platform-backup) or run manually:
#
#   sudo /usr/local/bin/cst-backup-postgres.sh
#
# Restore (READ the runbook in AWS_DEPLOY_GUIDE.md first — restore overwrites
# the target database):
#   gunzip -c /var/backups/cst-platform/cst_pg_YYYY-MM-DD.sql.gz | \
#     psql "postgresql://cst_app:<password>@127.0.0.1:5432/cst_platform"
#
# NOTE: backups on the same instance protect against accidents/corruption,
# not instance loss. Copy /var/backups/cst-platform off-instance (e.g.
# S3 with Object Lock — which also matches the audit-checkpoint anchoring
# strategy) for disaster recovery.
# ==============================================================================
set -euo pipefail

ENV_FILE="${CST_ENV_FILE:-/etc/cst-platform.env}"
BACKUP_DIR="${CST_BACKUP_DIR:-/var/backups/cst-platform}"
RETENTION_DAYS="${CST_BACKUP_RETENTION_DAYS:-14}"

if [[ ! -f "${ENV_FILE}" ]]; then
  echo "[ERROR] Environment file not found: ${ENV_FILE}" >&2
  exit 1
fi

# shellcheck disable=SC1090
set -a
# shellcheck source=/dev/null
. "${ENV_FILE}"
set +a

if [[ -z "${CST_DATABASE_URL:-}" ]]; then
  echo "[ERROR] CST_DATABASE_URL is not set in ${ENV_FILE}" >&2
  exit 1
fi

mkdir -p "${BACKUP_DIR}"
STAMP="$(date -u +%F)"
OUT="${BACKUP_DIR}/cst_pg_${STAMP}.sql.gz"

pg_dump "${CST_DATABASE_URL}" --no-owner --no-privileges | gzip -9 > "${OUT}.tmp"
mv "${OUT}.tmp" "${OUT}"
sha256sum "${OUT}" > "${OUT}.sha256"
find "${BACKUP_DIR}" -name 'cst_pg_*.sql.gz' -mtime "+${RETENTION_DAYS}" -delete
find "${BACKUP_DIR}" -name 'cst_pg_*.sql.gz.sha256' -mtime "+${RETENTION_DAYS}" -delete

echo "[OK] Backup written: ${OUT} ($(du -h "${OUT}" | cut -f1))"
