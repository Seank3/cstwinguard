"""Password hashing, session-token and TOTP primitives for CST Enterprise V2.0.

- Passwords: Argon2id (argon2-cffi). Plaintext passwords are never stored.
- Session / reset / MFA / WS-ticket tokens: high-entropy secrets, stored only
  as SHA-256 hashes in the database, so a database leak does not leak usable
  tokens. Lookup compares hashes, never plaintext.
- TOTP secrets: encrypted at rest with Fernet when CST_TOTP_ENCRYPTION_KEY is
  configured (required in production). In local development without a key the
  secret is stored with an explicit ``plain-dev:`` marker and a startup
  warning is emitted — that fallback can never happen in production because
  config validation refuses to start there without a key.
"""
from __future__ import annotations

import hashlib
import hmac
import logging
import secrets
from typing import Optional

import pyotp
from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from cryptography.fernet import Fernet, InvalidToken

from config import get_settings

log = logging.getLogger("cst.security")

_ph = PasswordHasher(time_cost=3, memory_cost=64 * 1024, parallelism=2, hash_len=32, salt_len=16)
# A real Argon2 hash of a throwaway value, used to spend equivalent time when a
# username does not exist (reduces user-enumeration timing signals).
_DUMMY_HASH = _ph.hash("cst-dummy-constant-for-timing")


def hash_password(password: str) -> str:
    return _ph.hash(password)


def verify_password(password: str, stored_hash: str) -> bool:
    if not stored_hash:
        return False
    try:
        return _ph.verify(stored_hash, password)
    except (VerifyMismatchError, Exception):
        return False


def verify_password_dummy(password: str) -> None:
    """Spend hashing time for unknown users; always returns False."""
    try:
        _ph.verify(_DUMMY_HASH, password)
    except Exception:
        pass


def needs_rehash(stored_hash: str) -> bool:
    try:
        return _ph.check_needs_rehash(stored_hash)
    except Exception:
        return False


def new_token(nbytes: int = 32) -> str:
    return secrets.token_urlsafe(nbytes)


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def tokens_match(stored_hash: str, presented_token: str) -> bool:
    return hmac.compare_digest(stored_hash or "", hash_token(presented_token))


def _fernet() -> Optional[Fernet]:
    key = get_settings().totp_encryption_key
    if not key:
        return None
    return Fernet(key.encode("utf-8"))


def encrypt_totp_secret(secret: str) -> str:
    f = _fernet()
    if f is None:
        log.warning("Storing TOTP secret WITHOUT encryption (dev fallback; set CST_TOTP_ENCRYPTION_KEY)")
        return "plain-dev:" + secret
    return "fernet:" + f.encrypt(secret.encode("utf-8")).decode("utf-8")


def decrypt_totp_secret(stored: str) -> str:
    if stored.startswith("plain-dev:"):
        return stored[len("plain-dev:"):]
    if stored.startswith("fernet:"):
        f = _fernet()
        if f is None:
            raise RuntimeError("CST_TOTP_ENCRYPTION_KEY is required to read stored TOTP secrets")
        try:
            return f.decrypt(stored[len("fernet:"):].encode("utf-8")).decode("utf-8")
        except InvalidToken as exc:
            raise RuntimeError("Stored TOTP secret cannot be decrypted (wrong CST_TOTP_ENCRYPTION_KEY?)") from exc
    return stored


def new_totp_secret() -> str:
    return pyotp.random_base32()


def totp_provisioning_uri(secret: str, account_name: str, issuer: str = "CST Platform") -> str:
    return pyotp.TOTP(secret).provisioning_uri(name=account_name, issuer_name=issuer)


def verify_totp(secret: str, code: str) -> bool:
    code = (code or "").strip().replace(" ", "")
    if not code.isdigit() or len(code) != 6:
        return False
    try:
        return pyotp.TOTP(secret).verify(code, valid_window=1)
    except Exception:
        return False


def validate_password_policy(password: str) -> Optional[str]:
    """Return an error message, or None if the password is acceptable."""
    if password is None or len(password) < 12:
        return "Password must be at least 12 characters long."
    if len(password) > 256:
        return "Password must be at most 256 characters long."
    return None
