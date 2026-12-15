"""Authentication & user administration for CST Platform Enterprise V2.0.

Replaces the v1.0 prototype's self-asserted ``actor`` strings and persona
dropdown with real, server-side identity:

- Argon2id password hashing (security.py); plaintext never stored.
- Server-side sessions: opaque token in an httpOnly cookie, only its
  SHA-256 hash stored in ``sessions``; revocable per-session or per-user.
- Login throttling (per-username attempt window + account lockout),
  generic errors (no user enumeration), dummy-hash timing equalisation.
- TOTP MFA (enrol/confirm/disable, login second factor) with secrets
  encrypted at rest.
- WebAuthn/FIDO2 registration + passwordless login + step-up assertions
  (pywebauthn), challenges stored server-side, single-use, expiring.
- Password reset: single-use hashed tokens, delivery only via configured
  SMTP (CST_SMTP_*). In demo mode only, the token is shown in the response
  for local testing and loudly labelled as such.
- User administration (create/list/update/disable/revoke sessions) gated
  to the CISO/Admin role. Every auth event is written to the audit vault.

Permissions are derived server-side from the user's ``rbac_roles`` row on
every request — clients cannot assert their own role or permissions.
"""
from __future__ import annotations

import base64
import json
import logging
import os
import re
import smtplib
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from email.message import EmailMessage
from typing import Any, Dict, List, Optional, Set

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from config import get_settings
from database import append_audit, get_conn, iso_now
from security import (
    decrypt_totp_secret,
    encrypt_totp_secret,
    hash_password,
    hash_token,
    needs_rehash,
    new_token,
    new_totp_secret,
    tokens_match,
    totp_provisioning_uri,
    validate_password_policy,
    verify_password,
    verify_password_dummy,
    verify_totp,
)

log = logging.getLogger("cst.auth")
router = APIRouter(prefix="/api/auth", tags=["auth"])
SESSION_COOKIE = "cst_session"
_USERNAME_RE = re.compile(r"^[A-Za-z0-9._-]{3,64}$")


# --------------------------------------------------------------------------- #
# Current user / permissions
# --------------------------------------------------------------------------- #
@dataclass
class CurrentUser:
    id: str
    username: str
    display_name: str
    email: Optional[str]
    role_id: str
    role_name: str
    tenant_id: str
    permissions: Set[str] = field(default_factory=set)

    def audit_actor(self) -> str:
        return self.username

    def to_public(self) -> Dict[str, Any]:
        return {
            "id": self.id,
            "username": self.username,
            "display_name": self.display_name,
            "email": self.email,
            "role_id": self.role_id,
            "role_name": self.role_name,
            "tenant_id": self.tenant_id,
            "permissions": sorted(self.permissions),
        }


def permissions_for_role(conn, role_id: str) -> Set[str]:
    perms: Set[str] = set()
    row = conn.execute("SELECT * FROM rbac_roles WHERE role_id=?", (role_id,)).fetchone()
    if row:
        for flag in ("tier0_read", "tier1_sop", "tier2_soft_action", "tier3_physical_4eyes", "en54_write"):
            if row.get(flag):
                perms.add(flag)
    # Administrative capabilities are tied to the seeded CISO/Admin role,
    # whose scope text is "Global + Audit & IAM Config".
    if role_id == "role-ciso":
        perms.update({"user_admin", "rbac_admin", "audit_read"})
    if role_id == "role-sup":
        perms.add("audit_read")
    return perms


def user_from_row(conn, row) -> CurrentUser:
    role_row = conn.execute("SELECT role_name FROM rbac_roles WHERE role_id=?", (row["role_id"],)).fetchone()
    return CurrentUser(
        id=row["id"],
        username=row["username"],
        display_name=row["display_name"],
        email=row.get("email"),
        role_id=row["role_id"],
        role_name=role_row["role_name"] if role_row else row["role_id"],
        tenant_id=row.get("tenant_id") or "tnt_cst_global_01",
        permissions=permissions_for_role(conn, row["role_id"]),
    )


def _user_by_session_token(conn, raw_token: str) -> Optional[CurrentUser]:
    if not raw_token:
        return None
    row = conn.execute(
        "SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id "
        "WHERE s.token_hash=? AND s.revoked_at IS NULL AND s.expires_at > ? AND u.is_active=1",
        (hash_token(raw_token), iso_now()),
    ).fetchone()
    return user_from_row(conn, row) if row else None


def _presented_token(request: Request) -> str:
    auth_header = request.headers.get("authorization", "")
    if auth_header.lower().startswith("bearer "):
        return auth_header[7:].strip()
    return request.cookies.get(SESSION_COOKIE, "")


def get_current_user(request: Request) -> CurrentUser:
    conn = get_conn()
    try:
        user = _user_by_session_token(conn, _presented_token(request))
    finally:
        conn.close()
    if user is None:
        raise HTTPException(401, "Authentication required")
    request.state.user = user
    return user


