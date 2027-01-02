"""Music provider registry, parallel search, merging and ranking."""

import asyncio
import difflib
import logging
import re
from typing import Any, Dict, List, Optional

from app import database
from app.config import get_settings
from app.services.providers.base import SongProvider, classify_category
from app.services.providers.saavn import SaavnProvider
from app.services.saavn_service import (
    _base_title_key as _saavn_base_title_key,
    _canonical_tokens as _saavn_canonical_tokens,
    _requested_variants,
    _variant_kind_for,
)
from app.services.search_rules import apply_search_rules
from app.services.song_tags import ensure_song_tags

logger = logging.getLogger("lyribotix.providers")
settings = get_settings()

_PROVIDERS: List[SongProvider] = [
    SaavnProvider(),
]
_BY_NAME: Dict[str, SongProvider] = {p.name: p for p in _PROVIDERS}
_ENABLED_OVERRIDES: Dict[str, bool] = {}


def get_provider(name: str) -> Optional[SongProvider]:
    return _BY_NAME.get(name)


def all_providers() -> List[SongProvider]:
    return list(_PROVIDERS)


async def _load_overrides() -> Dict[str, bool]:
    db = database.db
    if db is None:
        return dict(_ENABLED_OVERRIDES)
    try:
        docs = await db.music_sources.find({}).to_list(length=50)
        stored = {
            str(doc.get("name")): bool(doc.get("enabled"))
            for doc in docs
            if doc.get("name")
        }
        return {**_ENABLED_OVERRIDES, **stored}
    except Exception:
        return dict(_ENABLED_OVERRIDES)


async def is_source_enabled(name: str) -> bool:
    provider = _BY_NAME.get(name)
    if not provider:
        return False
    overrides = await _load_overrides()
    if name in overrides:
        return bool(overrides[name])
    return provider.default_enabled()


async def set_source_enabled(name: str, enabled: bool) -> bool:
    provider = _BY_NAME.get(name)
    if not provider:
        return False
    _ENABLED_OVERRIDES[name] = bool(enabled)
    db = database.db
    if db is not None:
        try:
            await db.music_sources.update_one(
                {"name": name},
                {"$set": {"name": name, "enabled": bool(enabled)}},
                upsert=True,
            )
        except Exception:
            logger.debug("Could not save source setting", exc_info=True)
    return True


async def list_source_statuses() -> List[Dict[str, Any]]:
    overrides = await _load_overrides()
    out = []
    for provider in _PROVIDERS:
        enabled = bool(overrides.get(provider.name, provider.default_enabled()))
        status = {
            "name": provider.name,
            "display_name": provider.display_name,
            "configured": bool(provider.is_configured()),
            "requires_key": bool(provider.requires_key),
            "enabled": enabled,
            "terms": provider.terms(),
        }
        if hasattr(provider, "quota_remaining"):
            try:
                status["quota_remaining"] = await provider.quota_remaining()
            except Exception:
                status["quota_remaining"] = None
        out.append(status)
    return out


async def _enabled_providers() -> List[SongProvider]:
    overrides = await _load_overrides()
    return [
        p
        for p in _PROVIDERS
        if bool(overrides.get(p.name, p.default_enabled())) and p.is_configured()
    ]


# ── Merge, de-duplicate and rank (section 24 order) ───────────────────────────

def _norm_tokens(value: Any) -> List[str]:
    return [t for t in re.split(r"[^a-z0-9]+", str(value or "").lower()) if t]


def _canon_tokens(value: Any) -> List[str]:
    if isinstance(value, (list, tuple)):
        return [str(t) for t in value]
    return _saavn_canonical_tokens(value)


def _compact(value: Any) -> str:
    return "".join(_canon_tokens(value))


def _base_title(song: Dict[str, Any]) -> str:
    return _saavn_base_title_key(song.get("title"))


def _first_artist(song: Dict[str, Any]) -> str:
    artist = str(song.get("artist") or "").lower()
    parts = re.split(r"\s*(?:,|&|;|/|\bfeat\.?|\bft\.?|\bfeaturing\b|\bwith\b)\s*", artist)
    return parts[0].strip() if parts else ""


