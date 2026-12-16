-- CST V2.0 migration 0003 (common): secondary indexes.
-- The v1.0 prototype had primary keys only; these cover the hot query paths
-- (audit scans, asset/incident filtering, session/token lookups).
CREATE INDEX IF NOT EXISTS idx_assets_site_domain ON assets(site_id, domain);
CREATE INDEX IF NOT EXISTS idx_assets_status ON assets(status);
CREATE INDEX IF NOT EXISTS idx_incidents_site_state ON incidents(site_id, state);
CREATE INDEX IF NOT EXISTS idx_incidents_severity ON incidents(severity);
CREATE INDEX IF NOT EXISTS idx_incidents_created ON incidents(created_at);
CREATE INDEX IF NOT EXISTS idx_predictive_asset ON predictive_alerts(asset_id);
CREATE INDEX IF NOT EXISTS idx_audit_occurred ON audit_log_worm(occurred_at);
CREATE INDEX IF NOT EXISTS idx_audit_actor ON audit_log_worm(actor_id);
CREATE INDEX IF NOT EXISTS idx_audit_action ON audit_log_worm(action);
CREATE INDEX IF NOT EXISTS idx_users_role ON users(role_id);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
CREATE INDEX IF NOT EXISTS idx_approvals_status ON command_approvals(status);
CREATE INDEX IF NOT EXISTS idx_approvals_initiator ON command_approvals(initiator_id);
CREATE INDEX IF NOT EXISTS idx_approvals_approver ON command_approvals(approver_id);
CREATE INDEX IF NOT EXISTS idx_webauthn_user ON webauthn_credentials(user_id);
CREATE INDEX IF NOT EXISTS idx_login_attempts_user_time ON login_attempts(username, attempted_at);
