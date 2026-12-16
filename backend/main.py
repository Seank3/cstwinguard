import asyncio
import csv
import hashlib
import hmac
import io
import json
import logging
import secrets
import os
import random
import time
from contextlib import asynccontextmanager
from typing import Any, Dict, List, Optional, Set
from xml.sax.saxutils import escape as xml_escape

from fastapi import Depends, FastAPI, HTTPException, Query, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from copilot import run_sovereign_copilot
from config import get_settings, validate_runtime_dev, validate_runtime_production
from database import TENANT_ID, append_audit, dialect, get_conn, init_db, iso_now, verify_audit_chain
from auth import CurrentUser, get_current_user, require_permission, resolve_ws_user
from auth import router as auth_router
from approvals import ExecuteCommandRequest, execute_command
from approvals import router as approvals_router
from realtime import hub

log = logging.getLogger("cst.main")
_DEV_AUDIT_KEY = secrets.token_hex(32)  # ephemeral dev-only checkpoint key (see config warnings)

START_TIME = time.time()


async def telemetry_simulator_loop() -> None:
    """Broadcasts lightweight simulated sensor telemetry & Kafka/WS stats every 2.5s."""
    while True:
        await asyncio.sleep(2.5)
        if not hub.clients:
            continue
        try:
            conn = get_conn()
            ch = conn.execute("SELECT metric_value FROM assets WHERE id='AST-CHILLER-02'").fetchone()
            dh = conn.execute("SELECT metric_value FROM assets WHERE id='AST-DH-TEMP1'").fetchone()
            pwr = conn.execute("SELECT metric_value FROM assets WHERE id='AST-MTR-01'").fetchone()
            wan_sites = conn.execute("SELECT id, wal_buffered_events FROM sites WHERE wan_offline=1").fetchall()
            for ws_row in wan_sites:
                new_buf = ws_row["wal_buffered_events"] + random.randint(14, 38)
                pct = min(99.0, round(new_buf / 180.0, 1))
                conn.execute(
                    "UPDATE sites SET wal_buffered_events=?, wal_capacity_pct=? WHERE id=?",
                    (new_buf, pct, ws_row["id"]),
                )
            if wan_sites:
                conn.commit()
            conn.close()

            ch_val = round((ch["metric_value"] if ch else 7.8) + random.uniform(-0.18, 0.22), 2)
            dh_val = round((dh["metric_value"] if dh else 25.8) + random.uniform(-0.08, 0.12), 2)
            pwr_val = round((pwr["metric_value"] if pwr else 1284.0) + random.uniform(-16.0, 19.0), 1)
            msg = {
                "type": "telemetry_tick",
                "source": "SIMULATED",
                "ts": iso_now(),
                "ingest_mps": random.randint(2780, 3290),
                "hot_path_p95_ms": random.randint(148, 224),
                "kafka_lag": random.randint(4, 29),
                "metrics": {
                    "AST-CHILLER-02": ch_val,
                    "AST-DH-TEMP1": dh_val,
                    "AST-MTR-01": pwr_val,
                },
                "offline_sites": [
                    {"id": r["id"], "wal_buffered": r["wal_buffered_events"]} for r in wan_sites
                ],
            }
            await hub.broadcast(msg)
        except Exception:
            pass


@asynccontextmanager
async def lifespan(app: FastAPI):
    _settings = get_settings()
    validate_runtime_production(_settings)  # fail fast in production on unsafe config
    for _warning in validate_runtime_dev(_settings):
        log.warning("config: %s", _warning)
    init_db()
    task = asyncio.create_task(telemetry_simulator_loop())
    try:
        yield
    finally:
        task.cancel()


app = FastAPI(
    title="CST – Connected Systems Technology API",
    description=(
        "Interactive Prototype REST & WebSocket API (OpenAPI 3.1). "
        "All operational telemetry is simulated for demonstration. "
        "CST is an independent clean-room concept and is not currently integrated with Advancis WinGuard."
    ),
    version="2.0.0-enterprise",
    docs_url="/api/docs",
    redoc_url="/api/redoc",
    openapi_url="/api/openapi.json",
    lifespan=lifespan,
)

class SecurityHeadersMiddleware:
    """Adds baseline security headers to every HTTP response (V2 hardening).

    Previously these existed only at the Nginx/Netlify edge; the app now
    sets them itself so direct-to-backend deployments are not bare.
    """

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope.get("type") != "http":
            await self.app(scope, receive, send)
            return
        settings = get_settings()
        connect_src = os.environ.get("CST_CSP_CONNECT_SRC", "'self' ws: wss:")
        forwarded_proto = ""
        for key, value in scope.get("headers", []):
            if key == b"x-forwarded-proto":
                forwarded_proto = value.decode("latin-1")
        headers = {
            "Content-Security-Policy": (
                f"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
                f"img-src 'self' data: blob:; font-src 'self' data:; connect-src {connect_src}; "
                "frame-ancestors 'self'; base-uri 'self'; object-src 'none'"
            ),
            "X-Content-Type-Options": "nosniff",
            "X-Frame-Options": "SAMEORIGIN",
            "Referrer-Policy": "strict-origin-when-cross-origin",
            "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
        }
        if settings.is_production or forwarded_proto == "https" or scope.get("scheme") == "https":
            headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"

        async def send_wrapper(message):
            if message.get("type") == "http.response.start":
                existing = {
                    k.decode("latin-1").lower() for k, _ in message.get("headers", [])
                }
                extra = [
                    (k.lower().encode("latin-1"), v.encode("latin-1"))
                    for k, v in headers.items()
                    if k.lower() not in existing
                ]
                message = dict(message)
                message["headers"] = list(message.get("headers", [])) + extra
            await send(message)

        await self.app(scope, receive, send_wrapper)