def resolve_ws_user(session_token: str = "", ticket: str = "") -> Optional[CurrentUser]:
    """Authenticate a WebSocket handshake (session cookie or 60s ticket)."""
    conn = get_conn()
    try:
        if ticket:
            trow = conn.execute(
                "SELECT * FROM ws_tickets WHERE token_hash=?", (hash_token(ticket),)
            ).fetchone()
            if not trow or trow.get("consumed_at") or (trow.get("expires_at") or "") <= iso_now():
                return None
            conn.execute(
                "UPDATE ws_tickets SET consumed_at=? WHERE token_hash=?",
                (iso_now(), hash_token(ticket)),
            )
            conn.commit()
            urow = conn.execute(
                "SELECT * FROM users WHERE id=? AND is_active=1", (trow["user_id"],)
            ).fetchone()
            return user_from_row(conn, urow) if urow else None
        return _user_by_session_token(conn, session_token)
    finally:
        conn.close()


_PERMISSION_ALIASES = {
    "read": "tier0_read",
    "sop": "tier1_sop",
    "soft": "tier2_soft_action",
    "tier3": "tier3_physical_4eyes",
    "admin": "rbac_admin",
}


def require_permission(user: Optional[CurrentUser], permission: str) -> CurrentUser:
    if user is None:
        raise HTTPException(401, "Authentication required")
    perm = _PERMISSION_ALIASES.get(permission, permission)
    if perm not in user.permissions:
        raise HTTPException(
            403,
            f"Permission '{perm}' required (role: {user.role_name})",
        )
    return user


def audit_auth(conn, actor: str, actor_role: str, action: str, target: str, payload: Dict[str, Any], tenant_id: Optional[str] = None) -> None:
    try:
        append_audit(conn, actor, actor_role, action, target, payload, tier=0, tenant_id=tenant_id)
        conn.commit()
    except Exception:
        log.exception("failed to write audit entry for %s", action)


def client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for", "")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


# --------------------------------------------------------------------------- #
# Session helpers
# --------------------------------------------------------------------------- #
def create_session(conn, user_row, request: Optional[Request] = None) -> str:
    settings = get_settings()
    token = new_token()
    now = iso_now()
    expires = iso_now(settings.session_ttl_hours * 60)
    conn.execute(
        "INSERT INTO sessions (id, user_id, token_hash, created_at, expires_at, last_used_at, ip_address, user_agent, revoked_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)",
        (
            str(uuid.uuid4()),
            user_row["id"],
            hash_token(token),
            now,
            expires,
            now,
            client_ip(request) if request else None,
            (request.headers.get("user-agent", "")[:256] if request else None),
        ),
    )
    conn.execute("UPDATE users SET last_login_at=? WHERE id=?", (now, user_row["id"]))
    conn.commit()
    return token


def _set_session_cookie(response: Response, token: str) -> None:
    settings = get_settings()
    response.set_cookie(
        SESSION_COOKIE,
        token,
        max_age=settings.session_ttl_hours * 3600,
        path="/",
        httponly=True,
        secure=settings.session_cookie_secure,
        samesite="lax",
    )


def _clear_session_cookie(response: Response) -> None:
    response.delete_cookie(SESSION_COOKIE, path="/")


def _record_login_attempt(conn, username: str, ip: str, success: bool) -> None:
    conn.execute(
        "INSERT INTO login_attempts (username, ip_address, success, attempted_at) VALUES (?, ?, ?, ?)",
        (username, ip or "unknown", 1 if success else 0, iso_now()),
    )
    conn.commit()


def _recent_failures(conn, username: str) -> int:
    row = conn.execute(
        "SELECT COUNT(*) AS c FROM login_attempts WHERE username=? AND success=0 AND attempted_at > ?",
        (username, iso_now(-15)),
    ).fetchone()
    return int(row["c"]) if row else 0


# --------------------------------------------------------------------------- #
# WebAuthn helpers (shared with approvals step-up)
# --------------------------------------------------------------------------- #
def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(text: str) -> bytes:
    padded = text + "=" * (-len(text) % 4)
    return base64.urlsafe_b64decode(padded.encode("ascii"))


def _store_webauthn_challenge(conn, user_id: Optional[str], purpose: str, challenge: bytes) -> None:
    conn.execute(
        "INSERT INTO webauthn_challenges (id, user_id, purpose, challenge, expires_at, consumed_at, created_at) VALUES (?, ?, ?, ?, ?, NULL, ?)",
        (str(uuid.uuid4()), user_id, purpose, _b64url_encode(challenge), iso_now(5), iso_now()),
    )
    conn.commit()


