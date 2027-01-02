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

from app import database
from app.database import get_db
from app.dependencies import get_current_user
from app.schemas.schemas import SongOut
from app.services.language_service import (
    filter_and_mix_songs,
    filter_search_results,
    get_language_context,
    normalize_language,
    search_allowed_languages,
)
from app.services.music_service import (
    get_recommendations_by_mood,
    get_track_by_id,
    search_tracks,
    search_tracks_grouped,
    get_mood_mix_playlists,
    get_track_lyrics,
    get_stream_info,
    list_sources,
)
from app.services.providers import _album_cards, _artist_cards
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
    db=Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Search across pages and keep the user's preferred languages by default."""
    user_id = str(current_user["_id"])
    taste = await _search_taste(user_id)
    fetch_limit = min(max(limit * 4, 40), 200)
    results = await search_tracks(query, limit=fetch_limit, deep=True, taste=taste)
    allowed = await search_allowed_languages(db, current_user)
    results = filter_search_results(results, query, allowed)[:limit]

    # Record search for preference learning (non-blocking)
    background_tasks.add_task(record_search, user_id, query, len(results))

    return results


@router.get("/search/grouped")
async def search_grouped(
    query: str = Query(..., min_length=1, max_length=100),
    limit: int = Query(50, ge=1, le=200),
    background_tasks: BackgroundTasks = BackgroundTasks(),
    db=Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Search and group results. Songs come first, then Artists and Albums."""
    user_id = str(current_user["_id"])
    taste = await _search_taste(user_id)
    fetch_limit = min(max(limit * 3, 60), 200)
    result = await search_tracks_grouped(query, limit=fetch_limit, taste=taste)
    allowed = await search_allowed_languages(db, current_user)
    songs = filter_search_results(result.get("songs") or [], query, allowed)[:limit]
    result["songs"] = songs
    result["top_result"] = songs[0] if songs else None
    result["artists"] = _artist_cards(query, songs)
    result["albums"] = _album_cards(songs)
    result["total"] = len(songs)
    result["message"] = None if songs else f'No close match for "{query}" in your languages.'
    background_tasks.add_task(record_search, user_id, query, len(songs))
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


async def _user_language_context(current_user):
    db = database.db
    context = await get_language_context(db, current_user)
    return context


def _language_queries(languages: list[str], kind: str, limit: int) -> list[str]:
    queries: list[str] = []
    for lang in (languages or ["Hindi"])[:3]:
        if kind == "popular":
            queries.extend([f"New {lang} songs", f"Latest {lang} hits", f"Top {lang} songs"])
        elif kind == "trending":
            queries.extend([f"Trending {lang} songs", f"Top {lang} hits"])
        elif kind == "top50":
            queries.extend([f"Top {lang} songs", f"Best {lang} hits", f"{lang} superhit songs"])
        elif kind == "ambient":
            queries.extend([f"{lang} calm instrumental", f"{lang} ambient music", f"{lang} lofi"])
        elif kind == "mood":
            queries.extend([f"{lang} songs"])
    return list(dict.fromkeys(queries))[:8]


async def _catalogue_candidates(context: dict, kind: str, limit: int) -> list[dict]:
    languages = context.get("languages") or context.get("allowed") or ["Hindi"]
    queries = _language_queries(languages, kind, limit)
    if not queries:
        return []
    results = await asyncio.gather(
        *[search_tracks(q, limit=max(limit, 20)) for q in queries],
        return_exceptions=True,
    )
    allowed = {normalize_language(lang) for lang in (context.get("allowed") or languages)}
    songs: list[dict] = []
    seen = set()
    for res in results:
        if not isinstance(res, list):
            continue
        for song in res:
            if not isinstance(song, dict):
                continue
            lang = normalize_language(song.get("language"))
            if allowed and lang not in allowed:
                continue
            sid = str(song.get("id") or "")
            if not sid or sid in seen:
                continue
            seen.add(sid)
            songs.append(song)
    if kind == "ambient":
        keywords = ("ambient", "calm", "instrumental", "lofi", "lo-fi", "chill", "relax", "acoustic")
        matched = []
        for song in songs:
            haystack = " ".join(str(song.get(k) or "") for k in ("title", "album", "genre", "mood_tag")).lower()
            haystack += " " + " ".join(str(t).lower() for t in (song.get("tags") or []))
            if any(word in haystack for word in keywords):
                song["genre"] = song.get("genre") or "Ambient"
                song["mood_tag"] = song.get("mood_tag") or "calm"
                matched.append(song)
        if matched:
            songs = matched
    return songs


@router.get("/popular", response_model=list[SongOut])
async def popular_tracks(
    limit: int = Query(12, ge=1, le=50),
    current_user=Depends(get_current_user),
):
    """New releases matched to the user's language mix."""
    context = await _user_language_context(current_user)
    songs = await _catalogue_candidates(context, "popular", max(limit, 20))
    return filter_and_mix_songs(songs, context, limit)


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


async def _fill_with_catalogue(
    primary: list[dict],
    limit: int,
    context: dict,
    kind: str,
) -> list[dict]:
    """Select by language mix. Real play order stays first inside each language."""
    filler = await _catalogue_candidates(context, kind, max(limit, 20))
    return filter_and_mix_songs(list(primary or []) + filler, context, limit)


@router.get("/trending", response_model=list[SongOut])
async def trending_tracks(
    limit: int = Query(12, ge=1, le=50),
    current_user=Depends(get_current_user),
):
    """Most played tracks recently, filtered and mixed by user language."""
    context = await _user_language_context(current_user)
    ordered = await _play_aggregate(half_life_days=7.0)
    return await _fill_with_catalogue(ordered, limit, context, "trending")


@router.get("/top50", response_model=list[SongOut])
async def top50_tracks(
    limit: int = Query(50, ge=1, le=50),
    current_user=Depends(get_current_user),
):
    """Top 50 in the user's languages, ranked by real platform play counts."""
    context = await _user_language_context(current_user)
    ordered = await _play_aggregate(half_life_days=None)
    return await _fill_with_catalogue(ordered, limit, context, "top50")


@router.get("/ambient", response_model=list[SongOut])
async def ambient_tracks(
    limit: int = Query(12, ge=1, le=30),
    current_user=Depends(get_current_user),
):
    """Calm and instrumental tracks in the user's language mix."""
    context = await _user_language_context(current_user)
    songs = await _catalogue_candidates(context, "ambient", max(limit, 20))
    return filter_and_mix_songs(songs, context, limit)


@router.get("/mood-mixes")
async def mood_mixes(current_user=Depends(get_current_user)):
    """Playable mood mixes in the user's language mix."""
    context = await _user_language_context(current_user)
    moods = [
        ("calm", "Calm"), ("happy", "Happy"), ("romantic", "Romantic"),
        ("energetic", "Energetic"), ("focused", "Focused"), ("sad", "Sad"),
    ]
    languages = (context.get("languages") or context.get("allowed") or ["Hindi"])[:2]

    async def one_mix(mood: str) -> list[dict]:
        queries = []
        for lang in languages:
            queries.extend([f"{mood} {lang} songs", f"{lang} {mood} hits"])
        results = await asyncio.gather(
            *[search_tracks(q, limit=12) for q in queries],
            return_exceptions=True,
        )
        candidates: list[dict] = []
        for res in results:
            if isinstance(res, list):
                candidates.extend(res)
        picked = filter_and_mix_songs(candidates, context, 5)
        if len(picked) < 3:
            fallback = await get_recommendations_by_mood(mood, limit=15)
            picked = filter_and_mix_songs(candidates + list(fallback or []), context, 5)
        return picked

    results = await asyncio.gather(*[one_mix(mood) for mood, _ in moods], return_exceptions=True)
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
