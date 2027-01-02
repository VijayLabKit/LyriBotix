"""
LyriBotix – Music Routes

GET /music/recommendations?mood=calm  — Personalized recommendations via ML pipeline
GET /music/search?query=lofi          — Search tracks, record search for learning
GET /music/track/{id}                 — Get single track
GET /music/mood-mix                   — Curated mood-based playlists
GET /music/popular                    — Trending tracks
"""

import asyncio
import logging
from collections import defaultdict
from datetime import datetime, timezone
from typing import Optional

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, status

from app.dependencies import get_current_user
from app.schemas.schemas import SongOut
from app.services.music_service import (
    get_recommendations_by_mood,
    get_track_by_id,
    get_popular_tracks,
    search_tracks,
    search_tracks_grouped,
    get_mood_mix_playlists,
    get_track_lyrics,
    get_stream_info,
    list_sources,
)
from ml.recommendation_engine import run_recommendation_pipeline
from ml.ranking_engine import rank_songs_advanced
from ml.search_tracker import record_search
from ml.taste_engine import get_taste_profile_v2

logger = logging.getLogger("lyribotix.music")
router = APIRouter()

VALID_MOODS = {
    "happy", "sad", "calm", "energetic", "romantic",
    "angry", "stressed", "focused", "relaxed", "motivated",
}


@router.get("/recommendations", response_model=list[SongOut])
async def recommendations(
    mood: str = Query("calm"),
    limit: int = Query(10, ge=1, le=50),
    current_user=Depends(get_current_user),
):
    """Get personalized music recommendations via the ML pipeline."""
    if mood not in VALID_MOODS:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"Invalid mood. Choose from: {', '.join(VALID_MOODS)}",
        )
    user_id = str(current_user["_id"])

    # Use ML pipeline with unified signature
    try:
        result = await run_recommendation_pipeline(
            user_id=user_id,
            mood=mood,
            limit=limit,
        )
        return result["songs"]
    except Exception as exc:
        logger.warning("ML pipeline failed in recommendations route: %s", exc)

    # Fallback: basic fetch + ranking
    raw_songs = await get_recommendations_by_mood(mood=mood, limit=limit + 5)
    ranked = await rank_songs_advanced(user_id, raw_songs, mood)
    return ranked[:limit]


async def _search_taste(user_id: str):
    """Taste profile used only to break ties between equally relevant songs."""
    try:
        return await asyncio.wait_for(get_taste_profile_v2(user_id), timeout=1.5)
    except Exception:
        return None


@router.get("/search", response_model=list[SongOut])
async def search(
    query: str = Query(..., min_length=1, max_length=100),
    limit: int = Query(10, ge=1, le=200),
    background_tasks: BackgroundTasks = BackgroundTasks(),
    current_user=Depends(get_current_user),
):
    """Search for tracks across pages, including artist top songs."""
    user_id = str(current_user["_id"])
    taste = await _search_taste(user_id)
    results = await search_tracks(query, limit=limit, deep=True, taste=taste)

    # Record search for preference learning (non-blocking)
    background_tasks.add_task(record_search, user_id, query, len(results))

    return results


@router.get("/search/grouped")
async def search_grouped(
    query: str = Query(..., min_length=1, max_length=100),
    limit: int = Query(50, ge=1, le=200),
    background_tasks: BackgroundTasks = BackgroundTasks(),
    current_user=Depends(get_current_user),
):
    """Search and group results as Top result, Songs, Artists and Albums."""
    user_id = str(current_user["_id"])
    taste = await _search_taste(user_id)
    result = await search_tracks_grouped(query, limit=limit, taste=taste)
    background_tasks.add_task(record_search, user_id, query, int(result.get("total", 0)))
    return result


@router.get("/sources")
async def music_sources(_=Depends(get_current_user)):
    """List the music sources, their state and terms."""
    return {"sources": await list_sources()}


@router.get("/track/{track_id}/stream")
async def track_stream(track_id: str, _=Depends(get_current_user)):
    """Return fresh stream info (direct URL or embed) for a track."""
    if not track_id or len(track_id) > 200:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Invalid track id.")
    info = await get_stream_info(track_id)
    if not info:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Stream not found.")
    return info


@router.get("/track/{track_id}", response_model=SongOut)
async def get_track(track_id: str, _=Depends(get_current_user)):
    """Get a single track by ID."""
    track = await get_track_by_id(track_id)
    if not track:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Track not found.",
        )
    return track


@router.get("/track/{track_id}/lyrics")
@router.get("/lyrics/{track_id}")
async def track_lyrics(track_id: str, _=Depends(get_current_user)):
    """Get plain-text lyrics for a track. Returns an empty string when
    the music provider has no lyrics for this track."""
    if not track_id or len(track_id) > 200:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Invalid track id.")
    lyrics = await get_track_lyrics(track_id)
    return {"track_id": track_id, "lyrics": lyrics or ""}


@router.get("/popular", response_model=list[SongOut])
async def popular_tracks(
    limit: int = Query(10, ge=1, le=50),
):
    """Get trending tracks. Public so the sign-in screen can show artwork."""
    return await get_popular_tracks(limit=limit)


