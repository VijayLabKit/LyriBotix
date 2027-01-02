"""
LyriBotix - Auth Routes
POST /auth/signup
POST /auth/login
GET  /auth/me
PUT  /auth/me
POST /auth/accept-invite
POST /auth/request-password-reset
POST /auth/reset-password
"""
import logging
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pymongo.errors import DuplicateKeyError

from app.config import get_settings
from app.database import get_db
from app.dependencies import client_ip, get_current_user
from app.schemas.schemas import (
    AcceptInviteRequest,
    LoginRequest,
    RequestPasswordResetRequest,
    ResetPasswordRequest,
    SignupRequest,
    TokenResponse,
    UpdateProfileRequest,
    UserPublic,
)
from app.services.audit_service import write_audit
from app.services.auth_service import (
    create_access_token,
    hash_password,
    is_admin_email,
    verify_password,
)
from app.services.language_service import normalize_languages
from app.services.notifications_service import create_for_user
from app.services.playlists_service import refresh_default_playlists
from app.services.roles import (
    ROLE_SUPER_ADMIN,
    ROLE_USER,
    ROLES,
    STAFF_ROLES,
    resolve_role,
)
from app.services.security import hash_token, new_token
from app.middleware.rate_limiter import _check, rate_limit
from app.utils.helpers import new_id

logger = logging.getLogger("lyribotix.auth")
router = APIRouter()
settings = get_settings()

_DUMMY_HASH = hash_password("lyribotix-timing-safety-placeholder")


def _public_user(user: dict) -> UserPublic:
    role = resolve_role(user, is_admin_email)
    return UserPublic(
        id=str(user["_id"]),
        name=user.get("name", ""),
        email=user.get("email", ""),
        phone=user.get("phone"),
        avatar_url=user.get("avatar_url"),
        is_admin=role in STAFF_ROLES,
        role=role,
        suspended=bool(user.get("suspended")),
        privacy_consent=bool(user.get("privacy_consent", True)),
        activity_consent=bool(user.get("activity_consent", True)),
        promo_opt_out=bool(user.get("promo_opt_out", False)),
        preferred_languages=normalize_languages(user.get("preferred_languages") or []),
        created_at=user["created_at"],
    )


def _issue_token(user: dict) -> str:
    return create_access_token(str(user["_id"]), int(user.get("token_version") or 0))


async def _log_login(db, user: dict, request: Request, event: str = "login") -> None:
    """Store a login event so the admin panel can list user logins."""
    try:
        await db.login_events.insert_one({
            "_id": new_id(),
            "user_id": str(user["_id"]),
            "name": user.get("name", ""),
            "email": user.get("email", ""),
            "event": event,
            "ip": client_ip(request),
            "at": datetime.now(timezone.utc),
        })
    except Exception:
        logger.warning("Could not log login event for user %s", user.get("_id"), exc_info=True)


@router.post("/signup", response_model=TokenResponse, status_code=status.HTTP_201_CREATED)
async def signup(
    payload: SignupRequest,
    request: Request,
    db=Depends(get_db),
):
    rate_limit("signup", settings.RATE_LIMIT_LOGIN, 60)(request)
    now = datetime.now(timezone.utc)

    privacy_consent = True if payload.privacy_consent is None else bool(payload.privacy_consent)
    activity_consent = True if payload.activity_consent is None else bool(payload.activity_consent)
    if not privacy_consent:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="You must accept the privacy notice to create an account.",
        )

    new_user = {
        "_id":             new_id(),
        "name":            payload.name,
        "email":           payload.email.lower(),
        "hashed_password": hash_password(payload.password),
        "phone":           None,
        "avatar_url":      None,
        "role":            ROLE_USER,
        "is_admin":        False,
        "suspended":       False,
        "privacy_consent": privacy_consent,
        "privacy_consent_at": now,
        "activity_consent": activity_consent,
        "activity_consent_at": now,
        "promo_opt_out":   False,
        "preferred_languages": normalize_languages(payload.preferred_languages),
        "created_at":      now,
        "last_login_at":   now,
        "last_active_at":  now,
        "login_count":     1,
    }
    try:
        await db.users.insert_one(new_user)
    except DuplicateKeyError:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email already exists.",
        )
    try:
        await refresh_default_playlists(db, new_user["_id"])
    except Exception:
        pass
    await _log_login(db, new_user, request, "signup")
    token = _issue_token(new_user)
    logger.info("New user registered: %s", new_user["email"])
    return TokenResponse(access_token=token, user=_public_user(new_user))


@router.post("/login", response_model=TokenResponse)
async def login(
    payload: LoginRequest,
    request: Request,
    db=Depends(get_db),
):
    rate_limit("login", settings.RATE_LIMIT_LOGIN, 60)(request)
    # Extra per-email throttle so many IPs cannot guess one account's password.
    _check(f"login_email:{payload.email.lower()}", settings.RATE_LIMIT_LOGIN * 2, 300)

    user = await db.users.find_one({"email": payload.email.lower()})

    # Always run the bcrypt comparison, even for a nonexistent account,
    # so response time doesn't leak whether the email is registered.
    hashed = user["hashed_password"] if user else _DUMMY_HASH
    password_ok = verify_password(payload.password, hashed) if hashed else False

    if not user or not password_ok:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password.",
        )

    if user.get("suspended"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This account is suspended. Contact support.",
        )

    # Resolve and persist the role (promotes configured admin emails and
    # migrates legacy is_admin accounts).
    role = resolve_role(user, is_admin_email)
    patch = {}
    if role != user.get("role"):
        patch["role"] = role
    if role in STAFF_ROLES and not user.get("is_admin"):
        patch["is_admin"] = True
    if is_admin_email(user.get("email")) and role != ROLE_SUPER_ADMIN:
        role = ROLE_SUPER_ADMIN
        patch["role"] = ROLE_SUPER_ADMIN
        patch["is_admin"] = True

    now = datetime.now(timezone.utc)
    patch["last_login_at"] = now
    patch["last_active_at"] = now
    patch["login_count"] = int(user.get("login_count") or 0) + 1
    await db.users.update_one({"_id": user["_id"]}, {"$set": patch})
    user.update(patch)
    await _log_login(db, user, request, "login")

    token = _issue_token(user)
    logger.info("User logged in: %s (role=%s)", user["email"], role)
    return TokenResponse(access_token=token, user=_public_user(user))


