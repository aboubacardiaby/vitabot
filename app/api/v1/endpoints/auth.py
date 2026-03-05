"""VitaBot — Authentication Endpoints"""

from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException, status, Request
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select

from app.db.session import get_db
from app.models.models import User
from app.schemas.schemas import LoginRequest, TokenResponse, UserCreate, UserResponse, RefreshRequest
from app.core.security import (
    verify_password, hash_password, create_access_token,
    create_refresh_token, decode_token, encrypt_phi
)
from app.core.config import settings
from app.services.audit_alert_service import AuditService
from app.core.dependencies import get_client_ip, get_user_agent

router = APIRouter(prefix="/auth", tags=["Authentication"])


@router.post("/login", response_model=TokenResponse)
async def login(
    body: LoginRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    """Authenticate a user and return JWT access + refresh tokens."""
    result = await db.execute(select(User).where(User.username == body.username))
    user = result.scalar_one_or_none()

    success = bool(user and verify_password(body.password, user.hashed_password) and user.is_active)

    await AuditService.log(
        db,
        action="LOGIN",
        user_id=user.id if user else None,
        user_role=user.role if user else None,
        resource_type="auth",
        description=f"Login attempt for '{body.username}'",
        ip_address=get_client_ip(request),
        user_agent=get_user_agent(request),
        status_code=200 if success else 401,
        success=success,
    )

    if not success:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid credentials.")

    user.last_login = datetime.now(timezone.utc)
    db.add(user)

    return TokenResponse(
        access_token=create_access_token(user.id),
        refresh_token=create_refresh_token(user.id),
        token_type="bearer",
        expires_in=settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
        role=user.role,
    )


@router.post("/refresh", response_model=TokenResponse)
async def refresh_token(body: RefreshRequest, db: AsyncSession = Depends(get_db)):
    """Exchange a refresh token for a new access token."""
    payload = decode_token(body.refresh_token)
    if payload.get("type") != "refresh":
        raise HTTPException(status_code=400, detail="Invalid token type.")
    result = await db.execute(select(User).where(User.id == payload["sub"]))
    user = result.scalar_one_or_none()
    if not user or not user.is_active:
        raise HTTPException(status_code=401, detail="User inactive.")
    return TokenResponse(
        access_token=create_access_token(user.id),
        refresh_token=create_refresh_token(user.id),
        token_type="bearer",
        expires_in=settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
        role=user.role,
    )


@router.post("/register", response_model=UserResponse, status_code=201)
async def register(body: UserCreate, db: AsyncSession = Depends(get_db)):
    """Register a new healthcare professional account."""
    existing = await db.execute(select(User).where(User.username == body.username))
    if existing.scalar_one_or_none():
        raise HTTPException(status_code=409, detail="Username already taken.")

    import uuid
    user = User(
        id=str(uuid.uuid4()),
        username=body.username,
        email_encrypted=encrypt_phi(body.email),
        full_name_enc=encrypt_phi(body.full_name),
        hashed_password=hash_password(body.password),
        role=body.role,
        department=body.department,
        license_number=encrypt_phi(body.license_number) if body.license_number else None,
    )
    db.add(user)
    await db.flush()

    await AuditService.log(db, "REGISTER", user_id=user.id, user_role=user.role,
                           resource_type="user", resource_id=user.id,
                           description=f"New user registered: {user.username}")

    from app.core.security import decrypt_phi
    return UserResponse(
        id=user.id, username=user.username,
        full_name=decrypt_phi(user.full_name_enc),
        role=user.role, department=user.department,
        is_active=user.is_active, last_login=user.last_login,
        created_at=user.created_at,
    )
