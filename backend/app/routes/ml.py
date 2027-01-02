"""
LyriBotix – ML Routes

GET  /ml/music-dna              — User's behavioral Music DNA profile
GET  /ml/recommendations        — Full ML pipeline recommendations
POST /ml/interaction            — Record extended interaction with ML learning
GET  /ml/mood-correlations      — Learned mood-to-music correlations
GET  /ml/preference-profile     — User's full taste profile (affinities)
GET  /ml/taste-profile          — User's taste profile (alias)
GET  /ml/chat-interests         — Extracted interests from chat history
GET  /ml/search-patterns        — Patterns from search history
POST /ml/analyze-mood           — Standalone mood analysis (merged from /ai/)
"""

import logging
from collections import Counter
from typing import Optional

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query

from app.dependencies import get_current_user
from app.schemas.schemas import ExtendedInteractionRequest, MoodAnalysisRequest
from app.services.ai_service import analyze_mood_only
from ml.user_profile_builder import get_music_dna as _get_dna, build_music_dna
from ml.recommendation_engine import run_recommendation_pipeline
from ml.interaction_tracker import record_extended_interaction
from ml.preference_trainer import get_taste_profile, train_from_interaction
from ml.mood_correlation_engine import (
    get_mood_genre_correlation,
    get_all_mood_correlations,
    update_correlation,
)
from ml.chat_interest_analyzer import analyze_chat_interests
from ml.search_tracker import get_search_patterns
from ml.taste_engine import (
    recommend_for_user,
    get_taste_profile_v2,
    save_taste_snapshot,
)
from app.services.mood_queue import build_mood_queue

logger = logging.getLogger("lyribotix.ml")
router = APIRouter()


