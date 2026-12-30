"""
LyriBotix - Notifications service.

Stores notifications in MongoDB, delivers in real time over SSE queues,
and supports campaigns (now or scheduled) with promo opt-out.
"""

import asyncio
import logging
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from app.utils.helpers import new_id

logger = logging.getLogger("lyribotix.notifications")

# user_id -> set of asyncio.Queue for live SSE connections
_subscribers: Dict[str, set] = {}


def subscribe(user_id: str) -> asyncio.Queue:
    queue: asyncio.Queue = asyncio.Queue(maxsize=50)
    _subscribers.setdefault(user_id, set()).add(queue)
    return queue


def unsubscribe(user_id: str, queue: asyncio.Queue) -> None:
    subs = _subscribers.get(user_id)
    if not subs:
        return
    subs.discard(queue)
    if not subs:
        _subscribers.pop(user_id, None)


def publish(user_id: str, payload: dict) -> None:
    for queue in list(_subscribers.get(user_id, set())):
        try:
            queue.put_nowait(payload)
        except asyncio.QueueFull:
            pass


def _out(doc: dict) -> dict:
    return {
        "id": str(doc.get("_id")),
        "title": doc.get("title") or "",
        "body": doc.get("body") or "",
        "type": doc.get("type") or "info",
        "link": doc.get("link"),
        "promo": bool(doc.get("promo")),
        "read": bool(doc.get("read_at")),
        "read_at": doc.get("read_at"),
        "created_at": doc.get("created_at"),
    }


async def unread_count(db, user_id: str) -> int:
    try:
        return await db.notifications.count_documents({"user_id": user_id, "read_at": None})
    except Exception:
        return 0


async def list_notifications(db, user_id: str, limit: int = 50, offset: int = 0) -> dict:
    bounded = min(max(limit, 1), 100)
    docs = await (
        db.notifications.find({"user_id": user_id})
        .sort("created_at", -1)
        .skip(max(0, offset))
        .limit(bounded)
        .to_list(length=bounded)
    )
    total = await db.notifications.count_documents({"user_id": user_id})
    return {
        "items": [_out(d) for d in docs],
        "total": total,
        "unread_count": await unread_count(db, user_id),
    }


async def create_for_user(db, user_id: str, payload: dict, campaign_id: Optional[str] = None) -> Optional[dict]:
    doc = {
        "_id": new_id(),
        "user_id": user_id,
        "title": payload.get("title") or "Notification",
        "body": payload.get("body") or "",
        "type": payload.get("type") or "info",
        "link": payload.get("link"),
        "promo": bool(payload.get("promo")),
        "campaign_id": campaign_id,
        "created_at": datetime.now(timezone.utc),
        "read_at": None,
    }
    try:
        await db.notifications.insert_one(doc)
    except Exception:
        logger.warning("Could not store notification for %s", user_id, exc_info=True)
        return None
    count = await unread_count(db, user_id)
    publish(user_id, {"event": "notification", "notification": _out(doc), "unread_count": count})
    return doc


async def resolve_recipients(db, target_type: str, target_value: Optional[str]) -> List[dict]:
    """Return user docs for a notification target (bounded to 5000)."""
    target_type = (target_type or "all").lower()
    target_value = (target_value or "").strip()
    if target_type == "user":
        query = {"email": target_value.lower()} if "@" in target_value else {"_id": target_value}
    elif target_type == "role":
        role = target_value.lower() or "user"
        if role in ("admin", "super_admin"):
            # Include legacy is_admin accounts and configured emails.
            from app.services.roles import resolve_role
            users = await db.users.find({}).to_list(length=5000)
            from app.services.auth_service import is_admin_email
            return [u for u in users if resolve_role(u, is_admin_email) == role and not u.get("suspended")]
        query = {"role": role}
    elif target_type == "segment":
        seg = target_value.lower()
        if seg == "promo_opt_in":
            query = {"promo_opt_out": {"$ne": True}}
        elif seg == "staff":
            query = {"role": {"$in": ["super_admin", "admin", "moderator", "support", "analyst"]}}
        elif seg == "new":
            from datetime import timedelta
            query = {"created_at": {"$gte": datetime.now(timezone.utc) - timedelta(days=7)}}
        elif seg == "active":
            from datetime import timedelta
            query = {"$or": [
                {"last_login_at": {"$gte": datetime.now(timezone.utc) - timedelta(days=30)}},
                {"last_active_at": {"$gte": datetime.now(timezone.utc) - timedelta(days=30)}},
            ]}
        else:
            query = {}
    else:
        query = {}
    query = {**query, "suspended": {"$ne": True}}
    try:
        return await db.users.find(query).limit(5000).to_list(length=5000)
    except Exception:
        return []


