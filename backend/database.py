"""Database layer for CST Platform Enterprise V2.0.

Dialect-adaptive persistence preserving the v1.0 module boundary
(``get_conn`` / ``append_audit`` / ``verify_audit_chain`` / ``init_db``):

* **SQLite** — local development/demo (unchanged file semantics).
* **PostgreSQL** — production, selected by ``CST_DATABASE_URL``
  (``postgresql://...``, see config.py; required when CST_ENV=production).

Schema is created by versioned SQL migrations under ``backend/migrations/``
(sqlite/, postgres/, common/) tracked in ``schema_versions`` — the v1.0
``CREATE TABLE IF NOT EXISTS`` + seed-if-empty behaviour is retained only
for *data* seeding, on top of migrated schema.

The existing ``?`` placeholder SQL in main.py/database.py/copilot.py is
translated to ``%s`` for PostgreSQL by the adapter below, and rows are
normalised to plain dicts so handler code is dialect-agnostic. The audit
hash format is byte-compatible with v1.0 (see compute_audit_hash).
"""
import hashlib
import json
import logging
import os
import sqlite3
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

log = logging.getLogger("cst.database")

DB_PATH = os.environ.get(
    "CST_DB_PATH",
    os.path.join(os.path.dirname(__file__), "cst_demo.db"),
)

TENANT_ID = "tnt_cst_global_01"


def _database_url() -> str:
    return os.environ.get("CST_DATABASE_URL", "").strip()


def is_postgres() -> bool:
    return _database_url().startswith(("postgres://", "postgresql://"))


def dialect() -> str:
    return "postgres" if is_postgres() else "sqlite"


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def iso_now(offset_minutes: int = 0) -> str:
    return (utc_now() + timedelta(minutes=offset_minutes)).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"


class Row(dict):
    """Dict row that also supports integer indexing (like sqlite3.Row)."""

    def __getitem__(self, key):
        if isinstance(key, int):
            return list(self.values())[key]
        return super().__getitem__(key)


def _to_row(value):
    if value is None:
        return None
    if isinstance(value, dict):
        return Row(value)
    try:
        return Row(dict(value))
    except Exception:
        return Row({i: v for i, v in enumerate(value)})


class _Cursor:
    def __init__(self, raw):
        self._raw = raw

    def fetchone(self):
        return _to_row(self._raw.fetchone())

    def fetchall(self):
        return [_to_row(r) for r in self._raw.fetchall()]

    @property
    def lastrowid(self):
        return getattr(self._raw, "lastrowid", None)

    @property
    def rowcount(self):
        return self._raw.rowcount


class Connection:
    """Thin dialect adapter over sqlite3 / psycopg connections."""

    def __init__(self, raw, dialect_name):
        self._raw = raw
        self._dialect = dialect_name

    def _translate(self, sql: str) -> str:
        return sql.replace("?", "%s") if self._dialect == "postgres" else sql

    def execute(self, sql: str, params=()):
        cur = self._raw.cursor()
        cur.execute(self._translate(sql), tuple(params or ()))
        return _Cursor(cur)

    def executemany(self, sql: str, seq_params):
        cur = self._raw.cursor()
        cur.executemany(self._translate(sql), [tuple(x) for x in seq_params])
        return _Cursor(cur)

    def executescript(self, sql: str) -> None:
        if self._dialect == "postgres":
            cur = self._raw.cursor()
            cur.execute(sql)
        else:
            self._raw.executescript(sql)

    def commit(self) -> None:
        self._raw.commit()

    def rollback(self) -> None:
        self._raw.rollback()

    def close(self) -> None:
        self._raw.close()

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        if exc_type is None:
            self._raw.commit()
        else:
            self._raw.rollback()