class RateLimitMiddleware:
    """In-app sliding-window rate limiting per client IP (defence in depth
    behind the Nginx zones). Login-specific throttling by username/account
    lockout lives in auth.py; this bounds overall API abuse."""

    LIMITS = (("/api/copilot", 60), ("/api/auth/login", 60), ("/api/", 300))

    def __init__(self, app):
        self.app = app
        self.buckets = {}

    async def __call__(self, scope, receive, send):
        if scope.get("type") != "http" or scope.get("method") == "OPTIONS":
            await self.app(scope, receive, send)
            return
        path = scope.get("path", "")
        limit = None
        for prefix, value in self.LIMITS:
            if path.startswith(prefix):
                limit = value
                break
        if limit is None:
            await self.app(scope, receive, send)
            return
        ip = "unknown"
        for key, value in scope.get("headers", []):
            if key == b"x-forwarded-for":
                ip = value.decode("latin-1").split(",")[0].strip()
                break
        if ip == "unknown" and scope.get("client"):
            ip = scope["client"][0]
        bucket_key = (ip, path.split("/")[2] if path.startswith("/api/") and len(path.split("/")) > 2 else "api")
        now = time.time()
        stamps = [t for t in self.buckets.get(bucket_key, []) if now - t < 60]
        if len(stamps) >= limit:
            body = json.dumps({"detail": "Rate limit exceeded; slow down and retry shortly"}).encode("utf-8")
            await send({"type": "http.response.start", "status": 429, "headers": [(b"content-type", b"application/json"), (b"content-length", str(len(body)).encode())]})
            await send({"type": "http.response.body", "body": body})
            return
        stamps.append(now)
        self.buckets[bucket_key] = stamps
        await self.app(scope, receive, send)


_settings = get_settings()
# Fail closed: get_settings() supplies localhost dev origins by default and
# validate_runtime_production() refuses '*' in production. Credentials are
# only allowed for an explicit origin list (never combined with '*').
_allow_origins = _settings.allowed_origins
_allow_credentials = "*" not in _allow_origins