def _strip_recipient(user: dict, promo: bool) -> bool:
    if promo and user.get("promo_opt_out"):
        return False
    return True


async def create_campaign(db, actor: dict, payload: dict) -> dict:
    """Create a notification campaign. Immediate campaigns fan out now;
    scheduled campaigns are delivered by the jobs scheduler."""
    target_type = payload.get("target_type") or "all"
    target_value = payload.get("target_value")
    promo = bool(payload.get("promo"))
    recipients = await resolve_recipients(db, target_type, target_value)
    eligible = [u for u in recipients if _strip_recipient(u, promo)]

    scheduled_for = payload.get("scheduled_for")
    if isinstance(scheduled_for, str) and scheduled_for.strip():
        try:
            scheduled_for = datetime.fromisoformat(scheduled_for.replace("Z", "+00:00"))
            if scheduled_for.tzinfo is None:
                scheduled_for = scheduled_for.replace(tzinfo=timezone.utc)
        except ValueError:
            scheduled_for = None
    else:
        scheduled_for = None

    campaign = {
        "_id": new_id(),
        "title": payload.get("title") or "Notification",
        "body": payload.get("body") or "",
        "type": payload.get("type") or "info",
        "link": payload.get("link"),
        "promo": promo,
        "target_type": target_type,
        "target_value": target_value,
        "created_by": str(actor.get("_id")) if actor.get("_id") is not None else None,
        "created_at": datetime.now(timezone.utc),
        "scheduled_for": scheduled_for,
        "status": "scheduled" if scheduled_for else "sending",
        "recipient_count": len(eligible),
        "delivered_count": 0,
    }
    await db.notification_campaigns.insert_one(campaign)

    if not scheduled_for:
        delivered = 0
        for user in eligible:
            doc = await create_for_user(db, str(user["_id"]), campaign, campaign_id=campaign["_id"])
            if doc:
                delivered += 1
        await db.notification_campaigns.update_one(
            {"_id": campaign["_id"]},
            {"$set": {"status": "sent", "sent_at": datetime.now(timezone.utc), "delivered_count": delivered}},
        )
        campaign.update({"status": "sent", "delivered_count": delivered})
    return campaign


async def deliver_due_campaigns(db) -> int:
    """Deliver scheduled campaigns whose time has come. Returns count sent."""
    now = datetime.now(timezone.utc)
    try:
        due = await db.notification_campaigns.find({
            "status": "scheduled",
            "scheduled_for": {"$lte": now},
        }).to_list(length=100)
    except Exception:
        return 0
    sent = 0
    for campaign in due:
        payload = {
            "title": campaign.get("title"),
            "body": campaign.get("body"),
            "type": campaign.get("type"),
            "link": campaign.get("link"),
            "promo": campaign.get("promo"),
        }
        recipients = await resolve_recipients(db, campaign.get("target_type"), campaign.get("target_value"))
        eligible = [u for u in recipients if _strip_recipient(u, bool(campaign.get("promo")))]
        delivered = 0
        for user in eligible:
            doc = await create_for_user(db, str(user["_id"]), payload, campaign_id=campaign["_id"])
            if doc:
                delivered += 1
        await db.notification_campaigns.update_one(
            {"_id": campaign["_id"]},
            {"$set": {
                "status": "sent",
                "sent_at": datetime.now(timezone.utc),
                "delivered_count": delivered,
                "recipient_count": len(eligible),
            }},
        )
        sent += 1
    return sent
