"""VitaBot — OAuth2 Client Credentials (M2M) Endpoints

Implements RFC 6749 §4.4 Client Credentials Grant for robot units,
hospital systems, and third-party integrations.
"""

from typing import List
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, Form, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select

from app.db.session import get_db
from app.models.models import APIClient
from app.schemas.schemas import (
    ClientTokenResponse, APIClientCreate, APIClientResponse, APIClientCreatedResponse,
)
from app.core.dependencies import require_admin, get_audit_user_id
from app.core.security import (
    generate_client_id, generate_client_secret, create_client_token,
    hash_password, verify_password,
)
from app.services.audit_alert_service import AuditService
from app.core.config import settings

router = APIRouter(prefix="/auth", tags=["M2M Auth"])

# Pre-computed dummy hash for constant-time auth (prevents timing-based client enumeration).
# Evaluated once at module load; bcrypt cost is paid here, not on every failed lookup.
_DUMMY_HASH: str = hash_password("vitabot_dummy_client_credential_placeholder_00")


# ── Token endpoint ────────────────────────────────────────────────────────────

@router.post("/token", response_model=ClientTokenResponse)
async def client_token(
    grant_type: str = Form(...),
    client_id: str = Form(...),
    client_secret: str = Form(...),
    db: AsyncSession = Depends(get_db),
):
    """
    OAuth2 Client Credentials Grant (RFC 6749 §4.4).
    Exchange client_id + client_secret for a short-lived Bearer token.
    No refresh token is issued for M2M flows.
    """
    if grant_type != "client_credentials":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Unsupported grant_type. Use 'client_credentials'.",
        )

    result = await db.execute(select(APIClient).where(APIClient.client_id == client_id))
    client = result.scalar_one_or_none()

    # Always run bcrypt even for nonexistent clients to prevent timing-based enumeration.
    secret_to_check = client.client_secret_hash if client else _DUMMY_HASH
    valid = verify_password(client_secret, secret_to_check)

    if not client or not valid or not client.is_active:
        await AuditService.log(
            db, "CLIENT_AUTH_FAILED",
            user_role="client",
            description=f"Failed M2M auth attempt for client_id={client_id}",
            success=False,
        )
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid client credentials.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    # Update last_used_at on successful auth
    client.last_used_at = datetime.now(timezone.utc)
    db.add(client)

    token = create_client_token(client.client_id, str(client.role))

    await AuditService.log(
        db, "CLIENT_TOKEN_ISSUED",
        user_role=str(client.role),
        description=f"M2M token issued to client '{client.name}' ({client.client_id})",
    )

    return ClientTokenResponse(
        access_token=token,
        token_type="bearer",
        expires_in=settings.CLIENT_TOKEN_EXPIRE_MINUTES * 60,
    )


# ── Client management (Admin only) ────────────────────────────────────────────

@router.post("/clients", response_model=APIClientCreatedResponse, status_code=201)
async def create_client(
    body: APIClientCreate,
    db: AsyncSession = Depends(get_db),
    current_user=Depends(require_admin),
):
    """
    Create a new API client for M2M access.
    The client_secret is returned ONCE — store it securely, it cannot be retrieved again.
    """
    plain_secret = generate_client_secret()
    client = APIClient(
        client_id=generate_client_id(settings.CLIENT_ID_PREFIX),
        client_secret_hash=hash_password(plain_secret),
        name=body.name,
        description=body.description,
        role=body.role,
        created_by=get_audit_user_id(current_user),
    )
    db.add(client)
    await db.flush()

    await AuditService.log(
        db, "CREATE",
        user_id=get_audit_user_id(current_user),
        user_role=str(current_user.role),
        resource_type="api_client",
        resource_id=client.id,
        description=f"API client created: {body.name} ({client.client_id})",
    )

    return APIClientCreatedResponse(
        id=client.id,
        client_id=client.client_id,
        name=client.name,
        description=client.description,
        role=str(client.role),
        is_active=client.is_active,
        created_at=client.created_at,
        last_used_at=client.last_used_at,
        client_secret=plain_secret,
    )


@router.get("/clients", response_model=List[APIClientResponse])
async def list_clients(
    db: AsyncSession = Depends(get_db),
    current_user=Depends(require_admin),
):
    """List all API clients. Secrets are never included in list responses."""
    result = await db.execute(select(APIClient))
    clients = result.scalars().all()
    return [
        APIClientResponse(
            id=c.id,
            client_id=c.client_id,
            name=c.name,
            description=c.description,
            role=str(c.role),
            is_active=c.is_active,
            created_at=c.created_at,
            last_used_at=c.last_used_at,
        )
        for c in clients
    ]


@router.delete("/clients/{client_id}", status_code=204)
async def deactivate_client(
    client_id: str,
    db: AsyncSession = Depends(get_db),
    current_user=Depends(require_admin),
):
    """
    Deactivate an API client. Any existing tokens for this client are immediately
    rejected on next use (DB lookup catches is_active=False).
    """
    result = await db.execute(select(APIClient).where(APIClient.client_id == client_id))
    client = result.scalar_one_or_none()
    if not client:
        raise HTTPException(status_code=404, detail="API client not found.")

    client.is_active = False
    db.add(client)

    await AuditService.log(
        db, "DELETE",
        user_id=get_audit_user_id(current_user),
        user_role=str(current_user.role),
        resource_type="api_client",
        resource_id=client.id,
        description=f"API client deactivated: {client.name} ({client_id})",
    )


@router.post("/clients/{client_id}/rotate", response_model=APIClientCreatedResponse)
async def rotate_secret(
    client_id: str,
    db: AsyncSession = Depends(get_db),
    current_user=Depends(require_admin),
):
    """
    Rotate the client secret. The new secret is returned ONCE.
    All existing tokens remain valid until expiry; only new token requests use the new secret.
    """
    result = await db.execute(select(APIClient).where(APIClient.client_id == client_id))
    client = result.scalar_one_or_none()
    if not client:
        raise HTTPException(status_code=404, detail="API client not found.")

    plain_secret = generate_client_secret()
    client.client_secret_hash = hash_password(plain_secret)
    db.add(client)

    await AuditService.log(
        db, "UPDATE",
        user_id=get_audit_user_id(current_user),
        user_role=str(current_user.role),
        resource_type="api_client",
        resource_id=client.id,
        description=f"API client secret rotated: {client.name} ({client_id})",
    )

    return APIClientCreatedResponse(
        id=client.id,
        client_id=client.client_id,
        name=client.name,
        description=client.description,
        role=str(client.role),
        is_active=client.is_active,
        created_at=client.created_at,
        last_used_at=client.last_used_at,
        client_secret=plain_secret,
    )
