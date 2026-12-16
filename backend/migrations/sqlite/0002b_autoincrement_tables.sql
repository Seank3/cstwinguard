-- CST V2.0 migration 0002b (SQLite): tables needing AUTOINCREMENT.
CREATE TABLE IF NOT EXISTS login_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL,
  ip_address TEXT,
  success INTEGER NOT NULL DEFAULT 0,
  attempted_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_checkpoints (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL,
  seq_head INTEGER NOT NULL,
  head_hash TEXT NOT NULL,
  merkle_root TEXT NOT NULL,
  total_records INTEGER NOT NULL,
  intact INTEGER NOT NULL,
  signature TEXT NOT NULL,
  key_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL
);
