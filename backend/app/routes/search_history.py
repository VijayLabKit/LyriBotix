"""
LyriBotix - Recent Search Routes

Per-user recent searches stored in MongoDB so they follow the user across
devices. Also returns trending searches across users.

GET    /search/recent
POST   /search/recent
DELETE /search/recent?q=...
DELETE /search/recent
GET    /search/trending
"""

import logging
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field

from app.database import get_db
from app.dependencies import get_current_user

logger = logging.getLogger("lyribotix.search")
router = APIRouter()

MAX_RECENT = 10
MAX_STORED = 50

FALLBACK_TRENDING = [
    "Arijit Singh",
    "Bollywood hits",
    "Punjabi songs",
    "Lofi Hindi",
    "Telugu hits",
    "AR Rahman",
    "Romantic songs",
    "Workout songs",
]


class RecentSearchRequest(BaseModel):
    query: str = Field(..., min_length=1, max_length=120)
    image: str | None = Field(None, max_length=2000)


def _normalize_query(value: str) -> str:
    return " ".join(str(value or "").split())[:120]


def _query_key(value: str) -> str:
    return _normalize_query(value).lower()


def _item_out(doc: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "query": doc.get("query") or "",
        "image": doc.get("image") or None,
    }


async def _recent_items(db, user_id: str, limit: int = MAX_RECENT) -> List[Dict[str, Any]]:
    docs = (
        await db.recent_searches.find({"user_id": user_id})
        .sort("updated_at", -1)
        .to_list(length=limit)
    )
    seen = set()
    items = []
    for doc in docs:
        key = doc.get("query_key") or _query_key(doc.get("query") or "")
        if not key or key in seen:
            continue
        seen.add(key)
        items.append(_item_out(doc))
        if len(items) >= limit:
            break
    return items


@router.get("/recent")
async def get_recent_searches(
    db=Depends(get_db),
    current_user=Depends(get_current_user),
):
    user_id = str(current_user["_id"])
    return {"items": await _recent_items(db, user_id)}


@router.post("/recent")
async def save_recent_search(
    payload: RecentSearchRequest,
    db=Depends(get_db),
    current_user=Depends(get_current_user),
):
    user_id = str(current_user["_id"])
    query = _normalize_query(payload.query)
    key = query.lower()
    if not key:
        return {"items": await _recent_items(db, user_id)}

    now = datetime.now(timezone.utc)
    update = {
        "$set": {
            "query": query,
            "query_key": key,
            "updated_at": now,
        },
        "$setOnInsert": {
            "user_id": user_id,
            "created_at": now,
        },
    }
    image = (payload.image or "").strip()
    if image:
        update["$set"]["image"] = image

    await db.recent_searches.update_one(
        {"user_id": user_id, "query_key": key},
        update,
        upsert=True,
    )

    # Keep only the newest stored entries for this user.
    old_docs = (
        await db.recent_searches.find({"user_id": user_id})
        .sort("updated_at", -1)
        .skip(MAX_STORED)
        .to_list(length=200)
    )
    if old_docs:
        await db.recent_searches.delete_many(
            {"_id": {"$in": [doc["_id"] for doc in old_docs]}}
        )

    return {"items": await _recent_items(db, user_id)}


@router.delete("/recent")
async def delete_recent_search(
    q: str = Query("", max_length=120),
    db=Depends(get_db),
    current_user=Depends(get_current_user),
):
    user_id = str(current_user["_id"])
    key = _query_key(q)
    if key:
        await db.recent_searches.delete_one({"user_id": user_id, "query_key": key})
    return {"items": await _recent_items(db, user_id)}


@router.delete("/recent/all")
async def clear_recent_searches(
    db=Depends(get_db),
    current_user=Depends(get_current_user),
):
    user_id = str(current_user["_id"])
    await db.recent_searches.delete_many({"user_id": user_id})
    return {"items": []}


@router.get("/trending")
async def get_trending_searches(
    db=Depends(get_db),
    current_user=Depends(get_current_user),
):
    since = datetime.now(timezone.utc) - timedelta(days=30)
    items: List[str] = []
    try:
        pipeline = [
            {"$match": {"updated_at": {"$gte": since}}},
            {
                "$group": {
                    "_id": "$query_key",
                    "query": {"$last": "$query"},
                    "count": {"$sum": 1},
                }
            },
            {"$sort": {"count": -1, "_id": 1}},
            {"$limit": 8},
        ]
        rows = await db.recent_searches.aggregate(pipeline).to_list(length=8)
        seen = set()
        for row in rows:
            query = _normalize_query(row.get("query") or "")
            key = query.lower()
            if key and key not in seen:
                seen.add(key)
                items.append(query)
    except Exception:
        logger.warning("Could not load trending searches", exc_info=True)

    for query in FALLBACK_TRENDING:
        if len(items) >= 8:
            break
        if query.lower() not in {item.lower() for item in items}:
            items.append(query)
    return {"items": items[:8]}
