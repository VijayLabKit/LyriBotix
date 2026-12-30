"""
LyriBotix - TOTP two-factor authentication helpers (dependency free).

Implements RFC 6238 time-based one-time passwords with SHA-1, 30 second
steps and 6 digits. Compatible with standard authenticator apps.
"""

import base64
import hashlib
import hmac
import secrets
import struct
import time
import urllib.parse
from typing import Optional

STEP_SECONDS = 30
DIGITS = 6
ISSUER = "LyriBotix"


def generate_secret() -> str:
    raw = secrets.token_bytes(20)
    return base64.b32encode(raw).decode("ascii").rstrip("=")


def _decode_secret(secret: str) -> bytes:
    padded = secret.strip().upper().replace(" ", "")
    padded += "=" * (-len(padded) % 8)
    return base64.b32decode(padded, casefold=True)


def totp_code(secret: str, for_time: Optional[int] = None, step: int = STEP_SECONDS, digits: int = DIGITS) -> str:
    counter = int((time.time() if for_time is None else for_time) // step)
    msg = struct.pack(">Q", counter)
    digest = hmac.new(_decode_secret(secret), msg, hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    truncated = struct.unpack(">I", digest[offset:offset + 4])[0] & 0x7FFFFFFF
    return str(truncated % (10 ** digits)).zfill(digits)


def verify_totp(secret: str, code: str, window: int = 1, for_time: Optional[int] = None) -> bool:
    if not secret or not code:
        return False
    cleaned = str(code).replace(" ", "").strip()
    if not cleaned.isdigit() or len(cleaned) != DIGITS:
        return False
    now = time.time() if for_time is None else for_time
    for offset in range(-window, window + 1):
        candidate = totp_code(secret, for_time=now + offset * STEP_SECONDS)
        if hmac.compare_digest(candidate, cleaned):
            return True
    return False


def otpauth_uri(secret: str, account_email: str) -> str:
    label = urllib.parse.quote(f"{ISSUER}:{account_email or 'account'}")
    params = urllib.parse.urlencode({
        "secret": secret,
        "issuer": ISSUER,
        "algorithm": "SHA1",
        "digits": DIGITS,
        "period": STEP_SECONDS,
    })
    return f"otpauth://totp/{label}?{params}"


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def new_token(nbytes: int = 32) -> str:
    return secrets.token_urlsafe(nbytes)