def _pop_webauthn_challenge(conn, purpose: str, user_id: Optional[str] = None) -> Optional[bytes]:
    if user_id:
        row = conn.execute(
            "SELECT * FROM webauthn_challenges WHERE purpose=? AND user_id=? AND consumed_at IS NULL AND expires_at > ? ORDER BY created_at DESC LIMIT 1",
            (purpose, user_id, iso_now()),
        ).fetchone()
    else:
        row = conn.execute(
            "SELECT * FROM webauthn_challenges WHERE purpose=? AND consumed_at IS NULL AND expires_at > ? ORDER BY created_at DESC LIMIT 1",
            (purpose, iso_now()),
        ).fetchone()
    if not row:
        return None
    conn.execute(
        "UPDATE webauthn_challenges SET consumed_at=? WHERE id=?", (iso_now(), row["id"])
    )
    conn.commit()
    return _b64url_decode(row["challenge"])


def _credential_descriptors(conn, user_id: str):
    from webauthn.helpers.structs import PublicKeyCredentialDescriptor

    rows = conn.execute(
        "SELECT * FROM webauthn_credentials WHERE user_id=?", (user_id,)
    ).fetchall()
    descriptors = []
    for r in rows:
        try:
            transports = None
            if r.get("transports_json"):
                transports = [t for t in json.loads(r["transports_json"]) if t]
            descriptors.append(
                PublicKeyCredentialDescriptor(id=_b64url_decode(r["id"]), transports=transports)
            )
        except Exception:
            continue
    return descriptors


def webauthn_authentication_options(conn, user_id: Optional[str], purpose: str, *, require_uv: bool = False) -> Dict[str, Any]:
    from webauthn import generate_authentication_options, options_to_json
    from webauthn.helpers.structs import UserVerificationRequirement

    settings = get_settings()
    options = generate_authentication_options(
        rp_id=settings.resolved_rp_id(),
        allow_credentials=_credential_descriptors(conn, user_id) if user_id else None,
        user_verification=UserVerificationRequirement.REQUIRED if require_uv else UserVerificationRequirement.PREFERRED,
    )
    _store_webauthn_challenge(conn, user_id, purpose, options.challenge)
    return json.loads(options_to_json(options))


def verify_webauthn_authentication(conn, purpose: str, credential: Any, *, require_uv: bool = False, expected_user_id: Optional[str] = None) -> Dict[str, Any]:
    """Verify a WebAuthn assertion; update sign-count; return user row dict."""
    from webauthn import verify_authentication_response

    settings = get_settings()
    cred_id = ""
    if isinstance(credential, dict):
        cred_id = str(credential.get("id") or "")
    if not cred_id:
        raise HTTPException(400, "WebAuthn credential is missing its id")
    cred_row = conn.execute("SELECT * FROM webauthn_credentials WHERE id=?", (cred_id,)).fetchone()
    if not cred_row:
        raise HTTPException(401, "Unknown WebAuthn credential")
    if expected_user_id and cred_row["user_id"] != expected_user_id:
        raise HTTPException(403, "WebAuthn credential does not belong to the current user")
    challenge = _pop_webauthn_challenge(conn, purpose, cred_row["user_id"] if expected_user_id is None else expected_user_id)
    if challenge is None and expected_user_id is None:
        # Login challenges are not user-bound at issuance; retry unbound lookup.
        challenge = _pop_webauthn_challenge(conn, purpose, None)
    if challenge is None:
        raise HTTPException(400, "WebAuthn challenge expired or already used; request a new one")
    try:
        verified = verify_authentication_response(
            credential=credential,
            expected_challenge=challenge,
            expected_rp_id=settings.resolved_rp_id(),
            expected_origin=settings.resolved_webauthn_origins(),
            credential_public_key=_b64url_decode(cred_row["public_key"]),
            credential_current_sign_count=int(cred_row.get("sign_count") or 0),
            require_user_verification=require_uv,
        )
    except Exception as exc:
        raise HTTPException(401, f"WebAuthn verification failed: {exc}") from exc
    new_count = getattr(verified, "new_sign_count", None)
    if new_count is None:
        new_count = getattr(verified, "sign_count", cred_row.get("sign_count") or 0)
    conn.execute(
        "UPDATE webauthn_credentials SET sign_count=?, last_used_at=? WHERE id=?",
        (int(new_count or 0), iso_now(), cred_id),
    )
    conn.commit()
    return dict(cred_row)


# --------------------------------------------------------------------------- #
# Request models
# --------------------------------------------------------------------------- #
class LoginRequest(BaseModel):
    username: str = Field(..., min_length=1, max_length=128)
    password: str = Field(..., min_length=1, max_length=256)


class MfaTotpRequest(BaseModel):
    pending_token: str
    code: str


class PasswordResetRequestRequest(BaseModel):
    username: str


class PasswordResetConfirmRequest(BaseModel):
    token: str
    new_password: str


class ChangePasswordRequest(BaseModel):
    current_password: str
    new_password: str


class TotpConfirmRequest(BaseModel):
    code: str


class WebauthnLoginOptionsRequest(BaseModel):
    username: Optional[str] = None


class WebauthnVerifyRequest(BaseModel):
    credential: Dict[str, Any]
    label: Optional[str] = None


