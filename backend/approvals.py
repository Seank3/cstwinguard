"""Genuine four-eyes approval workflow for Tier-3 physical commands (V2.0).

Replaces the v1.0 simulation (any ``actor_2`` string plus any 4-character
"PIN") with a server-side approval record:

1. **Initiator** (authenticated, ``tier3_physical_4eyes``) creates an
   approval bound to a payload hash of (asset, command, justification,
   incident, initiator). EN54 life-safety assets can never enter this flow.
2. **Approver** — a *different* authenticated user with tier-3 permission —
   completes a fresh **step-up authentication bound to this approval**:
   WebAuthn assertion with user verification, a TOTP code, or password
   re-entry. Self-approval is rejected by user ID at every step.
3. Approver approves (step-up must be ≤5 minutes old). Execution must occur
   within 5 minutes of approval, by initiator or approver, consuming the
   approval exactly once (conditional UPDATE, race-safe).
4. Every transition is written to the SHA-256 audit vault with the real
   authenticated identities — request-body ``actor_*`` strings from v1.0
   are accepted for compatibility but **ignored**.

Execution remains *simulated* at the actuator layer (no live relay is
energised by this software — the response says so explicitly); what is
genuine here is the authorisation workflow around it.
"""
from __future__ import annotations

import hashlib
import json
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from auth import (
    CurrentUser,
    audit_auth,
    get_current_user,
    require_permission,
    verify_webauthn_authentication,
    webauthn_authentication_options,
)
from database import append_audit, get_conn, iso_now
from security import decrypt_totp_secret, verify_password, verify_totp

router = APIRouter(prefix="/api/commands", tags=["commands"])


def _parse_iso(value: str) -> Optional[datetime]:
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00"))
    except Exception:
        return None


def _minutes_ago(value: Optional[str]) -> Optional[float]:
    if not value:
        return None
    dt = _parse_iso(value)
    if dt is None:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return (datetime.now(timezone.utc) - dt).total_seconds() / 60.0


def _payload_hash(asset_id: str, command: str, justification: str, incident_id: Optional[str], initiator_id: str) -> str:
    raw = f"{asset_id}|{command}|{justification}|{incident_id or ''}|{initiator_id}"
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def _approval_public(conn, row) -> Dict[str, Any]:
    def uname(uid):
        if not uid:
            return None
        r = conn.execute("SELECT username, display_name FROM users WHERE id=?", (uid,)).fetchone()
        return dict(r) if r else {"username": uid, "display_name": uid}

    data = dict(row)
    data["initiator"] = uname(row.get("initiator_id"))
    data["approver"] = uname(row.get("approver_id"))
    return data


def _get_approval(conn, approval_id: str):
    row = conn.execute("SELECT * FROM command_approvals WHERE id=?", (approval_id,)).fetchone()
    if not row:
        raise HTTPException(404, "Approval not found")
    return row


def _check_approver_eligible(conn, approval, user: CurrentUser) -> None:
    require_permission(user, "tier3_physical_4eyes")
    if approval["status"] != "PENDING":
        raise HTTPException(409, f"Approval is {approval['status']}, not PENDING")
    if (approval.get("expires_at") or "") <= iso_now():
        raise HTTPException(410, "Approval request has expired; ask the initiator to create a new one")
    if user.id == approval["initiator_id"]:
        raise HTTPException(403, "Segregation of duties: the initiator cannot approve their own command (four-eyes)")


class CreateApprovalRequest(BaseModel):
    asset_id: str
    command: str = Field(..., min_length=2, max_length=200)
    justification: str = Field(..., min_length=4, max_length=2000)
    incident_id: Optional[str] = None


class StepupTotpRequest(BaseModel):
    code: str


class StepupPasswordRequest(BaseModel):
    password: str


class WebauthnStepupRequest(BaseModel):
    credential: Dict[str, Any]


