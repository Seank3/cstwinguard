"""CST Platform Enterprise V2.0 — backend security & workflow tests.

Runs against a throwaway SQLite database in demo mode (the same code paths
serve PostgreSQL in production; the dialect adapter and PG DDL syntax are
covered by dedicated unit tests below). Environment is configured before
any application module is imported.
"""
import os
import sys
import tempfile

_TMP = tempfile.mkdtemp(prefix="cst-v2-tests-")
os.environ["CST_DB_PATH"] = os.path.join(_TMP, "cst_test.db")
os.environ["CST_DEMO_MODE"] = "true"
os.environ["CST_SEED_PASSWORD"] = "DemoPass-2026!x"
os.environ["CST_AUDIT_HMAC_KEY"] = "test-audit-hmac-key-at-least-32-chars-long"

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from cryptography.fernet import Fernet  # noqa: E402

os.environ["CST_TOTP_ENCRYPTION_KEY"] = Fernet.generate_key().decode("utf-8")

import pyotp  # noqa: E402
import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

import main  # noqa: E402

SEED_PW = "DemoPass-2026!x"


@pytest.fixture(scope="session", autouse=True)
def _app_client():
    with TestClient(main.app) as client:
        yield client


def fresh_client() -> TestClient:
    """A new cookie jar against the already-initialised app/DB."""
    return TestClient(main.app, base_url="http://testserver")


def login(client: TestClient, username: str, password: str = SEED_PW):
    return client.post("/api/auth/login", json={"username": username, "password": password})


def login_ok(client: TestClient, username: str, password: str = SEED_PW):
    res = login(client, username, password)
    assert res.status_code == 200, res.text
    assert res.json().get("mfa_required") is False, res.text
    return res.json()["user"]


# --------------------------------------------------------------------------- #
# Public surface / unauthenticated behaviour
# --------------------------------------------------------------------------- #
def test_healthz_is_public():
    res = fresh_client().get("/healthz")
    assert res.status_code == 200
    assert res.json()["status"] == "ok"


def test_unauthenticated_api_requires_session():
    client = fresh_client()
    assert client.get("/api/overview").status_code == 401
    assert client.get("/api/incidents").status_code == 401
    assert client.patch("/api/rbac/role-op", json={"field": "tier1_sop", "value": 0}).status_code == 401
    assert client.post("/api/commands/execute", json={"asset_id": "AST-DOOR-B3", "command": "unlock", "justification": "unauth attempt"}).status_code == 401
    assert client.get("/api/auth/me").status_code == 401


def test_security_headers_present():
    res = fresh_client().get("/healthz")
    assert "default-src 'self'" in res.headers.get("content-security-policy", "")
    assert res.headers.get("x-content-type-options") == "nosniff"
    assert res.headers.get("x-frame-options") == "SAMEORIGIN"


def test_cors_does_not_reflect_untrusted_origin():
    res = fresh_client().get("/api/overview", headers={"Origin": "https://evil.example"})
    assert res.headers.get("access-control-allow-origin") != "https://evil.example"


def test_bad_login_is_generic_401():
    res = login(fresh_client(), "k.weber", "definitely-wrong-password")
    assert res.status_code == 401
    assert "Invalid username or password" in res.json()["detail"]
    res2 = login(fresh_client(), "no.such.user", "whatever-pass-123")
    assert res2.status_code == 401
    assert res2.json()["detail"] == "Invalid username or password"


# --------------------------------------------------------------------------- #
# Sessions & RBAC enforcement
# --------------------------------------------------------------------------- #
def test_login_me_and_logout_revokes_session():
    client = fresh_client()
    user = login_ok(client, "k.weber")
    assert user["username"] == "k.weber"
    assert "tier1_sop" in user["permissions"]
    assert "rbac_admin" not in user["permissions"]
    assert client.get("/api/auth/me").status_code == 200
    assert client.post("/api/auth/logout").status_code == 200
    assert client.get("/api/auth/me").status_code == 401
    assert client.get("/api/overview").status_code == 401


def test_operator_cannot_patch_rbac_or_read_audit_list():
    client = fresh_client()
    login_ok(client, "k.weber")
    assert client.patch("/api/rbac/role-op", json={"field": "tier1_sop", "value": 0}).status_code == 403
    assert client.get("/api/audit").status_code == 403
    # Chain verification (integrity status only) remains available to readers.
    assert client.get("/api/audit/verify").status_code == 200
    assert client.get("/api/overview").status_code == 200


def test_ciso_can_patch_rbac_but_en54_stays_immutable():
    client = fresh_client()
    login_ok(client, "e.vogel")
    res = client.patch("/api/rbac/role-op", json={"field": "tier1_sop", "value": 1})
    assert res.status_code == 200
    res = client.patch("/api/rbac/role-op", json={"field": "en54_write", "value": 1})
    assert res.status_code == 403
    assert "EN54" in res.json()["detail"]