def _duration(song: Dict[str, Any]) -> int:
    try:
        return int(song.get("duration_seconds") or 0)
    except (TypeError, ValueError):
        return 0


def _is_duplicate(a: Dict[str, Any], b: Dict[str, Any]) -> bool:
    if str(a.get("id")) == str(b.get("id")):
        return True
    base_a, base_b = _base_title(a), _base_title(b)
    if not base_a or base_a != base_b:
        return False
    da, db_ = _duration(a), _duration(b)
    if da and db_ and abs(da - db_) > 8:
        return False
    artist_a, artist_b = _first_artist(a), _first_artist(b)
    if da and db_ and abs(da - db_) <= 8:
        # Same title and length: treat as the same recording even when a
        # compilation lists different performers.
        return True
    if artist_a and artist_b and artist_a != artist_b:
        return False
    return True


def _is_variant_song(song: Dict[str, Any]) -> bool:
    if song.get("is_variant"):
        return True
    return bool(song.get("variant_kind"))


def _original_score(song: Dict[str, Any]) -> float:
    score = 0.0
    if song.get("is_official"):
        score += 2.0
    album = str(song.get("album") or "")
    low = album.lower()
    compilation = any(
        re.search(rf"(^|[^a-z]){re.escape(word)}([^a-z]|$)", low)
        for word in (
            "hits", "top 50", "top 100", "best of", "best", "collection", "anthems",
            "swag", "mashup", "party", "sad songs", "bollywood", "punjabi",
            "bhojpuri", "jukebox", "playlist", "chart", "trending", "hunk",
            "vol.", "volume", "golden", "superhit", "cover", "all time",
        )
    )
    if album and not compilation:
        score += 2.0
        if song.get("film"):
            score += 1.0
    if _is_variant_song(song):
        score -= 4.0
    return score


def _dedupe_quality(song: Dict[str, Any]) -> tuple:
    kind = str(song.get("variant_kind") or "")
    return (
        1 if not _is_variant_song(song) else 0,
        int(round(_original_score(song) * 10)),
        1 if song.get("audio_url") else 0,
        int(song.get("popularity") or 0),
        int(song.get("user_plays") or 0),
        -len(str(song.get("artist") or "")),
    )


