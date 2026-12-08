#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
echo "[CST] Building React/TypeScript frontend into backend/static_web..."
(cd "$ROOT/frontend" && npm run build)
echo "[CST] Starting unified FastAPI + WebSocket + SPA server on 0.0.0.0:8000..."
cd "$ROOT/backend"
exec uvicorn main:app --host 0.0.0.0 --port 8000