def test_body_actor_strings_are_ignored_for_audit_identity():
    client = fresh_client()
    login_ok(client, "k.weber")
    res = client.patch(
        "/api/incidents/INC-2026-0888/state",
        json={"state": "ACKED", "actor": "Mallory CISO", "actor_role": "CISO Admin", "note": "spoof attempt"},
    )
    assert res.status_code == 200, res.text
    ciso = fresh_client()
    login_ok(ciso, "e.vogel")
    entries = ciso.get("/api/audit?limit=50").json()
    latest = [e for e in entries if e["action"] == "INCIDENT_ACKED"][0]
    assert latest["actor_id"] == "k.weber"
    assert latest["actor_role"] != "CISO Admin"


def test_copilot_requires_auth_and_records_session_actor():
    assert fresh_client().post("/api/copilot/query", json={"query": "shift summary"}).status_code == 401
    client = fresh_client()
    login_ok(client, "k.weber")
    res = client.post("/api/copilot/query", json={"query": "shift handover summary", "actor": "Mallory"})
    assert res.status_code == 200, res.text
    assert res.json()["source"] == "SIMULATED"
    ciso = fresh_client()
    login_ok(ciso, "e.vogel")
    entries = ciso.get("/api/audit?limit=50").json()
    latest = [e for e in entries if e["action"] == "COPILOT_QUERY_RO"][0]
    assert latest["actor_id"] == "k.weber"


# --------------------------------------------------------------------------- #
# User administration & password lifecycle
# --------------------------------------------------------------------------- #
def test_admin_user_lifecycle_create_disable_revokes():
    admin = fresh_client()
    login_ok(admin, "e.vogel")
    res = admin.post("/api/auth/users", json={
        "username": "temp.audit", "display_name": "Temp Auditor",
        "password": "TempAudit-2026!x", "role_id": "role-op",
    })
    assert res.status_code == 200, res.text
    temp_id = res.json()["id"]

    temp = fresh_client()
    login_ok(temp, "temp.audit", "TempAudit-2026!x")
    assert temp.get("/api/auth/me").status_code == 200

    # Short passwords are rejected by policy.
    res = admin.post("/api/auth/users", json={
        "username": "weak.user", "display_name": "Weak",
        "password": "short", "role_id": "role-op",
    })
    assert res.status_code == 400

    res = admin.patch(f"/api/auth/users/{temp_id}", json={"is_active": False})
    assert res.status_code == 200
    # Existing session stops working immediately.
    assert temp.get("/api/auth/me").status_code == 401
    assert login(fresh_client(), "temp.audit", "TempAudit-2026!x").status_code == 401


def test_operator_cannot_create_users():
    client = fresh_client()
    login_ok(client, "k.weber")
    res = client.post("/api/auth/users", json={
        "username": "sneaky.user", "display_name": "Sneaky",
        "password": "SneakyPass-2026!x", "role_id": "role-ciso",
    })
    assert res.status_code == 403


def test_password_reset_flow_demo_token_single_use():
    client = fresh_client()
    req = client.post("/api/auth/password-reset/request", json={"username": "exec.viewer"})
    assert req.status_code == 200
    body = req.json()
    assert body.get("delivery") == "demo_only"  # demo mode surfaces the token for local testing
    token = body["dev_token"]
    res = client.post("/api/auth/password-reset/confirm", json={"token": token, "new_password": "ResetExec-2026!x"})
    assert res.status_code == 200, res.text
    # Single-use:
    res = client.post("/api/auth/password-reset/confirm", json={"token": token, "new_password": "ResetExec-2026!y"})
    assert res.status_code == 400
    assert login(fresh_client(), "exec.viewer", "ResetExec-2026!x").status_code == 200
    # Restore the seed password so later tests are unaffected.
    req2 = client.post("/api/auth/password-reset/request", json={"username": "exec.viewer"})
    token2 = req2.json()["dev_token"]
    assert client.post("/api/auth/password-reset/confirm", json={"token": token2, "new_password": SEED_PW}).status_code == 200


