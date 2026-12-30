"""
LyriBotix - Default (system) playlists.

Every user gets three playlists that update automatically and cannot be
deleted or renamed:
  - Liked: every song the user hearts, newest first.
  - Favourites: songs chosen from listening behaviour.
  - Most Played: top 50 by play count (a play counts after 30 seconds).
"""

from collections import defaultdict
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from ml.taste_engine import split_artists

SYSTEM_LIKED = "liked"
SYSTEM_FAVOURITES = "favourites"
SYSTEM_MOST_PLAYED = "most_played"

SYSTEM_KEYS = (SYSTEM_LIKED, SYSTEM_FAVOURITES, SYSTEM_MOST_PLAYED)
SYSTEM_PLAYLIST_META = {
    SYSTEM_LIKED: ("Liked", "Every song you heart, newest first.", "heart"),
    SYSTEM_FAVOURITES: ("Favourites", "Songs you repeat and finish, chosen from your listening.", "star"),
    SYSTEM_MOST_PLAYED: ("Most Played", "Your top 50 songs. A play counts after 30 seconds.", "chart"),
}
SYSTEM_ID_PREFIX = "system:"

PLAY_EVENTS = {"song_listened", "song_completed", "song_replayed"}
COMPLETION_EVENTS = {"song_completed"}
SKIP_EVENTS = {"song_skipped", "early_skip"}


def system_playlist_id(key: str) -> str:
    return f"{SYSTEM_ID_PREFIX}{key}"


def is_system_id(playlist_id: Optional[str]) -> bool:
    return bool(playlist_id and str(playlist_id).startswith(SYSTEM_ID_PREFIX))


def system_key_from_id(playlist_id: Optional[str]) -> Optional[str]:
    if not is_system_id(playlist_id):
        return None
    key = str(playlist_id)[len(SYSTEM_ID_PREFIX):]
    return key if key in SYSTEM_KEYS else None


def _number(value: Any) -> Optional[float]:
    try:
        if value is None or value == "":
            return None
        return float(value)
    except (TypeError, ValueError):
        return None


def song_entry_from_event(doc: dict, added_at: Optional[datetime] = None) -> dict:
    extra = doc.get("extra") or {}
    song_id = str(doc.get("song_id") or "")
    return {
        "song_id": song_id,
        "id": song_id,
        "title": doc.get("song_title") or "Untitled Track",
        "artist": doc.get("artist") or "Unknown Artist",
        "album": extra.get("album") or "",
        "genre": doc.get("genre"),
        "language": doc.get("language") or extra.get("language"),
        "mood_tag": doc.get("mood"),
        "image": extra.get("image_url") or "",
        "image_url": extra.get("image_url"),
        "audio_url": extra.get("audio_url") or "",
        "preview_url": extra.get("audio_url"),
        "duration": extra.get("duration_seconds") or 0,
        "added_at": (added_at or doc.get("timestamp") or datetime.now(timezone.utc)).isoformat()
        if isinstance(added_at or doc.get("timestamp"), datetime)
        else datetime.now(timezone.utc).isoformat(),
    }


def song_entry_from_liked(doc: dict) -> dict:
    song = doc.get("song") or {}
    song_id = str(doc.get("song_id") or song.get("song_id") or "")
    liked_at = doc.get("liked_at") or doc.get("created_at")
    return {
        "song_id": song_id,
        "id": song_id,
        "title": song.get("title") or "Untitled Track",
        "artist": song.get("artist") or "Unknown Artist",
        "album": song.get("album") or "",
        "genre": song.get("genre"),
        "language": song.get("language"),
        "mood_tag": song.get("mood_tag"),
        "image": song.get("image_url") or "",
        "image_url": song.get("image_url"),
        "audio_url": song.get("preview_url") or "",
        "preview_url": song.get("preview_url"),
        "duration": song.get("duration") or 0,
        "added_at": liked_at.isoformat() if isinstance(liked_at, datetime) else datetime.now(timezone.utc).isoformat(),
    }


def compute_most_played(docs: List[dict], limit: int = 50) -> List[dict]:
    """Count a play only after 30 seconds of listening (or on completion)."""
    counts: Dict[str, int] = defaultdict(int)
    last_ts: Dict[str, Any] = {}
    songs: Dict[str, dict] = {}
    for doc in docs:
        event = doc.get("event_type")
        effective = doc.get("effective_event")
        song_id = str(doc.get("song_id") or "")
        if not song_id:
            continue
        seconds = _number(doc.get("listen_time_seconds"))
        completion = _number(doc.get("completion_rate"))
        counts_as_play = False
        if event in COMPLETION_EVENTS or effective in COMPLETION_EVENTS:
            counts_as_play = True
        elif event in PLAY_EVENTS:
            if seconds is not None and seconds >= 30:
                counts_as_play = True
            elif completion is not None and completion >= 0.8:
                counts_as_play = True
        if not counts_as_play:
            continue
        counts[song_id] += 1
        ts = doc.get("timestamp")
        if song_id not in last_ts or (ts and isinstance(ts, datetime) and (not isinstance(last_ts[song_id], datetime) or ts > last_ts[song_id])):
            last_ts[song_id] = ts
        if song_id not in songs:
            songs[song_id] = doc
    ordered = sorted(counts.items(), key=lambda kv: (-kv[1], -(last_ts[kv[0]].timestamp() if isinstance(last_ts[kv[0]], datetime) else 0)))
    out = []
    for song_id, count in ordered[:limit]:
        entry = song_entry_from_event(songs[song_id], added_at=last_ts[song_id] if isinstance(last_ts[song_id], datetime) else None)
        entry["play_count"] = count
        out.append(entry)
    return out


