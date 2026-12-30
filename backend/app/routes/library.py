"""
LyriBotix - Library Routes
Liked songs, recently played tracks and artist profiles persisted per user.

GET    /library/liked
POST   /library/liked
DELETE /library/liked/{song_id}
GET    /library/recent
GET    /library/artist-profiles
PUT    /library/artist-profiles
"""

import logging
from datetime import datetime, timezone

from app.services.playlists_service import refresh_default_playlists
from ml.background import spawn

from fastapi import APIRouter, Depends, status

from app.database import get_db
from app.dependencies import get_current_user
from app.schemas.schemas import ArtistProfileRequest, LovedSongRequest
from app.services.personalization_service import record_interaction

logger = logging.getLogger("lyribotix.library")
router = APIRouter()


def _liked_out(doc: dict) -> dict:
    song = doc.get("song") or {}
    song_id = doc.get("song_id")
    return {
        "id": song_id,
        "song_id": song_id,
        "title": song.get("title") or "Untitled Track",
        "artist": song.get("artist") or "Unknown Artist",
        "album": song.get("album") or "",
        "genre": song.get("genre"),
        "mood_tag": song.get("mood_tag"),
        "image": song.get("image_url"),
        "image_url": song.get("image_url"),
        "audio_url": song.get("preview_url"),
        "preview_url": song.get("preview_url"),
        "duration": song.get("duration") or 0,
        "liked_at": doc.get("liked_at"),
    }


@router.get("/liked")
async def get_liked_songs(db=Depends(get_db), current_user=Depends(get_current_user)):
    user_id = str(current_user["_id"])
    docs = (
        await db.user_liked_songs.find({"user_id": user_id})
        .sort("liked_at", -1)
        .to_list(length=500)
    )
    return [_liked_out(d) for d in docs]


@router.post("/liked", status_code=status.HTTP_201_CREATED)
async def like_song(
    payload: LovedSongRequest,
    db=Depends(get_db),
    current_user=Depends(get_current_user),
):
    user_id = str(current_user["_id"])
    now = datetime.now(timezone.utc)
    song_doc = {
        "title": payload.title,
        "artist": payload.artist,
        "album": payload.album,
        "genre": payload.genre,
        "mood_tag": payload.mood_tag,
        "image_url": payload.image_url,
        "preview_url": payload.preview_url,
        "duration": payload.duration,
    }
    existing = await db.user_liked_songs.find_one(
        {"user_id": user_id, "song_id": payload.song_id}
    )
    await db.user_liked_songs.update_one(
        {"user_id": user_id, "song_id": payload.song_id},
        {
            "$set": {"song": song_doc, "liked_at": now},
            "$setOnInsert": {
                "user_id": user_id,
                "song_id": payload.song_id,
                "created_at": now,
            },
        },
        upsert=True,
    )

    if not existing:
        await record_interaction(
            user_id=user_id,
            event_type="song_liked",
            song_id=payload.song_id,
            song_title=payload.title,
            artist=payload.artist,
            genre=payload.genre,
            mood=payload.mood_tag,
        )

    return {"status": "liked", "song_id": payload.song_id}


@router.delete("/liked/{song_id}", status_code=status.HTTP_204_NO_CONTENT)
async def unlike_song(
    song_id: str,
    db=Depends(get_db),
    current_user=Depends(get_current_user),
):
    user_id = str(current_user["_id"])
    await db.user_liked_songs.delete_one({"user_id": user_id, "song_id": song_id})
    return None


@router.get("/recent")
async def get_recently_played(
    limit: int = 24,
    db=Depends(get_db),
    current_user=Depends(get_current_user),
):
    user_id = str(current_user["_id"])
    bounded = min(max(limit, 1), 50)
    docs = (
        await db.user_interactions_extended.find(
            {"user_id": user_id, "song_id": {"$nin": [None, ""]}}
        )
        .sort("timestamp", -1)
        .to_list(length=300)
    )

    seen = set()
    result = []
    for doc in docs:
        song_id = doc.get("song_id")
        if song_id in seen:
            continue
        seen.add(song_id)
        extra = doc.get("extra") or {}
        result.append({
            "id": song_id,
            "song_id": song_id,
            "title": doc.get("song_title") or "Untitled Track",
            "artist": doc.get("artist") or "Unknown Artist",
            "album": extra.get("album") or "",
            "genre": doc.get("genre"),
            "mood_tag": doc.get("mood"),
            "image": extra.get("image_url"),
            "image_url": extra.get("image_url"),
            "audio_url": extra.get("audio_url"),
            "preview_url": extra.get("audio_url"),
            "duration": extra.get("duration_seconds") or 0,
        })
        if len(result) >= bounded:
            break
    return result


@router.get("/artist-profiles")
async def get_artist_profiles(db=Depends(get_db), current_user=Depends(get_current_user)):
    user_id = str(current_user["_id"])
    docs = await db.artist_profiles.find({"user_id": user_id}).to_list(length=500)
    return [
        {
            "name": doc.get("name", ""),
            "about": doc.get("about") or "",
            "image_url": doc.get("image_url") or "",
        }
        for doc in docs
    ]


@router.put("/artist-profiles")
async def save_artist_profile(
    payload: ArtistProfileRequest,
    db=Depends(get_db),
    current_user=Depends(get_current_user),
):
    user_id = str(current_user["_id"])
    name = payload.name.strip()
    name_key = name.lower()
    patch = {
        "name": name,
        "about": (payload.about or "").strip(),
        "image_url": (payload.image_url or "").strip(),
        "updated_at": datetime.now(timezone.utc),
    }
    await db.artist_profiles.update_one(
        {"user_id": user_id, "name_key": name_key},
        {
            "$set": patch,
            "$setOnInsert": {
                "user_id": user_id,
                "name_key": name_key,
                "created_at": patch["updated_at"],
            },
        },
        upsert=True,
    )
    return {"name": name, "about": patch["about"], "image_url": patch["image_url"]}