app.add_middleware(SecurityHeadersMiddleware)
app.add_middleware(RateLimitMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=_allow_origins,
    allow_credentials=_allow_credentials,
    allow_methods=["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "Authorization"],
)
app.include_router(auth_router)
app.include_router(approvals_router)


@app.get("/healthz", include_in_schema=False)
def healthz():
    return {"status": "ok", "service": "cst-platform", "uptime_s": round(time.time() - START_TIME, 1)}


# -------------------- Pydantic Models --------------------
# V2 note: legacy `actor`/`actor_role` fields below are accepted for
# request-shape compatibility but IGNORED for identity and audit — the
# authenticated session user (Depends(get_current_user)) is authoritative.
class IncidentStateUpdate(BaseModel):
    state: str = Field(..., pattern="^(OPEN|ACKED|INVESTIGATING|RESOLVED)$")
    actor: str = "K. Weber (SOC Op)"
    actor_role: str = "SOC Operator"
    note: Optional[str] = None


class SopStepToggle(BaseModel):
    step_id: str
    done: bool
    actor: str = "K. Weber (SOC Op)"
    actor_role: str = "SOC Operator"


# NOTE (V2): PhysicalCommandRequest removed — Tier-3 execution now uses
# approvals.ExecuteCommandRequest (approval_id-bound; body actor_* ignored).


class CopilotRequest(BaseModel):
    query: str = Field(..., min_length=1, max_length=600)
    site_id: str = "ALL"
    actor: str = "K. Weber (SOC Op)"


class CmmsSyncRequest(BaseModel):
    target_system: str = Field(..., pattern="^(SAP_PM|SERVICENOW)$")
    actor: str = "M. Lindner (Facilities Lead)"


class WorkflowDryRunRequest(BaseModel):
    actor: str = "Security Architect"
    simulate_4eyes_approved: bool = True


class RbacToggleRequest(BaseModel):
    field: str = Field(..., pattern="^(tier0_read|tier1_sop|tier2_soft_action|tier3_physical_4eyes|en54_write)$")
    value: int = Field(..., ge=0, le=1)
    actor: str = "CISO Admin"


class BrickTagUpdate(BaseModel):
    brick_class: str = Field(..., min_length=3, max_length=80)
    actor: str = "OT Engineer"


class ConnectorToggleRequest(BaseModel):
    installed: bool
    actor: str = "IT Admin"


class WanToggleRequest(BaseModel):
    offline: bool
    actor: str = "Platform SRE"


# -------------------- Helpers --------------------
def _parse_incident(r: Any) -> Dict[str, Any]:
    d = dict(r)
    d["raw_events"] = json.loads(d.pop("raw_events_json"))
    d["sop_steps"] = json.loads(d.pop("sop_steps_json"))
    d["evidence"] = json.loads(d.pop("evidence_json"))
    d["timeline"] = json.loads(d.pop("timeline_json"))
    d["kritis_applicable"] = bool(d["kritis_applicable"])
    return d


def _parse_asset(r: Any) -> Dict[str, Any]:
    d = dict(r)
    d["depends_on"] = json.loads(d.pop("depends_on_json"))
    d["ndaa_compliant"] = bool(d["ndaa_compliant"])
    d["is_life_safety"] = bool(d["is_life_safety"])
    return d


def _compute_blast_radius(assets: List[Dict[str, Any]], root_id: str) -> Dict[str, Any]:
    """Computes upstream & multi-hop downstream dependent assets."""
    by_id = {a["id"]: a for a in assets}
    if root_id not in by_id:
        return {"root": root_id, "downstream": [], "upstream": [], "edges": []}

    downstream_set: Set[str] = set()
    edges = []
    frontier = [root_id]
    while frontier:
        curr = frontier.pop(0)
        for a in assets:
            if curr in a["depends_on"] and a["id"] not in downstream_set and a["id"] != root_id:
                downstream_set.add(a["id"])
                edges.append({"from": curr, "to": a["id"]})
                frontier.append(a["id"])

    upstream = by_id[root_id]["depends_on"]
    for u in upstream:
        edges.append({"from": u, "to": root_id})

    return {
        "root": root_id,
        "downstream": list(downstream_set),
        "upstream": upstream,
        "edges": edges,
    }


# -------------------- Core Overview & Analytics --------------------
@app.get("/api/overview")
def get_overview(site_id: str = Query("ALL"), current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "tier0_read")
    conn = get_conn()
    sites = [dict(r) for r in conn.execute("SELECT * FROM sites ORDER BY risk_score DESC").fetchall()]
    for s in sites:
        s["wan_offline"] = bool(s["wan_offline"])

    incidents = [_parse_incident(r) for r in conn.execute("SELECT * FROM incidents ORDER BY risk_score DESC, created_at DESC").fetchall()]
    preds = conn.execute("SELECT * FROM predictive_alerts").fetchall()
    audit_check = verify_audit_chain(conn)
    conn.close()

    sc_sites = sites if site_id == "ALL" else [s for s in sites if s["id"] == site_id]
    sc_incs = incidents if site_id == "ALL" else [i for i in incidents if i["site_id"] == site_id]
    active_incs = [i for i in sc_incs if i["state"] != "RESOLVED"]
    p1_count = sum(1 for i in active_incs if i["severity"] == "P1")
    total_dp = sum(s["datapoints"] for s in sc_sites)
    total_cams = sum(s["cameras"] for s in sc_sites)
    avg_uptime = round(sum(s["health_pct"] for s in sc_sites) / max(1, len(sc_sites)), 2)
    avg_energy = round(sum(s["energy_delta_pct"] for s in sc_sites) / max(1, len(sc_sites)), 1)
    composite_risk = round(
        sum(s["risk_score"] * s["datapoints"] for s in sc_sites) / max(1, total_dp)
    ) if total_dp else 0

    raw_total = sum(i["fused_event_count"] for i in sc_incs)
    noise_red = round((1 - len(sc_incs) / max(1, raw_total)) * 100, 1) if raw_total else 84.0

    # Deterministic 14-day noise-reduction chart series
    rng = random.Random(20261206)
    noise_series = []
    for d in range(14, 0, -1):
        raw_ev = rng.randint(1120, 1890)
        corr = int(raw_ev * rng.uniform(0.14, 0.22))
        noise_series.append({
            "day": f"D-{d}" if d > 1 else "Today",
            "raw": raw_ev,
            "correlated": corr,
            "suppressed": raw_ev - corr,
        })

    # 24h AI Anomaly & +4h Forecast series
    anomaly_series = []
    base_curve = [18, 16, 15, 19, 22, 24, 29, 34, 31, 28, 36, 42, 48, 52, 61, 74, 86, 82, 79, 88]
    for idx, val in enumerate(base_curve):
        lbl = f"{(idx*2)%24:02d}:00" if idx < 16 else f"+{idx-15}h"
        anomaly_series.append({
            "slot": lbl,
            "score": val if idx < 16 else None,
            "forecast": val if idx >= 15 else None,
            "threshold": 70,
        })

    return {
        "ts": iso_now(),
        "demo_notice": "Simulated telemetry & operational scenario data for prototype demonstration.",
        "kpis": {
            "composite_risk": composite_risk,
            "active_incidents": len(active_incs),
            "p1_critical": p1_count,
            "fleet_uptime_pct": avg_uptime,
            "total_datapoints": total_dp,
            "total_cameras": total_cams,
            "energy_delta_pct": avg_energy,
            "ytd_energy_savings_eur": 248400 if site_id == "ALL" else 48200,
            "noise_reduction_pct": noise_red,
            "raw_events_fused": raw_total,
            "predictive_at_risk": len(preds),
            "audit_intact": audit_check["intact"],
            "audit_records": audit_check["total_records"],
        },
        "sites": sites,
        "recent_incidents": sc_incs[:6],
        "noise_series": noise_series,
        "anomaly_series": anomaly_series,
    }


# -------------------- Incidents & Live Ops --------------------
@app.get("/api/incidents")
def list_incidents(site_id: str = Query("ALL"), current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "tier0_read")
    conn = get_conn()
    if site_id == "ALL":
        rows = conn.execute("SELECT * FROM incidents ORDER BY CASE state WHEN 'OPEN' THEN 1 WHEN 'INVESTIGATING' THEN 2 WHEN 'ACKED' THEN 3 ELSE 4 END, risk_score DESC").fetchall()
    else:
        rows = conn.execute("SELECT * FROM incidents WHERE site_id=? ORDER BY risk_score DESC", (site_id,)).fetchall()
    conn.close()
    return [_parse_incident(r) for r in rows]


@app.patch("/api/incidents/{inc_id}/state")
async def update_incident_state(inc_id: str, body: IncidentStateUpdate, current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "tier1_sop")
    conn = get_conn()
    row = conn.execute("SELECT * FROM incidents WHERE id=?", (inc_id,)).fetchone()
    if not row:
        conn.close()
        raise HTTPException(404, "Incident not found")
    inc = _parse_incident(row)
    old_state = inc["state"]
    timeline = inc["timeline"]
    timeline.append({
        "ts": iso_now(),
        "actor": current_user.display_name,
        "note": body.note or f"Transitioned status {old_state} → {body.state}.",
    })
    conn.execute(
        "UPDATE incidents SET state=?, assignee=?, timeline_json=? WHERE id=?",
        (body.state, current_user.display_name if body.state != "OPEN" else inc["assignee"], json.dumps(timeline), inc_id),
    )
    audit_entry = append_audit(
        conn, current_user.audit_actor(), current_user.role_name, f"INCIDENT_{body.state}", inc_id,
        {"from": old_state, "to": body.state, "note": body.note or ""}, tier=1,
    )
    conn.commit()
    updated = _parse_incident(conn.execute("SELECT * FROM incidents WHERE id=?", (inc_id,)).fetchone())
    conn.close()
    await hub.broadcast({"type": "incident_updated", "incident": updated, "audit": audit_entry})
    return {"incident": updated, "audit": audit_entry}


@app.patch("/api/incidents/{inc_id}/sop")
async def toggle_sop_step(inc_id: str, body: SopStepToggle, current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "tier1_sop")
    conn = get_conn()
    row = conn.execute("SELECT * FROM incidents WHERE id=?", (inc_id,)).fetchone()
    if not row:
        conn.close()
        raise HTTPException(404, "Incident not found")
    inc = _parse_incident(row)
    found = False
    for st in inc["sop_steps"]:
        if st["id"] == body.step_id:
            st["done"] = body.done
            found = True
    if not found:
        conn.close()
        raise HTTPException(404, "SOP step not found")
    inc["timeline"].append({
        "ts": iso_now(),
        "actor": current_user.display_name,
        "note": f"SOP step {body.step_id} marked {'DONE' if body.done else 'PENDING'}.",
    })
    conn.execute(
        "UPDATE incidents SET sop_steps_json=?, timeline_json=? WHERE id=?",
        (json.dumps(inc["sop_steps"]), json.dumps(inc["timeline"]), inc_id),
    )
    audit_entry = append_audit(
        conn, current_user.audit_actor(), current_user.role_name, "SOP_STEP_UPDATED", inc_id,
        {"step_id": body.step_id, "done": body.done}, tier=1,
    )
    conn.commit()
    updated = _parse_incident(conn.execute("SELECT * FROM incidents WHERE id=?", (inc_id,)).fetchone())
    conn.close()
    await hub.broadcast({"type": "incident_updated", "incident": updated})
    return {"incident": updated, "audit": audit_entry}


@app.post("/api/simulate/alarm-storm")
async def simulate_alarm_storm(site_id: str = Query("SITE-FRA01"), current_user: CurrentUser = Depends(get_current_user)):
    """Injects a burst of 12 simulated raw cross-domain events and fuses them into 1 correlated P1 incident.

    DEMO ONLY: disabled unless CST_DEMO_MODE=true, admin role required.
    """
    if not get_settings().demo_mode:
        raise HTTPException(404, "Not found")
    require_permission(current_user, "user_admin")
    conn = get_conn()
    sc = conn.execute("SELECT * FROM sites WHERE id=?", (site_id,)).fetchone()
    if not sc:
        site_id = "SITE-FRA01"
    suffix = random.randint(1000, 9999)
    inc_id = f"INC-2026-{suffix}"
    scenarios = [
        ("Coordinated Tailgating + Roof Hatch Tamper & RF Drone Probe", "security", "Floor L2 · Roof West → North Stair", "AST-DRONE-RF", "SOP-SEC-301", 94, 16),
        ("UPS Transfer Transient + 11 Downstream PoE Switch Link Flaps", "power", "Zone C · Electrical Vault → IDF B", "AST-UPS-01", "SOP-PWR-109", 87, 12),
        ("Dual Perimeter Motion Burst + Unrecognized LPR Plate at Freight Gate", "security", "Zone B · Perimeter Gate 3", "AST-PIDS-B3", "SOP-SEC-104", 89, 15),
    ]
    title, domain, zone, asset_id, sop_id, risk, fused_n = random.choice(scenarios)
    red_pct = round((1 - 1 / fused_n) * 100, 1)
    now_s = iso_now()
    raw_events = [
        {"ts": iso_now(-1), "source": f"{asset_id}", "type": f"{domain}.burst.primary", "detail": f"Burst packet #{k+1}/{fused_n} normalized via Kafka (<165ms)"}
        for k in range(5)
    ]
    sop_steps = [
        {"id": "st1", "text": "Inspect auto-launched WebRTC camera tile & confirm live status", "mandatory": True, "done": False},
        {"id": "st2", "text": "Validate GNN root-cause subgraph before dispatching personnel", "mandatory": True, "done": False},
        {"id": "st3", "text": "Evaluate Tier 3 4-Eyes containment action if threat confirmed", "mandatory": False, "done": False},
    ]
    timeline = [
        {"ts": now_s, "actor": "CST-GNN-Correlator", "note": f"SIMULATED STORM: Fused {fused_n} raw alarms into 1 parent incident ({red_pct}% reduction) in 162 ms."},
    ]
    conn.execute(
        """INSERT INTO incidents VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
        (
            inc_id, site_id, title, domain, "P1", risk, "OPEN", fused_n, red_pct,
            zone, asset_id, sop_id, 0.92,
            f"Simulated alarm storm ingested {fused_n} raw events over Kafka KRaft and collapsed duplicates using temporal GNN clustering ({red_pct}% alert volume reduction, correlation latency 162 ms).",
            "Unassigned · Shift Alpha", now_s, iso_now(5), iso_now(24 * 60), 1,
            json.dumps(raw_events), json.dumps(sop_steps), json.dumps([]), json.dumps(timeline),
        ),
    )
    conn.execute("UPDATE sites SET risk_score=MIN(98, risk_score+8) WHERE id=?", (site_id,))
    audit_entry = append_audit(
        conn, "simulator:storm", "SYSTEM", "ALARM_STORM_CORRELATED", inc_id,
        {"raw_events_ingested": fused_n, "correlated_incidents": 1, "latency_ms": 162, "noise_reduction_pct": red_pct},
        tier=0,
    )
    conn.commit()
    created = _parse_incident(conn.execute("SELECT * FROM incidents WHERE id=?", (inc_id,)).fetchone())
    conn.close()
    await hub.broadcast({"type": "alarm_storm", "incident": created, "raw_count": fused_n, "latency_ms": 162})
    return {"incident": created, "raw_events_ingested": fused_n, "latency_ms": 162, "audit": audit_entry}


# -------------------- Tier 3 Physical Commands (4-Eyes + EN54 Interlock) --------------------
@app.post("/api/commands/execute")
async def execute_physical_command(body: ExecuteCommandRequest, current_user: CurrentUser = Depends(get_current_user)):
    """Execute under an APPROVED four-eyes record (see approvals.py).

    EN54/life-safety attempts are hard-blocked and audit-logged (403).
    Legacy body fields actor_1/actor_2/fido2_pin are ignored.
    """
    status, payload = await execute_command(current_user, body, hub)
    if status == 403 and payload.get("error") == "EN54_READ_ONLY_INTERLOCK":
        return JSONResponse(status_code=403, content=payload)
    return payload


# -------------------- Assets, Digital Twin & Blast Radius --------------------
@app.get("/api/assets")
def list_assets(site_id: str = Query("ALL"), domain: str = Query("ALL"), current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "tier0_read")
    conn = get_conn()
    q = "SELECT * FROM assets WHERE 1=1"
    params: List[Any] = []
    if site_id != "ALL":
        q += " AND site_id=?"
        params.append(site_id)
    if domain != "ALL":
        q += " AND domain=?"
        params.append(domain)
    q += " ORDER BY CASE status WHEN 'CRITICAL' THEN 1 WHEN 'WARNING' THEN 2 ELSE 3 END, id ASC"
    rows = conn.execute(q, params).fetchall()
    conn.close()
    return [_parse_asset(r) for r in rows]


@app.get("/api/assets/{asset_id}/blast-radius")
def get_blast_radius(asset_id: str, current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "tier0_read")
    conn = get_conn()
    assets = [_parse_asset(r) for r in conn.execute("SELECT * FROM assets").fetchall()]
    conn.close()
    return _compute_blast_radius(assets, asset_id)


@app.patch("/api/assets/{asset_id}/brick")
def update_brick_class(asset_id: str, body: BrickTagUpdate, current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "tier1_sop")
    conn = get_conn()
    row = conn.execute("SELECT id, brick_class FROM assets WHERE id=?", (asset_id,)).fetchone()
    if not row:
        conn.close()
        raise HTTPException(404, "Asset not found")
    old_bc = row["brick_class"]
    conn.execute("UPDATE assets SET brick_class=?, brick_confidence=1.0 WHERE id=?", (body.brick_class, asset_id))
    audit_entry = append_audit(
        conn, current_user.audit_actor(), current_user.role_name, "BRICK_TAG_VERIFIED", asset_id,
        {"old": old_bc, "new": body.brick_class, "confidence": 1.0}, tier=1,
    )
    conn.commit()
    updated = _parse_asset(conn.execute("SELECT * FROM assets WHERE id=?", (asset_id,)).fetchone())
    conn.close()
    return {"asset": updated, "audit": audit_entry}


# -------------------- AI Copilot --------------------
@app.post("/api/copilot/query")
def query_copilot(body: CopilotRequest, current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "tier0_read")
    conn = get_conn()
    res = run_sovereign_copilot(conn, body.query, body.site_id)
    res["source"] = "SIMULATED"  # V2: labelled rule-based demo copilot, never a live AI claim
    action = "COPILOT_INJECTION_BLOCKED" if res["status"] == "BLOCKED_INJECTION" else "COPILOT_QUERY_RO"
    audit_entry = append_audit(
        conn, current_user.audit_actor(), current_user.role_name, action, f"scope:{body.site_id}",
        {"query_excerpt": body.query[:120], "status": res["status"], "citations": len(res["citations"])},
        tier=0,
    )
    conn.commit()
    conn.close()
    res["audit_seq"] = audit_entry["seq_id"]
    return res


# -------------------- Predictive Maintenance --------------------
@app.get("/api/predictive")
def list_predictive(current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "tier0_read")
    conn = get_conn()
    rows = conn.execute("SELECT * FROM predictive_alerts ORDER BY prob_30d DESC").fetchall()
    conn.close()
    out = []
    for r in rows:
        d = dict(r)
        d["shap_drivers"] = json.loads(d.pop("shap_drivers_json"))
        d["weibull_curve"] = json.loads(d.pop("weibull_curve_json"))
        out.append(d)
    return out


@app.post("/api/predictive/{pred_id}/cmms")
def sync_cmms_ticket(pred_id: str, body: CmmsSyncRequest, current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "tier1_sop")
    conn = get_conn()
    row = conn.execute("SELECT * FROM predictive_alerts WHERE id=?", (pred_id,)).fetchone()
    if not row:
        conn.close()
        raise HTTPException(404, "Predictive alert not found")
    prefix = "SAP-PM" if body.target_system == "SAP_PM" else "SNOW-INC"
    tkt = f"{prefix}-{random.randint(510000, 989999)}"
    st = "SYNCED_SAP" if body.target_system == "SAP_PM" else "SYNCED_SERVICENOW"
    conn.execute("UPDATE predictive_alerts SET cmms_status=?, cmms_ticket_id=? WHERE id=?", (st, tkt, pred_id))
    audit_entry = append_audit(
        conn, current_user.audit_actor(), current_user.role_name, "CMMS_TICKET_CREATED", row["asset_id"],
        {"alert_id": pred_id, "system": body.target_system, "ticket_id": tkt, "simulated": True}, tier=1,
    )
    conn.commit()
    conn.close()
    return {"id": pred_id, "cmms_status": st, "cmms_ticket_id": tkt, "audit": audit_entry}


# -------------------- Workflows (Temporal DAGs) --------------------
@app.get("/api/workflows")
def list_workflows(current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "tier0_read")
    conn = get_conn()
    rows = conn.execute("SELECT * FROM workflows ORDER BY id ASC").fetchall()
    conn.close()
    out = []
    for r in rows:
        d = dict(r)
        d["enabled"] = bool(d["enabled"])
        d["en54_safe_verified"] = bool(d["en54_safe_verified"])
        d["nodes"] = json.loads(d.pop("nodes_json"))
        d["edges"] = json.loads(d.pop("edges_json"))
        out.append(d)
    return out


@app.post("/api/workflows/{wf_id}/dry-run")
def dry_run_workflow(wf_id: str, body: WorkflowDryRunRequest, current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "tier1_sop")
    conn = get_conn()
    row = conn.execute("SELECT * FROM workflows WHERE id=?", (wf_id,)).fetchone()
    if not row:
        conn.close()
        raise HTTPException(404, "Workflow not found")
    nodes = json.loads(row["nodes_json"])
    trace = []
    cum_ms = 0
    for n in nodes:
        dur = random.randint(18, 145) if n["type"] != "approval" else 420
        cum_ms += dur
        status = "SIMULATED_PASS"
        detail = f"Validated {n['title']} ({n['sub']}) · Tier {n['tier']}."
        if n["type"] == "approval":
            if body.simulate_4eyes_approved:
                detail = "Paused for 2× Supervisor FIDO2 signatures → SIMULATED DUAL APPROVAL GRANTED."
            else:
                status = "SAFE_TIMEOUT_HALT"
                detail = "Approval window expired (180s TTL) → Reverted to SAFE STATE; downstream physical lock skipped."
        if n["type"] == "command" and not body.simulate_4eyes_approved and n["tier"] == 3:
            status = "SKIPPED_SAFE"
            detail = "Skipped cleanly because Tier 3 4-Eyes gate did not pass."
        trace.append({
            "node_id": n["id"],
            "title": n["title"],
            "tier": n["tier"],
            "duration_ms": dur,
            "cumulative_ms": cum_ms,
            "status": status,
            "detail": detail,
        })
    conn.execute("UPDATE workflows SET runs_30d=runs_30d+1, last_run_at=? WHERE id=?", (iso_now(), wf_id))
    audit_entry = append_audit(
        conn, current_user.audit_actor(), current_user.role_name, "WORKFLOW_DRY_RUN", wf_id,
        {"nodes_checked": len(nodes), "en54_write_attempt": False, "4eyes_approved": body.simulate_4eyes_approved},
        tier=0,
    )
    conn.commit()
    conn.close()
    return {
        "workflow_id": wf_id,
        "en54_safety_check": "PASS — Zero write edges to life-safety panels detected",
        "trace": trace,
        "audit": audit_entry,
    }


# -------------------- Marketplace Connectors --------------------
@app.get("/api/connectors")
def list_connectors(current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "tier0_read")
    conn = get_conn()
    rows = conn.execute("SELECT * FROM connectors ORDER BY is_conceptual ASC, installed DESC, name ASC").fetchall()
    conn.close()
    out = []
    for r in rows:
        d = dict(r)
        d["installed"] = bool(d["installed"])
        d["is_conceptual"] = bool(d["is_conceptual"])
        d["read_only"] = bool(d["read_only"])
        d["sbom"] = json.loads(d.pop("sbom_json"))
        out.append(d)
    return out


@app.patch("/api/connectors/{conn_id}")
def toggle_connector(conn_id: str, body: ConnectorToggleRequest, current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "tier2_soft_action")
    conn = get_conn()
    row = conn.execute("SELECT * FROM connectors WHERE id=?", (conn_id,)).fetchone()
    if not row:
        conn.close()
        raise HTTPException(404, "Connector not found")
    if row["is_conceptual"]:
        conn.close()
        raise HTTPException(
            400,
            "Conceptual specification only: This Advancis AOP bridge is NOT currently integrated and requires an authorized Advancis AOP Developer Agreement & active customer LCS contract (Clause 4.7).",
        )
    conn.execute("UPDATE connectors SET installed=? WHERE id=?", (1 if body.installed else 0, conn_id))
    audit_entry = append_audit(
        conn, current_user.audit_actor(), current_user.role_name, "CONNECTOR_INSTALLED" if body.installed else "CONNECTOR_REMOVED", conn_id,
        {"version": row["version"], "sbom_verified": True}, tier=1,
    )
    conn.commit()
    conn.close()
    return {"id": conn_id, "installed": body.installed, "audit": audit_entry}


# -------------------- IAM / RBAC --------------------
@app.get("/api/rbac")
def get_rbac(current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "tier0_read")
    conn = get_conn()
    rows = [dict(r) for r in conn.execute("SELECT * FROM rbac_roles").fetchall()]
    conn.close()
    for r in rows:
        for k in ("fido2_required", "tier0_read", "tier1_sop", "tier2_soft_action", "tier3_physical_4eyes", "en54_write"):
            r[k] = bool(r[k])
    return rows


@app.patch("/api/rbac/{role_id}")
def update_rbac(role_id: str, body: RbacToggleRequest, current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "rbac_admin")
    if body.field == "en54_write" and body.value == 1:
        raise HTTPException(
            403,
            "EN54_POLICY_IMMUTABLE: Life-safety fire-panel write permissions cannot be enabled for any software role.",
        )
    conn = get_conn()
    row = conn.execute("SELECT role_name FROM rbac_roles WHERE role_id=?", (role_id,)).fetchone()
    if not row:
        conn.close()
        raise HTTPException(404, "Role not found")
    _rbac_columns = {
        "tier0_read": "tier0_read", "tier1_sop": "tier1_sop",
        "tier2_soft_action": "tier2_soft_action",
        "tier3_physical_4eyes": "tier3_physical_4eyes", "en54_write": "en54_write",
    }
    conn.execute(f"UPDATE rbac_roles SET {_rbac_columns[body.field]}=? WHERE role_id=?", (body.value, role_id))
    audit_entry = append_audit(
        conn, current_user.audit_actor(), current_user.role_name, "RBAC_POLICY_UPDATED", role_id,
        {"field": body.field, "value": bool(body.value)}, tier=2,
    )
    conn.commit()
    conn.close()
    return {"role_id": role_id, "field": body.field, "value": bool(body.value), "audit": audit_entry}


# -------------------- Immutable Audit Vault --------------------
@app.get("/api/audit")
def list_audit(limit: int = Query(50, ge=1, le=200), current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "audit_read")
    conn = get_conn()
    rows = conn.execute("SELECT * FROM audit_log_worm ORDER BY seq_id DESC LIMIT ?", (limit,)).fetchall()
    conn.close()
    out = []
    for r in rows:
        d = dict(r)
        d["payload"] = json.loads(d.pop("payload_json"))
        out.append(d)
    return out


def _audit_signing_key():
    settings = get_settings()
    if len(settings.audit_hmac_key) >= 16:
        return settings.audit_hmac_key.encode("utf-8"), settings.audit_key_id
    return _DEV_AUDIT_KEY.encode("utf-8"), "ephemeral-dev"


def _checkpoint_signature(tenant_id: str, seq_head: int, head_hash: str, merkle_root: str, total_records: int, intact: bool, created_at: str) -> str:
    key, _kid = _audit_signing_key()
    raw = f"{tenant_id}|{seq_head}|{head_hash}|{merkle_root}|{total_records}|{1 if intact else 0}|{created_at}"
    return hmac.new(key, raw.encode("utf-8"), hashlib.sha256).hexdigest()


@app.get("/api/audit/verify")
def check_audit_integrity(simulate_tamper_seq: Optional[int] = Query(None), current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "tier0_read")
    settings = get_settings()
    # The 1-bit tamper simulation is a demo/testing aid only; outside demo
    # mode the parameter is ignored so verification always reflects reality.
    effective_tamper = simulate_tamper_seq if settings.demo_mode else None
    conn = get_conn()
    res = verify_audit_chain(conn, simulate_tamper_seq=effective_tamper)
    res["simulated_tamper_honoured"] = effective_tamper is not None
    if simulate_tamper_seq is not None and not settings.demo_mode:
        res["warning"] = "simulate_tamper_seq ignored: tamper simulation is only honoured when CST_DEMO_MODE=true"
    latest = conn.execute("SELECT * FROM audit_checkpoints ORDER BY id DESC LIMIT 1").fetchone()
    conn.close()
    if latest:
        expected_sig = _checkpoint_signature(
            latest["tenant_id"], int(latest["seq_head"]), latest["head_hash"], latest["merkle_root"],
            int(latest["total_records"]), bool(latest["intact"]), latest["created_at"],
        )
        res["latest_checkpoint"] = {
            "id": latest["id"],
            "seq_head": latest["seq_head"],
            "head_hash": latest["head_hash"],
            "created_at": latest["created_at"],
            "created_by": latest["created_by"],
            "key_id": latest["key_id"],
            "signature_valid": hmac.compare_digest(expected_sig, latest["signature"]),
        }
    else:
        res["latest_checkpoint"] = None
    return res


@app.post("/api/audit/checkpoint")
def create_audit_checkpoint(current_user: CurrentUser = Depends(get_current_user)):
    """Sign the current chain head (HMAC) and store tamper-evident checkpoint.

    Export checkpoints to immutable external storage (e.g. S3 Object Lock)
    for independence from this database — see ENTERPRISE_V2_CHANGES.md.
    The hash chain makes tampering *detectable*; checkpoints anchored
    outside the DB make undetected rewrite of history much harder. Neither
    is, by itself, a guarantee of immutability.
    """
    require_permission(current_user, "audit_read")
    _key, key_id = _audit_signing_key()
    conn = get_conn()
    res = verify_audit_chain(conn)
    created_at = iso_now()
    seq_head = res["total_records"]
    signature = _checkpoint_signature(TENANT_ID, seq_head, res["head_hash"], res["merkle_root"], res["total_records"], bool(res["intact"]), created_at)
    cur = conn.execute(
        "INSERT INTO audit_checkpoints (tenant_id, seq_head, head_hash, merkle_root, total_records, intact, signature, key_id, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (TENANT_ID, seq_head, res["head_hash"], res["merkle_root"], res["total_records"], 1 if res["intact"] else 0, signature, key_id, created_at, current_user.audit_actor()),
    )
    if dialect() == "postgres":
        checkpoint_id = conn.execute("SELECT id FROM audit_checkpoints ORDER BY id DESC LIMIT 1").fetchone()["id"]
    else:
        checkpoint_id = cur.lastrowid
    conn.commit()
    conn.close()
    return {
        "id": checkpoint_id, "seq_head": seq_head, "head_hash": res["head_hash"],
        "merkle_root": res["merkle_root"], "total_records": res["total_records"],
        "intact": res["intact"], "signature": signature, "key_id": key_id,
        "created_at": created_at, "created_by": current_user.audit_actor(),
    }


@app.get("/api/audit/checkpoints")
def list_audit_checkpoints(current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "audit_read")
    conn = get_conn()
    rows = conn.execute("SELECT * FROM audit_checkpoints ORDER BY id DESC LIMIT 50").fetchall()
    conn.close()
    return [dict(r) for r in rows]


# -------------------- System Health & Edge WAN Simulation --------------------
@app.get("/api/health/system")
def system_health(current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "tier0_read")
    conn = get_conn()
    sites = [dict(r) for r in conn.execute("SELECT id, code, name, edge_status, wan_offline, wal_buffered_events, wal_capacity_pct, datapoints FROM sites").fetchall()]
    for s in sites:
        s["wan_offline"] = bool(s["wan_offline"])
    audit_check = verify_audit_chain(conn)
    inc_cnt = conn.execute("SELECT COUNT(*) AS c FROM incidents").fetchone()["c"]
    ast_cnt = conn.execute("SELECT COUNT(*) AS c FROM assets").fetchone()["c"]
    conn.close()
    return {
        "status": "HEALTHY",
        "uptime_sec": int(time.time() - START_TIME),
        "runtime": f"Python · FastAPI · {'PostgreSQL' if dialect() == 'postgres' else 'SQLite (dev/demo)'} · WS Active",
        "env": get_settings().env,
        "demo_mode": get_settings().demo_mode,
        "database_dialect": dialect(),
        "source": "SIMULATED",
        "ws_clients": len(hub.clients),
        "services": [
            {"name": "Core Control Plane (FastAPI Modular Monolith)", "status": "UP", "cpu_pct": 18, "mem_pct": 41, "p95_ms": 24, "replicas": "3/3"},
            {"name": "Protocol Ingestion Workers (Go / Py)", "status": "UP", "cpu_pct": 31, "mem_pct": 38, "p95_ms": 14, "replicas": "4/4"},
            {"name": "Apache Kafka (KRaft Event Bus · Sim)", "status": "UP", "cpu_pct": 22, "mem_pct": 54, "p95_ms": 8, "replicas": "3/3"},
            {"name": "PostgreSQL 16 + TimescaleDB (Sim)", "status": "UP", "cpu_pct": 27, "mem_pct": 62, "p95_ms": 11, "replicas": "2/2 HA"},
            {"name": "Temporal Workflow Engine (Sim)", "status": "UP", "cpu_pct": 12, "mem_pct": 29, "p95_ms": 19, "replicas": "2/2"},
            {"name": "WebRTC Edge Media Relay (Sim)", "status": "UP", "cpu_pct": 15, "mem_pct": 33, "p95_ms": 182, "replicas": "6/6 Edge"},
            {"name": "AI Inference Plane · vLLM Sovereign (Sim)", "status": "UP", "cpu_pct": 44, "mem_pct": 68, "p95_ms": 612, "replicas": "1/1 L40S"},
        ],
        "storage": {
            "compression_ratio": "10.4 : 1",
            "hot_nvme_used_pct": 38.2,
            "worm_object_lock": "COMPLIANCE_MODE",
            "audit_records": audit_check["total_records"],
            "audit_intact": audit_check["intact"],
            "merkle_root": audit_check["merkle_root"],
        },
        "counts": {"incidents": inc_cnt, "assets": ast_cnt, "sites": len(sites)},
        "edge_gateways": sites,
    }


@app.post("/api/sites/{site_id}/wan")
async def toggle_site_wan(site_id: str, body: WanToggleRequest, current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "tier2_soft_action")
    conn = get_conn()
    row = conn.execute("SELECT * FROM sites WHERE id=?", (site_id,)).fetchone()
    if not row:
        conn.close()
        raise HTTPException(404, "Site not found")
    replayed = 0
    if body.offline:
        conn.execute(
            "UPDATE sites SET wan_offline=1, edge_status='AUTONOMOUS_EDGE_WAL', wal_buffered_events=42, wal_capacity_pct=0.2 WHERE id=?",
            (site_id,),
        )
        act = "EDGE_WAN_DISCONNECT_SIM"
    else:
        replayed = row["wal_buffered_events"]
        conn.execute(
            "UPDATE sites SET wan_offline=0, edge_status='ONLINE_HA', wal_buffered_events=0, wal_capacity_pct=0.0 WHERE id=?",
            (site_id,),
        )
        act = "EDGE_WAL_REPLAY_COMPLETE"
    audit_entry = append_audit(
        conn, current_user.audit_actor(), current_user.role_name, act, site_id,
        {"wan_offline": body.offline, "replayed_zero_loss_events": replayed}, tier=1,
    )
    conn.commit()
    conn.close()
    await hub.broadcast({"type": "wan_state_changed", "site_id": site_id, "offline": body.offline, "replayed": replayed})
    return {"site_id": site_id, "wan_offline": body.offline, "replayed_events": replayed, "audit": audit_entry}


# -------------------- Real Downloadable Compliance & Analytics Exports --------------------
@app.get("/api/reports/export/kritis-xml")
def export_kritis_xml(inc_id: str = Query("INC-2026-0891"), current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "tier0_read")
    conn = get_conn()
    row = conn.execute("SELECT * FROM incidents WHERE id=?", (inc_id,)).fetchone()
    audit_check = verify_audit_chain(conn)
    conn.close()
    if not row:
        raise HTTPException(404, "Incident not found")
    inc = _parse_incident(row)
    xml = f"""<?xml version="1.0" encoding="UTF-8"?>
<KritisDachgEarlyWarning schema="CER-2022-2557-DE-DEMO-v1" generatedAt="{iso_now()}">
  <Disclaimer>PROTOTYPE SIMULATION — NOT FOR OFFICIAL REGULATORY SUBMISSION</Disclaimer>
  <IncidentReference>{xml_escape(inc['id'])}</IncidentReference>
  <SiteID>{xml_escape(inc['site_id'])}</SiteID>
  <Severity>{xml_escape(inc['severity'])}</Severity>
  <CompositeRiskScore>{inc['risk_score']}</CompositeRiskScore>
  <Title>{xml_escape(inc['title'])}</Title>
  <Zone>{xml_escape(inc['zone'])}</Zone>
  <DetectedAtUTC>{xml_escape(inc['created_at'])}</DetectedAtUTC>
  <ReportingDeadline24hUTC>{xml_escape(inc['kritis_report_deadline'] or '')}</ReportingDeadline24hUTC>
  <RawSignalsCorrelated>{inc['fused_event_count']}</RawSignalsCorrelated>
  <Summary>{xml_escape(inc['ai_summary'])}</Summary>
  <AuditIntegrityProof>
    <HashChainIntact>{str(audit_check['intact']).lower()}</HashChainIntact>
    <TotalChainedRecords>{audit_check['total_records']}</TotalChainedRecords>
    <MerkleRootSHA256>{audit_check['merkle_root']}</MerkleRootSHA256>
  </AuditIntegrityProof>
</KritisDachgEarlyWarning>
"""
    return Response(
        content=xml,
        media_type="application/xml",
        headers={"Content-Disposition": f'attachment; filename="KRITIS_DachG_24h_{inc_id}.xml"'},
    )


@app.get("/api/reports/export/incidents-csv")
def export_incidents_csv(current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "tier0_read")
    conn = get_conn()
    rows = [_parse_incident(r) for r in conn.execute("SELECT * FROM incidents ORDER BY created_at DESC").fetchall()]
    conn.close()
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["incident_id", "site_id", "severity", "state", "risk_score", "domain", "zone", "fused_events", "noise_reduction_pct", "kritis_applicable", "created_at", "title"])
    for i in rows:
        writer.writerow([i["id"], i["site_id"], i["severity"], i["state"], i["risk_score"], i["domain"], i["zone"], i["fused_event_count"], i["noise_reduction_pct"], i["kritis_applicable"], i["created_at"], i["title"]])
    return Response(
        content=buf.getvalue(),
        media_type="text/csv",
        headers={"Content-Disposition": 'attachment; filename="CST_Incidents_Export.csv"'},
    )


@app.get("/api/reports/export/audit-proof-json")
def export_audit_proof(current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "audit_read")
    conn = get_conn()
    verify = verify_audit_chain(conn)
    entries = list_audit(limit=200, current_user=current_user)
    conn.close()
    bundle = {
        "document": "CST WORM Audit Verification Bundle (SHA-256 hash-chain; tamper-evident, anchored by signed checkpoints)",
        "verification": verify,
        "records": entries,
    }
    return Response(
        content=json.dumps(bundle, indent=2),
        media_type="application/json",
        headers={"Content-Disposition": 'attachment; filename="CST_WORM_Audit_Proof.json"'},
    )


@app.post("/api/demo/reset")
async def reset_demo_database(current_user: CurrentUser = Depends(get_current_user)):
    """DEMO ONLY: reseeds demo data. Disabled (404) unless CST_DEMO_MODE=true
    and restricted to CISO/Admin. Never available in production."""
    if not get_settings().demo_mode:
        raise HTTPException(404, "Not found")
    require_permission(current_user, "user_admin")
    init_db(force_reseed=True)
    await hub.broadcast({"type": "demo_reset", "ts": iso_now(), "source": "SIMULATED"})
    return {"status": "RESET_OK", "ts": iso_now()}


# -------------------- WebSocket Live Stream --------------------
@app.websocket("/ws/telemetry")
async def websocket_telemetry(ws: WebSocket):
    """Authenticated telemetry stream (V2).

    Auth: session cookie (same-origin browser) or a 60-second single-use
    ticket from POST /api/auth/ws-ticket (cross-origin/API clients).
    Origin: if an Origin header is present it must be allowlisted.
    Heartbeat: client pings/pongs are tracked; idle connections are
    closed after ~45s and the server sends periodic pings.
    All telemetry payloads are labelled source=SIMULATED (no live feed
    is connected in this deployment).
    """
    settings = get_settings()
    origin = ws.headers.get("origin", "")
    if origin and "*" not in settings.allowed_origins and origin not in settings.allowed_origins:
        await ws.close(code=4403)
        return
    session_token = ""
    for part in ws.headers.get("cookie", "").split(";"):
        part = part.strip()
        if part.startswith("cst_session="):
            session_token = part.split("=", 1)[1]
    ticket = ws.query_params.get("ticket", "")
    user = resolve_ws_user(session_token=session_token, ticket=ticket)
    if user is None:
        await ws.close(code=4401)
        return
    await hub.connect(ws)
    last_seen = time.time()
    try:
        await ws.send_text(json.dumps({"type": "hello", "ts": iso_now(), "source": "SIMULATED", "msg": "Connected to CST Simulated Kafka Stream", "user": user.username}))
        while True:
            try:
                txt = await asyncio.wait_for(ws.receive_text(), timeout=20)
            except asyncio.TimeoutError:
                if time.time() - last_seen > 45:
                    await ws.close(code=4408)
                    break
                await ws.send_text(json.dumps({"type": "ping", "ts": iso_now()}))
                continue
            last_seen = time.time()
            if txt == "ping":
                await ws.send_text(json.dumps({"type": "pong", "ts": iso_now()}))
            # "pong" and any other frame simply refresh liveness.
    except WebSocketDisconnect:
        pass
    except Exception:
        pass
    finally:
        hub.disconnect(ws)


# -------------------- Static Frontend Serving (SPA) --------------------
STATIC_DIR = os.path.realpath(os.path.join(os.path.dirname(__file__), "static_web"))
if os.path.isdir(STATIC_DIR):
    assets_dir = os.path.join(STATIC_DIR, "assets")
    if os.path.isdir(assets_dir):
        app.mount("/assets", StaticFiles(directory=assets_dir), name="assets")

    @app.get("/{full_path:path}")
    def serve_spa(full_path: str):
        if full_path.startswith("api/") or full_path.startswith("ws/"):
            raise HTTPException(404, "Not found")
        candidate = os.path.realpath(os.path.join(STATIC_DIR, full_path))
        if (
            full_path
            and candidate.startswith(STATIC_DIR + os.sep)
            and os.path.isfile(candidate)
        ):
            return FileResponse(candidate)
        return FileResponse(os.path.join(STATIC_DIR, "index.html"))