class CreateUserRequest(BaseModel):
    username: str
    display_name: str = Field(..., min_length=1, max_length=128)
    password: str
    role_id: str
    email: Optional[str] = None


class UpdateUserRequest(BaseModel):
    display_name: Optional[str] = None
    email: Optional[str] = None
    role_id: Optional[str] = None
    is_active: Optional[bool] = None


# --------------------------------------------------------------------------- #
# Login / logout / me
# --------------------------------------------------------------------------- #
@router.post("/login")
def login(body: LoginRequest, request: Request):
    settings = get_settings()
    conn = get_conn()
    try:
        ip = client_ip(request)
        username = body.username.strip()
        if _recent_failures(conn, username) >= 10:
            raise HTTPException(429, "Too many failed login attempts; try again later")
        row = conn.execute("SELECT * FROM users WHERE username=?", (username,)).fetchone()
        if row is None:
            verify_password_dummy(body.password)
            _record_login_attempt(conn, username, ip, False)
            raise HTTPException(401, "Invalid username or password")
        if row.get("locked_until") and row["locked_until"] > iso_now():
            _record_login_attempt(conn, username, ip, False)
            raise HTTPException(429, "Account is temporarily locked due to failed login attempts")
        if not row.get("is_active"):
            _record_login_attempt(conn, username, ip, False)
            raise HTTPException(401, "Invalid username or password")
        if not verify_password(body.password, row["password_hash"]):
            failures = int(row.get("failed_login_count") or 0) + 1
            locked_until = iso_now(15) if failures >= 5 else row.get("locked_until")
            conn.execute(
                "UPDATE users SET failed_login_count=?, locked_until=? WHERE id=?",
                (failures, locked_until, row["id"]),
            )
            conn.commit()
            _record_login_attempt(conn, username, ip, False)
            audit_auth(conn, username, "anonymous", "AUTH_LOGIN_FAILURE", username, {"ip": ip})
            raise HTTPException(401, "Invalid username or password")
        conn.execute(
            "UPDATE users SET failed_login_count=0, locked_until=NULL WHERE id=?", (row["id"],)
        )
        _record_login_attempt(conn, username, ip, True)
        if needs_rehash(row["password_hash"]):
            conn.execute(
                "UPDATE users SET password_hash=? WHERE id=?",
                (hash_password(body.password), row["id"]),
            )
        conn.commit()
        user = user_from_row(conn, row)
        if row.get("totp_enabled"):
            pending = new_token()
            conn.execute(
                "INSERT INTO auth_challenges (token_hash, user_id, purpose, expires_at, consumed_at, created_at) VALUES (?, ?, 'mfa_login', ?, NULL, ?)",
                (hash_token(pending), row["id"], iso_now(5), iso_now()),
            )
            conn.commit()
            return {"mfa_required": True, "method": "totp", "pending_token": pending, "expires_in_seconds": 300}
        token = create_session(conn, row, request)
        audit_auth(conn, user.audit_actor(), user.role_name, "AUTH_LOGIN_SUCCESS", user.username, {"ip": ip})
        response = JSONResponse({"mfa_required": False, "user": user.to_public()})
        response.set_cookie(SESSION_COOKIE, token, max_age=settings.session_ttl_hours * 3600, path="/", httponly=True, secure=settings.session_cookie_secure, samesite="lax")
        return response
    finally:
        conn.close()


@router.post("/login/mfa/totp")
def login_mfa_totp(body: MfaTotpRequest, request: Request):
    settings = get_settings()
    conn = get_conn()
    try:
        chal = conn.execute(
            "SELECT * FROM auth_challenges WHERE token_hash=? AND purpose='mfa_login'",
            (hash_token(body.pending_token),),
        ).fetchone()
        if not chal or chal.get("consumed_at") or (chal.get("expires_at") or "") <= iso_now():
            raise HTTPException(401, "MFA challenge expired or already used; sign in again")
        row = conn.execute("SELECT * FROM users WHERE id=? AND is_active=1", (chal["user_id"],)).fetchone()
        if not row or not row.get("totp_enabled") or not row.get("totp_secret_enc"):
            raise HTTPException(401, "MFA is not enrolled for this account")
        if not verify_totp(decrypt_totp_secret(row["totp_secret_enc"]), body.code):
            raise HTTPException(401, "Invalid authenticator code")
        conn.execute(
            "UPDATE auth_challenges SET consumed_at=? WHERE token_hash=?",
            (iso_now(), hash_token(body.pending_token)),
        )
        conn.commit()
        token = create_session(conn, row, request)
        user = user_from_row(conn, row)
        audit_auth(conn, user.audit_actor(), user.role_name, "AUTH_LOGIN_MFA_SUCCESS", user.username, {})
        response = JSONResponse({"mfa_required": False, "user": user.to_public()})
        response.set_cookie(SESSION_COOKIE, token, max_age=settings.session_ttl_hours * 3600, path="/", httponly=True, secure=settings.session_cookie_secure, samesite="lax")
        return response
    finally:
        conn.close()


