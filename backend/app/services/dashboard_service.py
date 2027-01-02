"""
LyriBotix – Dashboard Service

Reads analytics data from MongoDB to power the /dashboard/* endpoints.
All collection reads use `mood_history` (consistent with chat.py writer).
"""

from collections import Counter
from datetime import datetime, timedelta, timezone

from app import database
from app.services.metadata_service import backfill_user_metadata
from ml.taste_engine import split_artists, normalize_genre_language

IST = timezone(timedelta(hours=5, minutes=30))
PLAY_EVENTS = {
    "song_played", "song_listened", "song_completed", "song_replayed", "search_then_play",
}


def _ist_date(ts):
    if isinstance(ts, str):
        try:
            ts = datetime.fromisoformat(ts.replace("Z", "+00:00"))
        except ValueError:
            return None
    if not isinstance(ts, datetime):
        return None
    if ts.tzinfo is None:
        ts = ts.replace(tzinfo=timezone.utc)
    return ts.astimezone(IST).date()

POSITIVE_EVENTS = {
    "song_liked", "song_played", "song_completed", "song_listened",
    "song_replayed", "song_added_to_playlist", "search_then_play",
}


def _positive_acts(extended, interactions):
    return [a for a in list(extended) + list(interactions) if a.get("event_type") in POSITIVE_EVENTS]


def _genre_of(act):
    genre, _lang = normalize_genre_language(act.get("genre"), act.get("language") or (act.get("extra") or {}).get("language"))
    return genre


def _language_of(act):
    _genre, lang = normalize_genre_language(act.get("genre"), act.get("language") or (act.get("extra") or {}).get("language"))
    return lang


def _artist_units(acts):
    units = []
    for a in acts:
        units.extend(x.lower() for x in split_artists(a.get("artist")))
    return units


def _get_db():
    return database.db


def _compute_streak(dates: set) -> int:
    """Count consecutive days of activity ending today or yesterday."""
    if not dates:
        return 0
    today = datetime.now(timezone.utc).date()
    cursor = today if today in dates else today - timedelta(days=1)
    if cursor not in dates:
        return 0
    streak = 0
    while cursor in dates:
        streak += 1
        cursor -= timedelta(days=1)
    return streak


def _collect_activity_dates(docs: list, field: str = "timestamp") -> set:
    dates = set()
    for doc in docs:
        ts = doc.get(field)
        if isinstance(ts, str):
            try:
                ts = datetime.fromisoformat(ts)
            except ValueError:
                continue
        if isinstance(ts, datetime):
            if ts.tzinfo is None:
                ts = ts.replace(tzinfo=timezone.utc)
            dates.add(ts.astimezone(IST).date())
    return dates


