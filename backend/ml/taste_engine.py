"""
LyriBotix - Learning Taste Engine (v2)

Builds a weighted taste profile from real behaviour events and ranks real
catalogue candidates. Pure helpers are database-free so they are easy to test.

Signals:
  song_played, song_listened, song_completed, song_skipped, song_replayed,
  song_liked, song_added_to_playlist, search_then_play

Profile dimensions:
  artists (split into individuals), genres, languages, moods
Weights use temporal decay (half-life 30 days).
"""

import logging
import math
import re
from collections import defaultdict
from datetime import datetime, timezone
from typing import Any, Dict, Iterable, List, Optional, Set, Tuple

logger = logging.getLogger("lyribotix.ml.taste")

DECAY_HALF_LIFE_DAYS = 30.0
MIN_SAMPLE_FOR_TRAITS = 10
DISCOVERY_RATIO = 0.2

# Event base weights. Positive events raise affinity, skips lower it.
EVENT_WEIGHTS: Dict[str, float] = {
    "song_played": 1.0,
    "song_listened": 1.5,
    "song_completed": 3.0,
    "song_replayed": 2.0,
    "song_liked": 5.0,
    "song_added_to_playlist": 5.0,
    "search_then_play": 1.5,
    "song_skipped": -2.5,
    "early_skip": -3.0,
    "song_disliked": -5.0,
}

LANGUAGES = {
    "hindi", "punjabi", "english", "tamil", "telugu", "malayalam", "kannada",
    "marathi", "bengali", "gujarati", "urdu", "bhojpuri", "haryanvi",
    "rajasthani", "odia", "assamese", "sanskrit", "spanish", "korean",
    "japanese", "arabic", "french", "german", "portuguese", "italian",
    "turkish", "russian", "indian", "pakistani",
}

_ARTIST_SPLIT_RE = re.compile(
    r"\s*(?:,|&|;|/|\bfeat\.?|\bft\.?|\bfeaturing\b|\bwith\b|\bx\b)\s*",
    re.IGNORECASE,
)


def split_artists(value: Any) -> List[str]:
    """Split a multi-artist string into individual artist names."""
    if not value:
        return []
    if isinstance(value, (list, tuple)):
        out: List[str] = []
        for item in value:
            out.extend(split_artists(item))
        return out
    text = str(value).strip()
    if not text:
        return []
    parts = [p.strip() for p in _ARTIST_SPLIT_RE.split(text) if p and p.strip()]
    seen: Set[str] = set()
    result: List[str] = []
    for part in parts or [text]:
        key = part.lower()
        if key not in seen:
            seen.add(key)
            result.append(part)
    return result


def normalize_genre_language(
    genre: Any, language: Any = None
) -> Tuple[Optional[str], Optional[str]]:
    """Return (genre, language). 'Punjabi Music' becomes language='Punjabi'."""
    lang = str(language or "").strip().lower()
    if lang and lang.endswith(" music"):
        lang = lang[: -len(" music")].strip()
    if lang and lang not in LANGUAGES:
        # Keep explicit non-empty language values as given.
        lang_value = str(language).strip().title()
    elif lang:
        lang_value = lang.title()
    else:
        lang_value = None

    raw_genre = str(genre or "").strip()
    if not raw_genre:
        return None, lang_value

    lower = raw_genre.lower()
    if lower.endswith(" music"):
        base = lower[: -len(" music")].strip()
        if base in LANGUAGES:
            return None, lang_value or base.title()
    if lower in LANGUAGES:
        return None, lang_value or lower.title()
    # Popularity labels are not genres.
    if lower in {
        "popular", "popular music", "hits", "top charts", "top chart",
        "trending", "latest", "new releases", "featured", "top 50", "top",
    }:
        return None, lang_value
    return raw_genre.title() if raw_genre.islower() else raw_genre, lang_value


def _parse_ts(value: Any) -> Optional[datetime]:
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    if isinstance(value, str):
        try:
            parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
            return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)
        except ValueError:
            return None
    return None


def _event_weight(event: Dict[str, Any]) -> float:
    event_type = event.get("effective_event") or event.get("event_type") or ""
    base = EVENT_WEIGHTS.get(event_type, 0.0)
    if base == 0.0:
        return 0.0
    if event_type == "song_listened":
        seconds = float(event.get("listen_time_seconds") or 0)
        # 30 seconds or less is still weak; 2+ minutes counts as full.
        base = 0.5 + min(2.5, seconds / 120.0 * 2.5)
    if event_type == "song_skipped" and event.get("listen_time_seconds") is not None:
        if float(event["listen_time_seconds"]) < 30:
            base = EVENT_WEIGHTS["early_skip"]
    return base


