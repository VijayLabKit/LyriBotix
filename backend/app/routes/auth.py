"""
LyriBotix - Auth Routes
POST /auth/signup
POST /auth/login
GET  /auth/me
"""
import logging
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pymongo.errors import DuplicateKeyError

from app.config import get_settings
from app.database import get_db
from app.dependencies import get_current_user
from app.schemas.schemas import (
    LoginRequest,
    SignupRequest,
    TokenResponse,
    UpdateProfileRequest,
    UserPublic,
)
from app.services.auth_service import (
    create_access_token,
    hash_password,
    is_admin_email,
    verify_password,
)
from app.middleware.rate_limiter import rate_limit
from app.utils.helpers import new_id

logger = logging.getLogger("lyribotix.auth")
router = APIRouter()
settings = get_settings()

_DUMMY_HASH = hash_password("lyribotix-timing-safety-placeholder")


def _public_user(user: dict) -> UserPublic:
    return UserPublic(
        id=str(user["_id"]),
        name=user.get("name", ""),
        email=user.get("email", ""),
        phone=user.get("phone"),
        avatar_url=user.get("avatar_url"),
        is_admin=bool(user.get("is_admin") or is_admin_email(user.get("email"))),
        created_at=user["created_at"],
    )


@router.post("/signup", response_model=TokenResponse, status_code=status.HTTP_201_CREATED)
async def signup(
    payload: SignupRequest,
    request: Request,
    db=Depends(get_db),
):
    rate_limit("signup", settings.RATE_LIMIT_LOGIN, 60)(request)

    new_user = {
        "_id":             new_id(),
        "name":            payload.name,
        "email":           payload.email.lower(),
        "hashed_password": hash_password(payload.password),
        "phone":           None,
        "avatar_url":      None,
        "is_admin":        is_admin_email(payload.email),
        "created_at":      datetime.now(timezone.utc),
    }
    try:
        await db.users.insert_one(new_user)
    except DuplicateKeyError:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email already exists.",
        )
    token = create_access_token(new_user["_id"])
    logger.info("New user registered: %s", new_user["email"])
    return TokenResponse(
        access_token=token,
        user=_public_user(new_user),
    )


@router.post("/login", response_model=TokenResponse)
async def login(
    payload: LoginRequest,
    request: Request,
    db=Depends(get_db),
):
    rate_limit("login", settings.RATE_LIMIT_LOGIN, 60)(request)

    user = await db.users.find_one({"email": payload.email.lower()})

    # Always run the bcrypt comparison, even for a nonexistent account,
    # so response time doesn't leak whether the email is registered.
    hashed = user["hashed_password"] if user else _DUMMY_HASH
    password_ok = verify_password(payload.password, hashed)

    if not user or not password_ok:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password.",
        )

    # Promote configured admin emails on login (also covers older accounts).
    if is_admin_email(user.get("email")) and not user.get("is_admin"):
        await db.users.update_one({ "_id": user["_id"] }, { "$set": { "is_admin": True } })
        user["is_admin"] = True

    token = create_access_token(str(user["_id"]))
    logger.info("User logged in: %s", user["email"])
    return TokenResponse(
        access_token=token,
        user=_public_user(user),
    )


@router.get("/me", response_model=UserPublic)
async def me(current_user=Depends(get_current_user)):
    return _public_user(current_user)


@router.put("/me", response_model=UserPublic)
async def update_me(
    payload: UpdateProfileRequest,
    db=Depends(get_db),
    current_user=Depends(get_current_user),
):
    user_id = str(current_user["_id"])
    patch = {}

    if payload.name is not None:
        name = payload.name.strip()
        if len(name) < 2:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Name must be at least 2 characters.",
            )
        patch["name"] = name

    if payload.email is not None:
        new_email = str(payload.email).strip().lower()
        patch["email"] = new_email
        if is_admin_email(new_email):
            patch["is_admin"] = True

    if payload.phone is not None:
        patch["phone"] = payload.phone.strip() or None

    if payload.avatar_url is not None:
        patch["avatar_url"] = payload.avatar_url.strip() or None

    if not patch:
        return _public_user(current_user)

    try:
        await db.users.update_one({"_id": user_id}, {"$set": patch})
    except DuplicateKeyError:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email already exists.",
        )

    updated = await db.users.find_one({"_id": user_id})
    return _public_user(updated or {**current_user, **patch})
