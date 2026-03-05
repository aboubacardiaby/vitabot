"""
VitaBot — Security Module
JWT token management, password hashing, and field-level data encryption
for HIPAA-compliant handling of Protected Health Information (PHI).
"""

from datetime import datetime, timedelta, timezone
from typing import Optional, Any
import base64
import hashlib
import hmac
import secrets

import bcrypt as _bcrypt
from jose import JWTError, jwt
from cryptography.fernet import Fernet
from fastapi import HTTPException, status
from fastapi.security import HTTPBearer

from app.core.config import settings

# ── Bearer token scheme ───────────────────────────────────────────────────────
# HTTPBearer renders a simple "paste your token" dialog in Swagger UI,
# which is correct for this API (login is a JSON endpoint, not OAuth2 form flow).
oauth2_scheme = HTTPBearer()


def hash_password(password: str) -> str:
    """Hash a plain-text password using bcrypt (direct, compatible with bcrypt 5.x)."""
    pw_bytes = password.encode("utf-8")[:72]  # bcrypt max is 72 bytes
    return _bcrypt.hashpw(pw_bytes, _bcrypt.gensalt(rounds=12)).decode("utf-8")


def verify_password(plain: str, hashed: str) -> bool:
    """Verify a plain-text password against its bcrypt hash."""
    pw_bytes = plain.encode("utf-8")[:72]
    try:
        return _bcrypt.checkpw(pw_bytes, hashed.encode("utf-8"))
    except Exception:
        return False


# ── JWT tokens ────────────────────────────────────────────────────────────────
def create_access_token(subject: Any, expires_delta: Optional[timedelta] = None) -> str:
    """Create a signed JWT access token."""
    expire = datetime.now(timezone.utc) + (
        expires_delta or timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)
    )
    payload = {"sub": str(subject), "exp": expire, "type": "access", "iat": datetime.now(timezone.utc)}
    return jwt.encode(payload, settings.SECRET_KEY, algorithm=settings.ALGORITHM)


def create_refresh_token(subject: Any) -> str:
    """Create a longer-lived refresh token."""
    expire = datetime.now(timezone.utc) + timedelta(days=settings.REFRESH_TOKEN_EXPIRE_DAYS)
    payload = {"sub": str(subject), "exp": expire, "type": "refresh"}
    return jwt.encode(payload, settings.SECRET_KEY, algorithm=settings.ALGORITHM)


def decode_token(token: str) -> dict:
    """Decode and validate a JWT token. Raises HTTPException on failure."""
    credentials_exception = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Could not validate credentials",
        headers={"WWW-Authenticate": "Bearer"},
    )
    try:
        payload = jwt.decode(token, settings.SECRET_KEY, algorithms=[settings.ALGORITHM])
        subject: str = payload.get("sub")
        if subject is None:
            raise credentials_exception
        return payload
    except JWTError:
        raise credentials_exception


# ── M2M Client Credentials ───────────────────────────────────────────────────
def generate_client_id(prefix: str) -> str:
    """Generate a unique client ID: '<prefix>_<16 hex chars>'."""
    return f"{prefix}_{secrets.token_hex(8)}"


def generate_client_secret() -> str:
    """Generate a cryptographically random client secret (~40 URL-safe chars, 240 bits entropy)."""
    return secrets.token_urlsafe(30)


def create_client_token(client_id: str, role: str) -> str:
    """Create a short-lived JWT for M2M authentication with token_type='client' claim."""
    expire = datetime.now(timezone.utc) + timedelta(minutes=settings.CLIENT_TOKEN_EXPIRE_MINUTES)
    payload = {
        "sub": client_id,
        "exp": expire,
        "iat": datetime.now(timezone.utc),
        "type": "access",
        "token_type": "client",
    }
    return jwt.encode(payload, settings.SECRET_KEY, algorithm=settings.ALGORITHM)


# ── Field-level encryption for PHI ───────────────────────────────────────────
def _get_fernet() -> Fernet:
    """Derive a stable Fernet key from the application secret."""
    raw = hashlib.sha256(settings.DATA_ENCRYPTION_KEY.encode()).digest()
    key = base64.urlsafe_b64encode(raw)
    return Fernet(key)


def encrypt_phi(value: str) -> str:
    """Encrypt a PHI string (names, MRNs, contact info) using AES-128-CBC via Fernet."""
    if not value:
        return value
    return _get_fernet().encrypt(value.encode()).decode()


def decrypt_phi(token: str) -> str:
    """Decrypt an encrypted PHI field."""
    if not token:
        return token
    try:
        return _get_fernet().decrypt(token.encode()).decode()
    except Exception:
        return "[DECRYPTION_ERROR]"


# ── HMAC data integrity ───────────────────────────────────────────────────────
def sign_payload(data: str) -> str:
    """Produce an HMAC-SHA256 signature for an audit record."""
    return hmac.new(
        settings.SECRET_KEY.encode(),
        data.encode(),
        hashlib.sha256
    ).hexdigest()


def verify_signature(data: str, signature: str) -> bool:
    """Verify an HMAC signature for tamper detection."""
    expected = sign_payload(data)
    return hmac.compare_digest(expected, signature)
