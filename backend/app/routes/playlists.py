"""
LyriBotix - Playlist Routes
POST   /playlists
GET    /playlists
GET    /playlists/{playlist_id}
PUT    /playlists/{playlist_id}
DELETE /playlists/{playlist_id}
POST   /playlists/{playlist_id}/songs
DELETE /playlists/{playlist_id}/songs/{song_id}

Every user has three default playlists (Liked, Favourites, Most Played).
They update automatically and cannot be deleted or renamed.
"""

import logging
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, status

from app.database import get_db
from app.dependencies import get_current_user
from app.schemas.schemas import (
    AddSongToPlaylistRequest,
    CreatePlaylistRequest,
    PlaylistOut,
    UpdatePlaylistRequest,
)
from app.services.personalization_service import record_interaction
from app.services.playlists_service import (
    compute_default_playlists,
    is_system_id,
    refresh_default_playlists,
    system_key_from_id,
)
from app.utils.helpers import new_id, serialize_doc, serialize_list

logger = logging.getLogger("lyribotix.playlists")
router = APIRouter()


def _playlist_out(doc: dict) -> PlaylistOut:
    songs = doc.get("songs", [])
    return PlaylistOut(
        id=str(doc["_id"]),
        name=doc.get("name", ""),
        description=doc.get("description"),
        image_url=doc.get("image_url"),
        songs=songs,
        song_count=len(songs),
        created_at=doc["created_at"],
        is_default=bool(doc.get("is_default")),
        system_key=doc.get("system_key"),
        icon=doc.get("icon"),
        updated_at=doc.get("updated_at"),
    )


def _default_error() -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST,
        detail="Default playlists update automatically and cannot be changed.",
    )


@router.post("", response_model=PlaylistOut, status_code=status.HTTP_201_CREATED)
async def create_playlist(
    payload: CreatePlaylistRequest,
    db=Depends(get_db),
    current_user=Depends(get_current_user),
):
    user_id = str(current_user["_id"])
    doc = {
        "_id":        new_id(),
        "user_id":    user_id,
        "name":       payload.name.strip(),
        "description": None,
        "image_url":  None,
        "songs":      [],
        "is_default": False,
        "system_key": None,
        "created_at": datetime.now(timezone.utc),
        "updated_at": datetime.now(timezone.utc),
    }
    await db.playlists.insert_one(doc)
    return _playlist_out(doc)


@router.get("", response_model=list[PlaylistOut])
async def list_playlists(db=Depends(get_db), current_user=Depends(get_current_user)):
    user_id = str(current_user["_id"])
    default_playlists = await compute_default_playlists(db, user_id)
    cursor = db.playlists.find({"user_id": user_id}).sort("created_at", -1)
    docs = await cursor.to_list(500)
    return [_playlist_out(d) for d in default_playlists] + [_playlist_out(d) for d in docs]


@router.get("/{playlist_id}", response_model=PlaylistOut)
async def get_playlist(
    playlist_id: str,
    db=Depends(get_db),
    current_user=Depends(get_current_user),
):
    user_id = str(current_user["_id"])
    if is_system_id(playlist_id):
        defaults = await compute_default_playlists(db, user_id)
        for pl in defaults:
            if pl["_id"] == playlist_id:
                return _playlist_out(pl)
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Playlist not found.")
    playlist = await db.playlists.find_one({"_id": playlist_id, "user_id": user_id})
    if not playlist:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Playlist not found.")
    return _playlist_out(playlist)