async def _enrich_dna_for_ui(user_id: str, dna: dict) -> dict:
    """Add frontend-friendly chart/stats fields to a Music DNA response.

    Top artists, top genres, the persona/archetype and the charts all come
    from the SAME counters, so the hero card never disagrees with the lists.
    """
    if not isinstance(dna, dict) or not dna.get("total_interactions"):
        return dna

    from app import database
    from app.services.metadata_service import backfill_user_metadata
    from ml.taste_engine import split_artists, normalize_genre_language

    try:
        await backfill_user_metadata(user_id)
    except Exception:
        pass

    pos_types = {
        "song_liked", "song_played", "song_completed", "song_listened",
        "song_replayed", "song_added_to_playlist", "search_then_play",
    }

    db = database.db
    out = dict(dna)
    top_genres = list(dna.get("top_genres") or [])
    top_artists = list(dna.get("top_artists") or [])
    genre_counter = Counter()
    artist_counter = Counter()
    language_counter = Counter()
    mood_counter = Counter()
    stats = {
        "total_songs_played": 0,
        "total_listening_minutes": 0.0,
        "unique_artists": 0,
        "unique_genres": 0,
        "liked_songs": 0,
        "diversity_score": dna.get("scores", {}).get("genre_diversity", 0),
    }

    if db is not None:
        try:
            extended = await db.user_interactions_extended.find(
                {"user_id": user_id}
            ).sort("timestamp", -1).to_list(length=1000)
            interactions = await db.user_interactions.find(
                {"user_id": user_id}
            ).sort("timestamp", -1).to_list(length=1000)
            mood_docs = await db.mood_history.find(
                {"user_id": user_id}
            ).sort("created_at", -1).to_list(length=500)
            liked_count = await db.user_liked_songs.count_documents({"user_id": user_id})
            all_acts = extended + interactions

            for a in all_acts:
                if a.get("event_type") not in pos_types:
                    continue
                g, l = normalize_genre_language(
                    a.get("genre"),
                    a.get("language") or (a.get("extra") or {}).get("language"),
                )
                if g:
                    genre_counter[g.title()] += 1
                if l:
                    language_counter[l.title()] += 1
                for artist in split_artists(a.get("artist")):
                    artist_counter[artist.title()] += 1
                mood = a.get("mood") or a.get("mood_tag")
                if mood:
                    mood_counter[str(mood).lower()] += 1
            for m in mood_docs:
                if m.get("mood"):
                    mood_counter[str(m.get("mood")).lower()] += 1

            if genre_counter:
                top_genres = [k for k, _ in genre_counter.most_common(5)]
            if artist_counter:
                top_artists = [k for k, _ in artist_counter.most_common(5)]

            plays = [
                e for e in extended
                if e.get("event_type") == "song_played"
                or e.get("effective_event") == "song_completed"
            ]
            basic_plays = [
                i for i in interactions if i.get("event_type") == "song_played"
            ]
            listen_seconds = 0.0
            for e in extended:
                if e.get("listen_time_seconds"):
                    listen_seconds += float(e["listen_time_seconds"] or 0)
                elif e.get("event_type") == "song_played":
                    listen_seconds += float((e.get("extra") or {}).get("duration_seconds") or 0)

            stats = {
                "total_songs_played": len(plays) + len(basic_plays),
                "total_listening_minutes": round(listen_seconds / 60, 1),
                "unique_artists": len(artist_counter),
                "unique_genres": len(genre_counter),
                "unique_languages": len(language_counter),
                "favorite_language": language_counter.most_common(1)[0][0] if language_counter else None,
                "liked_songs": liked_count,
                "diversity_score": dna.get("scores", {}).get("genre_diversity", 0),
            }
        except Exception:
            logger.warning("DNA enrichment failed for user %s", user_id, exc_info=True)

    # Persona from the same top-artist / top-genre source.
    persona = str(dna.get("persona") or "").strip()
    if not persona or persona in {"Engagement Level", "Discovering"}:
        if top_artists:
            persona = f"{top_artists[0]} Fan"
        elif top_genres:
            persona = f"{top_genres[0]} Fan"
        else:
            persona = "Music Explorer"

    summary_bits = [f"You are a {persona} listener."]
    if top_genres:
        summary_bits.append(f"Your top genres include {', '.join(top_genres[:3])}.")
    if top_artists:
        summary_bits.append(f"You listen most to {', '.join(top_artists[:3])}.")
    out["archetype"] = persona
    out["persona"] = persona
    out["top_artists"] = top_artists
    out["top_genres"] = top_genres
    out["summary"] = " ".join(summary_bits)
    out["traits"] = [
        {
            "name": "Engagement Energy" if d.get("label") == "Engagement Level" else (d.get("label") or d.get("key")),
            "key": d.get("key"),
            "value": d.get("score", 0),
            "has_data": d.get("has_data", True),
            "sample_size": d.get("sample_size", 0),
        }
        for d in dna.get("dna_display", [])
        if d.get("label") or d.get("key")
    ]

    out["stats"] = stats
    out["genre_distribution"] = [{"name": k, "count": v} for k, v in genre_counter.most_common(8)] if genre_counter else [{"name": g, "count": 1} for g in top_genres]
    out["artist_distribution"] = [{"name": k, "count": v} for k, v in artist_counter.most_common(6)] if artist_counter else [{"name": a, "count": 1} for a in top_artists]
    out["mood_distribution"] = [{"name": k, "count": v} for k, v in mood_counter.most_common(8)]
    out["language_distribution"] = [
        {"name": k, "count": v} for k, v in language_counter.most_common(6)
    ]
    return out


@router.get("/music-dna")
async def get_music_dna(
    refresh: bool = Query(False, description="Force rebuild DNA from scratch"),
    current_user=Depends(get_current_user),
):
    """
    Get the user's Music DNA profile.
    Returns behavioral scores across 8 data-driven dimensions.
    """
    user_id = str(current_user["_id"])

    if refresh:
        dna = await build_music_dna(user_id)
    else:
        dna = await _get_dna(user_id)
        # Rebuild older cached DNA once so persona and playlist-based
        # Curator data are present.
        if not dna.get("persona"):
            dna = await build_music_dna(user_id)

    dna.pop("_id", None)
    return await _enrich_dna_for_ui(user_id, dna)