async def get_dashboard_stats(user_id: str):
    db = _get_db()
    if db is None:
        return {}
    try:
        await backfill_user_metadata(user_id)
    except Exception:
        pass

    total_chats = await db.chat_history.count_documents({"user_id": user_id, "role": "user"})
    playlists_count = await db.playlists.count_documents({"user_id": user_id})

    recommendation_logs = await db.recommendation_logs.find({"user_id": user_id}).to_list(length=500)
    songs_recommended = sum(len(r.get("recommended_songs", [])) for r in recommendation_logs)

    interactions = await db.user_interactions.find({"user_id": user_id}).to_list(length=1000)
    extended = await db.user_interactions_extended.find({"user_id": user_id}).to_list(length=1000)
    mood_docs = await db.mood_history.find({"user_id": user_id}).to_list(length=500)

    liked_collection = await db.user_liked_songs.count_documents({"user_id": user_id})
    liked_from_events = sum(1 for i in interactions if i.get("event_type") == "song_liked")
    liked_songs = liked_collection or liked_from_events
    skipped_songs = sum(
        1 for i in interactions
        if i.get("event_type") in ("song_skipped", "early_skip")
    ) + sum(
        1 for e in extended
        if e.get("effective_event") == "early_skip" or e.get("event_type") == "song_skipped"
    )

    all_acts = extended + interactions
    pos = _positive_acts(extended, interactions)
    mood_counter = Counter(a.get("mood") for a in pos if a.get("mood"))
    mood_counter.update(m.get("mood") for m in mood_docs if m.get("mood"))
    genre_counter = Counter(_genre_of(a) for a in pos if _genre_of(a))
    artist_counter = Counter(_artist_units(pos))
    language_counter = Counter(_language_of(a) for a in pos if _language_of(a))

    extended_plays = [
        e for e in extended
        if e.get("event_type") == "song_played" or e.get("effective_event") == "song_completed"
    ]
    basic_plays = [i for i in interactions if i.get("event_type") == "song_played"]
    listen_seconds = 0.0
    for e in extended:
        if e.get("listen_time_seconds"):
            listen_seconds += float(e["listen_time_seconds"])
        elif e.get("event_type") == "song_played":
            listen_seconds += float((e.get("extra") or {}).get("duration_seconds") or 0)

    activity_dates = _collect_activity_dates(all_acts) | _collect_activity_dates(
        mood_docs, "created_at"
    )

    return {
        "total_chats": total_chats,
        "songs_recommended": songs_recommended,
        "liked_songs": liked_songs,
        "skipped_songs": skipped_songs,
        "playlists_count": playlists_count,
        "total_songs_played": len(extended_plays) + len(basic_plays),
        "total_listening_minutes": round(listen_seconds / 60, 1),
        "unique_artists": len(set(_artist_units(pos))),
        "unique_genres": len({_genre_of(a) for a in pos if _genre_of(a)}),
        "unique_languages": len({_language_of(a) for a in pos if _language_of(a)}),
        "streak_days": _compute_streak(activity_dates),
        "most_common_mood": mood_counter.most_common(1)[0][0] if mood_counter else None,
        "favorite_genre": genre_counter.most_common(1)[0][0] if genre_counter else None,
        "favorite_artist": artist_counter.most_common(1)[0][0].title() if artist_counter else None,
        "favorite_language": language_counter.most_common(1)[0][0] if language_counter else None,
    }


async def get_mood_history(user_id: str, days: int = 30):
    """Daily listening activity and moods, grouped by IST date."""
    db = _get_db()
    if db is None:
        return []
    try:
        await backfill_user_metadata(user_id)
    except Exception:
        pass

    start = datetime.now(timezone.utc) - timedelta(days=days)

    logs = await db.mood_history.find({
        "user_id": user_id,
        "created_at": {"$gte": start},
    }).to_list(length=1000)
    plays = await db.user_interactions_extended.find({
        "user_id": user_id,
        "event_type": {"$in": list(PLAY_EVENTS)},
        "timestamp": {"$gte": start},
    }).to_list(length=5000)

    counter = Counter()
    for log in logs:
        day = _ist_date(log.get("created_at"))
        if not day:
            continue
        mood = (log.get("mood") or "calm").lower()
        counter[(day.isoformat(), mood)] += 1
    for event in plays:
        day = _ist_date(event.get("timestamp"))
        if not day:
            continue
        # Every play counts toward Listening Activity even without a mood.
        if event.get("event_type") == "song_listened":
            continue
        mood = (event.get("mood") or "listening").lower()
        counter[(day.isoformat(), mood)] += 1

    return [
        {"date": date, "mood": mood, "count": count}
        for (date, mood), count in sorted(counter.items())
    ]


