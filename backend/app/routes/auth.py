"""
LyriBotix - Auth Routes
POST /auth/signup
POST /auth/login
GET  /auth/me
PUT  /auth/me
POST /auth/2fa/setup
POST /auth/2fa/enable
POST /auth/2fa/disable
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
from app.dependencies import get_current_user
from app.schemas.schemas import (
    AcceptInviteRequest,
    LoginRequest,
    RequestPasswordResetRequest,
    ResetPasswordRequest,
    SignupRequest,
    TokenResponse,
    TwoFactorDisableRequest,
    TwoFactorEnableRequest,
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
from app.services.notifications_service import create_for_user
from app.services.playlists_service import refresh_default_playlists
from app.services.roles import (
    ROLE_SUPER_ADMIN,
    ROLE_USER,
    ROLES,
    STAFF_ROLES,
    is_staff_role,
    resolve_role,
)
from app.services.security import (
    generate_secret,
    hash_token,
    new_token,
    otpauth_uri,
    verify_totp,
)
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
        two_factor_enabled=bool(user.get("two_factor_enabled")),
        two_factor_required=is_staff_role(role),
        privacy_consent=bool(user.get("privacy_consent", True)),
        activity_consent=bool(user.get("activity_consent", True)),
        promo_opt_out=bool(user.get("promo_opt_out", False)),
        created_at=user["created_at"],
    )


def _issue_token(user: dict, two_factor_verified: bool = False) -> str:
    return create_access_token(str(user["_id"]), two_factor=two_factor_verified)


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
        "two_factor_enabled": False,
        "privacy_consent": privacy_consent,
        "privacy_consent_at": now,
        "activity_consent": activity_consent,
        "activity_consent_at": now,
        "promo_opt_out":   False,
        "created_at":      now,
        "last_login_at":   now,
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

    two_factor_verified = False
    if user.get("two_factor_enabled"):
        if not payload.totp_code:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Two-factor code required.",
            )
        secret = user.get("two_factor_secret") or ""
        if not verify_totp(secret, payload.totp_code):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid two-factor code.",
            )
        two_factor_verified = True

    patch["last_login_at"] = datetime.now(timezone.utc)
    await db.users.update_one({"_id": user["_id"]}, {"$set": patch})
    user.update(patch)

    token = _issue_token(user, two_factor_verified=two_factor_verified)
    logger.info("User logged in: %s (role=%s, 2fa=%s)", user["email"], role, two_factor_verified)
    return TokenResponse(access_token=token, user=_public_user(user))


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
            patch["role"] = ROLE_SUPER_ADMIN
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


# ── Two-factor authentication ────────────────────────────────────────────────

@router.post("/2fa/setup")
async def two_factor_setup(
    db=Depends(get_db),
    current_user=Depends(get_current_user),
):
    if current_user.get("two_factor_enabled"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Two-factor authentication is already enabled.",
        )
    secret = generate_secret()
    await db.users.update_one(
        {"_id": current_user["_id"]},
        {"$set": {
            "two_factor_pending_secret": secret,
            "two_factor_pending_at": datetime.now(timezone.utc),
        }},
    )
    return {
        "secret": secret,
        "manual_entry_key": secret,
        "otpauth_uri": otpauth_uri(secret, current_user.get("email", "")),
        "digits": 6,
        "period": 30,
        "message": "Add this key to your authenticator app, then enter the 6-digit code to enable.",
    }


@router.post("/2fa/enable", response_model=TokenResponse)
async def two_factor_enable(
    payload: TwoFactorEnableRequest,
    db=Depends(get_db),
    current_user=Depends(get_current_user),
):
    user = await db.users.find_one({"_id": current_user["_id"]})
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")
    if user.get("two_factor_enabled"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Two-factor authentication is already enabled.")
    secret = user.get("two_factor_pending_secret")
    if not secret:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Start two-factor setup first.")
    if not verify_totp(secret, payload.code):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid two-factor code.")
    now = datetime.now(timezone.utc)
    await db.users.update_one(
        {"_id": user["_id"]},
        {
            "$set": {
                "two_factor_enabled": True,
                "two_factor_secret": secret,
                "two_factor_enabled_at": now,
            },
            "$unset": {"two_factor_pending_secret": "", "two_factor_pending_at": ""},
        },
    )
    user.update({"two_factor_enabled": True, "two_factor_secret": secret})
    await write_audit(current_user, "2fa.enabled", target_type="user", target_id=str(user["_id"]))
    # The code was just verified, so the new token is fully authenticated.
    token = _issue_token(user, two_factor_verified=True)
    return TokenResponse(access_token=token, user=_public_user(user))


@router.post("/2fa/disable")
async def two_factor_disable(
    payload: TwoFactorDisableRequest,
    db=Depends(get_db),
    current_user=Depends(get_current_user),
):
    user = await db.users.find_one({"_id": current_user["_id"]})
    if not user or not verify_password(payload.password, user.get("hashed_password") or ""):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Password is incorrect.")
    if user.get("two_factor_enabled"):
        if not payload.code or not verify_totp(user.get("two_factor_secret") or "", payload.code):
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid two-factor code.")
        await db.users.update_one(
            {"_id": user["_id"]},
            {
                "$set": {"two_factor_enabled": False},
                "$unset": {"two_factor_secret": "", "two_factor_pending_secret": ""},
            },
        )
        await write_audit(current_user, "2fa.disabled", target_type="user", target_id=str(user["_id"]))
    return {"status": "disabled"}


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
        "role": role,
        "is_admin": role in STAFF_ROLES,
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