@router.put("/{playlist_id}", response_model=PlaylistOut)
async def update_playlist(
    playlist_id: str,
    payload: UpdatePlaylistRequest,
    db=Depends(get_db),
    current_user=Depends(get_current_user),
):
    if is_system_id(playlist_id):
        raise _default_error()
    user_id = str(current_user["_id"])
    playlist = await db.playlists.find_one({"_id": playlist_id, "user_id": user_id})
    if not playlist:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Playlist not found.")

    patch = {}
    if payload.name is not None:
        name = payload.name.strip()
        if not name:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Playlist name is required.",
            )
        patch["name"] = name
    if payload.description is not None:
        patch["description"] = payload.description.strip() or None
    if payload.image_url is not None:
        patch["image_url"] = payload.image_url.strip() or None

    if patch:
        patch["updated_at"] = datetime.now(timezone.utc)
        await db.playlists.update_one({"_id": playlist_id, "user_id": user_id}, {"$set": patch})
        playlist.update(patch)
    return _playlist_out(playlist)


@router.delete("/{playlist_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_playlist(
    playlist_id: str,
    db=Depends(get_db),
    current_user=Depends(get_current_user),
):
    if is_system_id(playlist_id):
        raise _default_error()
    user_id = str(current_user["_id"])
    result = await db.playlists.delete_one({"_id": playlist_id, "user_id": user_id})
    if result.deleted_count == 0:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Playlist not found.")
    return None


@router.post("/{playlist_id}/songs", status_code=status.HTTP_201_CREATED)
async def add_song(
    playlist_id: str,
    payload: AddSongToPlaylistRequest,
    db=Depends(get_db),
    current_user=Depends(get_current_user),
):
    if is_system_id(playlist_id):
        raise _default_error()
    user_id  = str(current_user["_id"])
    playlist = await db.playlists.find_one({"_id": playlist_id, "user_id": user_id})
    if not playlist:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Playlist not found.")

    existing = next(
        (s for s in playlist.get("songs", []) if s.get("song_id") == payload.song_id),
        None,
    )
    if existing:
        return {"status": "already in playlist"}

    song_entry = {
        "song_id":    payload.song_id,
        "title":      payload.title,
        "artist":     payload.artist,
        "genre":      payload.genre,
        "language":   payload.language,
        "mood_tag":   payload.mood_tag,
        "image_url":  payload.image_url,
        "preview_url": payload.preview_url,
        "duration":   payload.duration,
        "added_at":   datetime.now(timezone.utc).isoformat(),
    }

    await db.playlists.update_one(
        {"_id": playlist_id, "user_id": user_id},
        {"$push": {"songs": song_entry}, "$set": {"updated_at": datetime.now(timezone.utc)}},
    )
    await record_interaction(
        user_id=user_id,
        event_type="song_added_to_playlist",
        song_id=payload.song_id,
        song_title=payload.title,
        artist=payload.artist,
        genre=payload.genre,
        mood=payload.mood_tag,
    )
    return {"status": "song added"}


@router.delete("/{playlist_id}/songs/{song_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_song(
    playlist_id: str,
    song_id: str,
    db=Depends(get_db),
    current_user=Depends(get_current_user),
):
    user_id = str(current_user["_id"])
    if is_system_id(playlist_id):
        key = system_key_from_id(playlist_id)
        if key == "liked":
            # Removing from Liked is the same as unliking.
            await db.user_liked_songs.delete_one({"user_id": user_id, "song_id": song_id})
            await refresh_default_playlists(db, user_id)
            return None
        raise _default_error()

    playlist = await db.playlists.find_one({"_id": playlist_id, "user_id": user_id})
    if not playlist:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Playlist not found.")

    removed = next(
        (s for s in playlist.get("songs", []) if s.get("song_id") == song_id),
        None,
    )
    await db.playlists.update_one(
        {"_id": playlist_id, "user_id": user_id},
        {"$pull": {"songs": {"song_id": song_id}}, "$set": {"updated_at": datetime.now(timezone.utc)}},
    )
    await record_interaction(
        user_id=user_id,
        event_type="song_removed_from_playlist",
        song_id=song_id,
        song_title=removed.get("title") if removed else None,
        artist=removed.get("artist") if removed else None,
        genre=removed.get("genre") if removed else None,
        mood=removed.get("mood_tag") if removed else None,
    )
