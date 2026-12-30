"""
LyriBotix - Admin Routes
GET /admin/overview
GET /admin/users

All routes require an authenticated admin account.
"""
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, Query

from app.config import get_settings
from app.database import get_db
from app.dependencies import get_admin_user
from app.schemas.schemas import (
    AdminOverview,
    AdminUserOut,
    AdminUsersResponse,
)
from app.services.auth_service import is_admin_email

router = APIRouter()
settings = get_settings()


async def _counts_by_user(db, collection_name: str, user_ids: list[str], extra=None) -> dict[str, int]:
    if not user_ids:
        return {}
    match = {"user_id": {"$in": user_ids}}
    if extra:
        match.update(extra)
    rows = await db[collection_name].aggregate([
        {"$match": match},
        {"$group": {"_id": "$user_id", "count": {"$sum": 1}}},
    ]).to_list(length=len(user_ids))
    return {str(row["_id"]): int(row.get("count", 0)) for row in rows}


@router.get("/overview", response_model=AdminOverview)
async def admin_overview(
    db=Depends(get_db),
    _admin=Depends(get_admin_user),
):
    admin_emails = [
        item.strip().lower()
        for item in settings.ADMIN_EMAILS.split(",")
        if item.strip()
    ]
    week_ago = datetime.now(timezone.utc) - timedelta(days=7)
    return AdminOverview(
        total_users=await db.users.count_documents({}),
        admin_users=await db.users.count_documents({
            "$or": [{"is_admin": True}, {"email": {"$in": admin_emails}}]
        }),
        new_users_7d=await db.users.count_documents({"created_at": {"$gte": week_ago}}),
        total_playlists=await db.playlists.count_documents({}),
        total_liked_songs=await db.user_liked_songs.count_documents({}),
        total_chat_messages=await db.chat_history.count_documents({"role": "user"}),
        total_interactions=await db.user_interactions_extended.count_documents({}),
        total_mood_sessions=await db.mood_history.count_documents({}),
        total_taste_profiles=await db.taste_profiles_v2.count_documents({}),
    )


@router.get("/users", response_model=AdminUsersResponse)
async def admin_users(
    limit: int = Query(50, ge=1, le=100),
    offset: int = Query(0, ge=0),
    db=Depends(get_db),
    _admin=Depends(get_admin_user),
):
    total = await db.users.count_documents({})
    docs = await (
        db.users.find({})
        .sort("created_at", -1)
        .skip(offset)
        .limit(limit)
        .to_list(length=limit)
    )
    user_ids = [str(doc["_id"]) for doc in docs]
    playlist_counts = await _counts_by_user(db, "playlists", user_ids)
    liked_counts = await _counts_by_user(db, "user_liked_songs", user_ids)
    chat_counts = await _counts_by_user(
        db, "chat_history", user_ids, extra={"role": "user"}
    )

    users = [
        AdminUserOut(
            id=str(doc["_id"]),
            name=doc.get("name", ""),
            email=doc.get("email", ""),
            phone=doc.get("phone"),
            is_admin=bool(doc.get("is_admin") or is_admin_email(doc.get("email"))),
            created_at=doc["created_at"],
            playlists_count=playlist_counts.get(str(doc["_id"]), 0),
            liked_songs_count=liked_counts.get(str(doc["_id"]), 0),
            chat_messages_count=chat_counts.get(str(doc["_id"]), 0),
        )
        for doc in docs
    ]
    return AdminUsersResponse(total=total, limit=limit, offset=offset, users=users)