@router.post("/login/webauthn/options")
def webauthn_login_options(body: WebauthnLoginOptionsRequest):
    conn = get_conn()
    try:
        user_id = None
        if body.username:
            row = conn.execute("SELECT id FROM users WHERE username=?", (body.username.strip(),)).fetchone()
            user_id = row["id"] if row else None
        return webauthn_authentication_options(conn, user_id, "login", require_uv=False)
    finally:
        conn.close()


@router.post("/login/webauthn/verify")
def webauthn_login_verify(body: WebauthnVerifyRequest, request: Request):
    settings = get_settings()
    conn = get_conn()
    try:
        cred = verify_webauthn_authentication(conn, "login", body.credential, require_uv=False)
        row = conn.execute("SELECT * FROM users WHERE id=? AND is_active=1", (cred["user_id"],)).fetchone()
        if not row:
            raise HTTPException(401, "Account is inactive")
        token = create_session(conn, row, request)
        user = user_from_row(conn, row)
        audit_auth(conn, user.audit_actor(), user.role_name, "AUTH_LOGIN_WEBAUTHN_SUCCESS", user.username, {})
        response = JSONResponse({"mfa_required": False, "user": user.to_public()})
        response.set_cookie(SESSION_COOKIE, token, max_age=settings.session_ttl_hours * 3600, path="/", httponly=True, secure=settings.session_cookie_secure, samesite="lax")
        return response
    finally:
        conn.close()


@router.post("/logout")
def logout(request: Request, current_user: CurrentUser = Depends(get_current_user)):
    conn = get_conn()
    try:
        raw = _presented_token(request)
        if raw:
            conn.execute(
                "UPDATE sessions SET revoked_at=? WHERE token_hash=? AND revoked_at IS NULL",
                (iso_now(), hash_token(raw)),
            )
            conn.commit()
        audit_auth(conn, current_user.audit_actor(), current_user.role_name, "AUTH_LOGOUT", current_user.username, {})
    finally:
        conn.close()
    response = JSONResponse({"status": "LOGGED_OUT"})
    _clear_session_cookie(response)
    return response


@router.get("/me")
def me(current_user: CurrentUser = Depends(get_current_user)):
    conn = get_conn()
    try:
        row = conn.execute("SELECT * FROM users WHERE id=?", (current_user.id,)).fetchone()
        creds = conn.execute("SELECT COUNT(*) AS c FROM webauthn_credentials WHERE user_id=?", (current_user.id,)).fetchone()
        public = current_user.to_public()
        public["totp_enabled"] = bool(row.get("totp_enabled")) if row else False
        public["webauthn_credentials"] = int(creds["c"]) if creds else 0
        return public
    finally:
        conn.close()


@router.post("/ws-ticket")
def ws_ticket(current_user: CurrentUser = Depends(get_current_user)):
    conn = get_conn()
    try:
        ticket = new_token(24)
        conn.execute(
            "INSERT INTO ws_tickets (token_hash, user_id, expires_at, consumed_at, created_at) VALUES (?, ?, ?, NULL, ?)",
            (hash_token(ticket), current_user.id, iso_now(1), iso_now()),
        )
        conn.commit()
        return {"ticket": ticket, "expires_in_seconds": 60}
    finally:
        conn.close()


# --------------------------------------------------------------------------- #
# Password change / reset
# --------------------------------------------------------------------------- #
@router.post("/change-password")
def change_password(body: ChangePasswordRequest, current_user: CurrentUser = Depends(get_current_user)):
    err = validate_password_policy(body.new_password)
    if err:
        raise HTTPException(400, err)
    conn = get_conn()
    try:
        row = conn.execute("SELECT * FROM users WHERE id=?", (current_user.id,)).fetchone()
        if not row or not verify_password(body.current_password, row["password_hash"]):
            raise HTTPException(401, "Current password is incorrect")
        conn.execute(
            "UPDATE users SET password_hash=? WHERE id=?",
            (hash_password(body.new_password), current_user.id),
        )
        conn.commit()
        audit_auth(conn, current_user.audit_actor(), current_user.role_name, "AUTH_PASSWORD_CHANGED", current_user.username, {})
        return {"status": "PASSWORD_CHANGED"}
    finally:
        conn.close()