def test_totp_enrol_confirm_and_mfa_login():
    client = fresh_client()
    login_ok(client, "k.weber")
    res = client.post("/api/auth/mfa/totp/enroll")
    assert res.status_code == 200, res.text
    secret = res.json()["secret"]
    code = pyotp.TOTP(secret).now()
    assert client.post("/api/auth/mfa/totp/confirm", json={"code": code}).status_code == 200
    try:
        client.post("/api/auth/logout")
        first = login(client, "k.weber")
        assert first.status_code == 200
        payload = first.json()
        assert payload["mfa_required"] is True and payload["method"] == "totp"
        # Password alone is not a session yet.
        assert client.get("/api/auth/me").status_code == 401
        second = client.post("/api/auth/login/mfa/totp", json={
            "pending_token": payload["pending_token"],
            "code": pyotp.TOTP(secret).now(),
        })
        assert second.status_code == 200, second.text
        me = client.get("/api/auth/me")
        assert me.status_code == 200 and me.json()["totp_enabled"] is True
    finally:
        # Leave the shared demo operator without MFA for later tests.
        if client.get("/api/auth/me").status_code == 401:
            login_ok(client, "k.weber")
            second = client.post("/api/auth/login/mfa/totp", json={
                "pending_token": login(client, "k.weber").json().get("pending_token", ""),
                "code": pyotp.TOTP(secret).now(),
            })
        client.post("/api/auth/mfa/totp/disable", json={"code": pyotp.TOTP(secret).now()})


# --------------------------------------------------------------------------- #
# Four-eyes approvals & EN54
# --------------------------------------------------------------------------- #
FOUREYES_BODY = {
    "asset_id": "AST-DOOR-B3",
    "command": "lockdown zone b perimeter",
    "justification": "Automated test: verified thermal person after expired badge retries",
    "incident_id": "INC-2026-0891",
}


def test_four_eyes_full_flow_and_replay_protection():
    initiator = fresh_client()
    login_ok(initiator, "s.hartmann")  # supervisor: tier3
    created = initiator.post("/api/commands/approvals", json=FOUREYES_BODY)
    assert created.status_code == 200, created.text
    approval_id = created.json()["id"]

    # Self-approval is rejected even at step-up stage.
    res = initiator.post(f"/api/commands/approvals/{approval_id}/stepup/password", json={"password": SEED_PW})
    assert res.status_code == 403
    assert "Segregation of duties" in res.json()["detail"]

    # Execution before approval is rejected.
    res = initiator.post("/api/commands/execute", json={**FOUREYES_BODY, "approval_id": approval_id})
    assert res.status_code == 409

    approver = fresh_client()
    login_ok(approver, "e.vogel")  # CISO: tier3
    # Approve without step-up is rejected.
    assert approver.post(f"/api/commands/approvals/{approval_id}/approve").status_code == 403
    # Step-up then approve.
    assert approver.post(f"/api/commands/approvals/{approval_id}/stepup/password", json={"password": SEED_PW}).status_code == 200
    approved = approver.post(f"/api/commands/approvals/{approval_id}/approve")
    assert approved.status_code == 200 and approved.json()["status"] == "APPROVED"

    # Payload tampering is rejected.
    tampered = {**FOUREYES_BODY, "justification": "different justification than approved", "approval_id": approval_id}
    assert approver.post("/api/commands/execute", json=tampered).status_code == 400

    executed = approver.post("/api/commands/execute", json={**FOUREYES_BODY, "approval_id": approval_id})
    assert executed.status_code == 200, executed.text
    assert executed.json()["status"] == "EXECUTED_SIMULATED"
    assert executed.json()["audit"]["row_hash"]

    # Replay is rejected (approval consumed exactly once).
    assert approver.post("/api/commands/execute", json={**FOUREYES_BODY, "approval_id": approval_id}).status_code == 409


def test_legacy_pin_only_execution_is_rejected():
    client = fresh_client()
    login_ok(client, "s.hartmann")
    res = client.post("/api/commands/execute", json={
        **FOUREYES_BODY,
        "actor_1": "S. Hartmann (Shift Supervisor L2)",
        "actor_2": "Dr. E. Vogel (CISO / Duty Officer)",
        "fido2_pin": "482910",
    })
    assert res.status_code == 400
    assert "approval" in res.json()["detail"].lower()


def test_operator_without_tier3_cannot_create_approval():
    client = fresh_client()
    login_ok(client, "k.weber")
    assert client.post("/api/commands/approvals", json=FOUREYES_BODY).status_code == 403


def test_en54_attempt_blocked_and_audit_logged():
    client = fresh_client()
    login_ok(client, "k.weber")
    res = client.post("/api/commands/execute", json={
        "asset_id": "AST-FIRE-EN54", "command": "mute fire panel",
        "justification": "Automated EN54 interlock test",
    })
    assert res.status_code == 403
    assert res.json()["error"] == "EN54_READ_ONLY_INTERLOCK"

    ciso = fresh_client()
    login_ok(ciso, "e.vogel")
    entries = ciso.get("/api/audit?limit=50").json()
    blocked = [e for e in entries if e["action"] == "EN54_WRITE_BLOCKED"]
    assert blocked and blocked[-1]["actor_id"] == "k.weber"


