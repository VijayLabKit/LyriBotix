"""
LyriBotix - Admin Routes
GET /admin/overview
GET /admin/users
GET /admin/logins

All routes require an authenticated admin account.
"""
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, Query

from app.config import get_settings
from app.database import get_db
from app.dependencies import get_admin_user
from app.schemas.schemas import (
    AdminLoginOut,
    AdminLoginsResponse,
    AdminOverview,
    AdminUserOut,
    AdminUsersResponse,
    MusicSourceToggleRequest,
    SearchRuleRequest,
    SongMetadataUpdateRequest,
)
from app.services.auth_service import is_admin_email
from app.services.metadata_service import list_song_metadata, save_song_metadata
from app.services.music_service import list_sources, set_source_enabled
from app.services.search_rules import list_rules, serialize_rule
from app.utils.helpers import new_id

router = APIRouter()
settings = get_settings()

PLAY_EVENTS = ["song_played", "song_listened", "song_completed", "search_then_play"]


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


async def _sum_by_user(db, collection_name: str, user_ids: list[str], field: str, extra=None) -> dict[str, float]:
    if not user_ids:
        return {}
    match = {"user_id": {"$in": user_ids}}
    if extra:
        match.update(extra)
    rows = await db[collection_name].aggregate([
        {"$match": match},
        {"$group": {"_id": "$user_id", "total": {"$sum": {"$ifNull": [f"${field}", 0]}}}},
    ]).to_list(length=len(user_ids))
    return {str(row["_id"]): float(row.get("total", 0) or 0) for row in rows}


async def _daily_trend(
    db,
    collection_name: str,
    date_field: str,
    start: datetime,
    match: dict | None = None,
    value_field: str | None = None,
) -> list[dict]:
    query = dict(match or {})
    query[date_field] = {"$gte": start}
    group = {
        "_id": {"$dateToString": {"format": "%Y-%m-%d", "date": f"${date_field}"}},
    }
    if value_field:
        group["value"] = {"$sum": {"$ifNull": [f"${value_field}", 0]}}
    else:
        group["value"] = {"$sum": 1}
    try:
        rows = await db[collection_name].aggregate([
            {"$match": query},
            {"$group": group},
            {"$sort": {"_id": 1}},
        ]).to_list(length=400)
    except Exception:
        return []
    out = []
    for row in rows:
        day = row.get("_id")
        if not day:
            continue
        out.append({"date": str(day), "value": round(float(row.get("value", 0) or 0), 2)})
    return out


async def _top_values(db, collection_name: str, field: str, match: dict, limit: int = 5) -> list[dict]:
    try:
        rows = await db[collection_name].aggregate([
            {"$match": match},
            {"$group": {"_id": f"${field}", "count": {"$sum": 1}}},
            {"$sort": {"count": -1}},
            {"$limit": limit},
        ]).to_list(length=limit)
    except Exception:
        return []
    return [
        {"name": str(row["_id"]), "count": int(row.get("count", 0))}
        for row in rows
        if row.get("_id") not in (None, "")
    ]


@router.get("/music-sources")
async def admin_music_sources(_admin=Depends(get_admin_user)):
    """List music sources so an admin can enable or disable each one."""
    return {"sources": await list_sources()}


@router.put("/music-sources/{name}")
async def admin_toggle_music_source(
    name: str,
    payload: MusicSourceToggleRequest,
    _admin=Depends(get_admin_user),
):
    """Enable or disable one music source."""
    ok = await set_source_enabled(name, payload.enabled)
    if not ok:
        from fastapi import HTTPException
        raise HTTPException(status_code=404, detail="Unknown music source.")
    return {"sources": await list_sources()}


@router.get("/song-metadata")
async def admin_song_metadata(
    query: str = Query("", max_length=120),
    limit: int = Query(50, ge=1, le=200),
    _admin=Depends(get_admin_user),
):
    """List cached song mood/tempo/language tags for admin review."""
    return {"items": await list_song_metadata(query=query, limit=limit)}


@router.put("/song-metadata")
async def admin_update_song_metadata(
    payload: SongMetadataUpdateRequest,
    _admin=Depends(get_admin_user),
):
    """Correct a song's mood, tempo, language or genre."""
    item = await save_song_metadata(
        payload.title,
        payload.artist or "",
        mood=payload.mood,
        tempo=payload.tempo,
        language=payload.language,
        genre=payload.genre,
    )
    return {"item": item}


@router.get("/search-rules")
async def admin_search_rules(
    db=Depends(get_db),
    _admin=Depends(get_admin_user),
):
    """List pinned results and blocked tracks or labels."""
    return {"items": await list_rules()}