@router.post("/approvals")
def create_approval(body: CreateApprovalRequest, current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "tier3_physical_4eyes")
    conn = get_conn()
    try:
        asset = conn.execute("SELECT * FROM assets WHERE id=?", (body.asset_id,)).fetchone()
        if not asset:
            raise HTTPException(404, "Asset not found")
        if asset.get("is_life_safety") or asset.get("domain") == "fire" or "fire" in body.command.lower():
            raise HTTPException(
                403,
                "EN54_READ_ONLY_INTERLOCK: life-safety assets can never be commanded through CST; "
                "use the dedicated certified local fire panel keyswitch.",
            )
        approval_id = str(uuid.uuid4())
        payload_hash = _payload_hash(body.asset_id, body.command, body.justification, body.incident_id, current_user.id)
        conn.execute(
            "INSERT INTO command_approvals (id, tenant_id, asset_id, incident_id, command_text, justification, payload_hash, initiator_id, approver_id, status, stepup_user_id, stepup_method, stepup_at, expires_at, decided_at, executed_at, executed_by, audit_seq, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, 'PENDING', NULL, NULL, NULL, ?, NULL, NULL, NULL, NULL, ?)",
            (
                approval_id,
                current_user.tenant_id,
                body.asset_id,
                body.incident_id,
                body.command,
                body.justification,
                payload_hash,
                current_user.id,
                iso_now(15),
                iso_now(),
            ),
        )
        conn.commit()
        audit_auth(
            conn,
            current_user.audit_actor(),
            current_user.role_name,
            "COMMAND_APPROVAL_REQUESTED",
            body.asset_id,
            {"approval_id": approval_id, "command": body.command, "incident_id": body.incident_id},
            tenant_id=current_user.tenant_id,
        )
        row = _get_approval(conn, approval_id)
        return _approval_public(conn, row)
    finally:
        conn.close()


@router.get("/approvals")
def list_approvals(current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "tier3_physical_4eyes")
    conn = get_conn()
    try:
        rows = conn.execute(
            "SELECT * FROM command_approvals ORDER BY created_at DESC LIMIT 100"
        ).fetchall()
        visible = []
        for r in rows:
            if (
                r["initiator_id"] == current_user.id
                or r.get("approver_id") == current_user.id
                or r["status"] in ("PENDING", "APPROVED")
            ):
                visible.append(_approval_public(conn, r))
        return visible
    finally:
        conn.close()


def _record_stepup(conn, approval, user: CurrentUser, method: str) -> Dict[str, Any]:
    conn.execute(
        "UPDATE command_approvals SET stepup_user_id=?, stepup_method=?, stepup_at=? WHERE id=?",
        (user.id, method, iso_now(), approval["id"]),
    )
    conn.commit()
    audit_auth(
        conn,
        user.audit_actor(),
        user.role_name,
        "COMMAND_STEPUP_VERIFIED",
        approval["asset_id"],
        {"approval_id": approval["id"], "method": method, "initiator_id": approval["initiator_id"]},
        tenant_id=user.tenant_id,
    )
    return _approval_public(conn, _get_approval(conn, approval["id"]))


@router.post("/approvals/{approval_id}/stepup/totp")
def stepup_totp(approval_id: str, body: StepupTotpRequest, current_user: CurrentUser = Depends(get_current_user)):
    conn = get_conn()
    try:
        approval = _get_approval(conn, approval_id)
        _check_approver_eligible(conn, approval, current_user)
        row = conn.execute("SELECT * FROM users WHERE id=?", (current_user.id,)).fetchone()
        if not row or not row.get("totp_enabled") or not row.get("totp_secret_enc"):
            raise HTTPException(400, "TOTP is not enrolled for this user; use WebAuthn or password step-up, or enrol TOTP in IAM settings")
        if not verify_totp(decrypt_totp_secret(row["totp_secret_enc"]), body.code):
            raise HTTPException(401, "Invalid authenticator code")
        return _record_stepup(conn, approval, current_user, "totp")
    finally:
        conn.close()


@router.post("/approvals/{approval_id}/stepup/password")
def stepup_password(approval_id: str, body: StepupPasswordRequest, current_user: CurrentUser = Depends(get_current_user)):
    conn = get_conn()
    try:
        approval = _get_approval(conn, approval_id)
        _check_approver_eligible(conn, approval, current_user)
        row = conn.execute("SELECT * FROM users WHERE id=?", (current_user.id,)).fetchone()
        if not row or not verify_password(body.password, row["password_hash"]):
            raise HTTPException(401, "Password re-entry failed")
        return _record_stepup(conn, approval, current_user, "password")
    finally:
        conn.close()


@router.post("/approvals/{approval_id}/stepup/webauthn/options")
def stepup_webauthn_options(approval_id: str, current_user: CurrentUser = Depends(get_current_user)):
    conn = get_conn()
    try:
        approval = _get_approval(conn, approval_id)
        _check_approver_eligible(conn, approval, current_user)
        return webauthn_authentication_options(conn, current_user.id, f"stepup:{approval_id}", require_uv=True)
    finally:
        conn.close()


