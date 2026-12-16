"""Central, fail-closed configuration for CST Platform Enterprise V2.0.

All settings come from the environment (see ``.env.example``). Nothing secret
is ever hard-coded. In production (``CST_ENV=production``) the application
refuses to start unless the security-critical settings are present — an
insecure default must never silently become a production default.

Defaults preserve the original prototype behaviour for *local development*
only (localhost origins, SQLite file, demo mode off unless requested).
"""
from __future__ import annotations

import os
from dataclasses import dataclass, field
from urllib.parse import urlparse


def _bool(name: str, default: bool = False) -> bool:
    raw = os.environ.get(name)
    if raw is None or raw.strip() == "":
        return default
    return raw.strip().lower() in ("1", "true", "yes", "on")


def _csv(name: str, default: list[str]) -> list[str]:
    raw = os.environ.get(name, "").strip()
    if not raw:
        return list(default)
    return [item.strip() for item in raw.split(",") if item.strip()]


_DEV_ORIGINS = [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:8000",
    "http://127.0.0.1:8000",
]


@dataclass(frozen=True)
class Settings:
    env: str = "development"
    demo_mode: bool = False
    database_url: str = ""  # CST_DATABASE_URL — takes precedence over db_path
    db_path: str = ""
    allowed_origins: list[str] = field(default_factory=list)
    session_cookie_secure: bool = False
    session_ttl_hours: int = 12
    audit_hmac_key: str = ""
    audit_key_id: str = "default"
    totp_encryption_key: str = ""  # Fernet key (python -m cryptography.fernet)
    webauthn_rp_id: str = ""
    webauthn_rp_name: str = "CST Platform"
    webauthn_origins: list[str] = field(default_factory=list)
    bootstrap_admin_username: str = ""
    bootstrap_admin_password: str = ""
    bootstrap_admin_display_name: str = ""
    seed_password: str = ""  # demo-mode seed users only

    @property
    def is_production(self) -> bool:
        return self.env == "production"

    @property
    def is_postgres(self) -> bool:
        return self.database_url.startswith(("postgres://", "postgresql://"))

    def resolved_rp_id(self) -> str:
        if self.webauthn_rp_id:
            return self.webauthn_rp_id
        for origin in self.webauthn_origins or self.allowed_origins:
            host = urlparse(origin).hostname
            if host:
                return host
        return "localhost"

    def resolved_webauthn_origins(self) -> list[str]:
        if self.webauthn_origins:
            return self.webauthn_origins
        return [o for o in self.allowed_origins if o.startswith(("http://", "https://"))]


def get_settings() -> Settings:
    env = os.environ.get("CST_ENV", "development").strip().lower()
    is_prod = env == "production"
    origins = _csv("CST_ALLOWED_ORIGINS", _DEV_ORIGINS)
    return Settings(
        env=env,
        demo_mode=_bool("CST_DEMO_MODE", False),
        database_url=os.environ.get("CST_DATABASE_URL", "").strip(),
        db_path=os.environ.get(
            "CST_DB_PATH",
            os.path.join(os.path.dirname(__file__), "cst_demo.db"),
        ),
        allowed_origins=origins,
        session_cookie_secure=_bool("CST_SESSION_COOKIE_SECURE", is_prod),
        session_ttl_hours=int(os.environ.get("CST_SESSION_TTL_HOURS", "12") or "12"),
        audit_hmac_key=os.environ.get("CST_AUDIT_HMAC_KEY", "").strip(),
        audit_key_id=os.environ.get("CST_AUDIT_KEY_ID", "default").strip() or "default",
        totp_encryption_key=os.environ.get("CST_TOTP_ENCRYPTION_KEY", "").strip(),
        webauthn_rp_id=os.environ.get("CST_WEBAUTHN_RP_ID", "").strip(),
        webauthn_rp_name=os.environ.get("CST_WEBAUTHN_RP_NAME", "CST Platform").strip() or "CST Platform",
        webauthn_origins=_csv("CST_WEBAUTHN_ORIGINS", ["http://localhost:5173", "http://localhost:8000"] if not is_prod else []),
        bootstrap_admin_username=os.environ.get("CST_BOOTSTRAP_ADMIN_USERNAME", "").strip(),
        bootstrap_admin_password=os.environ.get("CST_BOOTSTRAP_ADMIN_PASSWORD", ""),
        bootstrap_admin_display_name=os.environ.get("CST_BOOTSTRAP_ADMIN_DISPLAY_NAME", "").strip(),
        seed_password=os.environ.get("CST_SEED_PASSWORD", ""),
    )


def validate_runtime_production(settings: Settings) -> None:
    """Raise with a clear message if production settings are unsafe/incomplete."""
    if not settings.is_production:
        return
    problems: list[str] = []
    if settings.demo_mode:
        problems.append("CST_DEMO_MODE must be off in production (demo reset / simulated-tamper endpoints stay disabled)")
    if not settings.allowed_origins or "*" in settings.allowed_origins:
        problems.append("CST_ALLOWED_ORIGINS must list explicit trusted origins in production (never '*')")
    if not settings.is_postgres:
        problems.append("CST_DATABASE_URL must point to PostgreSQL in production (SQLite is dev/demo only)")
    if len(settings.audit_hmac_key) < 32:
        problems.append("CST_AUDIT_HMAC_KEY must be set to at least 32 characters in production (audit checkpoint signing)")
    if not settings.totp_encryption_key:
        problems.append("CST_TOTP_ENCRYPTION_KEY must be set in production (TOTP secrets are stored encrypted)")
    if not settings.session_cookie_secure:
        problems.append("CST_SESSION_COOKIE_SECURE must be true in production (HTTPS required)")
    if problems:
        raise RuntimeError(
            "CST production configuration is incomplete/unsafe:\n- " + "\n- ".join(problems)
        )


def validate_runtime_dev(settings: Settings) -> list[str]:
    """Return warnings (never raises) for development-mode misconfigurations."""
    warnings: list[str] = []
    if "*" in settings.allowed_origins:
        warnings.append("CST_ALLOWED_ORIGINS contains '*' — wildcard CORS is a development-only setting")
    if not settings.audit_hmac_key:
        warnings.append("CST_AUDIT_HMAC_KEY not set — audit checkpoints will use an ephemeral dev key and must not be trusted across restarts")
    if not settings.totp_encryption_key:
        warnings.append("CST_TOTP_ENCRYPTION_KEY not set — TOTP secrets stored with dev-only plaintext marker")
    return warnings