def get_conn() -> Connection:
    if is_postgres():
        import psycopg
        from psycopg.rows import dict_row

        raw = psycopg.connect(_database_url(), row_factory=dict_row)
        return Connection(raw, "postgres")
    conn = sqlite3.connect(DB_PATH, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA foreign_keys=ON;")
    return Connection(conn, "sqlite")


def apply_migrations(conn) -> List[str]:
    """Apply unapplied versioned migrations in filename order. Returns applied versions."""
    conn.execute(
        "CREATE TABLE IF NOT EXISTS schema_versions (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL)"
    )
    applied = {r["version"] for r in conn.execute("SELECT version FROM schema_versions").fetchall()}
    base = Path(__file__).resolve().parent / "migrations"
    files = []
    for sub in (dialect(), "common"):
        folder = base / sub
        if folder.is_dir():
            files.extend(folder.glob("*.sql"))
    applied_now = []
    for path in sorted(files, key=lambda f: f.name):
        version = path.stem
        if version in applied:
            continue
        conn.executescript(path.read_text(encoding="utf-8"))
        conn.execute(
            "INSERT INTO schema_versions (version, applied_at) VALUES (?, ?)",
            (version, iso_now()),
        )
        conn.commit()
        applied_now.append(version)
        log.info("applied migration %s", version)
    return applied_now


def compute_audit_hash(
    prev_hash: str,
    tenant_id: str,
    occurred_at: str,
    actor_id: str,
    approver_id: str,
    action: str,
    target_ref: str,
    payload_str: str,
) -> str:
    raw = f"{prev_hash}|{tenant_id}|{occurred_at}|{actor_id}|{approver_id}|{action}|{target_ref}|{payload_str}"
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def append_audit(
    conn: sqlite3.Connection,
    actor_id: str,
    actor_role: str,
    action: str,
    target_ref: str,
    payload: Dict[str, Any],
    tier: int = 0,
    approver_id: Optional[str] = None,
    occurred_at: Optional[str] = None,
    tenant_id: Optional[str] = None,
) -> Dict[str, Any]:
    ts = occurred_at or iso_now()
    row = conn.execute(
        "SELECT row_hash FROM audit_log_worm ORDER BY seq_id DESC LIMIT 1"
    ).fetchone()
    prev_hash = row["row_hash"] if row else "0" * 64
    app_id = approver_id or ""
    payload_str = json.dumps(payload, sort_keys=True, separators=(",", ":"))
    tenant = tenant_id or TENANT_ID
    row_hash = compute_audit_hash(
        prev_hash, tenant, ts, actor_id, app_id, action, target_ref, payload_str
    )
    if dialect() == "postgres":
        fetched = conn.execute(
            """
            INSERT INTO audit_log_worm
              (tenant_id, occurred_at, actor_id, actor_role, approver_id, action, tier, target_ref, payload_json, prev_hash, row_hash)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING seq_id
            """,
            (tenant, ts, actor_id, actor_role, app_id, action, tier, target_ref, payload_str, prev_hash, row_hash),
        ).fetchone()
        seq_id = fetched["seq_id"] if fetched else None
    else:
        cur = conn.execute(
            """
            INSERT INTO audit_log_worm
              (tenant_id, occurred_at, actor_id, actor_role, approver_id, action, tier, target_ref, payload_json, prev_hash, row_hash)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (tenant, ts, actor_id, actor_role, app_id, action, tier, target_ref, payload_str, prev_hash, row_hash),
        )
        seq_id = cur.lastrowid
    return {
        "seq_id": seq_id,
        "tenant_id": tenant,
        "occurred_at": ts,
        "actor_id": actor_id,
        "actor_role": actor_role,
        "approver_id": approver_id,
        "action": action,
        "tier": tier,
        "target_ref": target_ref,
        "payload": payload,
        "prev_hash": prev_hash,
        "row_hash": row_hash,
    }


def verify_audit_chain(conn: sqlite3.Connection, simulate_tamper_seq: Optional[int] = None) -> Dict[str, Any]:
    rows = conn.execute("SELECT * FROM audit_log_worm ORDER BY seq_id ASC").fetchall()
    expected_prev = "0" * 64
    broken_at = None
    broken_reason = None

    for r in rows:
        payload_str = r["payload_json"]
        if simulate_tamper_seq is not None and r["seq_id"] == simulate_tamper_seq:
            # Non-destructive in-memory 1-bit simulation
            payload_str = payload_str + " "
        if r["prev_hash"] != expected_prev:
            broken_at = r["seq_id"]
            broken_reason = "prev_hash linkage mismatch"
            break
        recomputed = compute_audit_hash(
            r["prev_hash"],
            r["tenant_id"],
            r["occurred_at"],
            r["actor_id"],
            r["approver_id"] or "",
            r["action"],
            r["target_ref"],
            payload_str,
        )
        if recomputed != r["row_hash"]:
            broken_at = r["seq_id"]
            broken_reason = f"SHA-256 digest mismatch (expected {r['row_hash'][:12]}…, computed {recomputed[:12]}…)"
            break
        expected_prev = r["row_hash"]

    merkle_root = hashlib.sha256(
        "".join(r["row_hash"] for r in rows).encode("utf-8")
    ).hexdigest() if rows else "0" * 64

    return {
        "intact": broken_at is None,
        "total_records": len(rows),
        "verified_records": len(rows) if broken_at is None else max(0, broken_at - 1),
        "broken_at_seq": broken_at,
        "broken_reason": broken_reason,
        "simulated_tamper": simulate_tamper_seq is not None,
        "head_hash": rows[-1]["row_hash"] if rows else "0" * 64,
        "merkle_root": merkle_root,
        "verified_at": iso_now(),
    }



def seed_users(conn) -> int:
    """Idempotently create bootstrap/demo users (V2 auth). See module docs in ENTERPRISE_V2_CHANGES.md."""
    from config import get_settings
    from security import hash_password

    settings = get_settings()
    existing = conn.execute("SELECT COUNT(*) AS c FROM users").fetchone()["c"]
    if existing and int(existing) > 0:
        return 0
    now = iso_now()
    to_create = []
    if settings.bootstrap_admin_username and settings.bootstrap_admin_password:
        to_create.append((
            settings.bootstrap_admin_username,
            None,
            settings.bootstrap_admin_display_name or settings.bootstrap_admin_username,
            settings.bootstrap_admin_password,
            "role-ciso",
        ))
    if settings.demo_mode:
        seed_pw = settings.seed_password or "ChangeMe-Demo-2026!"
        log.warning("SEEDING DEMO USERS with demo-mode passwords (CST_SEED_PASSWORD) - demo mode only, never production")
        to_create.extend([
            ("k.weber", "k.weber@cst.demo", "K. Weber", seed_pw, "role-op"),
            ("s.hartmann", "s.hartmann@cst.demo", "S. Hartmann", seed_pw, "role-sup"),
            ("e.vogel", "e.vogel@cst.demo", "Dr. E. Vogel", seed_pw, "role-ciso"),
            ("m.lindner", "m.lindner@cst.demo", "M. Lindner", seed_pw, "role-fac"),
            ("exec.viewer", "exec.viewer@cst.demo", "Executive Viewer", seed_pw, "role-exec"),
        ])
    elif not to_create:
        log.error("No users exist and neither CST_BOOTSTRAP_ADMIN_* nor CST_DEMO_MODE seed users are configured; set CST_BOOTSTRAP_ADMIN_USERNAME/PASSWORD before first start")
        return 0
    created = 0
    seen = set()
    for username, email, display_name, password, role_id in to_create:
        if username in seen:
            continue
        seen.add(username)
        conn.execute(
            "INSERT INTO users (id, username, email, display_name, password_hash, role_id, tenant_id, is_active, failed_login_count, locked_until, totp_secret_enc, totp_enabled, created_at, last_login_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, 0, NULL, NULL, 0, ?, NULL)",
            (str(uuid.uuid4()), username, email, display_name, hash_password(password), role_id, TENANT_ID, now),
        )
        created += 1
    if created:
        log.info("seeded %d user(s)", created)
    return created


def init_db(force_reseed: bool = False) -> None:
    if not is_postgres() and force_reseed and os.path.exists(DB_PATH):
        os.remove(DB_PATH)

    conn = get_conn()
    apply_migrations(conn)
    if force_reseed and is_postgres():
        conn.executescript(
            "TRUNCATE command_approvals, ws_tickets, webauthn_challenges, "
            "webauthn_credentials, password_resets, auth_challenges, sessions, "
            "login_attempts, audit_checkpoints, users, predictive_alerts, "
            "incidents, assets, sites, workflows, connectors, rbac_roles, "
            "audit_log_worm, system_state RESTART IDENTITY CASCADE"
        )
        conn.commit()

    existing = conn.execute("SELECT COUNT(*) AS c FROM sites").fetchone()["c"]
    if existing > 0:
        seeded = seed_users(conn)
        if seeded:
            conn.commit()
        conn.close()
        return

    # 1. Seed 6 Global Enterprise Sites
    sites = [
        ("SITE-FRA01", "FRA-01", "Frankfurt HQ & Tech Campus", "Frankfurt", "DE", "DACH", "Commercial / Critical Hub", 50.11, 8.68, 495, 118, 14800, 186, 99.94, 64, -14.8, 1284.0, "ONLINE_HA", 0, 0, 0.0, "KRITIS-DachG · NIS2"),
        ("SITE-VIE02", "VIE-02", "Vienna Medical Centre", "Vienna", "AT", "DACH", "Hospital / Healthcare", 48.21, 16.37, 520, 127, 9400, 142, 99.88, 48, -11.2, 962.0, "ONLINE_HA", 0, 0, 0.0, "NIS2 · EU CER"),
        ("SITE-LON03", "LON-03", "London Docklands Data Centre", "London", "UK", "EMEA", "Tier-4 Data Centre", 51.50, -0.02, 466, 113, 18200, 210, 99.99, 22, -18.4, 4120.0, "ONLINE_HA", 0, 0, 0.0, "ISO 27001 · EN 50600"),
        ("SITE-MUC04", "MUC-04", "Munich Precision Plant", "Munich", "DE", "DACH", "Industrial / Mfg.", 48.14, 11.58, 506, 128, 7600, 94, 99.72, 31, -9.6, 1840.0, "ONLINE_HA", 0, 0, 0.0, "KRITIS-DachG · IEC 62443"),
        ("SITE-ZRH05", "ZRH-05", "Zurich BioLabs Campus", "Zurich", "CH", "DACH", "Life Sciences / R&D", 47.37, 8.54, 494, 131, 6100, 78, 99.97, 16, -16.1, 618.0, "ONLINE_HA", 0, 0, 0.0, "ISO 27001 · GxP"),
        ("SITE-SIN06", "SIN-06", "Singapore Regional Hub", "Singapore", "SG", "APAC", "Smart Campus / SOC", 1.35, 103.82, 765, 250, 8900, 112, 99.96, 19, -13.5, 895.0, "ONLINE_HA", 0, 0, 0.0, "SOC 2 · CSA Star"),
    ]
    conn.executemany(
        """INSERT INTO sites VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
        sites,
    )

    # 2. Seed 20 Canonical Brick Assets (FRA-01 populated across 3D Floors L0, L1, L2 + multi-site assets)
    now_iso = iso_now()
    assets = [
        # FRA-01 Floor 0 (Perimeter & Ground Lobby)
        ("AST-DOOR-B3", "SITE-FRA01", "CTRL04/DOOR-B3", "Side Gate B3 Access Reader", "security", "brick:Access_Reader", 0.98, "HID Global", "Signo 40 OSDP", "OSDP v2 / REST", 0, "Zone B · Perimeter Gate 3", -4.2, 0.4, 3.1, "CRITICAL", 74, "v10.0.8", None, 1, 0, "Denied Badges (15m)", 4.0, "events", "SECURED", json.dumps(["AST-SW-CORE1"]), now_iso),
        ("AST-PIDS-B3", "SITE-FRA01", "PIDS/SEG-07", "Perimeter Fence Fibre Sensor B3", "security", "brick:Intrusion_Sensor", 0.96, "Senstar", "FiberPatrol FP1150", "SNMP v3 / MQTT", 0, "Zone B · Perimeter Gate 3", -4.8, 0.7, 3.6, "CRITICAL", 88, "v4.2.1", None, 1, 0, "Vibration Impulse", 84.2, "dB", None, json.dumps(["AST-SW-CORE1"]), now_iso),
        ("AST-CAM-B3E", "SITE-FRA01", "CAM-B3-EXT", "Gate B3 Thermal PTZ Camera", "security", "brick:Security_Camera", 0.99, "Axis Comm.", "Q6225-LE PTZ", "ONVIF Profile S/T/M", 0, "Zone B · Perimeter Gate 3", -3.4, 1.5, 3.4, "ONLINE", 97, "v11.11.65", None, 1, 0, "Edge Detections", 2.0, "obj", None, json.dumps(["AST-SW-CORE1"]), now_iso),
        ("AST-CAM-LOB1", "SITE-FRA01", "CAM-L0-MAIN", "Main Atrium Dome Camera", "security", "brick:Security_Camera", 0.99, "Axis Comm.", "P3268-LVE", "ONVIF Profile S/T/M", 0, "Zone A · Main Lobby", 1.8, 1.5, 2.8, "ONLINE", 99, "v11.11.65", None, 1, 0, "Occupancy Count", 14.0, "persons", None, json.dumps(["AST-SW-CORE1"]), now_iso),
        ("AST-DOOR-MAIN", "SITE-FRA01", "CTRL01/TURN-A", "Lobby Turnstile Bank A", "security", "brick:Access_Reader", 0.97, "Dormakaba", "Argus 60", "REST / OSDP", 0, "Zone A · Main Lobby", 0.6, 0.4, 3.6, "ONLINE", 96, "v3.9.2", None, 1, 0, "Entries / Hr", 42.0, "pass/h", "NORMAL", json.dumps(["AST-SW-CORE1"]), now_iso),
        ("AST-FIRE-EN54", "SITE-FRA01", "FACP-EN54-01", "Primary Fire Alarm Panel (EN54)", "fire", "brick:Fire_Control_Panel", 1.00, "Esser / Novar", "FlexES Control FX18", "ESPA-X (Read-Only)", 0, "Zone A · Fire Command Room", 3.6, 0.6, 2.2, "ONLINE", 100, "v5.14-CERT", None, 1, 1, "Active Fire Loops", 18.0, "loops OK", "HARDWIRED_RO", json.dumps(["AST-UPS-01"]), now_iso),
        ("AST-UPS-01", "SITE-FRA01", "PWR/UPS-MAIN-01", "Primary Modular UPS 500kVA", "power", "brick:UPS", 0.99, "Schneider Elec.", "Galaxy VX 500", "Modbus TCP / SNMPv3", 0, "Zone C · Electrical Vault", 3.8, 0.6, -2.5, "ONLINE", 94, "v7.4.0", None, 1, 0, "Load Factor", 61.4, "%", None, json.dumps([]), now_iso),
        ("AST-MTR-01", "SITE-FRA01", "MTR/MAIN-KV", "Campus Main Utility Sub-Meter", "power", "brick:Electrical_Meter", 0.99, "Janitza", "UMG 96-PQ-L", "Modbus TCP", 0, "Zone C · Electrical Vault", 2.4, 0.6, -3.0, "ONLINE", 99, "v2.8.1", None, 1, 0, "Active Demand", 1284.0, "kW", None, json.dumps([]), now_iso),

        # FRA-01 Floor 1 (Data Hall, Security Lab & Offices)
        ("AST-SW-CORE1", "SITE-FRA01", "NET/SW-OT-B1", "OT Core PoE++ Switch B1", "power", "brick:Network_Switch", 0.98, "Cisco", "IE-9320 Rugged", "SNMP v3 LLDP", 1, "Floor L1 · IDF Closet B", -2.2, 3.0, -1.6, "ONLINE", 92, "IOS-XE 17.12.3", "CVE-2026-10412 (Med)", 1, 0, "PoE Budget Used", 68.0, "%", None, json.dumps(["AST-UPS-01"]), now_iso),
        ("AST-DH-TEMP1", "SITE-FRA01", "BMS/DH1-TEMP", "Data Hall 1 Cold-Aisle Sensor", "hvac", "brick:Zone_Air_Temperature_Sensor", 0.95, "Siemens", "QFA2060", "BACnet/IP", 1, "Floor L1 · Data Hall East", 2.2, 3.1, -0.4, "WARNING", 81, "v2.1", None, 1, 0, "Supply Air Temp", 25.8, "°C", None, json.dumps(["AST-AHU-04", "AST-CHILLER-02"]), now_iso),
        ("AST-CAM-DH1", "SITE-FRA01", "CAM-L1-DH1", "Data Hall 1 Corridor Camera", "security", "brick:Security_Camera", 0.99, "Bosch / IQSIGHT", "FLEXIDOME 5100i", "ONVIF Profile S/T/M", 1, "Floor L1 · Data Hall East", 3.4, 3.7, 0.8, "ONLINE", 95, "v9.20.04", None, 1, 0, "Bitrate (Edge)", 4.2, "Mbps", None, json.dumps(["AST-SW-CORE1"]), now_iso),
        ("AST-DOOR-LAB2", "SITE-FRA01", "CTRL02/LAB-214", "R&D Bio-Secure Lab Door 2.14", "security", "brick:Access_Reader", 0.94, "HID Global", "iCLASS SE RK40", "OSDP v2", 1, "Floor L1 · West Lab Wing", -3.0, 3.0, 1.8, "WARNING", 85, "v9.4.2", None, 1, 0, "Door Held Open", 94.0, "sec", "SECURED", json.dumps(["AST-SW-CORE1"]), now_iso),
        ("AST-SMOKE-L1", "SITE-FRA01", "FIRE/L1-ASP02", "VESDA Laser Aspirating Detector", "fire", "brick:Smoke_Detector", 0.99, "Xtralis", "VESDA-E VEU", "BACnet RO / ESPA", 1, "Floor L1 · Data Hall East", 0.6, 3.8, -1.2, "ONLINE", 100, "v3.18-CERT", None, 1, 1, "Obscuration", 0.002, "%/m", "HARDWIRED_RO", json.dumps(["AST-FIRE-EN54"]), now_iso),

        # FRA-01 Floor 2 (Roof / Mechanical Penthouse)
        ("AST-CHILLER-02", "SITE-FRA01", "BMS/CH-02-MAG", "Centrifugal Chiller #02 (North)", "hvac", "brick:Chiller", 0.97, "Trane", "CenTraVac CVHH", "BACnet/IP · OPC UA", 2, "Floor L2 · Mech Penthouse", 1.9, 5.6, -1.5, "CRITICAL", 54, "Tracer UC800 v4.8", None, 1, 0, "Bearing Vib RMS", 7.8, "mm/s", None, json.dumps(["AST-UPS-01"]), now_iso),
        ("AST-AHU-04", "SITE-FRA01", "BMS/AHU-04-N", "Air Handling Unit #04 (Data Hall)", "hvac", "brick:AHU", 0.92, "Carrier", "39HQ Modular", "BACnet/IP", 2, "Floor L2 · Roof North", -1.4, 5.6, 0.6, "WARNING", 68, "v3.12", None, 1, 0, "Delta-T Drift", 4.6, "°C", None, json.dumps(["AST-CHILLER-02"]), now_iso),
        ("AST-DRONE-RF", "SITE-FRA01", "CUAS/RF-ROOF", "Counter-UAS RF Perimeter Sensor", "security", "brick:RF_Sensor", 0.89, "Dedrone", "RF-360 Roof Node", "MQTT 5 / REST", 2, "Floor L2 · Roof West", -3.9, 6.2, 2.2, "ONLINE", 98, "v6.1.0", None, 1, 0, "Airspace Status", 0.0, "alerts", None, json.dumps(["AST-SW-CORE1"]), now_iso),

        # Multi-site representative devices
        ("AST-VIE-FIRE", "SITE-VIE02", "VIE/FACP-02", "East Wing Fire Panel (EN54)", "fire", "brick:Fire_Control_Panel", 1.00, "Siemens", "Cerberus PRO FC726", "BACnet RO", 0, "Ward B · Sub-basement", 0, 0, 0, "ONLINE", 99, "MP8.0-CERT", None, 1, 1, "Dust-Filter Health", 76.0, "%", "HARDWIRED_RO", json.dumps([]), now_iso),
        ("AST-VIE-AHU2", "SITE-VIE02", "VIE/AHU-OR2", "Surgical Suite OR-2 AHU", "hvac", "brick:AHU", 0.96, "Swegon", "GOLD RX 40", "BACnet/IP", 2, "Surgical Roof Deck", 0, 0, 0, "WARNING", 71, "v2.31", None, 1, 0, "Damper Feedback Err", 18.5, "%", None, json.dumps([]), now_iso),
        ("AST-LON-UPS4", "SITE-LON03", "LON/UPS-B4", "Pod B Rotary UPS Bank 4", "power", "brick:UPS", 0.99, "Eaton", "93PM 400kVA", "OPC UA / Modbus", 0, "Power Hall B", 0, 0, 0, "ONLINE", 93, "v5.02", None, 1, 0, "Battery SOH", 91.0, "%", None, json.dumps([]), now_iso),
        ("AST-MUC-CAM9", "SITE-MUC04", "MUC/CAM-YD09", "Loading Yard Legacy Camera #9", "security", "brick:Security_Camera", 0.88, "Legacy OEM", "IP-4000B", "ONVIF Profile S", 0, "South Freight Gate", 0, 0, 0, "WARNING", 62, "v1.4.2-EOL", "CVE-2026-08819 (High)", 0, 0, "Packet Loss", 6.4, "%", None, json.dumps([]), now_iso),
    ]
    conn.executemany(
        """INSERT INTO assets VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
        assets,
    )

    # 3. Seed 5 Correlated Incidents
    incidents = [
        (
            "INC-2026-0891",
            "SITE-FRA01",
            "Compound Perimeter Intrusion & Expired Credential Probe — Side Gate B3",
            "security",
            "P1",
            91,
            "OPEN",
            14,
            92.9,
            "Zone B · Perimeter Gate 3",
            "AST-DOOR-B3",
            "SOP-SEC-104",
            0.94,
            "Temporal GNN fused 14 raw alerts (4 expired badge retries on CTRL04/DOOR-B3 using identical hashed token sha256:9f84…c1a2, 6 optical-fibre vibration spikes peaking at 84.2 dB on PIDS/SEG-07, and 4 thermal person detections on CAM-B3-EXT) within a 142-second window. Pattern matches historical unauthorized after-hours entry attempts.",
            "Unassigned · Shift Alpha",
            iso_now(-18),
            iso_now(-13),
            iso_now(23 * 60 + 42),
            1,
            json.dumps([
                {"ts": iso_now(-20), "source": "CTRL04/DOOR-B3", "type": "credential.denied.expired", "detail": "Badge hash sha256:9f84…c1a2 · Attempt #1"},
                {"ts": iso_now(-19), "source": "CTRL04/DOOR-B3", "type": "credential.denied.expired", "detail": "Badge hash sha256:9f84…c1a2 · Attempt #2"},
                {"ts": iso_now(-19), "source": "PIDS/SEG-07", "type": "fence.vibration.impulse", "detail": "84.2 dB peak (threshold 52 dB) · Seg 07-B"},
                {"ts": iso_now(-18), "source": "CAM-B3-EXT", "type": "onvif.meta.person_zone", "detail": "Thermal bbox [0.42,0.58] · Conf 0.94 · Loitering 38s"},
                {"ts": iso_now(-18), "source": "CTRL04/DOOR-B3", "type": "credential.denied.expired", "detail": "Badge hash sha256:9f84…c1a2 · Attempts #3–#4 (+8 dup bursts)"},
            ]),
            json.dumps([
                {"id": "st1", "text": "Verify live WebRTC thermal camera feed CAM-B3-EXT & confirm human presence", "mandatory": True, "done": True},
                {"id": "st2", "text": "Cross-check expired contractor badge token sha256:9f84…c1a2 in identity directory", "mandatory": True, "done": True},
                {"id": "st3", "text": "Issue audio hail warning or dispatch mobile patrol unit to Side Gate B3", "mandatory": True, "done": False},
                {"id": "st4", "text": "If threat persists, request 4-Eyes FIDO2 authorization for Zone B perimeter lockdown", "mandatory": False, "done": False},
                {"id": "st5", "text": "Assess KRITIS-DachG physical impact threshold & queue 24h BBK/BSI early-warning draft", "mandatory": True, "done": False},
            ]),
            json.dumps([
                {"id": "EV-9101", "name": "CAM-B3-EXT_clip_T-30_T120.mp4", "type": "Video Clip (GDPR Blur)", "size": "18.4 MB", "sha256": "a4f9c2817e3b9011f4c82d67e10b844a9c01"},
                {"id": "EV-9102", "name": "correlated_event_graph_0891.json", "type": "Signed Event Bundle", "size": "42 KB", "sha256": "7b21e89c4410d22f9a38110ec55a93d12e88"},
                {"id": "EV-9103", "name": "KRITIS_DachG_24h_EarlyWarn_Draft.xml", "type": "BBK/BSI Report Draft", "size": "14 KB", "sha256": "3e881a02c77d5491b02f14d88c99a0124b7f"},
            ]),
            json.dumps([
                {"ts": iso_now(-18), "actor": "CST-GNN-Correlator", "note": "Fused 14 raw events into parent incident INC-2026-0891 (Risk 91/100)."},
                {"ts": iso_now(-17), "actor": "CST-Temporal-Engine", "note": "Attached guided SOP-SEC-104 and started 24h KRITIS-DachG countdown."},
                {"ts": iso_now(-14), "actor": "K. Weber (SOC Op)", "note": "Reviewed CAM-B3-EXT thermal feed; individual visible near exterior fence apron."},
            ]),
        ),
        (
            "INC-2026-0890",
            "SITE-FRA01",
            "Chiller #02 Bearing Vibration Escalation → Data Hall Thermal Drift",
            "hvac",
            "P1",
            82,
            "INVESTIGATING",
            9,
            88.9,
            "Floor L2 · Mech Penthouse → L1 Data Hall",
            "AST-CHILLER-02",
            "SOP-FAC-208",
            0.91,
            "Cross-domain dependency graph linked rising RMS vibration (7.8 mm/s, +145% vs baseline) on Centrifugal Chiller #02 with 4.6 °C ΔT drift in AHU-04 and supply-air warming to 25.8 °C in Data Hall East. Failover to redundant Chiller #01 recommended prior to compressor trip.",
            "M. Lindner (Facilities Lead)",
            iso_now(-54),
            iso_now(-44),
            iso_now(23 * 60 + 6),
            1,
            json.dumps([
                {"ts": iso_now(-58), "source": "BMS/CH-02-MAG", "type": "telemetry.anomaly.vibration", "detail": "Bearing RMS 7.8 mm/s (Z-score +4.2)"},
                {"ts": iso_now(-54), "source": "BMS/AHU-04-N", "type": "fdd.chilled_water.delta_t", "detail": "Delta-T dropped to 4.6 °C (spec 6.8 °C)"},
                {"ts": iso_now(-49), "source": "BMS/DH1-TEMP", "type": "threshold.high_warn", "detail": "Cold aisle reached 25.8 °C (+2.3 °C/hr slope)"},
            ]),
            json.dumps([
                {"id": "st1", "text": "Inspect Chiller #02 vibration spectrum & oil pressure in Predictive Dashboard", "mandatory": True, "done": True},
                {"id": "st2", "text": "Verify standby Chiller #01 readiness and chilled-water bypass valve status", "mandatory": True, "done": True},
                {"id": "st3", "text": "Stage manual or approved lead-lag switchover to Chiller #01", "mandatory": True, "done": False},
                {"id": "st4", "text": "Open SAP PM / ServiceNow P1 preventive bearing-replacement work order", "mandatory": True, "done": False},
            ]),
            json.dumps([
                {"id": "EV-9088", "name": "chiller02_timescale_7d_trace.csv", "type": "Telemetry Export", "size": "1.2 MB", "sha256": "c9041b87d32a115e09f4432a881c002e4a11"},
            ]),
            json.dumps([
                {"ts": iso_now(-54), "actor": "CST-FDD-Engine", "note": "Rule BRICK-CH-014 triggered + propagated blast radius to 2 downstream nodes."},
                {"ts": iso_now(-42), "actor": "M. Lindner", "note": "Acknowledged; technician en route to L2 mechanical penthouse."},
            ]),
        ),
        (
            "INC-2026-0889",
            "SITE-VIE02",
            "Surgical Wing AHU OR-2 Stuck Outdoor Damper · Pressure Warning",
            "hvac",
            "P2",
            58,
            "ACKED",
            6,
            83.3,
            "Surgical Roof Deck · OR-2",
            "AST-VIE-AHU2",
            "SOP-MED-012",
            0.87,
            "Brick FDD rule detected 18.5% divergence between damper actuator command (65%) and position feedback (46.5%). Positive-pressure cascade currently maintained via VFD fan boost (+14% energy draw).",
            "Dr. H. Novak (Plant Eng.)",
            iso_now(-130),
            iso_now(-110),
            None,
            0,
            json.dumps([
                {"ts": iso_now(-132), "source": "VIE/AHU-OR2", "type": "fdd.damper.stuck", "detail": "Cmd 65% vs Pos 46.5% sustained >30m"},
                {"ts": iso_now(-125), "source": "VIE/AHU-OR2", "type": "telemetry.power.spike", "detail": "Supply fan VFD compensating +14.2% kW"},
            ]),
            json.dumps([
                {"id": "st1", "text": "Confirm OR-2 differential pressure remains ≥ +15 Pa (no clinical hazard)", "mandatory": True, "done": True},
                {"id": "st2", "text": "Schedule actuator linkage inspection between surgeries", "mandatory": True, "done": False},
            ]),
            json.dumps([]),
            json.dumps([
                {"ts": iso_now(-130), "actor": "CST-FDD-Engine", "note": "Flagged simultaneous fan over-speed & damper deviation."},
                {"ts": iso_now(-118), "actor": "Dr. H. Novak", "note": "OR schedule checked; maintenance slot locked for 19:00 CET."},
            ]),
        ),
        (
            "INC-2026-0888",
            "SITE-FRA01",
            "Bio-Secure Lab Door 2.14 Held Open Past 90s SLA",
            "security",
            "P2",
            49,
            "OPEN",
            3,
            66.7,
            "Floor L1 · West Lab Wing",
            "AST-DOOR-LAB2",
            "SOP-SEC-021",
            0.85,
            "Door contact remained open 94 seconds following valid staff badge swipe (equipment cart delivery likely). Local sounder active; no tailgating alarm triggered.",
            "Unassigned · Shift Alpha",
            iso_now(-9),
            iso_now(-4),
            None,
            0,
            json.dumps([
                {"ts": iso_now(-11), "source": "CTRL02/LAB-214", "type": "access.granted", "detail": "Valid badge swiped"},
                {"ts": iso_now(-9), "source": "CTRL02/LAB-214", "type": "door.held_open", "detail": "Open duration 94s (threshold 60s)"},
            ]),
            json.dumps([
                {"id": "st1", "text": "Call Lab 2.14 intercom to confirm authorized equipment transfer", "mandatory": True, "done": False},
                {"id": "st2", "text": "Confirm door contact returns to SECURED state", "mandatory": True, "done": False},
            ]),
            json.dumps([]),
            json.dumps([
                {"ts": iso_now(-9), "actor": "CST-Rule-Engine", "note": "Escalated after 90s door-held timer expiry."},
            ]),
        ),
        (
            "INC-2026-0887",
            "SITE-MUC04",
            "Legacy Loading Yard Camera #9 High Packet Loss & Unpatched CVE",
            "it_ot",
            "P3",
            36,
            "ACKED",
            11,
            90.9,
            "South Freight Gate",
            "AST-MUC-CAM9",
            "SOP-CYB-005",
            0.93,
            "Suppressed 11 flapping RTSP disconnect alerts into 1 diagnostic ticket. Device runs EOL firmware v1.4.2 flagged with CVE-2026-08819 (High) and is non-NDAA §889 compliant; hardware replacement recommended.",
            "IT/OT SecOps Team",
            iso_now(-310),
            iso_now(-250),
            None,
            0,
            json.dumps([
                {"ts": iso_now(-310), "source": "MUC/CAM-YD09", "type": "stream.flap", "detail": "11 reconnects in 20m · 6.4% packet loss"},
            ]),
            json.dumps([
                {"id": "st1", "text": "Verify camera isolated on zero-egress OT VLAN 40", "mandatory": True, "done": True},
                {"id": "st2", "text": "Raise CapEx replacement ticket with NDAA-compliant model", "mandatory": False, "done": False},
            ]),
            json.dumps([]),
            json.dumps([
                {"ts": iso_now(-310), "actor": "CST-Flap-Suppressor", "note": "Consolidated 11 disconnects into single health case."},
            ]),
        ),
    ]
    conn.executemany(
        """INSERT INTO incidents VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
        incidents,
    )

    # 4. Seed 4 Predictive Maintenance Alerts
    pred_alerts = [
        (
            "PRD-001", "SITE-FRA01", "AST-CHILLER-02", "Centrifugal Chiller #02 (North)", "brick:Chiller",
            "BRICK-CH-014 · Compressor Bearing Wear Signature", "CRITICAL", 78.4, 91.2, 97.6, 12, 19, 28,
            42800, 1840,
            json.dumps([
                {"feature": "High-Freq Bearing Vibration RMS (7.8 mm/s)", "weight": 0.48},
                {"feature": "Oil Sump Temp Delta (+6.4 °C vs spec)", "weight": 0.31},
                {"feature": "Motor Winding Current Harmonics (3rd)", "weight": 0.14},
                {"feature": "Runtime Hours Since Overhaul (18,420 h)", "weight": 0.07},
            ]),
            json.dumps([
                {"day": 0, "prob": 12, "p10": 8, "p90": 18},
                {"day": 10, "prob": 34, "p10": 24, "p90": 47},
                {"day": 19, "prob": 58, "p10": 42, "p90": 72},
                {"day": 30, "prob": 78, "p10": 63, "p90": 89},
                {"day": 45, "prob": 86, "p10": 74, "p90": 95},
                {"day": 60, "prob": 91, "p10": 82, "p90": 98},
                {"day": 90, "prob": 98, "p10": 91, "p90": 99},
            ]),
            "DRAFT", None, iso_now(-180),
        ),
        (
            "PRD-002", "SITE-VIE02", "AST-VIE-AHU2", "Surgical Suite OR-2 AHU", "brick:AHU",
            "BRICK-AHU-031 · Outdoor Air Damper Actuator Slip", "WARNING", 46.2, 68.0, 82.5, 22, 37, 54,
            11400, 920,
            json.dumps([
                {"feature": "Cmd vs Feedback Divergence (18.5%)", "weight": 0.54},
                {"feature": "Supply Fan VFD Compensation (+14.2%)", "weight": 0.27},
                {"feature": "Mixed-Air Temp Hunting Oscillations", "weight": 0.19},
            ]),
            json.dumps([
                {"day": 0, "prob": 6, "p10": 3, "p90": 11},
                {"day": 15, "prob": 22, "p10": 14, "p90": 33},
                {"day": 30, "prob": 46, "p10": 33, "p90": 60},
                {"day": 45, "prob": 59, "p10": 44, "p90": 73},
                {"day": 60, "prob": 68, "p10": 54, "p90": 81},
                {"day": 90, "prob": 83, "p10": 70, "p90": 92},
            ]),
            "SYNCED_SAP", "SAP-PM-440918", iso_now(-420),
        ),
        (
            "PRD-003", "SITE-FRA01", "AST-AHU-04", "Air Handling Unit #04 (Data Hall)", "brick:AHU",
            "BRICK-AHU-009 · Cooling Coil Fouling / ΔT Degradation", "WARNING", 31.5, 52.8, 71.0, 35, 56, 79,
            8600, 1290,
            json.dumps([
                {"feature": "Chilled Water Delta-T Drop (4.6 vs 6.8 °C)", "weight": 0.51},
                {"feature": "Airside Differential Pressure (+38 Pa)", "weight": 0.32},
                {"feature": "Valve Position Saturated >92%", "weight": 0.17},
            ]),
            json.dumps([
                {"day": 0, "prob": 4, "p10": 2, "p90": 8},
                {"day": 15, "prob": 14, "p10": 8, "p90": 22},
                {"day": 30, "prob": 32, "p10": 21, "p90": 44},
                {"day": 60, "prob": 53, "p10": 39, "p90": 68},
                {"day": 90, "prob": 71, "p10": 56, "p90": 84},
            ]),
            "DRAFT", None, iso_now(-720),
        ),
        (
            "PRD-004", "SITE-LON03", "AST-LON-UPS4", "Pod B Rotary UPS Bank 4", "brick:UPS",
            "BRICK-UPS-004 · Cell String #3 Impedance Drift", "ADVISORY", 14.0, 26.4, 41.8, 78, 118, 165,
            28500, 310,
            json.dumps([
                {"feature": "Internal Cell Impedance (+11.2% vs ref)", "weight": 0.62},
                {"feature": "Float Charge Temp Rise (+1.9 °C)", "weight": 0.25},
                {"feature": "Discharge Cycle Count (48 cycles)", "weight": 0.13},
            ]),
            json.dumps([
                {"day": 0, "prob": 2, "p10": 1, "p90": 4},
                {"day": 30, "prob": 14, "p10": 8, "p90": 22},
                {"day": 60, "prob": 26, "p10": 16, "p90": 38},
                {"day": 90, "prob": 42, "p10": 28, "p90": 57},
            ]),
            "DRAFT", None, iso_now(-1440),
        ),
    ]
    conn.executemany(
        """INSERT INTO predictive_alerts VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
        pred_alerts,
    )

    # 5. Seed 3 Automation Workflows (DAGs)
    workflows = [
        (
            "WF-SEC-104", "Perimeter Compound Intrusion Playbook", "v3.2",
            "Correlates fence vibration + badge denial + thermal person bbox, opens WebRTC tile, alerts patrol via F24, and pauses at mandatory 4-Eyes FIDO2 gate before any Tier 3 zone lockdown.",
            "ON incident.created WHERE domain='security' AND risk_score>=80",
            3, 1, 1, 18, iso_now(-18),
            json.dumps([
                {"id": "n1", "x": 36, "y": 110, "type": "trigger", "tier": 0, "title": "Correlated P1 Event", "sub": "Risk ≥ 80 · Perimeter"},
                {"id": "n2", "x": 215, "y": 110, "type": "ai", "tier": 0, "title": "AI Context Enrich", "sub": "GNN + Badge History"},
                {"id": "n3", "x": 395, "y": 48, "type": "action", "tier": 1, "title": "Lock Video Clip", "sub": "T−30s..+120s · Blur"},
                {"id": "n4", "x": 395, "y": 172, "type": "notify", "tier": 1, "title": "Dispatch F24 / Teams", "sub": "Patrol + On-Call Shift"},
                {"id": "n5", "x": 585, "y": 110, "type": "approval", "tier": 3, "title": "4-Eyes FIDO2 Gate", "sub": "2× Supervisors · 180s TTL"},
                {"id": "n6", "x": 775, "y": 110, "type": "command", "tier": 3, "title": "Lock Zone B Gates", "sub": "Fail-Safe Egress Intact"},
            ]),
            json.dumps([
                {"from": "n1", "to": "n2", "label": "<150ms"},
                {"from": "n2", "to": "n3", "label": "Conf ≥ 0.85"},
                {"from": "n2", "to": "n4", "label": "SLA Alert"},
                {"from": "n3", "to": "n5", "label": "Evidence Ready"},
                {"from": "n4", "to": "n5", "label": "Escalated"},
                {"from": "n5", "to": "n6", "label": "2× Signed"},
            ]),
        ),
        (
            "WF-FAC-208", "Chiller Pre-Failure Thermal Protection", "v2.1",
            "Detects Chiller RMS vibration anomaly + downstream Data Hall ΔT drift, drafts SAP PM ticket automatically, notifies facilities lead, and requires approval before bounded setpoint adjustment.",
            "ON fdd.alert WHERE brick_class='brick:Chiller' AND prob_30d>=70",
            2, 1, 1, 7, iso_now(-54),
            json.dumps([
                {"id": "n1", "x": 45, "y": 110, "type": "trigger", "tier": 0, "title": "FDD Anomaly Rule", "sub": "BRICK-CH-014 ≥ 70%"},
                {"id": "n2", "x": 240, "y": 110, "type": "ai", "tier": 0, "title": "Blast-Radius Graph", "sub": "Trace Downstream Zones"},
                {"id": "n3", "x": 435, "y": 55, "type": "action", "tier": 1, "title": "Draft SAP PM Order", "sub": "Priority 1 · Bearings"},
                {"id": "n4", "x": 435, "y": 165, "type": "notify", "tier": 1, "title": "Page Facilities Lead", "sub": "SMS + Mobile Push"},
                {"id": "n5", "x": 640, "y": 110, "type": "command", "tier": 2, "title": "Pre-Cool −1.5 °C", "sub": "Bounded ±1.5 °C Opt-In"},
            ]),
            json.dumps([
                {"from": "n1", "to": "n2", "label": "120ms"},
                {"from": "n2", "to": "n3", "label": "Auto-Draft"},
                {"from": "n2", "to": "n4", "label": "On-Call"},
                {"from": "n3", "to": "n5", "label": "If Approved"},
            ]),
        ),
        (
            "WF-REG-001", "KRITIS-DachG / NIS2 24h Compliance Timer", "v1.4",
            "Automatically starts durable Temporal 24-hour reporting countdown on P1 critical-infrastructure events, compiles signed evidence archive, and alerts CISO at T−12h, T−4h, and T−1h.",
            "ON incident.created WHERE kritis_applicable=true AND severity='P1'",
            1, 1, 1, 4, iso_now(-18),
            json.dumps([
                {"id": "n1", "x": 50, "y": 110, "type": "trigger", "tier": 0, "title": "KRITIS P1 Flagged", "sub": "CER / BSIG Scope"},
                {"id": "n2", "x": 250, "y": 110, "type": "ai", "tier": 0, "title": "Draft BBK/BSI XML", "sub": "Grounded Copilot RAG"},
                {"id": "n3", "x": 460, "y": 110, "type": "notify", "tier": 1, "title": "CISO Escalation", "sub": "T−12h / T−4h / T−1h"},
                {"id": "n4", "x": 670, "y": 110, "type": "action", "tier": 1, "title": "Seal WORM Bundle", "sub": "SHA-256 + Merkle Root"},
            ]),
            json.dumps([
                {"from": "n1", "to": "n2", "label": "Immediate"},
                {"from": "n2", "to": "n3", "label": "Durable Timer"},
                {"from": "n3", "to": "n4", "label": "Human Sign-off"},
            ]),
        ),
    ]
    conn.executemany(
        """INSERT INTO workflows VALUES (?,?,?,?,?,?,?,?,?,?,?,?)""",
        workflows,
    )

    # 6. Seed 10 Marketplace Connectors (incl. clearly labeled conceptual Advancis AOP bridge!)
    connectors = [
        ("conn-mqtt5", "MQTT 5 & Sparkplug B Broker", "CST Core Team", "v2.4.0", "Open Protocol", "CERTIFIED", 1, 0, 0, "9/9 PASS", "0 CVEs", "8883 (mTLS)", "Included in Core Platform", "High-throughput IIoT & smart-sensor streaming with auto-birth discovery and QoS 1/2 backpressure.", json.dumps([{"pkg": "rumqttd", "ver": "0.19.0", "lic": "Apache-2.0"}, {"pkg": "openssl", "ver": "3.3.2", "lic": "Apache-2.0"}])),
        ("conn-opcua", "OPC UA Client & PubSub", "CST Core Team", "v2.2.1", "Open Protocol", "CERTIFIED", 1, 0, 0, "9/9 PASS", "0 CVEs", "4840 (Sign&Enc)", "Included in Core Platform", "Industrial PLC, SCADA, and open head-end ingestion supporting Basic256Sha256 X.509 mutual certs.", json.dumps([{"pkg": "asyncua", "ver": "1.1.5", "lic": "LGPL-3.0"}, {"pkg": "cryptography", "ver": "44.0.0", "lic": "Apache-2.0"}])),
        ("conn-bacnet", "BACnet/IP & BACnet/SC Gateway", "CST Core Team", "v2.1.4", "BMS / HVAC", "CERTIFIED", 1, 0, 0, "9/9 PASS", "0 CVEs", "47808 / 443", "Included in Core Platform", "WHO-IS auto-discovery, COV subscriptions, and AI-assisted Brick v1.4 ontology mapping for chillers & AHUs.", json.dumps([{"pkg": "bacpypes3", "ver": "0.0.99", "lic": "MIT"}, {"pkg": "pydantic", "ver": "2.10.2", "lic": "MIT"}])),
        ("conn-onvif", "ONVIF Profiles S / T / G / M", "CST Core Team", "v2.5.0", "CCTV / VMS", "CERTIFIED", 1, 0, 1, "9/9 PASS", "0 CVEs", "554 / 443 / UDP", "Included in Core Platform", "Metadata-first IP camera connector ingesting edge AI detections (Profile M) + on-demand WebRTC proxy.", json.dumps([{"pkg": "mediamtx", "ver": "1.9.3", "lic": "MIT"}, {"pkg": "pion-webrtc", "ver": "4.0.3", "lic": "MIT"}])),
        ("conn-modbus", "Modbus TCP / RTU Poller", "CST Core Team", "v1.9.0", "Power / OT", "CERTIFIED", 1, 0, 1, "9/9 PASS", "0 CVEs", "502 (TCP)", "Included in Core Platform", "Register template library for modular UPS, diesel generators, and PQ sub-meters with CRC checks.", json.dumps([{"pkg": "pymodbus", "ver": "3.7.4", "lic": "BSD-3"}])),
        ("conn-snmp3", "SNMP v3 & LLDP Topology", "CST Core Team", "v1.7.2", "IT / Network", "CERTIFIED", 1, 0, 1, "9/9 PASS", "0 CVEs", "161 / 162 (UDP)", "Included in Core Platform", "AuthPriv SHA-256/AES telemetry + read-only LLDP neighbor discovery feeding autonomous root-cause graphs.", json.dumps([{"pkg": "gosnmp", "ver": "1.38.0", "lic": "BSD-3"}])),
        ("conn-milestone", "Milestone XProtect Metadata Bridge", "CST Integrations", "v1.3.0", "CCTV / VMS", "VERIFIED", 0, 0, 1, "8/9 PASS", "0 CVEs", "443 / 8081", "Optional Add-on (MIP SDK)", "Streams alarms, bookmarks, and on-demand H.264/H.265 clips from existing XProtect Recording Servers.", json.dumps([{"pkg": "dotnet-runtime", "ver": "9.0.1", "lic": "MIT"}, {"pkg": "grpc-core", "ver": "2.67.0", "lic": "Apache-2.0"}])),
        ("conn-servicenow", "ServiceNow ITSM & CMMS Sync", "CST Integrations", "v1.6.1", "Enterprise IT", "CERTIFIED", 1, 0, 0, "9/9 PASS", "0 CVEs", "443 (HTTPS)", "Included in Enterprise", "Bi-directional incident & predictive maintenance work-order synchronization via OAuth2 REST & HMAC webhooks.", json.dumps([{"pkg": "httpx", "ver": "0.28.0", "lic": "BSD-3"}])),
        ("conn-sappm", "SAP Plant Maintenance (PM/S4)", "Partner · NexusOT", "v1.2.0", "Enterprise IT", "VERIFIED", 1, 0, 0, "8/9 PASS", "1 Low", "443 (OData)", "Marketplace · 80/20 Share", "Converts CST FDD & Weibull RUL alerts into scheduled SAP S/4HANA maintenance notifications.", json.dumps([{"pkg": "sap-odata-py", "ver": "1.4.0", "lic": "Apache-2.0"}])),
        ("conn-aop-proposed", "Advancis WinGuard AOP Bridge (Proposed)", "Clean-Room Spec", "SPEC-v0.1", "PSIM Coexistence", "CONCEPTUAL", 0, 1, 1, "PENDING AUTH", "N/A (Spec)", "Local Loopback / TLS", "NOT INTEGRATED · Requires Authorized AOP License & LCS", "PROPOSED FUTURE ARCHITECTURE ONLY. CST is NOT currently integrated with Advancis and assumes zero private API access. Any future connector must be built under an authorized Advancis AOP Developer Agreement strictly respecting Clause 4.7 non-substitution terms (additive analytics/twin layer only).", json.dumps([{"pkg": "clean-room-spec-only", "ver": "0.1.0", "lic": "Pending AOP Dev Agreement"}])),
    ]
    conn.executemany(
        """INSERT INTO connectors VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
        connectors,
    )

    # 7. Seed RBAC Roles Matrix
    roles = [
        ("role-exec", "Executive / Board Viewer", 8, "AAD_CST_EXECUTIVES", 1, 1, 0, 0, 0, 0, "Global · All 6 Sites (Aggregated)"),
        ("role-op", "24/7 SOC Operator (L1)", 26, "AAD_CST_SOC_L1", 1, 1, 1, 0, 0, 0, "Assigned Shift Region"),
        ("role-sup", "SOC Shift Supervisor (L2)", 9, "AAD_CST_SOC_SUPERVISOR", 1, 1, 1, 1, 1, 0, "Global · All 6 Sites"),
        ("role-fac", "Facilities / BMS Engineer", 14, "AAD_CST_FACILITIES", 1, 1, 1, 1, 0, 0, "HVAC / Power Domains Only"),
        ("role-ciso", "CISO / Security Admin", 4, "AAD_CST_CISO_ADMIN", 1, 1, 1, 1, 1, 0, "Global + Audit & IAM Config"),
        ("role-contractor", "External HVAC Contractor", 5, "SCIM_EXT_TEMP_30D", 1, 1, 0, 0, 0, 0, "FRA-01 Bldg B · Mon–Fri 08–18h"),
    ]
    conn.executemany(
        """INSERT INTO rbac_roles VALUES (?,?,?,?,?,?,?,?,?,?,?)""",
        roles,
    )

    # 8. Seed initial cryptographic SHA-256 hash-chained WORM audit entries
    seed_audits = [
        (-240, "system:bootstrap", "SYSTEM", "PLATFORM_INIT", "tenant:tnt_cst_global_01", {"mode": "demo_prototype", "en54_interlock": "HARDWIRED_READ_ONLY", "rls": "ENABLED"}, 0, None),
        (-130, "engine:fdd", "AI_ENGINE", "FDD_ALERT_CREATED", "AST-VIE-AHU2", {"rule": "BRICK-AHU-031", "divergence_pct": 18.5}, 0, None),
        (-118, "user:h.novak@cst.demo", "Facilities Engineer", "INCIDENT_ACKNOWLEDGED", "INC-2026-0889", {"site": "SITE-VIE02", "note": "OR maintenance window booked 19:00"}, 1, None),
        (-54, "engine:gnn", "AI_ENGINE", "INCIDENT_CORRELATED", "INC-2026-0890", {"raw_events": 9, "asset": "AST-CHILLER-02", "risk_score": 82}, 0, None),
        (-42, "user:m.lindner@cst.demo", "Facilities Lead", "WORKFLOW_TRIGGERED", "WF-FAC-208", {"incident": "INC-2026-0890", "tier": 1}, 1, None),
        (-18, "engine:gnn", "AI_ENGINE", "INCIDENT_CORRELATED", "INC-2026-0891", {"raw_events": 14, "site": "SITE-FRA01", "risk_score": 91, "kritis_24h": True}, 0, None),
        (-14, "user:k.weber@cst.demo", "SOC Operator", "SOP_STEP_COMPLETED", "INC-2026-0891", {"step": "st1", "camera": "CAM-B3-EXT"}, 1, None),
    ]
    for off, actor, role, action, target, payload, tier, app_id in seed_audits:
        append_audit(conn, actor, role, action, target, payload, tier=tier, approver_id=app_id, occurred_at=iso_now(off))

    conn.execute("INSERT INTO system_state VALUES ('kafka_lag_msgs', '14')")
    conn.execute("INSERT INTO system_state VALUES ('timescale_compression_ratio', '10.4')")
    conn.execute("INSERT INTO system_state VALUES ('copilot_mode', 'SOVEREIGN_VLLM_READ_ONLY')")

    seed_users(conn)
    conn.commit()
    conn.close()