def _deliver_password_reset(email: Optional[str], token: str, username: str) -> bool:
    host = os.environ.get("CST_SMTP_HOST", "").strip()
    if not host or not email:
        return False
    port = int(os.environ.get("CST_SMTP_PORT", "587") or "587")
    sender = os.environ.get("CST_SMTP_FROM", "cst-no-reply@cst.local")
    msg = EmailMessage()
    msg["Subject"] = "CST Platform password reset"
    msg["From"] = sender
    msg["To"] = email
    msg.set_content(
        f"Hello {username},\n\nA password reset was requested for your CST Platform account.\n"
        f"Use this single-use token within 60 minutes (treat it like a password):\n\n{token}\n"
    )
    try:
        with smtplib.SMTP(host, port, timeout=15) as smtp:
            if os.environ.get("CST_SMTP_STARTTLS", "true").lower() in ("1", "true", "yes"):
                smtp.starttls()
            smtp_user = os.environ.get("CST_SMTP_USERNAME", "").strip()
            smtp_pass = os.environ.get("CST_SMTP_PASSWORD", "")
            if smtp_user:
                smtp.login(smtp_user, smtp_pass)
            smtp.send_message(msg)
        return True
    except Exception:
        log.exception("password-reset email delivery failed for user %s", username)
        return False


@router.post("/password-reset/request")
def password_reset_request(body: PasswordResetRequestRequest):
    settings = get_settings()
    conn = get_conn()
    try:
        row = conn.execute(
            "SELECT * FROM users WHERE username=? AND is_active=1", (body.username.strip(),)
        ).fetchone()
        response: Dict[str, Any] = {
            "status": "OK",
            "message": "If that account exists, a password-reset token has been issued.",
        }
        if row:
            token = new_token()
            conn.execute(
                "INSERT INTO password_resets (token_hash, user_id, expires_at, consumed_at, created_at) VALUES (?, ?, ?, NULL, ?)",
                (hash_token(token), row["id"], iso_now(60), iso_now()),
            )
            conn.commit()
            delivered = _deliver_password_reset(row.get("email"), token, row["username"])
            audit_auth(conn, row["username"], "anonymous", "AUTH_PASSWORD_RESET_REQUESTED", row["username"], {"delivered": delivered})
            if settings.demo_mode:
                response["delivery"] = "demo_only"
                response["dev_token"] = token
                log.warning("DEMO MODE: password-reset token for %s returned in response (demo only)", row["username"])
            else:
                response["delivery"] = "email" if delivered else "queued"
        return response
    finally:
        conn.close()


@router.post("/password-reset/confirm")
def password_reset_confirm(body: PasswordResetConfirmRequest):
    err = validate_password_policy(body.new_password)
    if err:
        raise HTTPException(400, err)
    conn = get_conn()
    try:
        row = conn.execute(
            "SELECT * FROM password_resets WHERE token_hash=?", (hash_token(body.token),)
        ).fetchone()
        if not row or row.get("consumed_at") or (row.get("expires_at") or "") <= iso_now():
            raise HTTPException(400, "Reset token is invalid, expired, or already used")
        conn.execute(
            "UPDATE password_resets SET consumed_at=? WHERE token_hash=?",
            (iso_now(), hash_token(body.token)),
        )
        conn.execute(
            "UPDATE users SET password_hash=?, failed_login_count=0, locked_until=NULL WHERE id=?",
            (hash_password(body.new_password), row["user_id"]),
        )
        # A password reset revokes every existing session for the account.
        conn.execute(
            "UPDATE sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL",
            (iso_now(), row["user_id"]),
        )
        conn.commit()
        user_row = conn.execute("SELECT username FROM users WHERE id=?", (row["user_id"],)).fetchone()
        audit_auth(conn, user_row["username"] if user_row else "unknown", "anonymous", "AUTH_PASSWORD_RESET_COMPLETED", user_row["username"] if user_row else "unknown", {})
        return {"status": "PASSWORD_RESET"}
    finally:
        conn.close()


# --------------------------------------------------------------------------- #
# TOTP MFA management
# --------------------------------------------------------------------------- #
@router.post("/mfa/totp/enroll")
def totp_enroll(current_user: CurrentUser = Depends(get_current_user)):
    conn = get_conn()
    try:
        row = conn.execute("SELECT * FROM users WHERE id=?", (current_user.id,)).fetchone()
        if row and row.get("totp_enabled"):
            raise HTTPException(409, "TOTP is already enabled; disable it before re-enrolling")
        secret = new_totp_secret()
        conn.execute(
            "UPDATE users SET totp_secret_enc=?, totp_enabled=0 WHERE id=?",
            (encrypt_totp_secret(secret), current_user.id),
        )
        conn.commit()
        return {
            "secret": secret,
            "provisioning_uri": totp_provisioning_uri(secret, current_user.username),
            "message": "Scan with your authenticator app, then confirm with a 6-digit code.",
        }
    finally:
        conn.close()


@router.post("/mfa/totp/confirm")
def totp_confirm(body: TotpConfirmRequest, current_user: CurrentUser = Depends(get_current_user)):
    conn = get_conn()
    try:
        row = conn.execute("SELECT * FROM users WHERE id=?", (current_user.id,)).fetchone()
        if not row or not row.get("totp_secret_enc"):
            raise HTTPException(400, "No pending TOTP enrolment; enroll first")
        if not verify_totp(decrypt_totp_secret(row["totp_secret_enc"]), body.code):
            raise HTTPException(401, "Invalid authenticator code")
        conn.execute("UPDATE users SET totp_enabled=1 WHERE id=?", (current_user.id,))
        conn.commit()
        audit_auth(conn, current_user.audit_actor(), current_user.role_name, "AUTH_MFA_TOTP_ENABLED", current_user.username, {})
        return {"status": "TOTP_ENABLED"}
    finally:
        conn.close()