@router.get("/recommendations")
async def ml_recommendations(
    mood: str = Query("calm"),
    limit: int = Query(10, ge=1, le=50),
    current_user=Depends(get_current_user),
):
    """
    Full ML pipeline recommendations.
    Runs: Taste Profile → Music DNA → Mood Correlation → JioSaavn → 7-Dimension Scoring.
    """
    user_id = str(current_user["_id"])

    result = await run_recommendation_pipeline(
        user_id=user_id,
        mood=mood,
        limit=limit,
    )

    return {
        "songs": result["songs"],
        "mood": result["mood"],
        "context_summary": result.get("context_summary", ""),
        "dna_summary": result.get("dna_summary", {}),
        "total_candidates": result.get("total_candidates", 0),
        "ranked_count": result.get("ranked_count", 0),
    }


@router.post("/interaction")
async def track_extended_interaction_route(
    payload: ExtendedInteractionRequest,
    background_tasks: BackgroundTasks,
    current_user=Depends(get_current_user),
):
    """
    Record an extended interaction with completion rate and listen time.
    Automatically triggers preference training and mood correlation via
    the interaction tracker's ML learning pipeline.
    """
    user_id = str(current_user["_id"])

    # Record the interaction (this auto-triggers ML learning)
    result = await record_extended_interaction(
        user_id=user_id,
        event_type=payload.event_type,
        song_id=payload.song_id,
        song_title=payload.song_title,
        artist=payload.artist,
        genre=payload.genre,
        mood=payload.mood,
        language=payload.language,
        completion_rate=payload.completion_rate,
        listen_time_seconds=payload.listen_time_seconds,
        session_id=payload.session_id,
        search_query=payload.search_query,
        tags=payload.tags,
        extra={
            "image_url": payload.image_url,
            "audio_url": payload.audio_url,
            "duration_seconds": payload.duration_seconds,
            "album": payload.album,
        },
    )

    if payload.event_type in (
        "song_played", "song_listened", "song_completed", "song_replayed",
        "song_skipped", "song_liked", "song_added_to_playlist", "search_then_play",
    ):
        profile = await get_taste_profile_v2(user_id)
        await save_taste_snapshot(user_id, profile)

    return {"status": "recorded", "event": payload.event_type}


@router.get("/mood-correlations")
async def get_mood_correlations(
    mood: Optional[str] = Query(None, description="Filter by specific mood"),
    current_user=Depends(get_current_user),
):
    """
    Get learned mood-to-music correlation data.
    If mood is specified, returns detail for that mood.
    Otherwise returns all moods summary.
    """
    user_id = str(current_user["_id"])

    if mood:
        return await get_mood_genre_correlation(user_id, mood)
    else:
        return await get_all_mood_correlations(user_id)


@router.get("/preference-profile")
async def get_preference_profile_route(current_user=Depends(get_current_user)):
    """Get the user's full preference/taste profile (genre/artist/tag affinities)."""
    user_id = str(current_user["_id"])
    return await get_taste_profile(user_id)


@router.get("/taste-profile")
async def get_taste_profile_route(current_user=Depends(get_current_user)):
    """
    Get the user's dynamic taste profile.
    Shows learned genre, artist, and tag affinities with temporal decay.
    """
    user_id = str(current_user["_id"])
    return await get_taste_profile(user_id)


def _seed_from_query(
    seed_id: Optional[str] = None,
    seed_title: Optional[str] = None,
    seed_artist: Optional[str] = None,
    seed_genre: Optional[str] = None,
    seed_language: Optional[str] = None,
    seed_mood: Optional[str] = None,
    seed_album: Optional[str] = None,
    seed_year: Optional[str] = None,
) -> Optional[dict]:
    if not any([
        seed_id, seed_title, seed_artist, seed_genre,
        seed_language, seed_mood, seed_album, seed_year,
    ]):
        return None
    return {
        "id": seed_id,
        "title": seed_title,
        "artist": seed_artist,
        "genre": seed_genre,
        "language": seed_language,
        "mood_tag": seed_mood,
        "film": seed_album,
        "album": seed_album,
        "year": seed_year,
    }


