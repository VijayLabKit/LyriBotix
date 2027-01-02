"""Mood-locked autofill queue (section 38).

- The chosen song sets the session mood.
- About 8 of 10 songs match that mood, 2 come from a close mood.
- Opposite moods are never mixed.
- Within the mood, candidates rank by language, era, artist and taste.
- Repeated skips lower the skipped style.
- No song repeats in a session.
"""

import asyncio
import logging
import math
import re
from collections import Counter
from datetime import datetime, timezone
from typing import Any, Dict, Iterable, List, Optional, Set, Tuple

from app import database
from app.services.language_service import diversify_songs, normalize_language
from app.services.song_tags import (
    close_moods,
    ensure_song_tags,
    infer_language,
    is_opposite_mood,
    normalize_mood,
)

logger = logging.getLogger("lyribotix.mood_queue")

MOOD_QUERIES: Dict[str, List[str]] = {
    "party": ["party hits", "dance hits", "party songs", "dance songs"],
    "happy": ["feel good hits", "dance hits", "happy songs"],
    "sad": ["sad songs", "heartbreak songs", "sad melodies"],
    "romantic": ["romantic hits", "love songs", "romantic songs"],
    "calm": ["calm songs", "peaceful acoustic songs", "relaxing songs"],
    "energetic": ["energetic songs", "workout songs", "dance hits"],
    "devotional": ["devotional songs", "bhajan", "spiritual songs"],
    "focused": ["focus songs", "lofi instrumental", "study music"],
    "relaxed": ["relaxing songs", "chill songs", "acoustic lounge"],
    "motivated": ["motivational songs", "workout anthems", "inspirational songs"],
    "angry": ["angry songs", "hard rock", "rap hits"],
    "stressed": ["calming songs", "healing music", "soft melodies"],
}


def _localized_queries(mood: str, language: str) -> List[str]:
    lang = normalize_language(language) or "Hindi"
    base = MOOD_QUERIES.get(mood) or [f"{mood} songs"]
    out = []
    for phrase in base:
        if lang == "Hindi":
            out.append(f"Bollywood {phrase}")
        out.append(f"{lang} {phrase}")
    return out


def _seed_queries(seed: Dict[str, Any], mood: str, profile: Dict[str, Any]) -> List[str]:
    language = normalize_language(seed.get("language")) or "Hindi"
    queries: List[str] = []
    # Songs from the same film/album are the closest relation.
    album = str(seed.get("album") or seed.get("film") or "").strip()
    if album and len(album) >= 3:
        queries.append(f"{album} songs")
    # Same singer/composer/artist.
    raw_artist = str(seed.get("artist") or seed.get("artist_name") or "").strip()
    primary_artist = re.split(
        r"\s*(?:,|&|;|/|\bfeat\.?|\bft\.?|\bfeaturing\b|\bwith\b)\s*",
        raw_artist,
        maxsplit=1,
        flags=re.IGNORECASE,
    )[0].strip()
    if primary_artist:
        queries.append(f"{primary_artist} songs")
    # Similar era.
    year = _year(seed)
    if year and 1950 <= year <= 2100:
        queries.append(f"{year} {language} {mood} songs")
    # User taste artists in the same mood and language.
    taste_artists = [
        item.get("name") if isinstance(item, dict) else item
        for item in (profile.get("top_artists") or [])[:2]
    ]
    for artist in taste_artists:
        if artist:
            queries.append(f"{artist} {language} songs")
    for query in _localized_queries(mood, language):
        queries.append(query)
    return list(dict.fromkeys(q.strip() for q in queries if q.strip()))[:8]


def _norm(value: Any) -> str:
    return " ".join(re.findall(r"[a-z0-9]+", str(value or "").lower()))


def _title_key(song: Dict[str, Any]) -> str:
    words = [
        w for w in _norm(song.get("title") or song.get("name"))
        if w not in {"remix", "lofi", "live", "version", "cover", "slowed", "reverb"}
    ]
    return " ".join(words)


def _artist_keys(song: Dict[str, Any]) -> Set[str]:
    raw = str(song.get("artist") or song.get("artist_name") or "").lower()
    return {
        _norm(part)
        for part in re.split(r"\s*(?:,|&|;|/|\bfeat\.?|\bft\.?|\bfeaturing\b|\bwith\b)\s*", raw)
        if _norm(part)
    }


