-- CST Platform Enterprise V2.0 — migration 0002 (common: SQLite + PostgreSQL)
-- Identity, sessions, MFA/WebAuthn, four-eyes approvals, WS tickets and
-- audit checkpoints. All token-like values are stored hashed (see security.py);
-- plaintext passwords/tokens are never persisted.
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  email TEXT,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role_id TEXT NOT NULL REFERENCES rbac_roles(role_id),
  tenant_id TEXT NOT NULL DEFAULT 'tnt_cst_global_01',
  is_active INTEGER NOT NULL DEFAULT 1,
  failed_login_count INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  totp_secret_enc TEXT,
  totp_enabled INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  last_login_at TEXT
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  last_used_at TEXT,
  ip_address TEXT,
  user_agent TEXT,
  revoked_at TEXT
);

CREATE TABLE IF NOT EXISTS auth_challenges (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS password_resets (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS webauthn_challenges (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL,
  challenge TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS webauthn_credentials (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  public_key TEXT NOT NULL,
  sign_count INTEGER NOT NULL DEFAULT 0,
  transports_json TEXT,
  label TEXT,
  created_at TEXT NOT NULL,
  last_used_at TEXT
);

CREATE TABLE IF NOT EXISTS command_approvals (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL DEFAULT 'tnt_cst_global_01',
  asset_id TEXT NOT NULL REFERENCES assets(id),
  incident_id TEXT,
  command_text TEXT NOT NULL,
  justification TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  initiator_id TEXT NOT NULL REFERENCES users(id),
  approver_id TEXT REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'PENDING',
  stepup_user_id TEXT REFERENCES users(id),
  stepup_method TEXT,
  stepup_at TEXT,
  expires_at TEXT NOT NULL,
  decided_at TEXT,
  executed_at TEXT,
  executed_by TEXT REFERENCES users(id),
  audit_seq INTEGER,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ws_tickets (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  created_at TEXT NOT NULL
);