def build_taste_profile(
    events: Iterable[Dict[str, Any]], now: Optional[datetime] = None
) -> Dict[str, Any]:
    """Build weighted artist/genre/language/mood profiles from events."""
    now = now or datetime.now(timezone.utc)
    artists: Dict[str, float] = defaultdict(float)
    genres: Dict[str, float] = defaultdict(float)
    languages: Dict[str, float] = defaultdict(float)
    moods: Dict[str, float] = defaultdict(float)
    event_count = 0
    sample_count = 0

    for ev in events or []:
        if not isinstance(ev, dict):
            continue
        weight = _event_weight(ev)
        if weight == 0.0:
            continue
        ts = _parse_ts(ev.get("timestamp")) or now
        age_days = max(0.0, (now - ts).total_seconds() / 86400.0)
        decayed = weight * (0.5 ** (age_days / DECAY_HALF_LIFE_DAYS))
        event_count += 1
        if weight > 0:
            sample_count += 1

        extra = ev.get("extra") or {}
        language = ev.get("language") or extra.get("language")
        genre, lang = normalize_genre_language(ev.get("genre"), language)

        for artist in split_artists(ev.get("artist")):
            artists[artist] += decayed
        if genre:
            genres[genre] += decayed
        if lang:
            languages[lang] += decayed
        mood = (ev.get("mood") or ev.get("mood_tag") or "").strip().lower()
        if mood:
            moods[mood] += decayed

    def normalize(values: Dict[str, float], minimum: float = 0.05) -> Dict[str, float]:
        positive = {k: v for k, v in values.items() if v > minimum}
        if not positive:
            return {}
        top = max(positive.values()) or 1.0
        return {k: round(v / top, 4) for k, v in sorted(
            positive.items(), key=lambda kv: kv[1], reverse=True
        )}

    def as_list(values: Dict[str, float], n: int = 8) -> List[Dict[str, Any]]:
        return [{"name": k, "weight": v} for k, v in list(values.items())[:n]]

    artist_profile = normalize(artists)
    genre_profile = normalize(genres)
    language_profile = normalize(languages)
    mood_profile = normalize(moods)

    return {
        "artists": artist_profile,
        "genres": genre_profile,
        "languages": language_profile,
        "moods": mood_profile,
        "artist_weights": {k: round(v, 4) for k, v in sorted(
            artists.items(), key=lambda kv: kv[1], reverse=True
        ) if v > 0.05},
        "genre_weights": {k: round(v, 4) for k, v in sorted(
            genres.items(), key=lambda kv: kv[1], reverse=True
        ) if v > 0.05},
        "language_weights": {k: round(v, 4) for k, v in sorted(
            languages.items(), key=lambda kv: kv[1], reverse=True
        ) if v > 0.05},
        "mood_weights": {k: round(v, 4) for k, v in sorted(
            moods.items(), key=lambda kv: kv[1], reverse=True
        ) if v > 0.05},
        "top_artists": as_list(artist_profile),
        "top_genres": as_list(genre_profile),
        "top_languages": as_list(language_profile),
        "top_moods": as_list(mood_profile),
        "event_count": event_count,
        "sample_count": sample_count,
        "is_cold_start": sample_count < 3,
        "algorithm": "weighted_decay_taste_v2",
    }


VARIANT_TITLE_WORDS = {
    "lofi", "lo", "fi", "remix", "mix", "mashup", "slowed", "reverb", "reverbed",
    "cover", "teaser", "instrumental", "karaoke", "version", "live", "audio",
    "lyric", "lyrics", "video", "remastered", "female", "male", "duet", "reprise",
    "flip", "edit",
}


def _title_key(value: Any) -> str:
    text = str(value or "").lower()
    text = re.sub(r"\([^)]*\)|\[[^\]]*\]", " ", text)
    text = re.split(r"\s[-–—]\s|\s\|\s", text)[0]
    text = re.sub(r"[^a-z0-9]+", " ", text).strip()
    tokens = [t for t in text.split() if t not in VARIANT_TITLE_WORDS]
    return " ".join(tokens) or text