def _artists_from_profile(profile: Dict[str, Any]) -> Set[str]:
    out: Set[str] = set()
    for item in profile.get("top_artists") or []:
        name = item.get("name") if isinstance(item, dict) else item
        if name:
            out.add(_norm(name))
    for key in (profile.get("artists") or profile.get("artist_weights") or {}).keys():
        out.add(_norm(key))
    return {x for x in out if x}


def _languages_from_profile(profile: Dict[str, Any]) -> Dict[str, float]:
    out: Dict[str, float] = {}
    for item in profile.get("languages") or profile.get("top_languages") or []:
        if isinstance(item, dict):
            name = str(item.get("name") or "").lower()
            weight = float(item.get("weight") or item.get("score") or item.get("count") or 1)
            if name:
                out[name] = max(out.get(name, 0.0), weight)
        elif item:
            out[str(item).lower()] = max(out.get(str(item).lower(), 0.0), 1.0)
    for key, value in (profile.get("language_weights") or {}).items():
        out[str(key).lower()] = max(out.get(str(key).lower(), 0.0), float(value or 0))
    return out


def _genres_from_profile(profile: Dict[str, Any]) -> Dict[str, float]:
    out: Dict[str, float] = {}
    for item in profile.get("top_genres") or []:
        if isinstance(item, dict):
            name = str(item.get("name") or "").lower()
            if name:
                out[name] = max(out.get(name, 0.0), float(item.get("weight") or item.get("score") or 1))
        elif item:
            out[str(item).lower()] = max(out.get(str(item).lower(), 0.0), 1.0)
    for key, value in (profile.get("genre_weights") or {}).items():
        out[str(key).lower()] = max(out.get(str(key).lower(), 0.0), float(value or 0))
    return out


def _year(song: Dict[str, Any]) -> Optional[int]:
    try:
        value = int(str(song.get("year") or "")[:4])
        return value if 1900 <= value <= 2100 else None
    except (TypeError, ValueError):
        return None


def rank_mood_candidate(
    song: Dict[str, Any],
    *,
    seed: Dict[str, Any],
    profile: Dict[str, Any],
    skip_artists: Counter,
    skip_genres: Counter,
) -> float:
    score = 0.0
    languages = _languages_from_profile(profile)
    genres = _genres_from_profile(profile)
    taste_artists = _artists_from_profile(profile)

    language = str(song.get("language") or "").lower()
    if language:
        if languages:
            score += min(2.0, languages.get(language, 0.0))
        if language == str(seed.get("language") or "").lower():
            score += 1.2

    seed_artists = _artist_keys(seed)
    artists = _artist_keys(song)
    if seed_artists and artists & seed_artists:
        score += 1.5
    if taste_artists and artists & taste_artists:
        score += 1.5

    genre = str(song.get("genre") or "").lower()
    if genre and genres:
        score += min(1.5, genres.get(genre, 0.0))
    if genre and genre == str(seed.get("genre") or "").lower():
        score += 0.8

    seed_album = _norm(seed.get("album") or seed.get("film"))
    album = _norm(song.get("album") or song.get("film"))
    if seed_album and album and len(seed_album) >= 3 and (seed_album in album or album in seed_album):
        score += 2.5

    seed_year = _year(seed)
    year = _year(song)
    if seed_year and year:
        if seed_year // 10 == year // 10:
            score += 1.5
        elif abs(seed_year - year) <= 5:
            score += 1.0

    # Popular, official releases make a better queue than low-quality stock.
    try:
        popularity = int(song.get("popularity") or 0)
    except (TypeError, ValueError):
        popularity = 0
    if popularity > 0:
        score += min(2.0, math.log10(popularity + 1) * 0.35)
    if song.get("is_official"):
        score += 0.5

    # Repeated skips reduce that style.
    for artist in artists:
        score -= float(skip_artists.get(artist, 0)) * 0.9
    if genre:
        score -= float(skip_genres.get(genre, 0)) * 0.6
    return round(score, 4)