def score_favourites(docs: List[dict], limit: int = 50) -> List[dict]:
    """Score songs from listening behaviour: repeats, completions, few skips."""
    scores: Dict[str, float] = defaultdict(float)
    plays: Dict[str, int] = defaultdict(int)
    skips: Dict[str, int] = defaultdict(int)
    songs: Dict[str, dict] = {}
    last_ts: Dict[str, Any] = {}
    for doc in docs:
        event = doc.get("event_type")
        effective = doc.get("effective_event")
        song_id = str(doc.get("song_id") or "")
        if not song_id:
            continue
        if event == "song_skipped" or effective == "early_skip":
            skips[song_id] += 1
            scores[song_id] -= 2.0
            continue
        if event in ("song_replayed",):
            scores[song_id] += 2.5
            plays[song_id] += 1
        elif event in COMPLETION_EVENTS or effective in COMPLETION_EVENTS:
            completion = _number(doc.get("completion_rate"))
            scores[song_id] += 3.0 if (completion is None or completion >= 0.8) else 1.0
            plays[song_id] += 1
        elif event in ("song_listened", "search_then_play", "song_played"):
            seconds = _number(doc.get("listen_time_seconds"))
            if event == "song_listened" and seconds is not None and seconds < 30:
                continue
            scores[song_id] += 1.0
            plays[song_id] += 1
        elif event == "song_liked":
            scores[song_id] += 3.0
        else:
            continue
        ts = doc.get("timestamp")
        if song_id not in last_ts or (isinstance(ts, datetime) and (not isinstance(last_ts.get(song_id), datetime) or ts > last_ts[song_id])):
            last_ts[song_id] = ts
        if song_id not in songs:
            songs[song_id] = doc
    for song_id, score in list(scores.items()):
        # Few skips: penalise the skip ratio.
        if skips[song_id]:
            scores[song_id] = score - max(0, skips[song_id] - 1) * 1.0
    candidates = [
        (sid, score) for sid, score in scores.items()
        if score > 0 and plays.get(sid, 0) > 0 and sid in songs
    ]
    candidates.sort(key=lambda kv: (-kv[1], -plays[kv[0]], -(last_ts[kv[0]].timestamp() if isinstance(last_ts.get(kv[0]), datetime) else 0)))
    out = []
    for song_id, score in candidates[:limit]:
        entry = song_entry_from_event(songs[song_id], added_at=last_ts[song_id] if isinstance(last_ts[song_id], datetime) else None)
        entry["favourite_score"] = round(score, 2)
        out.append(entry)
    return out


async def compute_default_playlists(db, user_id: str) -> List[dict]:
    """Build the three system playlists from live data."""
    now = datetime.now(timezone.utc)
    liked_docs = await db.user_liked_songs.find({"user_id": user_id}).sort("liked_at", -1).to_list(length=1000)
    liked_songs = [song_entry_from_liked(d) for d in liked_docs]

    docs = await db.user_interactions_extended.find({
        "user_id": user_id,
        "song_id": {"$nin": [None, ""]},
    }).sort("timestamp", -1).to_list(length=4000)

    most_played = compute_most_played(docs, 50)
    favourites = score_favourites(docs, 50)

    def _doc(key: str, songs: List[dict]) -> dict:
        name, description, icon = SYSTEM_PLAYLIST_META[key]
        return {
            "_id": system_playlist_id(key),
            "system_key": key,
            "is_default": True,
            "name": name,
            "description": description,
            "icon": icon,
            "image_url": None,
            "songs": songs,
            "song_count": len(songs),
            "created_at": now,
            "updated_at": now,
        }

    return [
        _doc(SYSTEM_LIKED, liked_songs),
        _doc(SYSTEM_FAVOURITES, favourites),
        _doc(SYSTEM_MOST_PLAYED, most_played),
    ]


async def refresh_default_playlists(db, user_id: str) -> Optional[dict]:
    """Persist a snapshot of the default playlists for a user."""
    if db is None:
        return None
    try:
        playlists = await compute_default_playlists(db, user_id)
        await db.user_default_playlists.update_one(
            {"user_id": user_id},
            {"$set": {
                "user_id": user_id,
                "playlists": playlists,
                "updated_at": datetime.now(timezone.utc),
            }},
            upsert=True,
        )
        return {"updated": len(playlists)}
    except Exception:
        return None