def _seed_tokens(seed: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    if not seed:
        return {}
    genre, lang = normalize_genre_language(seed.get("genre"), seed.get("language"))
    year_value = seed.get("year")
    try:
        year = int(str(year_value)[:4]) if year_value else None
    except (TypeError, ValueError):
        year = None
    film = str(seed.get("film") or seed.get("album") or "").strip() or None
    return {
        "artists": {a.lower() for a in split_artists(seed.get("artist"))},
        "genre": (genre or "").lower() or None,
        "language": (lang or "").lower() or None,
        "mood": (seed.get("mood_tag") or seed.get("mood") or "").lower() or None,
        "film": film,
        "year": year,
    }


def _profile_match_score(song: Dict[str, Any], values: Dict[str, Any]) -> float:
    artists = [a.lower() for a in split_artists(song.get("artist"))]
    genre, lang = normalize_genre_language(song.get("genre"), song.get("language"))
    mood = (song.get("mood_tag") or song.get("mood") or "").lower() or None
    artist_weights = {str(k).lower(): v for k, v in (values.get("artists") or {}).items()}
    genre_weights = values.get("genres") or {}
    language_weights = values.get("languages") or {}
    mood_weights = values.get("moods") or {}

    artist_match = max((artist_weights.get(a, 0.0) for a in artists), default=0.0)
    genre_match = genre_weights.get(genre, 0.0) if genre else 0.0
    language_match = language_weights.get(lang, 0.0) if lang else 0.0
    mood_match = mood_weights.get(mood, 0.0) if mood else 0.0
    return (
        artist_match * 0.40
        + genre_match * 0.25
        + language_match * 0.20
        + mood_match * 0.15
    )


def score_candidate(
    song: Dict[str, Any],
    profile: Dict[str, Any],
    seed_song: Optional[Dict[str, Any]] = None,
    session_profile: Optional[Dict[str, Any]] = None,
) -> float:
    """Score a catalogue candidate from 0..1, similarity first, then taste."""
    artists = split_artists(song.get("artist"))
    genre, lang = normalize_genre_language(song.get("genre"), song.get("language"))
    mood = (song.get("mood_tag") or song.get("mood") or "").lower() or None
    song_film = str(song.get("film") or song.get("album") or "").strip() or None
    try:
        song_year = int(str(song.get("year"))[:4]) if song.get("year") else None
    except (TypeError, ValueError):
        song_year = None

    long_term = _profile_match_score(song, profile)
    session = _profile_match_score(song, session_profile) if session_profile else 0.0

    seed = _seed_tokens(seed_song)
    similarity = 0.0
    if seed:
        candidate_artists = {a.lower() for a in artists}
        weighted = 0.0
        total_weight = 0.0
        if seed.get("artists"):
            total_weight += 0.40
            if candidate_artists & seed["artists"]:
                weighted += 0.40
        if seed.get("film"):
            total_weight += 0.20
            if song_film and _title_key(seed["film"]) == _title_key(song_film):
                weighted += 0.20
        if seed.get("language"):
            total_weight += 0.15
            if lang and seed["language"] == lang.lower():
                weighted += 0.15
        if seed.get("mood"):
            total_weight += 0.10
            if mood and seed["mood"] == mood:
                weighted += 0.10
        if seed.get("year") and song_year:
            total_weight += 0.10
            gap = abs(seed["year"] - song_year)
            weighted += 0.10 * max(0.0, 1.0 - gap / 20.0)
        if seed.get("genre"):
            total_weight += 0.05
            if genre and seed["genre"] == genre.lower():
                weighted += 0.05
        similarity = weighted / total_weight if total_weight else 0.0

    try:
        popularity = float(song.get("popularity") or 0)
    except (TypeError, ValueError):
        popularity = 0.0
    pop_norm = min(1.0, math.log10(popularity + 1) / 8.0) if popularity > 0 else 0.0

    if not seed:
        return round(min(1.0, long_term), 4)
    # Cold start: rely on similarity to the seed song.
    if profile.get("is_cold_start") or not profile.get("sample_count"):
        return round(min(1.0, similarity), 4)

    session_part = session if session_profile else long_term
    return round(
        min(1.0, similarity * 0.60 + session_part * 0.25 + long_term * 0.10 + pop_norm * 0.05),
        4,
    )


def select_recommendations(
    candidates: Iterable[Dict[str, Any]],
    profile: Dict[str, Any],
    limit: int = 10,
    seed_song: Optional[Dict[str, Any]] = None,
    recent_ids: Optional[Set[str]] = None,
    last_artist: Optional[str] = None,
    discovery_ratio: float = DISCOVERY_RATIO,
    session_profile: Optional[Dict[str, Any]] = None,
) -> List[Dict[str, Any]]:
    """Rank candidates, reserve ~20% for discovery, filter recent/back-to-back artists."""
    recent_ids = set(recent_ids or set())
    seed = seed_song or {}
    seed_id = str(seed.get("id") or seed.get("song_id") or "")
    seed_title_key = _title_key(seed.get("title"))
    blocked_artists = {a.lower() for a in split_artists(last_artist or seed.get("artist"))}

    ranked: List[Dict[str, Any]] = []
    seen: Set[str] = set()
    seen_titles: Set[str] = set()
    for song in candidates or []:
        if not isinstance(song, dict):
            continue
        sid = str(song.get("id") or song.get("song_id") or "")
        if not sid or sid in seen or sid in recent_ids or (seed_id and sid == seed_id):
            continue
        title_key = _title_key(song.get("title"))
        # Exclude the seed/current song and its other versions or remixes.
        if seed_title_key and title_key == seed_title_key:
            continue
        if title_key and title_key in seen_titles:
            continue
        seen.add(sid)
        if title_key:
            seen_titles.add(title_key)
        scored = dict(song)
        scored["score"] = score_candidate(song, profile, seed_song, session_profile)
        ranked.append(scored)

    ranked.sort(key=lambda s: s.get("score", 0.0), reverse=True)

    # Discovery pool: candidates that do not match the user's strongest signals.
    # With no learned artist signals (cold start), everything is a discovery
    # pick and similarity to the current song must drive the order instead.
    artist_weights = profile.get("artists") or {}
    discovery_pool = [
        s for s in ranked
        if not any(artist_weights.get(a, 0.0) > 0.15 for a in split_artists(s.get("artist")))
    ] if artist_weights else []
    discovery_count = max(1, round(limit * discovery_ratio)) if limit >= 5 and discovery_pool else 0
    discovery_ids = {str(s.get("id")) for s in discovery_pool[:discovery_count * 3]}

    exploration = []
    if discovery_count and discovery_pool:
        step = max(1, len(discovery_pool) // max(1, discovery_count))
        exploration = discovery_pool[::step][:discovery_count]

    main_count = max(0, limit - len(exploration))
    selected: List[Dict[str, Any]] = []
    chosen_ids: Set[str] = set()
    prev_artists: Set[str] = set()

    def artist_set(song: Dict[str, Any]) -> Set[str]:
        return {a.lower() for a in split_artists(song.get("artist"))}

    def can_take(song: Dict[str, Any], first: bool) -> bool:
        artists = artist_set(song)
        if not artists:
            return True
        if first:
            # Avoid starting with the same artist as the seed/current track.
            return not (artists & blocked_artists)
        return not (artists & prev_artists)

    main_pool = [song for song in ranked if str(song.get("id")) not in discovery_ids]

    # Pick in score order. Skipped candidates are reconsidered after the first
    # pick so a high-similarity song is never pushed to the back.
    while len(selected) < main_count:
        found = None
        for song in main_pool:
            sid = str(song.get("id"))
            if sid in chosen_ids:
                continue
            if can_take(song, not selected):
                found = song
                break
        if found is None:
            for song in main_pool:
                sid = str(song.get("id"))
                if sid in chosen_ids:
                    continue
                if not selected and artist_set(song) & blocked_artists:
                    continue
                found = song
                break
        if found is None:
            break
        sid = str(found.get("id"))
        chosen_ids.add(sid)
        selected.append(found)
        prev_artists = artist_set(found)

    for song in exploration:
        if len(selected) >= limit:
            break
        sid = str(song.get("id"))
        if sid in chosen_ids:
            continue
        chosen_ids.add(sid)
        selected.append(song)

    # Backfill if constraints were too strict.
    for song in ranked:
        if len(selected) >= limit:
            break
        sid = str(song.get("id"))
        if sid in chosen_ids:
            continue
        if sid in discovery_ids:
            continue
        chosen_ids.add(sid)
        selected.append(song)

    for item in selected:
        base = seed.get("title")
        if seed_song and base and item.get("score", 0) > 0:
            item["recommendation_reason"] = f"Because you listened to {base}."
        elif item.get("score", 0) > 0:
            item["recommendation_reason"] = "Recommended from your listening taste."
        else:
            item["recommendation_reason"] = "Fresh discovery pick for you."
    return selected[:limit]


async def _load_events(user_id: str) -> List[Dict[str, Any]]:
    from app import database

    db = database.db
    if db is None:
        return []
    try:
        return await db.user_interactions_extended.find(
            {"user_id": user_id}
        ).sort("timestamp", -1).to_list(length=500)
    except Exception:
        logger.warning("Could not load events for user %s", user_id, exc_info=True)
        return []


async def get_taste_profile_v2(user_id: str) -> Dict[str, Any]:
    from datetime import datetime, timezone as tz

    events = await _load_events(user_id)
    profile = build_taste_profile(events, now=datetime.now(tz.utc))
    if events:
        recent = [e for e in events if e.get("artist")]
        if recent:
            profile["last_artist"] = recent[0].get("artist")
            profile["last_title"] = recent[0].get("song_title") or ""
            _, lang = normalize_genre_language(recent[0].get("genre"), recent[0].get("language"))
            profile["last_language"] = lang
    return profile


async def recommend_for_user(
    user_id: str,
    limit: int = 12,
    seed_song: Optional[Dict[str, Any]] = None,
    discovery_ratio: float = DISCOVERY_RATIO,
    exclude_ids: Optional[Iterable[str]] = None,
) -> Dict[str, Any]:
    """Return ranked real-catalogue tracks plus the profile that produced them."""
    from app import database as _database
    from app.services.language_service import (
        filter_and_mix_songs,
        get_language_context,
        normalize_language,
    )
    from app.services.music_service import search_tracks

    profile = await get_taste_profile_v2(user_id)
    events = await _load_events(user_id)
    db = _database.db
    user_doc = None
    if db is not None:
        try:
            user_doc = await db.users.find_one({"_id": user_id})
        except Exception:
            user_doc = None
    language_context = await get_language_context(
        db, user_doc or {"_id": user_id, "preferred_languages": []}
    )
    mix_languages = language_context.get("languages") or language_context.get("allowed") or ["Hindi"]
    recent_ids = {str(e.get("song_id")) for e in events if e.get("song_id")}
    if exclude_ids:
        recent_ids.update(str(item) for item in exclude_ids if item)
    session_profile = (
        build_taste_profile(events[:50], now=datetime.now(timezone.utc))
        if events else None
    )

    seed = seed_song or {}
    if not profile.get("sample_count") and not seed:
        # Truly new user with no seed: use popular catalogue via taste-zero profile.
        pass

    queries: List[str] = []
    if seed:
        seed_artists = split_artists(seed.get("artist"))
        if seed_artists:
            queries.append(f"{seed_artists[0]} songs")
        seed_genre, seed_lang = normalize_genre_language(seed.get("genre"), seed.get("language"))
        if seed_genre:
            queries.append(f"{seed_genre} songs")
        elif seed_lang:
            queries.append(f"{seed_lang} songs")
        seed_album = seed.get("film") or seed.get("album")
        if seed_album:
            queries.append(f"{seed_album} songs")
        mood = seed.get("mood_tag") or seed.get("mood")
        if mood:
            queries.append(f"{mood} songs")

    for item in profile.get("top_genres", [])[:2]:
        queries.append(f"{item['name']} songs")
    for item in profile.get("top_artists", [])[:2]:
        queries.append(f"{item['name']} songs")
    for lang in mix_languages[:2]:
        queries.append(f"{lang} songs")
    if not queries:
        queries = [f"{mix_languages[0]} songs", f"Trending {mix_languages[0]}"]

    import asyncio

    unique_queries = list(dict.fromkeys(queries))[:6]
    fetch_limit = min(max(limit * 2, 20), 50)
    results = await asyncio.gather(
        *[search_tracks(q, limit=fetch_limit) for q in unique_queries],
        return_exceptions=True,
    )
    candidates: List[Dict[str, Any]] = []
    for res in results:
        if isinstance(res, list):
            candidates.extend(res)
        else:
            logger.debug("Taste candidate query failed: %s", res)

    # Ensure every candidate carries normalized genre/language fields.
    allowed_languages = {normalize_language(lang) for lang in (language_context.get("allowed") or mix_languages)}
    filtered_candidates = []
    for song in candidates:
        genre, lang = normalize_genre_language(song.get("genre"), song.get("language"))
        if genre:
            song["genre"] = genre
        if lang:
            song["language"] = lang
        song_lang = normalize_language(song.get("language") or lang)
        if allowed_languages and song_lang and song_lang not in allowed_languages:
            continue
        filtered_candidates.append(song)

    selected = select_recommendations(
        filtered_candidates,
        profile,
        limit=min(max(limit * 3, 15), 50),
        seed_song=seed_song,
        recent_ids=recent_ids,
        last_artist=seed.get("artist") or profile.get("last_artist"),
        discovery_ratio=discovery_ratio,
        session_profile=session_profile,
    )
    selected = filter_and_mix_songs(selected, language_context, limit)
    return {"songs": selected, "profile": profile}


async def save_taste_snapshot(user_id: str, profile: Dict[str, Any]) -> None:
    from app import database

    db = database.db
    if db is None:
        return
    try:
        await db.taste_profiles_v2.update_one(
            {"user_id": user_id},
            {"$set": {"user_id": user_id, **profile, "updated_at": datetime.now(timezone.utc)}},
            upsert=True,
        )
    except Exception:
        logger.warning("Could not save taste snapshot for %s", user_id, exc_info=True)