@router.post("/approvals/{approval_id}/stepup/webauthn/verify")
def stepup_webauthn_verify(approval_id: str, body: WebauthnStepupRequest, current_user: CurrentUser = Depends(get_current_user)):
    conn = get_conn()
    try:
        approval = _get_approval(conn, approval_id)
        _check_approver_eligible(conn, approval, current_user)
        verify_webauthn_authentication(
            conn,
            f"stepup:{approval_id}",
            body.credential,
            require_uv=True,
            expected_user_id=current_user.id,
        )
        return _record_stepup(conn, approval, current_user, "webauthn")
    finally:
        conn.close()


@router.post("/approvals/{approval_id}/approve")
def approve(approval_id: str, current_user: CurrentUser = Depends(get_current_user)):
    conn = get_conn()
    try:
        approval = _get_approval(conn, approval_id)
        _check_approver_eligible(conn, approval, current_user)
        if approval.get("stepup_user_id") != current_user.id:
            raise HTTPException(403, "Step-up authentication by this approver is required before approval")
        if approval.get("approver_id") and approval["approver_id"] != current_user.id:
            raise HTTPException(409, "Another approver has already claimed this approval")
        age = _minutes_ago(approval.get("stepup_at"))
        if age is None or age > 5:
            raise HTTPException(403, "Step-up authentication has expired (5 minute limit); re-verify")
        cur = conn.execute(
            "UPDATE command_approvals SET status='APPROVED', approver_id=?, decided_at=? WHERE id=? AND status='PENDING'",
            (current_user.id, iso_now(), approval_id),
        )
        if cur.rowcount != 1:
            raise HTTPException(409, "Approval was already decided")
        conn.commit()
        audit_auth(
            conn,
            current_user.audit_actor(),
            current_user.role_name,
            "COMMAND_APPROVED",
            approval["asset_id"],
            {
                "approval_id": approval_id,
                "initiator_id": approval["initiator_id"],
                "stepup_method": approval.get("stepup_method"),
            },
            tenant_id=current_user.tenant_id,
        )
        return _approval_public(conn, _get_approval(conn, approval_id))
    finally:
        conn.close()


# --------------------------------------------------------------------------- #
# Execution (called by POST /api/commands/execute in main.py)
# --------------------------------------------------------------------------- #
class ExecuteCommandRequest(BaseModel):
    asset_id: str
    command: str = Field(..., min_length=2, max_length=200)
    justification: str = Field(..., min_length=4, max_length=2000)
    incident_id: Optional[str] = None
    approval_id: Optional[str] = None
    # --- v1.0 compatibility fields: accepted but IGNORED in V2 ---
    # Identity is derived from the authenticated session, never the body.
    actor_1: Optional[str] = None
    actor_1_role: Optional[str] = None
    actor_2: Optional[str] = None
    fido2_pin: Optional[str] = None


