"""
LyriBotix - Audit log and error log helpers.

Audit records are insert-only. There is no update or delete API.
"""

import logging
from datetime import datetime, timezone
from typing import Any, Dict, Optional

from app import database
from app.utils.helpers import new_id

logger = logging.getLogger("lyribotix.audit")


async def write_audit(
    actor: Optional[dict],
    action: str,
    target_type: Optional[str] = None,
    target_id: Optional[str] = None,
    details: Optional[Dict[str, Any]] = None,
    ip: Optional[str] = None,
) -> None:
    db = database.db
    if db is None:
        return
    actor = actor or {}
    doc = {
        "_id": new_id(),
        "actor_id": str(actor.get("_id")) if actor.get("_id") is not None else None,
        "actor_email": actor.get("email"),
        "actor_role": actor.get("role") or ("super_admin" if actor.get("is_admin") else "user"),
        "action": action,
        "target_type": target_type,
        "target_id": target_id,
        "details": details or {},
        "ip": ip,
        "created_at": datetime.now(timezone.utc),
    }
    try:
        await db.audit_logs.insert_one(doc)
    except Exception:
        logger.warning("Could not write audit log for action %s", action, exc_info=True)


async def write_error_log(
    source: str,
    message: str,
    detail: Optional[str] = None,
    path: Optional[str] = None,
    method: Optional[str] = None,
    user_id: Optional[str] = None,
    status_code: Optional[int] = None,
) -> None:
    db = database.db
    if db is None:
        return
    doc = {
        "_id": new_id(),
        "source": source,
        "message": str(message)[:1000],
        "detail": (str(detail)[:4000] if detail else None),
        "path": path,
        "method": method,
        "user_id": user_id,
        "status_code": status_code,
        "created_at": datetime.now(timezone.utc),
    }
    try:
        await db.error_logs.insert_one(doc)
    except Exception:
        logger.warning("Could not write error log", exc_info=True)