async def get_user_insights(user_id: str):
    db = _get_db()
    if db is None:
        return {}
    try:
        await backfill_user_metadata(user_id)
    except Exception:
        pass

    interactions = await db.user_interactions.find({"user_id": user_id}).to_list(length=1000)
    extended = await db.user_interactions_extended.find({"user_id": user_id}).to_list(length=1000)
    mood_history = await db.mood_history.find({"user_id": user_id}).to_list(length=500)
    all_acts = extended + interactions
    pos = _positive_acts(extended, interactions)

    mood_counter = Counter(i.get("mood") for i in pos if i.get("mood"))
    mood_counter.update(m.get("mood") for m in mood_history if m.get("mood"))

    genre_counter = Counter(_genre_of(i) for i in pos if _genre_of(i))
    artist_counter = Counter(_artist_units(pos))
    language_counter = Counter(_language_of(i) for i in pos if _language_of(i))

    total_likes = await db.user_liked_songs.count_documents({"user_id": user_id})
    if not total_likes:
        total_likes = sum(1 for i in interactions if i.get("event_type") == "song_liked")
    total_skips = sum(
        1 for i in interactions
        if i.get("event_type") in ("song_skipped", "early_skip")
    ) + sum(
        1 for e in extended
        if e.get("effective_event") == "early_skip" or e.get("event_type") == "song_skipped"
    )

    # Only draw conclusions from enough real listening events. One or two
    # plays are not a taste signal.
    total_positive_events = len(pos)
    has_enough_data = total_positive_events >= 3
    top_mood_pair = mood_counter.most_common(1)[0] if mood_counter else None
    top_genre_pair = genre_counter.most_common(1)[0] if genre_counter else None
    top_artist_pair = artist_counter.most_common(1)[0] if artist_counter else None

    most_common_mood = top_mood_pair[0] if (top_mood_pair and top_mood_pair[1] >= 2) else None
    favorite_genre = top_genre_pair[0] if (top_genre_pair and top_genre_pair[1] >= 2) else None
    favorite_artist = top_artist_pair[0] if (top_artist_pair and top_artist_pair[1] >= 2) else None

    if has_enough_data and most_common_mood and favorite_genre:
        insight = (
            f"You mostly prefer {most_common_mood} moods with {favorite_genre} music. "
            f"LyriBotix will prioritize similar recommendations."
        )
        music_dna = f"{favorite_artist.title()} Fan" if favorite_artist else f"{favorite_genre} Fan"
    elif has_enough_data and favorite_genre:
        insight = (
            f"{favorite_genre} is your most played genre so far. "
            f"LyriBotix will use it in your recommendations."
        )
        music_dna = f"{favorite_genre} Fan"
    elif has_enough_data and most_common_mood:
        insight = f"Your most common listening mood is {most_common_mood}. Keep listening to refine your profile."
        music_dna = f"{most_common_mood.title()} Explorer"
    elif has_enough_data and favorite_artist:
        insight = (
            f"{favorite_artist.title()} is your most played artist so far. "
            f"LyriBotix will use this in your recommendations."
        )
        music_dna = f"{favorite_artist.title()} Fan"
    elif has_enough_data:
        insight = "Your listening profile is growing. Keep playing and liking songs to refine it."
        music_dna = "Music Explorer"
    else:
        insight = (
            "Not enough listening data yet. Play a few more songs so LyriBotix can learn your taste."
            if total_positive_events > 0
            else "LyriBotix is still learning your taste. Like, skip, and save songs to improve recommendations."
        )
        music_dna = "Discovering"

    return {
        "most_common_mood": most_common_mood,
        "favorite_genre": favorite_genre,
        "favorite_artist": favorite_artist,
        "music_dna": music_dna,
        "insight": insight,
        "total_likes": total_likes,
        "total_skips": total_skips,
        "favorite_language": language_counter.most_common(1)[0][0] if (language_counter and has_enough_data) else None,
        "top_moods": [{"name": k, "count": v} for k, v in mood_counter.most_common(5)],
        "top_genres": [{"name": k, "count": v} for k, v in genre_counter.most_common(5)],
        "top_artists": [{"name": k.title(), "count": v} for k, v in artist_counter.most_common(5)],
        "top_languages": [{"name": k, "count": v} for k, v in language_counter.most_common(5)],
        "total_positive_events": total_positive_events,
        "has_enough_data": has_enough_data,
    }