async def _play_aggregate(half_life_days: Optional[float] = None) -> list[dict]:
    """Aggregate real song plays across all users, newest plays weigh more."""
    from app import database

    db = database.db
    if db is None:
        return []
    play_events = {
        "song_played", "song_listened", "song_completed",
        "song_replayed", "search_then_play",
    }
    now = datetime.now(timezone.utc)
    scores: dict[str, float] = defaultdict(float)
    songs: dict[str, dict] = {}
    try:
        docs = await db.user_interactions_extended.find(
            {"event_type": {"$in": list(play_events)}, "song_id": {"$nin": [None, ""]}}
        ).sort("timestamp", -1).to_list(length=5000)
    except Exception:
        logger.warning("Could not aggregate plays", exc_info=True)
        return []

    for doc in docs:
        sid = str(doc.get("song_id") or "")
        if not sid:
            continue
        weight = 1.0
        if half_life_days:
            ts = doc.get("timestamp")
            if isinstance(ts, datetime):
                if ts.tzinfo is None:
                    ts = ts.replace(tzinfo=timezone.utc)
                age_days = max(0.0, (now - ts).total_seconds() / 86400.0)
                weight = 0.5 ** (age_days / half_life_days)
        scores[sid] += weight
        if sid not in songs:
            extra = doc.get("extra") or {}
            songs[sid] = {
                "id": sid,
                "title": doc.get("song_title") or "Untitled Track",
                "artist": doc.get("artist") or "Unknown Artist",
                "album": extra.get("album") or "",
                "duration_seconds": extra.get("duration_seconds") or 180,
                "duration": None,
                "genre": doc.get("genre"),
                "language": doc.get("language") or extra.get("language"),
                "mood_tag": doc.get("mood"),
                "audio_url": extra.get("audio_url") or "",
                "preview_url": extra.get("audio_url") or "",
                "image": extra.get("image_url") or "",
                "image_url": extra.get("image_url") or "",
                "source": "saavn",
                "score": round(scores[sid], 4),
            }
    ordered = sorted(songs.values(), key=lambda s: scores[s["id"]], reverse=True)
    for song in ordered:
        song["duration"] = None
    return ordered


async def _fill_with_catalogue(primary: list[dict], limit: int) -> list[dict]:
    """Top up with real catalogue tracks when play history is short."""
    result = list(primary)
    seen = {s["id"] for s in result}
    if len(result) < limit:
        try:
            filler = await get_popular_tracks(limit=limit)
        except Exception:
            filler = []
        for song in filler:
            sid = str(song.get("id") or "")
            if sid and sid not in seen:
                seen.add(sid)
                result.append(song)
            if len(result) >= limit:
                break
    return result[:limit]


@router.get("/trending", response_model=list[SongOut])
async def trending_tracks(limit: int = Query(12, ge=1, le=50)):
    """Most played tracks recently across all users, weighted to newer plays."""
    ordered = await _play_aggregate(half_life_days=7.0)
    return await _fill_with_catalogue(ordered, limit)


@router.get("/top50", response_model=list[SongOut])
async def top50_tracks(limit: int = Query(50, ge=1, le=50)):
    """Top 50 most played tracks across all users."""
    ordered = await _play_aggregate(half_life_days=None)
    return await _fill_with_catalogue(ordered, limit)


@router.get("/ambient", response_model=list[SongOut])
async def ambient_tracks(limit: int = Query(12, ge=1, le=30)):
    """Real catalogue tracks tagged ambient, calm or instrumental."""
    queries = ["ambient instrumental", "calm instrumental music", "relaxing ambient chill", "lofi instrumental" ]
    results = await asyncio.gather(
        *[search_tracks(q, limit=limit) for q in queries],
        return_exceptions=True,
    )
    keywords = ("ambient", "calm", "instrumental", "lofi", "lo-fi", "chill", "relax", "acoustic")
    matched: list[dict] = []
    fallback: list[dict] = []
    seen = set()
    for res in results:
        if not isinstance(res, list):
            continue
        for song in res:
            sid = str(song.get("id") or "")
            if not sid or sid in seen:
                continue
            seen.add(sid)
            fallback.append(song)
            haystack = " ".join(str(song.get(k) or "") for k in ("title", "album", "genre", "mood_tag")).lower()
            haystack += " " + " ".join(str(t).lower() for t in (song.get("tags") or []))
            if any(word in haystack for word in keywords):
                song["genre"] = song.get("genre") or "Ambient"
                song["mood_tag"] = song.get("mood_tag") or "calm"
                matched.append(song)
    pool = matched if matched else fallback
    return pool[:limit]


@router.get("/mood-mixes")
async def mood_mixes(current_user=Depends(get_current_user)):
    """Playable mixes grouped by mood from the real catalogue."""
    from app.services.saavn_service import get_recommendations_by_mood

    moods = [
        ("calm", "Calm"), ("happy", "Happy"), ("romantic", "Romantic"),
        ("energetic", "Energetic"), ("focused", "Focused"), ("sad", "Sad"),
    ]
    results = await asyncio.gather(
        *[get_recommendations_by_mood(mood, limit=5) for mood, _ in moods],
        return_exceptions=True,
    )
    mixes = []
    for (mood, label), res in zip(moods, results):
        if isinstance(res, list) and res:
            mixes.append({"mood": mood, "label": label, "tracks": res})
    return {"mixes": mixes}


@router.get("/mood-mix")
async def mood_mix(current_user=Depends(get_current_user)):
    """Get curated mood-based playlist previews."""
    user_id = str(current_user["_id"])
    return await get_mood_mix_playlists(user_id=user_id)