@router.post("/search-rules")
async def admin_create_search_rule(
    payload: SearchRuleRequest,
    db=Depends(get_db),
    _admin=Depends(get_admin_user),
):
    from fastapi import HTTPException

    if payload.kind == "pin" and not ((payload.query or "").strip() and ((payload.song_id or "").strip() or (payload.title or "").strip())):
        raise HTTPException(status_code=422, detail="A pin needs a query and a song id or title.")
    if payload.kind == "block_track" and not ((payload.song_id or "").strip() or (payload.title or "").strip()):
        raise HTTPException(status_code=422, detail="A track block needs a song id or title.")
    if payload.kind == "block_label" and not (payload.label or "").strip():
        raise HTTPException(status_code=422, detail="A label block needs a label name.")
    doc = {
        "_id": new_id(),
        "kind": payload.kind,
        "query": (payload.query or "").strip(),
        "song_id": (payload.song_id or "").strip(),
        "title": (payload.title or "").strip(),
        "artist": (payload.artist or "").strip(),
        "label": (payload.label or "").strip(),
        "note": (payload.note or "").strip(),
        "created_at": datetime.now(timezone.utc),
    }
    await db.search_rules.insert_one(doc)
    return {"item": serialize_rule(doc)}


@router.delete("/search-rules/{rule_id}")
async def admin_delete_search_rule(
    rule_id: str,
    db=Depends(get_db),
    _admin=Depends(get_admin_user),
):
    from fastapi import HTTPException

    result = await db.search_rules.delete_one({"_id": rule_id})
    if not result.deleted_count:
        raise HTTPException(status_code=404, detail="Rule not found.")
    return {"status": "deleted"}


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
    now = datetime.now(timezone.utc)
    week_ago = now - timedelta(days=7)
    month_ago = now - timedelta(days=30)
    day_ago = now - timedelta(hours=24)
    today_start = now.replace(hour=0, minute=0, second=0, microsecond=0)

    listen_rows = await db.user_interactions_extended.aggregate([
        {"$match": {"listen_time_seconds": {"$gt": 0}}},
        {"$group": {"_id": None, "seconds": {"$sum": "$listen_time_seconds"}}},
    ]).to_list(length=1)
    listen_seconds = float(listen_rows[0].get("seconds", 0) or 0) if listen_rows else 0.0

    total_plays = (
        await db.user_interactions_extended.count_documents({"event_type": "song_played"})
        + await db.user_interactions.count_documents({"event_type": "song_played"})
    )

    active_users = await db.users.count_documents({
        "$or": [
            {"last_active_at": {"$gte": day_ago}},
            {"last_login_at": {"$gte": day_ago}},
        ]
    })

    total_logins = await db.login_events.count_documents({})
    logins_today = await db.login_events.count_documents({"at": {"$gte": today_start}})
    logins_7d = await db.login_events.count_documents({"at": {"$gte": week_ago}})

    signup_trend = await _daily_trend(db, "users", "created_at", month_ago)
    listening_trend = await _daily_trend(
        db, "user_interactions_extended", "timestamp", month_ago,
        match={"listen_time_seconds": {"$gt": 0}}, value_field="listen_time_seconds",
    )
    login_trend = await _daily_trend(db, "login_events", "at", month_ago)
    if not login_trend:
        login_trend = await _daily_trend(db, "users", "last_login_at", month_ago)

    top_song_rows = await db.user_interactions_extended.aggregate([
        {"$match": {"event_type": {"$in": PLAY_EVENTS}, "song_title": {"$nin": [None, ""]}}},
        {"$group": {
            "_id": "$song_title",
            "artist": {"$first": "$artist"},
            "count": {"$sum": 1},
        }},
        {"$sort": {"count": -1}},
        {"$limit": 5},
    ]).to_list(length=5)
    top_songs = [
        {
            "title": str(row.get("_id") or ""),
            "artist": str(row.get("artist") or ""),
            "count": int(row.get("count", 0)),
        }
        for row in top_song_rows
    ]
    top_artists = await _top_values(
        db, "user_interactions_extended", "artist",
        {"event_type": {"$in": PLAY_EVENTS}, "artist": {"$nin": [None, ""]}},
    )
    top_searches = await _top_values(
        db, "user_interactions_extended", "search_query",
        {"search_query": {"$nin": [None, ""]}},
    )

    return AdminOverview(
        total_users=await db.users.count_documents({}),
        active_users=active_users,
        admin_users=await db.users.count_documents({
            "$or": [{"is_admin": True}, {"email": {"$in": admin_emails}}]
        }),
        new_users_7d=await db.users.count_documents({"created_at": {"$gte": week_ago}}),
        new_users_30d=await db.users.count_documents({"created_at": {"$gte": month_ago}}),
        total_logins=total_logins,
        logins_today=logins_today,
        logins_7d=logins_7d,
        total_playlists=await db.playlists.count_documents({}),
        total_liked_songs=await db.user_liked_songs.count_documents({}),
        total_chat_messages=await db.chat_history.count_documents({"role": "user"}),
        total_interactions=await db.user_interactions_extended.count_documents({}),
        total_plays=total_plays,
        listening_hours=round(listen_seconds / 3600, 2),
        total_mood_sessions=await db.mood_history.count_documents({}),
        total_taste_profiles=await db.taste_profiles_v2.count_documents({}),
        top_songs=top_songs,
        top_artists=top_artists,
        top_searches=top_searches,
        signup_trend=signup_trend,
        login_trend=login_trend,
        listening_trend=listening_trend,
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
    login_counts = await _counts_by_user(db, "login_events", user_ids)
    play_counts = await _counts_by_user(
        db, "user_interactions_extended", user_ids, extra={"event_type": "song_played"}
    )
    listen_seconds = await _sum_by_user(
        db, "user_interactions_extended", user_ids, "listen_time_seconds",
        extra={"listen_time_seconds": {"$gt": 0}},
    )
    active_cutoff = datetime.now(timezone.utc) - timedelta(days=7)

    def _aware(value):
        if isinstance(value, datetime) and value.tzinfo is None:
            return value.replace(tzinfo=timezone.utc)
        return value

    users = []
    for doc in docs:
        uid = str(doc["_id"])
        last_active = _aware(doc.get("last_active_at") or doc.get("last_login_at"))
        users.append(
            AdminUserOut(
                id=uid,
                name=doc.get("name", ""),
                email=doc.get("email", ""),
                phone=doc.get("phone"),
                is_admin=bool(doc.get("is_admin") or is_admin_email(doc.get("email"))),
                role=doc.get("role") or ("admin" if doc.get("is_admin") else "user"),
                suspended=bool(doc.get("suspended")),
                created_at=doc["created_at"],
                last_login_at=doc.get("last_login_at"),
                last_active_at=doc.get("last_active_at"),
                active=bool(last_active and last_active >= active_cutoff),
                login_count=int(doc.get("login_count") or login_counts.get(uid, 0)),
                playlists_count=playlist_counts.get(uid, 0),
                liked_songs_count=liked_counts.get(uid, 0),
                chat_messages_count=chat_counts.get(uid, 0),
                play_count=play_counts.get(uid, 0),
                listening_seconds=round(listen_seconds.get(uid, 0.0), 1),
            )
        )
    return AdminUsersResponse(total=total, limit=limit, offset=offset, users=users)


@router.get("/logins", response_model=AdminLoginsResponse)
async def admin_logins(
    limit: int = Query(50, ge=1, le=100),
    offset: int = Query(0, ge=0),
    db=Depends(get_db),
    _admin=Depends(get_admin_user),
):
    now = datetime.now(timezone.utc)
    today_start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    week_ago = now - timedelta(days=7)

    total = await db.login_events.count_documents({})
    docs = await (
        db.login_events.find({})
        .sort("at", -1)
        .skip(offset)
        .limit(limit)
        .to_list(length=limit)
    )
    items = []
    if docs:
        for doc in docs:
            items.append(AdminLoginOut(
                id=str(doc.get("_id") or ""),
                user_id=str(doc.get("user_id") or ""),
                name=str(doc.get("name") or ""),
                email=str(doc.get("email") or ""),
                event=str(doc.get("event") or "login"),
                ip=doc.get("ip"),
                at=doc.get("at"),
            ))
    else:
        # Older accounts logged before login history existed: show last login.
        total = await db.users.count_documents({"last_login_at": {"$ne": None}})
        user_docs = await (
            db.users.find({"last_login_at": {"$ne": None}})
            .sort("last_login_at", -1)
            .skip(offset)
            .limit(limit)
            .to_list(length=limit)
        )
        for doc in user_docs:
            items.append(AdminLoginOut(
                id=str(doc["_id"]),
                user_id=str(doc["_id"]),
                name=str(doc.get("name") or ""),
                email=str(doc.get("email") or ""),
                event="login",
                at=doc.get("last_login_at"),
            ))

    logins_today = await db.login_events.count_documents({"at": {"$gte": today_start}})
    logins_7d = await db.login_events.count_documents({"at": {"$gte": week_ago}})
    if logins_today == 0 and logins_7d == 0 and not docs:
        logins_today = await db.users.count_documents({"last_login_at": {"$gte": today_start}})
        logins_7d = await db.users.count_documents({"last_login_at": {"$gte": week_ago}})

    return AdminLoginsResponse(
        total=total,
        logins_today=logins_today,
        logins_7d=logins_7d,
        items=items,
    )
