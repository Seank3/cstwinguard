-- CST V2.0 migration 0004 (SQLite): database-level append-only enforcement
-- for the audit vault. The application account can INSERT and SELECT, but
-- UPDATE/DELETE on audit_log_worm are rejected by the database itself.
CREATE TRIGGER IF NOT EXISTS trg_audit_no_update
BEFORE UPDATE ON audit_log_worm
BEGIN
  SELECT RAISE(ABORT, 'audit_log_worm is append-only (CST V2)');
END;

CREATE TRIGGER IF NOT EXISTS trg_audit_no_delete
BEFORE DELETE ON audit_log_worm
BEGIN
  SELECT RAISE(ABORT, 'audit_log_worm is append-only (CST V2)');
END;
