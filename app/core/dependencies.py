"""
VitaBot — FastAPI Dependencies
Current-user resolution, role-based access control, and request context extraction.
Supports both human user tokens (type='user') and M2M client tokens (type='client').
"""

from typing import Optional, Union

from fastapi import Depends, HTTPException, status, Request
from fastapi.security import HTTPAuthorizationCredentials
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select

from app.db.session import get_db
from app.models.models import User, UserRole, APIClient
from app.core.security import oauth2_scheme, decode_token
from app.schemas.schemas import ClientPrincipal


async def get_current_user(
    credentials: HTTPAuthorizationCredentials = Depends(oauth2_scheme),
    db: AsyncSession = Depends(get_db),
) -> Union[User, ClientPrincipal]:
    """
    Resolve the authenticated principal from the JWT token.
    Dispatches on token_type claim:
      - 'client' → look up APIClient, return ClientPrincipal
      - default  → look up User (unchanged behaviour)
    """
    payload = decode_token(credentials.credentials)
    token_type = payload.get("token_type", "user")

    if token_type == "client":
        client_id: str = payload.get("sub")
        result = await db.execute(select(APIClient).where(APIClient.client_id == client_id))
        client = result.scalar_one_or_none()
        if not client or not client.is_active:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="API client not found or inactive.",
                headers={"WWW-Authenticate": "Bearer"},
            )
        return ClientPrincipal(
            id=client.client_id,
            username=client.name,
            role=str(client.role),
            is_active=client.is_active,
        )

    # Default: human user token
    user_id: str = payload.get("sub")
    result = await db.execute(select(User).where(User.id == user_id))
    user = result.scalar_one_or_none()
    if not user or not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="User not found or inactive.",
        )
    return user


async def require_physician_or_above(
    current_user=Depends(get_current_user),
):
    if current_user.role not in (UserRole.PHYSICIAN, UserRole.ADMIN):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Physician or Admin role required.",
        )
    return current_user


async def require_admin(
    current_user=Depends(get_current_user),
):
    if current_user.role != UserRole.ADMIN:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Admin role required.",
        )
    return current_user


def get_audit_user_id(principal) -> Optional[str]:
    """
    Returns None for ClientPrincipal (avoids FK violation on audit_logs.user_id).
    Returns principal.id for human User.
    """
    if isinstance(principal, ClientPrincipal):
        return None
    return principal.id


def get_audit_description_prefix(principal) -> str:
    """
    Returns '[API Client: vitabot_xxx] ' for ClientPrincipal.
    Returns '' for human User.
    """
    if isinstance(principal, ClientPrincipal):
        return f"[API Client: {principal.id}] "
    return ""


def get_client_ip(request: Request) -> str:
    forwarded = request.headers.get("X-Forwarded-For")
    return forwarded.split(",")[0].strip() if forwarded else (request.client.host if request.client else "unknown")


def get_user_agent(request: Request) -> str:
    return request.headers.get("User-Agent", "unknown")[:256]