async def execute_command(current_user: CurrentUser, body: ExecuteCommandRequest, hub) -> tuple[int, Dict[str, Any]]:
    """Execute a Tier-3 command under an approved four-eyes record.

    Returns (status_code, payload). EN54 attempts return 403 payloads in the
    v1.0 shape ({error, message, audit}) and are always audit-logged.
    """
    require_permission(current_user, "tier1_sop")
    conn = get_conn()
    try:
        asset_row = conn.execute("SELECT * FROM assets WHERE id=?", (body.asset_id,)).fetchone()
        if not asset_row:
            raise HTTPException(404, "Asset not found")
        asset = dict(asset_row)

        # HARDWIRED LIFE-SAFETY INTERLOCK (EN54 / Fire Panels — NEVER writable!)
        if asset.get("is_life_safety") or "fire" in body.command.lower() or asset.get("domain") == "fire":
            audit_entry = append_audit(
                conn, current_user.audit_actor(), current_user.role_name, "EN54_WRITE_BLOCKED", body.asset_id,
                {"attempted_command": body.command, "reason": "HARDWIRED_EN54_READ_ONLY_INTERLOCK", "justification": body.justification},
                tier=3, tenant_id=current_user.tenant_id,
            )
            conn.commit()
            conn.close()
            await hub.broadcast({"type": "security_alert", "code": "EN54_WRITE_BLOCKED", "asset_id": body.asset_id, "audit": audit_entry, "source": "SIMULATED"})
            return 403, {
                "error": "EN54_READ_ONLY_INTERLOCK",
                "message": (
                    f"HARD-BLOCKED: '{asset['name']}' is a certified life-safety / EN54 panel. "
                    "Software write, mute, or suppression commands are physically disabled in CST code and wiring. "
                    "Use the dedicated certified local fire panel keyswitch. This attempt was logged as a P1 audit alert."
                ),
                "audit": audit_entry,
            }

        if not body.approval_id:
            raise HTTPException(
                400,
                "Four-eyes approval required: create an approval (POST /api/commands/approvals) and have a second "
                "authorised user approve it with step-up authentication before executing a Tier-3 command.",
            )
        approval = conn.execute("SELECT * FROM command_approvals WHERE id=?", (body.approval_id,)).fetchone()
        if not approval:
            raise HTTPException(404, "Approval not found")
        if approval["status"] != "APPROVED":
            raise HTTPException(409, f"Approval is {approval['status']}; execution requires an APPROVED four-eyes record")
        decided_age = _minutes_ago(approval.get("decided_at"))
        if decided_age is None or decided_age > 5:
            raise HTTPException(403, "Approval has expired (5 minute execution window); request a new approval")
        expected_hash = _payload_hash(body.asset_id, body.command, body.justification, body.incident_id, approval["initiator_id"])
        if approval["payload_hash"] != expected_hash:
            raise HTTPException(400, "Command payload does not match the approved request (asset/command/justification changed)")
        if current_user.id not in (approval["initiator_id"], approval.get("approver_id")):
            raise HTTPException(403, "Only the initiator or the approver may execute this approved command")
        require_permission(current_user, "tier3_physical_4eyes")
        if approval["initiator_id"] == approval.get("approver_id"):
            raise HTTPException(403, "Segregation-of-duties violation in approval record")

        cur = conn.execute(
            "UPDATE command_approvals SET status='EXECUTED', executed_at=?, executed_by=? WHERE id=? AND status='APPROVED'",
            (iso_now(), current_user.id, body.approval_id),
        )
        if cur.rowcount != 1:
            raise HTTPException(409, "Approval was already consumed")
        new_lock = "LOCKDOWN_FAILSAFE" if "lock" in body.command.lower() else "OVERRIDE_ACTIVE"
        if "unlock" in body.command.lower() or "restore" in body.command.lower():
            new_lock = "SECURED"
        conn.execute("UPDATE assets SET locked_state=?, last_seen=? WHERE id=?", (new_lock, iso_now(), body.asset_id))
        if body.incident_id:
            inc_row = conn.execute("SELECT timeline_json FROM incidents WHERE id=?", (body.incident_id,)).fetchone()
            if inc_row:
                tl = json.loads(inc_row["timeline_json"])
                tl.append({
                    "ts": iso_now(),
                    "actor": f"{current_user.display_name} (executor) + approver {approval.get('approver_id')} (4-Eyes)",
                    "note": f"Executed Tier 3 command '{body.command}' on {body.asset_id} → {new_lock} (Fail-safe emergency egress preserved). Reason: {body.justification}",
                })
                conn.execute("UPDATE incidents SET timeline_json=? WHERE id=?", (__import__("json").dumps(tl), body.incident_id))
        audit_entry = append_audit(
            conn, current_user.audit_actor(), current_user.role_name, "TIER3_COMMAND_EXECUTED", body.asset_id,
            {
                "command": body.command,
                "resulting_state": new_lock,
                "fail_safe_egress": "PRESERVED",
                "stepup_verified": True,
                "stepup_method": approval.get("stepup_method"),
                "approval_id": body.approval_id,
                "initiator_id": approval["initiator_id"],
                "approver_id": approval.get("approver_id"),
                "executor_id": current_user.id,
                "justification": body.justification,
                "simulated_notice": "Demo execution only — no live physical relay energized.",
            },
            tier=3, approver_id=approval.get("approver_id") or "", tenant_id=current_user.tenant_id,
        )
        conn.execute(
            "UPDATE command_approvals SET audit_seq=? WHERE id=?", (audit_entry["seq_id"], body.approval_id)
        )
        conn.commit()
        conn.close()
        await hub.broadcast({"type": "command_executed", "asset_id": body.asset_id, "locked_state": new_lock, "audit": audit_entry, "source": "SIMULATED"})
        return 200, {
            "status": "EXECUTED_SIMULATED",
            "asset_id": body.asset_id,
            "locked_state": new_lock,
            "approval_id": body.approval_id,
            "fail_safe_note": "Simulated Tier 3 execution logged. Emergency power-loss egress unlock remains mechanically preserved.",
            "audit": audit_entry,
        }
    finally:
        try:
            conn.close()
        except Exception:
            pass