def dedupe_songs(songs: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    out: List[Dict[str, Any]] = []
    for song in songs or []:
        if not isinstance(song, dict):
            continue
        index = next((i for i, item in enumerate(out) if _is_duplicate(item, song)), None)
        if index is None:
            out.append(song)
            continue
        existing = out[index]
        keep, drop = (song, existing) if _dedupe_quality(song) > _dedupe_quality(existing) else (existing, song)
        # Fill missing metadata from the duplicate; prefer a full stream entry.
        for key in (
            "genre", "language", "mood_tag", "tempo", "image", "year", "film",
            "composer", "label", "is_official", "audio_url", "preview_url", "album",
        ):
            if not keep.get(key) and drop.get(key):
                keep[key] = drop[key]
        out[index] = keep
    return out


def _taste_bonus(song: Dict[str, Any], taste: Optional[Dict[str, Any]]) -> float:
    if not isinstance(taste, dict) or not taste:
        return 0.0
    artists = taste.get("artists") or taste.get("artist_weights") or {}
    genres = taste.get("genres") or taste.get("genre_weights") or {}
    score = 0.0
    artist_low = str(song.get("artist") or "").lower()
    for key, val in artists.items():
        if str(key).lower() in artist_low:
            score = max(score, float(val or 0.0))
    genre = str(song.get("genre") or "").lower()
    if genre:
        score += 0.3 * float(genres.get(genre) or 0.0)
    return score


def relevance_score(query: str, song: Dict[str, Any]) -> float:
    q_tokens = _canon_tokens(query)
    if not q_tokens:
        return 0.0
    q_text = " ".join(q_tokens)
    q_compact = "".join(q_tokens)
    title = str(song.get("title") or "")
    title_tokens = _canon_tokens(title)
    title_text = " ".join(title_tokens)
    title_compact = "".join(title_tokens)
    artist_text = str(song.get("artist") or "").lower()
    artist_tokens = set(_canon_tokens(song.get("artist")))
    actors_raw = song.get("actors") or song.get("starring") or ""
    if isinstance(actors_raw, (list, tuple)):
        actors_raw = " ".join(str(a) for a in actors_raw)
    people_tokens = set(_canon_tokens(f"{actors_raw} {song.get('film') or ''}"))
    score = 0.0
    repeated_half = ""
    if len(q_tokens) == 1 and len(q_compact) >= 4 and len(q_compact) % 2 == 0:
        half = q_compact[: len(q_compact) // 2]
        if half == q_compact[len(q_compact) // 2:]:
            repeated_half = half
    if repeated_half and title_tokens[:2] == [repeated_half, repeated_half]:
        score = 1.0
    elif title_text and (
        title_text == q_text
        or (title_compact == q_compact and not (repeated_half and len(title_tokens) == 1))
    ):
        score = 1.0
    elif title_compact and len(q_compact) >= 4 and title_compact.startswith(q_compact):
        score = 0.9 if repeated_half and len(title_tokens) == 1 else 0.97
    elif title_text and title_text.startswith(q_text):
        score = 0.95
    elif q_text in title_text:
        score = 0.9
    elif title_tokens and all(tok in title_tokens for tok in q_tokens):
        score = 0.8
    elif title_text and title_text in q_text:
        score = 0.78
    elif q_text and q_text in artist_text:
        score = 0.94
    elif len(q_tokens) >= 2 and set(q_tokens) <= artist_tokens:
        score = 0.94
    elif len(q_tokens) >= 2 and set(q_tokens) <= people_tokens:
        score = 0.88
    elif len(q_tokens) == 1 and q_tokens[0] in artist_tokens:
        score = 0.72
    else:
        overlap = set(q_tokens) & set(title_tokens)
        if overlap:
            score = 0.5 + 0.25 * (len(overlap) / len(q_tokens))
        else:
            score = difflib.SequenceMatcher(None, q_text, title_text).ratio() * 0.45
    requested = _requested_variants(query)
    variant_kind = str(song.get("variant_kind") or "")
    if _is_variant_song(song) and not (
        variant_kind in requested or "variant" in requested
    ):
        score = min(score, 0.6)
    return round(min(1.0, score), 4)


def rank_merged(query: str, songs: List[Dict[str, Any]], taste=None) -> List[Dict[str, Any]]:
    requested = _requested_variants(query)

    def key(song):
        relevance = relevance_score(query, song)
        variant_kind = str(song.get("variant_kind") or "")
        penalized = _is_variant_song(song) and not (
            variant_kind in requested or "variant" in requested
        )
        return (
            relevance,
            1 if not penalized else 0,
            _original_score(song),
            int(song.get("popularity") or 0),
            int(song.get("user_plays") or 0),
            _taste_bonus(song, taste),
        )

    ranked = sorted(songs, key=key, reverse=True)
    for song in ranked:
        song["score"] = relevance_score(query, song)
        song.pop("_order", None)
        song.pop("_saavn_rank", None)
    return ranked


async def _attach_user_plays(songs: List[Dict[str, Any]]) -> None:
    """Add real platform play counts to each candidate before ranking."""
    db = database.db
    if db is None or not songs:
        return
    lookup: Dict[str, List[str]] = {}
    for song in songs:
        sid = str(song.get("id") or "")
        if not sid:
            continue
        keys = {sid, sid.split(":")[-1], f"saavn:{sid.split(':')[-1]}"}
        for key in keys:
            if key:
                lookup.setdefault(key, []).append(sid)
        song.setdefault("user_plays", 0)
    ids = list(lookup.keys())
    counts: Dict[str, int] = {}
    try:
        rows = await db.user_interactions_extended.aggregate([
            {"$match": {
                "song_id": {"$in": ids},
                "event_type": {"$in": [
                    "song_played", "song_listened", "song_completed",
                    "song_replayed", "search_then_play",
                ]},
            }},
            {"$group": {"_id": "$song_id", "count": {"$sum": 1}}},
        ]).to_list(length=5000)
        counts = {str(row.get("_id")): int(row.get("count", 0)) for row in rows}
    except Exception:
        counts = {}
    for song in songs:
        sid = str(song.get("id") or "")
        total = 0
        for key in {sid, sid.split(":")[-1], f"saavn:{sid.split(':')[-1]}"}:
            total += counts.get(key, 0)
        song["user_plays"] = total


def _ensure_fields(
    song: Dict[str, Any],
    source_name: str,
    provider: SongProvider,
    query: str = "",
) -> Dict[str, Any]:
    song.setdefault("source", source_name)
    terms = provider.terms()
    song.setdefault("license", terms.get("license", ""))
    if not song.get("attribution"):
        song["attribution"] = f"{song.get('artist') or 'Unknown'} — {song.get('title') or 'Track'} ({provider.display_name})"
    song.setdefault("stream_type", "audio")
    song.setdefault("is_preview", False)
    if "is_variant" not in song:
        variant_kind = _variant_kind_for(song.get("title"), song.get("album") or "")
        song["is_variant"] = bool(variant_kind)
        song["variant_kind"] = variant_kind or None
    if "is_official" not in song:
        song["is_official"] = False
    ensure_song_tags(
        song,
        hint=query,
        default_language="Hindi" if source_name == "saavn" else "English",
    )
    song.setdefault("category", classify_category(song.get("language"), song.get("title"), song.get("artist")))
    return song


async def _search_provider(provider: SongProvider, query: str, limit: int, deep: bool, taste=None, timeout=None):
    try:
        return await asyncio.wait_for(
            provider.search(query, limit=limit, deep=deep, taste=taste),
            timeout=timeout or settings.PROVIDER_TIMEOUT,
        )
    except Exception as exc:
        logger.info("Provider %s failed: %s", provider.name, exc)
        return []


async def search_all(
    query: str,
    limit: int = 12,
    deep: bool = False,
    taste: Optional[Dict[str, Any]] = None,
) -> List[Dict[str, Any]]:
    if not query or not str(query).strip():
        return []
    providers = await _enabled_providers()
    if not providers:
        return []
    target = max(1, min(int(limit or 12), 200))
    per_provider = max(target, 10)
    timeout = max(settings.PROVIDER_TIMEOUT, 9.0) if deep else settings.PROVIDER_TIMEOUT
    results = await asyncio.gather(
        *[_search_provider(p, query, per_provider, deep, taste, timeout=timeout) for p in providers],
        return_exceptions=True,
    )
    merged: List[Dict[str, Any]] = []
    for provider, result in zip(providers, results):
        if not isinstance(result, list):
            continue
        for song in result:
            if not isinstance(song, dict):
                continue
            # Never present a preview-only item as a full song.
            if song.get("is_preview"):
                continue
            merged.append(_ensure_fields(song, provider.name, provider, query))
    deduped = dedupe_songs(merged)
    await _attach_user_plays(deduped)
    ranked = rank_merged(query, deduped, taste)
    ranked = await apply_search_rules(query, ranked)
    return ranked[:target]


def _artist_cards(query: str, songs: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    counts: Dict[str, int] = {}
    names: Dict[str, str] = {}
    images: Dict[str, str] = {}
    for song in songs:
        raw = str(song.get("artist") or "")
        for part in re.split(r"\s*(?:,|&|;|/|\bfeat\.?|\bft\.?|\bfeaturing\b|\bwith\b)\s*", raw):
            name = part.strip()
            if not name:
                continue
            key = _compact(name)
            counts[key] = counts.get(key, 0) + 1
            names.setdefault(key, name)
            images.setdefault(key, song.get("image") or "")
    cards = []
    q = str(query or "").lower()
    for key, count in sorted(counts.items(), key=lambda kv: kv[1], reverse=True)[:5]:
        if q and q not in names[key].lower() and count < 2:
            continue
        cards.append(
            {
                "id": key,
                "name": names[key],
                "image": images.get(key) or "",
                "role": "Artist",
                "song_count": count,
            }
        )
    return cards


def _album_cards(songs: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    albums: List[Dict[str, Any]] = []
    index: Dict[str, Dict[str, Any]] = {}
    for song in songs:
        name = song.get("album") or song.get("film") or ""
        key = _compact(name)
        if not name or not key:
            continue
        entry = index.get(key)
        if not entry:
            entry = {
                "id": key,
                "name": name,
                "image": song.get("image") or "",
                "year": song.get("year"),
                "artist": song.get("artist") or "",
                "song_count": 0,
                "songs": [],
            }
            index[key] = entry
            albums.append(entry)
        entry["song_count"] += 1
        if len(entry["songs"]) < 10:
            entry["songs"].append(song)
    return albums[:4]


async def search_grouped_all(
    query: str,
    limit: int = 50,
    taste: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    if not query or not str(query).strip():
        return {
            "query": query,
            "top_result": None,
            "songs": [],
            "artists": [],
            "albums": [],
            "total": 0,
            "message": f'No close match for "{query}". Try a song title, artist, actor or lyric line.',
        }
    target = max(1, min(int(limit or 50), 200))
    providers = await _enabled_providers()
    names = {p.name for p in providers}
    saavn_grouped = None
    saavn_task = None
    if "saavn" in names:
        saavn_task = _search_provider(
            _BY_NAME["saavn"], query, target, True, taste, timeout=max(settings.PROVIDER_TIMEOUT, 6.0)
        )
    other_tasks = [
        _search_provider(p, query, max(target, 20), True, taste)
        for p in providers
        if p.name != "saavn"
    ]
    results = await asyncio.gather(*([saavn_task] + other_tasks if saavn_task else other_tasks), return_exceptions=True)
    merged: List[Dict[str, Any]] = []
    saavn_rank = 0
    idx = 0
    if saavn_task is not None:
        saavn_res = results[0]
        idx = 1
        if isinstance(saavn_res, list):
            for song in saavn_res:
                if isinstance(song, dict) and not song.get("is_preview"):
                    decorated = _ensure_fields(song, "saavn", _BY_NAME["saavn"], query)
                    decorated["_saavn_rank"] = saavn_rank
                    saavn_rank += 1
                    merged.append(decorated)
    for provider, result in zip([p for p in providers if p.name != "saavn"], results[idx:]):
        if not isinstance(result, list):
            continue
        for song in result:
            if isinstance(song, dict) and not song.get("is_preview"):
                merged.append(_ensure_fields(song, provider.name, provider, query))
    deduped = dedupe_songs(merged)
    await _attach_user_plays(deduped)
    ranked = rank_merged(query, deduped, taste)
    ranked = await apply_search_rules(query, ranked)
    top = ranked[0] if ranked else None
    artists = _artist_cards(query, ranked)
    if saavn_grouped and isinstance(saavn_grouped, dict):
        pass
    return {
        "query": query,
        "top_result": top,
        "songs": ranked if ranked else [],
        "artists": artists,
        "albums": _album_cards(ranked),
        "total": len(ranked),
        "message": None if ranked else (
            f'No close match for "{query}". Try a song title, artist, actor or lyric line.'
        ),
    }


async def get_track_by_id(track_id: str) -> Optional[Dict[str, Any]]:
    if not track_id:
        return None
    raw = str(track_id)
    if ":" in raw:
        source, _rest = raw.split(":", 1)
        provider = _BY_NAME.get(source)
        if provider:
            song = await provider.metadata(raw)
            if song:
                return _ensure_fields(song, provider.name, provider)
    for provider in _PROVIDERS:
        if provider.name == "saavn":
            song = await provider.metadata(raw)
            if song:
                return _ensure_fields(song, provider.name, provider)
    return None


async def get_stream_info(track_id: str) -> Optional[Dict[str, Any]]:
    if not track_id:
        return None
    raw = str(track_id)
    if ":" in raw:
        source, _rest = raw.split(":", 1)
        provider = _BY_NAME.get(source)
        if provider:
            return await provider.stream(raw)
    return await _BY_NAME["saavn"].stream(raw)


async def close_all() -> None:
    for provider in _PROVIDERS:
        try:
            await provider.close()
        except Exception:
            pass