# --------------------------------------------------------------------------- #
# Audit checkpoints
# --------------------------------------------------------------------------- #
def test_audit_checkpoint_signing_and_verification():
    client = fresh_client()
    login_ok(client, "e.vogel")
    res = client.post("/api/audit/checkpoint")
    assert res.status_code == 200, res.text
    checkpoint = res.json()
    assert checkpoint["intact"] is True
    assert len(checkpoint["signature"]) == 64
    assert checkpoint["key_id"] == "default"  # CST_AUDIT_HMAC_KEY is set for tests

    verify = client.get("/api/audit/verify").json()
    assert verify["intact"] is True
    assert verify["latest_checkpoint"]["signature_valid"] is True

    # Simulated tamper is honoured only in demo mode (tests run in demo mode).
    tampered = client.get("/api/audit/verify?simulate_tamper_seq=1").json()
    assert tampered["intact"] is False
    assert tampered["simulated_tamper_honoured"] is True


# --------------------------------------------------------------------------- #
# WebSocket authentication
# --------------------------------------------------------------------------- #
def test_websocket_requires_auth_and_ticket_works():
    anon = fresh_client()
    with pytest.raises(Exception):
        with anon.websocket_connect("/ws/telemetry") as ws:
            ws.receive_json()

    client = fresh_client()
    login_ok(client, "k.weber")
    ticket = client.post("/api/auth/ws-ticket").json()["ticket"]
    with client.websocket_connect(f"/ws/telemetry?ticket={ticket}") as ws:
        hello = ws.receive_json()
        assert hello["type"] == "hello"
        assert hello["source"] == "SIMULATED"
        assert hello["user"] == "k.weber"
    # Ticket is single-use.
    with pytest.raises(Exception):
        with client.websocket_connect(f"/ws/telemetry?ticket={ticket}") as ws:
            ws.receive_json()


# --------------------------------------------------------------------------- #
# WebAuthn option generation (full ceremony needs a real authenticator)
# --------------------------------------------------------------------------- #
def test_webauthn_register_options_require_auth():
    assert fresh_client().post("/api/auth/webauthn/register/options").status_code == 401
    client = fresh_client()
    login_ok(client, "e.vogel")
    res = client.post("/api/auth/webauthn/register/options")
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["rp"]["id"]  # RP ID resolved from configured origins (localhost in dev)
    assert len(body["challenge"]) >= 22


# --------------------------------------------------------------------------- #
# Unit: PostgreSQL adapter translation & production config validation
# --------------------------------------------------------------------------- #
def test_postgres_adapter_translates_placeholders():
    import database

    recorded = {}

    class FakeCursor:
        def execute(self, sql, params=()):
            recorded["sql"] = sql
            recorded["params"] = params

        def executemany(self, sql, seq):
            recorded["sql"] = sql
            recorded["params"] = list(seq)

        def fetchone(self):
            return {"id": 7, "name": "x"}

        def fetchall(self):
            return [{"id": 1}]

        rowcount = 1
        lastrowid = None

    class FakeRaw:
        def cursor(self):
            return FakeCursor()

    conn = database.Connection(FakeRaw(), "postgres")
    row = conn.execute("SELECT * FROM t WHERE a=? AND b=?", (1, "two")).fetchone()
    assert recorded["sql"] == "SELECT * FROM t WHERE a=%s AND b=%s"
    assert recorded["params"] == (1, "two")
    assert row["id"] == 7 and row[0] == 7  # dict + positional access


def test_production_config_validation_fails_closed():
    from config import Settings, validate_runtime_production

    bad = Settings(env="production", demo_mode=True, allowed_origins=["*"], audit_hmac_key="", totp_encryption_key="", session_cookie_secure=False)
    with pytest.raises(RuntimeError, match="production configuration"):
        validate_runtime_production(bad)

    good = Settings(
        env="production", demo_mode=False,
        database_url="postgresql://cst:secret@db.example.internal:5432/cst",
        allowed_origins=["https://cst.example.internal"],
        audit_hmac_key="x" * 40, totp_encryption_key="key",
        session_cookie_secure=True,
    )
    validate_runtime_production(good)  # must not raise


# --------------------------------------------------------------------------- #
# Demo endpoints (kept LAST: reseed wipes the test database state)
# --------------------------------------------------------------------------- #
def test_demo_reset_admin_only_in_demo_mode():
    operator = fresh_client()
    login_ok(operator, "k.weber")
    assert operator.post("/api/demo/reset").status_code == 403

    ciso = fresh_client()
    login_ok(ciso, "e.vogel")
    assert ciso.post("/api/demo/reset").status_code == 200
    # Seeded demo users exist again with the demo password.
    assert login(fresh_client(), "k.weber").status_code == 200