@router.post("/mfa/totp/disable")
def totp_disable(body: TotpConfirmRequest, current_user: CurrentUser = Depends(get_current_user)):
    conn = get_conn()
    try:
        row = conn.execute("SELECT * FROM users WHERE id=?", (current_user.id,)).fetchone()
        if row and row.get("totp_enabled") and row.get("totp_secret_enc"):
            if not verify_totp(decrypt_totp_secret(row["totp_secret_enc"]), body.code):
                raise HTTPException(401, "Invalid authenticator code")
        conn.execute(
            "UPDATE users SET totp_secret_enc=NULL, totp_enabled=0 WHERE id=?", (current_user.id,)
        )
        conn.commit()
        audit_auth(conn, current_user.audit_actor(), current_user.role_name, "AUTH_MFA_TOTP_DISABLED", current_user.username, {})
        return {"status": "TOTP_DISABLED"}
    finally:
        conn.close()


# --------------------------------------------------------------------------- #
# WebAuthn credential management (authenticated user)
# --------------------------------------------------------------------------- #
@router.post("/webauthn/register/options")
def webauthn_register_options(current_user: CurrentUser = Depends(get_current_user)):
    from webauthn import generate_registration_options, options_to_json

    settings = get_settings()
    conn = get_conn()
    try:
        options = generate_registration_options(
            rp_id=settings.resolved_rp_id(),
            rp_name=settings.webauthn_rp_name,
            user_name=current_user.username,
            user_id=current_user.id.encode("utf-8"),
            user_display_name=current_user.display_name,
            exclude_credentials=_credential_descriptors(conn, current_user.id),
        )
        _store_webauthn_challenge(conn, current_user.id, "register", options.challenge)
        return json.loads(options_to_json(options))
    finally:
        conn.close()


@router.post("/webauthn/register/verify")
def webauthn_register_verify(body: WebauthnVerifyRequest, current_user: CurrentUser = Depends(get_current_user)):
    from webauthn import verify_registration_response

    settings = get_settings()
    conn = get_conn()
    try:
        challenge = _pop_webauthn_challenge(conn, "register", current_user.id)
        if challenge is None:
            raise HTTPException(400, "Registration challenge expired or already used; request new options")
        try:
            verified = verify_registration_response(
                credential=body.credential,
                expected_challenge=challenge,
                expected_rp_id=settings.resolved_rp_id(),
                expected_origin=settings.resolved_webauthn_origins(),
                require_user_presence=True,
                require_user_verification=False,
            )
        except Exception as exc:
            raise HTTPException(400, f"WebAuthn registration verification failed: {exc}") from exc
        cred_id = getattr(verified, "credential_id", b"")
        pubkey = getattr(verified, "credential_public_key", b"")
        sign_count = getattr(verified, "sign_count", 0) or 0
        # webauthn returns raw bytes ids; store base64url form (browser id form)
        cred_id_s = str(cred_id)
        if isinstance(cred_id, (bytes, bytearray)):
            cred_id_s = _b64url_encode(bytes(cred_id))
        pubkey_s = _b64url_encode(bytes(pubkey)) if isinstance(pubkey, (bytes, bytearray)) else str(pubkey)
        existing = conn.execute("SELECT id FROM webauthn_credentials WHERE id=?", (cred_id_s,)).fetchone()
        if existing:
            raise HTTPException(409, "This security key is already registered")
        conn.execute(
            "INSERT INTO webauthn_credentials (id, user_id, public_key, sign_count, transports_json, label, created_at, last_used_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)",
            (cred_id_s, current_user.id, pubkey_s, int(sign_count), None, (body.label or "Security key")[:64], iso_now()),
        )
        conn.commit()
        audit_auth(conn, current_user.audit_actor(), current_user.role_name, "AUTH_WEBAUTHN_REGISTERED", current_user.username, {"credential_id_prefix": cred_id_s[:12]})
        return {"status": "REGISTERED", "credential_id": cred_id_s}
    finally:
        conn.close()


@router.get("/webauthn/credentials")
def webauthn_list_credentials(current_user: CurrentUser = Depends(get_current_user)):
    conn = get_conn()
    try:
        rows = conn.execute(
            "SELECT id, sign_count, label, created_at, last_used_at FROM webauthn_credentials WHERE user_id=? ORDER BY created_at DESC",
            (current_user.id,),
        ).fetchall()
        return [dict(r) for r in rows]
    finally:
        conn.close()