@router.get("/me", response_model=UserPublic)
async def me(current_user=Depends(get_current_user)):
    return _public_user(current_user)


@router.post("/logout")
async def logout(
    db=Depends(get_db),
    current_user=Depends(get_current_user),
):
    """End every active token for this user."""
    user_id = str(current_user["_id"])
    await db.users.update_one(
        {"_id": user_id},
        {"$inc": {"token_version": 1}},
    )
    return {"status": "logged_out"}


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
            patch["role"] = ROLE_SUPER_ADMIN
            patch["is_admin"] = True

    if payload.phone is not None:
        patch["phone"] = payload.phone.strip() or None

    if payload.avatar_url is not None:
        patch["avatar_url"] = payload.avatar_url.strip() or None

    if payload.preferred_languages is not None:
        languages = normalize_languages(payload.preferred_languages)
        if not languages:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Choose at least one preferred language.",
            )
        patch["preferred_languages"] = languages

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


# ── Invites and password resets ──────────────────────────────────────────────

@router.post("/accept-invite", response_model=TokenResponse)
async def accept_invite(
    payload: AcceptInviteRequest,
    request: Request,
    db=Depends(get_db),
):
    rate_limit("accept_invite", settings.RATE_LIMIT_LOGIN, 60)(request)
    token_hash = hash_token(payload.token)
    now = datetime.now(timezone.utc)
    user = await db.users.find_one({"invite_token_hash": token_hash})
    if not user:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="This invite link is invalid or has already been used.")
    expires = user.get("invite_expires_at")
    if isinstance(expires, datetime):
        if expires.tzinfo is None:
            expires = expires.replace(tzinfo=timezone.utc)
        if expires < now:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="This invite link has expired.")
    role = resolve_role(user, is_admin_email)
    patch = {
        "hashed_password": hash_password(payload.password),
        "invited": False,
        "accepted_invite_at": now,
        "last_login_at": now,
        "last_active_at": now,
        "role": role,
        "is_admin": role in STAFF_ROLES,
        "login_count": int(user.get("login_count") or 0) + 1,
    }
    await db.users.update_one(
        {"_id": user["_id"]},
        {"$set": patch, "$unset": {"invite_token_hash": "", "invite_expires_at": ""}},
    )
    user.update(patch)
    try:
        await refresh_default_playlists(db, str(user["_id"]))
    except Exception:
        pass
    await _log_login(db, user, request, "invite")
    token = _issue_token(user)
    return TokenResponse(access_token=token, user=_public_user(user))


@router.post("/request-password-reset")
async def request_password_reset(
    payload: RequestPasswordResetRequest,
    request: Request,
    db=Depends(get_db),
):
    rate_limit("password_reset", settings.RATE_LIMIT_LOGIN, 300)(request)
    user = await db.users.find_one({"email": payload.email.lower()})
    if user:
        token = new_token()
        now = datetime.now(timezone.utc)
        await db.users.update_one(
            {"_id": user["_id"]},
            {"$set": {
                "reset_token_hash": hash_token(token),
                "reset_expires_at": now + timedelta(hours=1),
                "reset_requested_at": now,
            }},
        )
        link = f"{settings.PUBLIC_APP_URL.rstrip('/')}/?reset={token}"
        from app.services.email_service import send_email
        send_email(
            user.get("email", ""),
            "Reset your LyriBotix password",
            f"Open this link within one hour to set a new password:\n{link}\n\nIf you did not ask for this, ignore this email.",
        )
    # Always the same response so emails cannot be enumerated.
    return {"status": "sent", "message": "If that email exists, a reset link has been sent."}


@router.post("/reset-password")
async def reset_password(
    payload: ResetPasswordRequest,
    request: Request,
    db=Depends(get_db),
):
    rate_limit("reset_password", settings.RATE_LIMIT_LOGIN, 60)(request)
    token_hash = hash_token(payload.token)
    now = datetime.now(timezone.utc)
    user = await db.users.find_one({"reset_token_hash": token_hash})
    if not user:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="This reset link is invalid or has already been used.")
    expires = user.get("reset_expires_at")
    if isinstance(expires, datetime):
        if expires.tzinfo is None:
            expires = expires.replace(tzinfo=timezone.utc)
        if expires < now:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="This reset link has expired.")
    await db.users.update_one(
        {"_id": user["_id"]},
        {
            "$set": {"hashed_password": hash_password(payload.password), "password_reset_at": now},
            "$unset": {"reset_token_hash": "", "reset_expires_at": ""},
        },
    )
    await write_audit(user, "auth.password_reset", target_type="user", target_id=str(user["_id"]))
    return {"status": "password_updated"}