@router.get("/taste-profile-v2")
async def taste_profile_v2(current_user=Depends(get_current_user)):
    """Learned weighted artists, genres, languages and moods."""
    return await get_taste_profile_v2(str(current_user["_id"]))


@router.get("/for-you")
async def for_you(
    limit: int = Query(12, ge=1, le=30),
    current_user=Depends(get_current_user),
):
    """Personalised 'Recommended for you' from the real catalogue."""
    return await recommend_for_user(str(current_user["_id"]), limit=limit)


@router.get("/queue")
async def queue_recommendations(
    limit: int = Query(8, ge=1, le=30),
    seed_id: Optional[str] = None,
    seed_title: Optional[str] = None,
    seed_artist: Optional[str] = None,
    seed_genre: Optional[str] = None,
    seed_language: Optional[str] = None,
    seed_mood: Optional[str] = None,
    seed_album: Optional[str] = None,
    seed_year: Optional[str] = None,
    exclude_ids: Optional[str] = None,
    current_user=Depends(get_current_user),
):
    """Tracks related to the current/seed song, for queue autofill."""
    seed = _seed_from_query(
        seed_id, seed_title, seed_artist, seed_genre,
        seed_language, seed_mood, seed_album, seed_year,
    ) or {}
    excluded = [item.strip() for item in (exclude_ids or "").split(",") if item.strip()]
    result = await build_mood_queue(
        str(current_user["_id"]),
        seed_song=seed,
        limit=limit,
        exclude_ids=excluded,
    )
    # Keep the old list shape for existing clients while adding the mood.
    return {
        "songs": result.get("songs", []),
        "session_mood": result.get("session_mood"),
        "profile": result.get("profile", {}),
    }


@router.get("/because-you-listened")
async def because_you_listened(
    limit: int = Query(8, ge=1, le=30),
    artist: Optional[str] = None,
    title: Optional[str] = None,
    current_user=Depends(get_current_user),
):
    """'Because you listened to X' row. Uses explicit artist or last listened track."""
    user_id = str(current_user["_id"])
    profile = await get_taste_profile_v2(user_id)
    seed_artist = artist or profile.get("last_artist")
    seed_title = title or profile.get("last_title") or seed_artist
    seed_song = None
    if seed_artist:
        seed_song = {
            "artist": seed_artist,
            "title": seed_title,
            "language": None if artist else profile.get("last_language"),
            "genre": None,
        }
    result = await recommend_for_user(user_id, limit=limit, seed_song=seed_song)
    return {
        "title": f"Because you listened to {seed_artist}" if seed_artist else "Recommended for you",
        "seed_artist": seed_artist,
        "songs": result["songs"],
    }


@router.get("/chat-interests")
async def get_chat_interests(current_user=Depends(get_current_user)):
    """
    Get extracted interests from chat history analysis.
    Shows recurring genres, activities, languages, and mood distribution.
    """
    user_id = str(current_user["_id"])
    return await analyze_chat_interests(user_id)


@router.get("/search-patterns")
async def get_search_patterns_route(current_user=Depends(get_current_user)):
    """
    Get patterns from the user's search history.
    Shows top search terms and recent queries.
    """
    user_id = str(current_user["_id"])
    return await get_search_patterns(user_id)


@router.post("/analyze-mood")
async def analyze_mood(
    payload: MoodAnalysisRequest,
    _=Depends(get_current_user),
):
    """
    Standalone mood analysis from text.
    Uses Gemini AI with keyword-based fallback.
    (Merged from /ai/analyze-mood)
    """
    try:
        result = await analyze_mood_only(payload.text)
        return result
    except Exception as exc:
        logger.error("Mood analysis failed: %s", exc)
        raise HTTPException(status_code=502, detail=str(exc))