@router.delete("/webauthn/credentials/{credential_id}")
def webauthn_delete_credential(credential_id: str, current_user: CurrentUser = Depends(get_current_user)):
    conn = get_conn()
    try:
        conn.execute(
            "DELETE FROM webauthn_credentials WHERE id=? AND user_id=?", (credential_id, current_user.id)
        )
        conn.commit()
        audit_auth(conn, current_user.audit_actor(), current_user.role_name, "AUTH_WEBAUTHN_REMOVED", current_user.username, {"credential_id_prefix": credential_id[:12]})
        return {"status": "REMOVED"}
    finally:
        conn.close()


# --------------------------------------------------------------------------- #
# User administration (CISO/Admin only)
# --------------------------------------------------------------------------- #
def _public_user_row(conn, row) -> Dict[str, Any]:
    user = user_from_row(conn, row)
    data = user.to_public()
    data["is_active"] = bool(row.get("is_active"))
    data["totp_enabled"] = bool(row.get("totp_enabled"))
    data["created_at"] = row.get("created_at")
    data["last_login_at"] = row.get("last_login_at")
    return data


@router.get("/users")
def list_users(current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "user_admin")
    conn = get_conn()
    try:
        rows = conn.execute("SELECT * FROM users ORDER BY username").fetchall()
        return [_public_user_row(conn, r) for r in rows]
    finally:
        conn.close()


@router.post("/users")
def create_user(body: CreateUserRequest, current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "user_admin")
    if not _USERNAME_RE.match(body.username):
        raise HTTPException(400, "Username must be 3-64 characters (letters, digits, . _ -)")
    err = validate_password_policy(body.password)
    if err:
        raise HTTPException(400, err)
    conn = get_conn()
    try:
        role = conn.execute("SELECT role_id FROM rbac_roles WHERE role_id=?", (body.role_id,)).fetchone()
        if not role:
            raise HTTPException(400, "Unknown role_id")
        existing = conn.execute("SELECT id FROM users WHERE username=?", (body.username,)).fetchone()
        if existing:
            raise HTTPException(409, "Username already exists")
        user_id = str(uuid.uuid4())
        conn.execute(
            "INSERT INTO users (id, username, email, display_name, password_hash, role_id, tenant_id, is_active, failed_login_count, locked_until, totp_secret_enc, totp_enabled, created_at, last_login_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, 0, NULL, NULL, 0, ?, NULL)",
            (user_id, body.username, body.email, body.display_name, hash_password(body.password), body.role_id, current_user.tenant_id, iso_now()),
        )
        conn.commit()
        audit_auth(conn, current_user.audit_actor(), current_user.role_name, "USER_CREATED", body.username, {"role_id": body.role_id})
        row = conn.execute("SELECT * FROM users WHERE id=?", (user_id,)).fetchone()
        return _public_user_row(conn, row)
    finally:
        conn.close()


@router.patch("/users/{user_id}")
def update_user(user_id: str, body: UpdateUserRequest, current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "user_admin")
    conn = get_conn()
    try:
        row = conn.execute("SELECT * FROM users WHERE id=?", (user_id,)).fetchone()
        if not row:
            raise HTTPException(404, "User not found")
        changes: Dict[str, Any] = {}
        if body.display_name is not None:
            changes["display_name"] = body.display_name
        if body.email is not None:
            changes["email"] = body.email
        if body.role_id is not None:
            role = conn.execute("SELECT role_id FROM rbac_roles WHERE role_id=?", (body.role_id,)).fetchone()
            if not role:
                raise HTTPException(400, "Unknown role_id")
            changes["role_id"] = body.role_id
        if body.is_active is not None:
            if user_id == current_user.id and not body.is_active:
                raise HTTPException(400, "You cannot deactivate your own account")
            changes["is_active"] = 1 if body.is_active else 0
            if not body.is_active:
                conn.execute(
                    "UPDATE sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL",
                    (iso_now(), user_id),
                )
        allowed = {"display_name", "email", "role_id", "is_active"}
        for key, value in changes.items():
            if key in allowed:
                conn.execute(f"UPDATE users SET {key}=? WHERE id=?", (value, user_id))
        conn.commit()
        audit_auth(conn, current_user.audit_actor(), current_user.role_name, "USER_UPDATED", row["username"], {"changes": sorted(changes.keys())})
        updated = conn.execute("SELECT * FROM users WHERE id=?", (user_id,)).fetchone()
        return _public_user_row(conn, updated)
    finally:
        conn.close()


@router.post("/users/{user_id}/revoke-sessions")
def revoke_user_sessions(user_id: str, current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "user_admin")
    conn = get_conn()
    try:
        row = conn.execute("SELECT * FROM users WHERE id=?", (user_id,)).fetchone()
        if not row:
            raise HTTPException(404, "User not found")
        conn.execute(
            "UPDATE sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL",
            (iso_now(), user_id),
        )
        conn.commit()
        audit_auth(conn, current_user.audit_actor(), current_user.role_name, "USER_SESSIONS_REVOKED", row["username"], {})
        return {"status": "SESSIONS_REVOKED", "user_id": user_id}
    finally:
        conn.close()
