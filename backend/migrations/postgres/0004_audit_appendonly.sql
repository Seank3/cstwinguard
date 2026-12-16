-- CST V2.0 migration 0004 (PostgreSQL): database-level append-only enforcement
-- for the audit vault. Defence in depth: also REVOKE UPDATE/DELETE on
-- audit_log_worm from the application role (see deploy docs) — the trigger
-- below protects against accidental or compromised-account modification
-- even for the table owner path used by migrations.
CREATE OR REPLACE FUNCTION cst_audit_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_log_worm is append-only (CST V2)';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_audit_no_update_delete ON audit_log_worm;
CREATE TRIGGER trg_audit_no_update_delete
BEFORE UPDATE OR DELETE ON audit_log_worm
FOR EACH ROW EXECUTE FUNCTION cst_audit_append_only();
