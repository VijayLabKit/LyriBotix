"""
LyriBotix – FastAPI Dependencies

Shared dependency injection functions used across route handlers.
Permissions are enforced here so every protected endpoint checks the
caller's role on the server.
"""

import logging

from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jose import JWTError

from app.database import get_db
from app.services.auth_service import decode_access_token, is_admin_email
from app.services.roles import has_permission, is_staff_role, resolve_role

logger = logging.getLogger("lyribotix.auth")
security = HTTPBearer()


async def get_current_user(
    credentials: HTTPAuthorizationCredentials = Depends(security),
    db=Depends(get_db),
):
    """
    Validates the JWT bearer token and returns the authenticated user document.
    Raises HTTP 401 on any authentication failure.
    """
    token = credentials.credentials

    try:
        payload = decode_access_token(token)
        user_id: str = payload.get("sub")
        if not user_id:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid authentication token.",
                headers={"WWW-Authenticate": "Bearer"},
            )
    except JWTError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired authentication token.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    # _id is stored as a UUID hex string (from new_id())
    user = await db.users.find_one({"_id": user_id})
    if not user:
        logger.warning("Token valid but user not found: %s", user_id)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="User account not found.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    if user.get("suspended"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This account is suspended. Contact support.",
        )

    # Return a shallow copy with token facts attached (does not change DB).
    current = dict(user)
    current["_two_factor_verified"] = bool(payload.get("two_factor"))
    current["_role"] = resolve_role(current, is_admin_email)
    return current


def permission_required(permission: str):
    """Dependency factory: caller must hold the given permission.

    Staff roles must also have two-factor authentication enabled and must
    have signed in with a valid authenticator code.
    """
    async def dependency(current_user=Depends(get_current_user)):
        role = current_user.get("_role") or resolve_role(current_user, is_admin_email)
        if not has_permission(role, permission):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You do not have permission to do this.",
            )
        if is_staff_role(role):
            if not current_user.get("two_factor_enabled"):
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Two-factor authentication must be enabled for staff accounts before using admin tools.",
                )
            if not current_user.get("_two_factor_verified"):
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Two-factor authentication code required. Sign in again with your authenticator code.",
                )
        return current_user
    return dependency


async def get_admin_user(current_user=Depends(get_current_user)):
    """Allow access only to staff accounts with the admin panel permission.

    Kept for backwards compatibility; new routes use permission_required.
    """
    role = current_user.get("_role") or resolve_role(current_user, is_admin_email)
    if not has_permission(role, "admin.panel"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Admin access required.",
        )
    if not current_user.get("two_factor_enabled"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Two-factor authentication must be enabled for staff accounts before using admin tools.",
        )
    if not current_user.get("_two_factor_verified"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Two-factor authentication code required. Sign in again with your authenticator code.",
        )
    return current_user


def client_ip(request: Request) -> str:
    if request is None:
        return "unknown"
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else "unknown"
