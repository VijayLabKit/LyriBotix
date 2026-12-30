"""
LyriBotix - Role definitions and permission checks.

Roles: super_admin, admin, moderator, support, analyst, user.
Permissions are checked on the server for every admin endpoint.
"""

from typing import Dict, Optional, Set

ROLE_SUPER_ADMIN = "super_admin"
ROLE_ADMIN = "admin"
ROLE_MODERATOR = "moderator"
ROLE_SUPPORT = "support"
ROLE_ANALYST = "analyst"
ROLE_USER = "user"

ROLES = (
    ROLE_SUPER_ADMIN,
    ROLE_ADMIN,
    ROLE_MODERATOR,
    ROLE_SUPPORT,
    ROLE_ANALYST,
    ROLE_USER,
)

STAFF_ROLES = {
    ROLE_SUPER_ADMIN,
    ROLE_ADMIN,
    ROLE_MODERATOR,
    ROLE_SUPPORT,
    ROLE_ANALYST,
}

ROLE_LABELS = {
    ROLE_SUPER_ADMIN: "Super Admin",
    ROLE_ADMIN: "Admin",
    ROLE_MODERATOR: "Moderator",
    ROLE_SUPPORT: "Support",
    ROLE_ANALYST: "Analyst",
    ROLE_USER: "User",
}

# Permission matrix. "admin.panel" means access to the admin area.
_COMMON_VIEW = {"admin.panel", "dashboard.view"}

ROLE_PERMISSIONS: Dict[str, Set[str]] = {
    ROLE_SUPER_ADMIN: {"*"},
    ROLE_ADMIN: _COMMON_VIEW | {
        "users.view",
        "users.manage",
        "users.suspend",
        "users.reset",
        "users.export",
        "users.invite",
        "content.manage",
        "notifications.send",
        "notifications.view",
        "reports.view",
        "reports.manage",
        "health.view",
        "logs.view",
        "audit.view",
        "jobs.view",
        "jobs.run",
    },
    ROLE_MODERATOR: _COMMON_VIEW | {
        "users.view",
        "content.manage",
        "reports.view",
        "reports.manage",
        "health.view",
        "jobs.view",
    },
    ROLE_SUPPORT: _COMMON_VIEW | {
        "users.view",
        "users.profile.view",
        "users.suspend",
        "users.reactivate",
        "users.reset",
        "audit.view",
        "health.view",
    },
    ROLE_ANALYST: _COMMON_VIEW | {
        "analytics.view",
        "health.view",
        "jobs.view",
    },
    ROLE_USER: set(),
}

# Data that analysts must never see: personal identifiers.
PERSONAL_PERMISSIONS = {
    "users.view",
    "users.profile.view",
    "users.manage",
    "users.export",
    "users.suspend",
    "users.reset",
}


def resolve_role(user: dict, is_admin_email_fn=None) -> str:
    """Resolve the effective role of a user document.

    Legacy `is_admin` flags map to admin. Configured admin emails are
    always super admins when the function is supplied.
    """
    if not user:
        return ROLE_USER
    email = user.get("email")
    if is_admin_email_fn is not None and is_admin_email_fn(email):
        return ROLE_SUPER_ADMIN
    role = user.get("role")
    if role in ROLES and role != ROLE_USER:
        return role
    if role == ROLE_USER:
        return ROLE_USER
    if user.get("is_admin"):
        return ROLE_ADMIN
    return ROLE_USER


def permissions_for(role: str) -> Set[str]:
    return set(ROLE_PERMISSIONS.get(role or ROLE_USER, set()))


def has_permission(role: str, permission: str) -> bool:
    perms = permissions_for(role)
    return "*" in perms or permission in perms


def is_staff_role(role: str) -> bool:
    return role in STAFF_ROLES


def can_manage_target(actor_role: str, target_role: str) -> bool:
    """Admins cannot manage Super Admins. Only Super Admins change roles."""
    if actor_role == ROLE_SUPER_ADMIN:
        return True
    if target_role == ROLE_SUPER_ADMIN:
        return False
    if actor_role == ROLE_ADMIN:
        return True
    return False


def role_label(role: Optional[str]) -> str:
    return ROLE_LABELS.get(role or ROLE_USER, "User")