def select_mood_queue(
    candidates: List[Dict[str, Any]],
    *,
    mood: str,
    seed: Dict[str, Any],
    profile: Dict[str, Any],
    limit: int = 10,
    exclude_ids: Optional[Iterable[str]] = None,
    skip_artists: Optional[Counter] = None,
    skip_genres: Optional[Counter] = None,
) -> List[Dict[str, Any]]:
    """Pick an 8:2 match:close queue from tagged candidates."""
    session_mood = normalize_mood(mood) or "calm"
    close = [m for m in close_moods(session_mood) if not is_opposite_mood(session_mood, m)]
    allowed = {session_mood, *close}
    excluded = {str(x) for x in (exclude_ids or []) if x}
    seed_id = str(seed.get("id") or seed.get("song_id") or "")
    seed_key = _title_key(seed)
    skip_artists = skip_artists or Counter()
    skip_genres = skip_genres or Counter()

    match_pool: List[Dict[str, Any]] = []
    close_pool: List[Dict[str, Any]] = []
    seen_ids: Set[str] = set()
    seen_titles: Set[str] = set()
    if seed_id:
        seen_ids.add(seed_id)
    if seed_key:
        seen_titles.add(seed_key)

    for raw in candidates or []:
        if not isinstance(raw, dict):
            continue
        song = ensure_song_tags(dict(raw))
        sid = str(song.get("id") or song.get("song_id") or "")
        if not sid or sid in excluded or sid in seen_ids:
            continue
        title_key = _title_key(song)
        if title_key and title_key in seen_titles:
            continue
        song_mood = normalize_mood(song.get("mood_tag"))
        if not song_mood or song_mood not in allowed:
            continue
        if is_opposite_mood(session_mood, song_mood):
            continue
        seen_ids.add(sid)
        if title_key:
            seen_titles.add(title_key)
        if song_mood == session_mood:
            match_pool.append(song)
        else:
            close_pool.append(song)

    def rank(pool):
        return sorted(
            pool,
            key=lambda s: rank_mood_candidate(
                s, seed=seed, profile=profile,
                skip_artists=skip_artists, skip_genres=skip_genres,
            ),
            reverse=True,
        )

    match_pool = diversify_songs(rank(match_pool), compilation_cap=2, album_cap=3)
    close_pool = diversify_songs(rank(close_pool), compilation_cap=2, album_cap=3)
    total = max(1, int(limit))
    close_target = max(1, round(total * 0.2)) if total >= 5 else 0
    match_target = total - close_target

    # If one pool is short, fill from the other allowed pool. Never use an
    # opposite mood.
    selected_close = close_pool[:close_target]
    selected_match = match_pool[:match_target]
    if len(selected_match) < match_target:
        extra = close_pool[len(selected_close): len(selected_close) + (match_target - len(selected_match))]
        selected_close.extend(extra)
    if len(selected_close) < close_target:
        extra = match_pool[len(selected_match): len(selected_match) + (close_target - len(selected_close))]
        selected_match.extend(extra)

    selected = list(selected_match[:match_target])
    close_slots = set()
    if selected_close and total > 1:
        step = max(2, total // max(1, len(selected_close)))
        close_slots = {min(total - 1, (i + 1) * step - 1) for i in range(len(selected_close))}
    out: List[Dict[str, Any]] = []
    ci = 0
    mi = 0
    for index in range(total):
        if index in close_slots and ci < len(selected_close):
            song = selected_close[ci]
            ci += 1
        elif mi < len(selected_match):
            song = selected_match[mi]
            mi += 1
        elif ci < len(selected_close):
            song = selected_close[ci]
            ci += 1
        else:
            break
        song = dict(song)
        song["session_mood"] = session_mood
        song["recommendation_reason"] = (
            f"{session_mood.title()} mood mix — chosen for your session."
            if normalize_mood(song.get("mood_tag")) == session_mood
            else f"{session_mood.title()} mood mix — close mood pick."
        )
        out.append(song)
    return out[:total]


async def _load_skip_stats(user_id: str) -> Tuple[Counter, Counter]:
    db = database.db
    skip_artists: Counter = Counter()
    skip_genres: Counter = Counter()
    if db is None:
        return skip_artists, skip_genres
    try:
        docs = await db.user_interactions_extended.find(
            {"user_id": user_id, "event_type": {"$in": ["song_skipped", "song_disliked"]}}
        ).sort("timestamp", -1).to_list(length=60)
    except Exception:
        return skip_artists, skip_genres
    for doc in docs:
        for artist in _artist_keys(doc):
            if str(doc.get("event_type")) == "song_disliked":
                skip_artists[artist] += 2
            else:
                skip_artists[artist] += 1
        genre = _norm(doc.get("genre"))
        if genre:
            skip_genres[genre] += 1
    return skip_artists, skip_genres


async def _fetch_mood_candidates(
    mood: str,
    limit: int,
    *,
    seed: Optional[Dict[str, Any]] = None,
    profile: Optional[Dict[str, Any]] = None,
) -> List[Dict[str, Any]]:
    from app.services.music_service import get_recommendations_by_mood, search_tracks

    seed = seed or {}
    profile = profile or {}
    queries = _seed_queries(seed, mood, profile) if seed else _localized_queries(mood, "Hindi")[:3]
    if not queries:
        queries = [f"{mood} songs"]
    results = await asyncio.gather(
        *[search_tracks(q, limit=max(limit * 4, 40)) for q in queries],
        return_exceptions=True,
    )
    seed_source = str(seed.get("source") or "saavn")
    seed_language = normalize_language(
        seed.get("language") or infer_language(seed, default="Hindi")
    )
    out: List[Dict[str, Any]] = []
    seen = set()
    for res in results:
        if not isinstance(res, list):
            continue
        for song in res:
            if not isinstance(song, dict):
                continue
            item = dict(song)
            if item.get("is_variant"):
                continue
            ensure_song_tags(item)
            lang = normalize_language(item.get("language"))
            if seed_language and lang and lang != seed_language:
                continue
            sid = str(item.get("id") or "")
            if not sid or sid in seen:
                continue
            seen.add(sid)
            out.append(item)

    # If the specific queries are thin, fill with mood hits in the same language.
    if len(out) < max(limit, 10):
        try:
            fallback = await get_recommendations_by_mood(mood, limit=max(limit, 10))
        except Exception:
            fallback = []
        for song in fallback or []:
            if not isinstance(song, dict):
                continue
            item = dict(song)
            if item.get("is_variant"):
                continue
            ensure_song_tags(item)
            lang = normalize_language(item.get("language"))
            if seed_language and lang and lang != seed_language:
                continue
            sid = str(item.get("id") or "")
            if not sid or sid in seen:
                continue
            seen.add(sid)
            out.append(item)
    return out


async def build_mood_queue(
    user_id: str,
    seed_song: Optional[Dict[str, Any]] = None,
    limit: int = 10,
    exclude_ids: Optional[Iterable[str]] = None,
) -> Dict[str, Any]:
    """Build the next songs around the seed/session mood."""
    from ml.taste_engine import get_taste_profile_v2

    seed = dict(seed_song or {})
    ensure_song_tags(seed)
    session_mood = (
        normalize_mood(seed.get("session_mood"))
        or normalize_mood(seed.get("mood_tag"))
        or normalize_mood(seed.get("mood"))
        or "calm"
    )
    profile = await get_taste_profile_v2(user_id)
    skip_artists, skip_genres = await _load_skip_stats(user_id)

    moods_to_fetch = [session_mood] + [
        m for m in close_moods(session_mood)
        if not is_opposite_mood(session_mood, m)
    ][:2]
    results = await asyncio.gather(
        *[
            _fetch_mood_candidates(m, max(limit, 10), seed=seed, profile=profile if isinstance(profile, dict) else {})
            for m in moods_to_fetch
        ],
        return_exceptions=True,
    )
    candidates: List[Dict[str, Any]] = []
    for res in results:
        if isinstance(res, list):
            candidates.extend(res)

    songs = select_mood_queue(
        candidates,
        mood=session_mood,
        seed=seed,
        profile=profile if isinstance(profile, dict) else {},
        limit=limit,
        exclude_ids=exclude_ids,
        skip_artists=skip_artists,
        skip_genres=skip_genres,
    )
    return {"songs": songs, "session_mood": session_mood, "profile": profile}
