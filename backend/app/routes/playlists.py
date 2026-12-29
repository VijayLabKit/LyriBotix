"""
LyriBotix - Playlist Routes
POST   /playlists
GET    /playlists
POST   /playlists/{playlist_id}/songs
DELETE /playlists/{playlist_id}/songs/{song_id}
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
        "created_at": datetime.now(timezone.utc),
    }
    await db.playlists.insert_one(doc)
    return _playlist_out(doc)


@router.get("", response_model=list[PlaylistOut])
async def list_playlists(db=Depends(get_db), current_user=Depends(get_current_user)):
    user_id = str(current_user["_id"])
    cursor  = db.playlists.find({"user_id": user_id}, sort=[("created_at", -1)])
    docs    = await cursor.to_list(500)
    return [_playlist_out(d) for d in docs]


@router.put("/{playlist_id}", response_model=PlaylistOut)
async def update_playlist(
    playlist_id: str,
    payload: UpdatePlaylistRequest,
    db=Depends(get_db),
    current_user=Depends(get_current_user),
):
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
        await db.playlists.update_one({"_id": playlist_id, "user_id": user_id}, {"$set": patch})
        playlist.update(patch)
    return _playlist_out(playlist)


@router.delete("/{playlist_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_playlist(
    playlist_id: str,
    db=Depends(get_db),
    current_user=Depends(get_current_user),
):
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
        "mood_tag":   payload.mood_tag,
        "image_url":  payload.image_url,
        "preview_url": payload.preview_url,
        "duration":   payload.duration,
        "added_at":   datetime.now(timezone.utc).isoformat(),
    }

    await db.playlists.update_one(
        {"_id": playlist_id, "user_id": user_id},
        {"$push": {"songs": song_entry}},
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
    user_id  = str(current_user["_id"])
    playlist = await db.playlists.find_one({"_id": playlist_id, "user_id": user_id})
    if not playlist:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Playlist not found.")

    removed = next(
        (s for s in playlist.get("songs", []) if s.get("song_id") == song_id),
        None,
    )
    await db.playlists.update_one(
        {"_id": playlist_id, "user_id": user_id},
        {"$pull": {"songs": {"song_id": song_id}}},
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
