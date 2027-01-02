"""User language mix and language filtering for search and Home (sections 39-40)."""
from __future__ import annotations

import html
import re
from collections import Counter, defaultdict
from datetime import datetime, timezone
from typing import Any, Dict, Iterable, List, Optional

from app.services.song_tags import infer_language, normalize_mood  # noqa: F401

LANGUAGES = [
    "Hindi", "English", "Punjabi", "Bhojpuri", "Urdu", "Tamil", "Telugu",
    "Kannada", "Malayalam", "Marathi", "Gujarati", "Bengali", "Odia",
    "Assamese", "Haryanvi", "Rajasthani", "Nagpuri", "Maithili",
    "Sanskrit", "Gondi", "Nepali", "Sinhala", "Konkani", "Dogri",
]

LANGUAGE_ALIASES: Dict[str, str] = {
    "hindi": "Hindi", "bollywood": "Hindi",
    "english": "English", "hollywood": "English",
    "punjabi": "Punjabi", "punjabi music": "Punjabi",
    "bhojpuri": "Bhojpuri", "urdu": "Urdu",
    "tamil": "Tamil", "telugu": "Telugu", "kannada": "Kannada",
    "malayalam": "Malayalam", "marathi": "Marathi", "gujarati": "Gujarati",
    "bengali": "Bengali", "bangla": "Bengali", "odia": "Odia",
    "oriya": "Odia", "assamese": "Assamese", "haryanvi": "Haryanvi",
    "rajasthani": "Rajasthani", "nagpuri": "Nagpuri", "maithili": "Maithili",
    "sanskrit": "Sanskrit", "gondi": "Gondi", "nepali": "Nepali",
    "sinhala": "Sinhala", "konkani": "Konkani", "dogri": "Dogri",
}

MIN_LANGUAGE_WEIGHT = 2.0
MIN_LANGUAGE_EVENTS = 2
RECENCY_HALF_LIFE_DAYS = 14.0
EVENT_WEIGHTS = {
    "song_played": 1.0,
    "song_listened": 1.2,
    "song_completed": 2.0,
    "song_liked": 2.0,
    "song_replayed": 2.2,
    "search_then_play": 1.2,
    "song_skipped": -1.0,
    "song_disliked": -1.5,
}

COMPILATION_WORDS = (
    "hits", "top 50", "top 100", "best of", "best", "collection", "anthems",
    "swag", "mashup", "party", "sad songs", "romantic hits", "bollywood",
    "punjabi", "bhojpuri", "jukebox", "playlist", "chart", "trending",
    "hunk", "vol.", "volume", "all time", "golden", "superhit",
)
VARIANT_WORDS = {
    "cover", "remix", "mashup", "karaoke", "ringtone", "ringtones",
    "slowed", "reverb", "reverbed", "lofi", "lo-fi", "instrumental",
    "version", "live", "edit", "flip", "dj", "female", "male", "duet",
}
TOKEN_ALIASES = {
    "mazaa": "maza", "mazza": "maza", "maja": "maza", "mazha": "maza",
    "lele": "lele", "pyaar": "pyar", "yeh": "ye", "nahi": "nahi",
}


def normalize_language(value: Any) -> str:
    text = str(value or "").strip()
    if not text:
        return ""
    low = re.sub(r"\s+", " ", text.lower()).strip()
    if low in LANGUAGE_ALIASES:
        return LANGUAGE_ALIASES[low]
    low_no_music = re.sub(r"\s+music$", "", low).strip()
    if low_no_music in LANGUAGE_ALIASES:
        return LANGUAGE_ALIASES[low_no_music]
    return text.title()


def normalize_languages(values: Any) -> List[str]:
    if isinstance(values, str):
        values = [part.strip() for part in values.split(",") if part.strip()]
    out: List[str] = []
    for item in values or []:
        lang = normalize_language(item)
        if lang and lang not in out:
            out.append(lang)
    return out[:20]


def named_languages(text: Any) -> set[str]:
    low = " ".join(re.findall(r"[a-z]+", html.unescape(str(text or "")).lower()))
    found: set[str] = set()
    if not low:
        return found
    for alias, lang in LANGUAGE_ALIASES.items():
        if re.search(rf"\b{re.escape(alias)}\b", low):
            found.add(lang)
    return found


def _timestamp(doc: Dict[str, Any]) -> Optional[datetime]:
    ts = doc.get("timestamp") or doc.get("created_at") or doc.get("updated_at") or doc.get("at")
    if isinstance(ts, datetime):
        if ts.tzinfo is None:
            return ts.replace(tzinfo=timezone.utc)
        return ts
    if isinstance(ts, str):
        try:
            value = datetime.fromisoformat(ts.replace("Z", "+00:00"))
            if value.tzinfo is None:
                value = value.replace(tzinfo=timezone.utc)
            return value
        except Exception:
            return None
    return None


def _song_language(doc: Dict[str, Any]) -> str:
    extra = doc.get("extra") if isinstance(doc.get("extra"), dict) else {}
    raw = doc.get("language") or extra.get("language") or doc.get("song_language")
    if raw:
        return normalize_language(raw)
    text = " ".join(
        str(doc.get(key) or "")
        for key in ("song_title", "title", "artist", "genre", "album")
    )
    if not text.strip():
        return ""
    inferred = infer_language(
        {
            "title": doc.get("song_title") or doc.get("title") or "",
            "artist": doc.get("artist") or "",
            "genre": doc.get("genre") or "",
            "album": doc.get("album") or extra.get("album") or "",
        },
        hint="",
        default="",
    )
    return normalize_language(inferred) if inferred else ""


def compute_language_mix_from(
    user: Dict[str, Any],
    interactions: Iterable[Dict[str, Any]],
    searches: Optional[Iterable[Dict[str, Any]]] = None,
    now: Optional[datetime] = None,
) -> Dict[str, Any]:
    """Pure language-mix builder used by routes and tests."""
    now = now or datetime.now(timezone.utc)
    selected = normalize_languages(user.get("preferred_languages") or [])
    score: Dict[str, float] = defaultdict(float)
    counts: Counter[str] = Counter()

    for doc in interactions or []:
        if not isinstance(doc, dict):
            continue
        event = str(doc.get("event_type") or "").lower()
        base = EVENT_WEIGHTS.get(event)
        if base is None:
            continue
        if event == "song_listened":
            completion = doc.get("completion_rate")
            if isinstance(completion, (int, float)) and completion >= 0.7:
                base = 1.6
        lang = _song_language(doc)
        if not lang:
            continue
        ts = _timestamp(doc)
        age_days = 0.0
        if ts:
            age_days = max(0.0, (now - ts).total_seconds() / 86400.0)
        decay = 0.5 ** (age_days / RECENCY_HALF_LIFE_DAYS)
        score[lang] += base * decay
        if base > 0:
            counts[lang] += 1

    for doc in searches or []:
        if not isinstance(doc, dict):
            continue
        text = " ".join(
            str(doc.get(k) or "")
            for k in ("query", "last_query", "search_query", "text")
        )
        langs = named_languages(text)
        if not langs:
            continue
        ts = _timestamp(doc)
        age_days = 0.0
        if ts:
            age_days = max(0.0, (now - ts).total_seconds() / 86400.0)
        decay = 0.5 ** (age_days / RECENCY_HALF_LIFE_DAYS)
        for lang in langs:
            score[lang] += 1.5 * decay
            counts[lang] += 1

    listened = [
        lang for lang, value in score.items()
        if value > 0 and value >= MIN_LANGUAGE_WEIGHT and counts[lang] >= MIN_LANGUAGE_EVENTS
    ]
    allowed: List[str] = []
    for lang in selected + sorted(listened, key=lambda l: score[l], reverse=True):
        if lang not in allowed:
            allowed.append(lang)
    source = "selected"
    if not allowed:
        allowed = ["Hindi", "English"]
        source = "default"

    weights = {
        lang: (
            float(score.get(lang, 0.0))
            if score.get(lang, 0.0) >= MIN_LANGUAGE_WEIGHT and counts[lang] >= MIN_LANGUAGE_EVENTS
            else 0.0
        )
        for lang in allowed
    }
    if sum(weights.values()) <= 0:
        weights = {lang: 1.0 for lang in allowed}
    total = sum(weights.values()) or 1.0
    mix = {lang: round(weights[lang] / total, 4) for lang in allowed if weights[lang] > 0}
    # If activity only covers some selected languages, keep those in order.
    if not mix:
        mix = {lang: round(1.0 / len(allowed), 4) for lang in allowed}
    if selected and sum(1 for lang in allowed if lang in selected) and all(
        score.get(lang, 0.0) > 0 for lang in selected
    ):
        source = "history+selected"
    elif any(score.get(lang, 0.0) > 0 for lang in allowed):
        source = "history"
    ordered = sorted(mix.items(), key=lambda kv: kv[1], reverse=True)
    return {
        "mix": {lang: ratio for lang, ratio in ordered},
        "languages": [lang for lang, _ in ordered],
        "allowed": allowed,
        "selected": selected,
        "source": source,
    }


def _interaction_queries(user_id: str, limit: int = 1500):
    return {"user_id": user_id}


async def get_language_context(db, user: Dict[str, Any]) -> Dict[str, Any]:
    user = user or {}
    user_id = str(user.get("_id") or user.get("id") or "")
    interactions: List[Dict[str, Any]] = []
    searches: List[Dict[str, Any]] = []
    if db is not None and user_id:
        try:
            interactions = await db.user_interactions_extended.find(
                _interaction_queries(user_id)
            ).sort("timestamp", -1).to_list(length=1500)
        except Exception:
            interactions = []
        try:
            doc = await db.search_history.find_one({"user_id": user_id})
            if isinstance(doc, dict):
                searches.append(doc)
        except Exception:
            pass
        try:
            recent = await db.recent_searches.find({"user_id": user_id}).sort("updated_at", -1).to_list(length=30)
            searches.extend(recent or [])
        except Exception:
            pass
    return compute_language_mix_from(user, interactions, searches)


async def search_allowed_languages(db, user: Dict[str, Any]) -> List[str]:
    selected = normalize_languages((user or {}).get("preferred_languages") or [])
    if selected:
        return selected
    context = await get_language_context(db, user)
    return context.get("allowed") or []


def _song_language_value(song: Dict[str, Any]) -> str:
    raw = song.get("language")
    if raw:
        return normalize_language(raw)
    inferred = infer_language(song, hint="", default="")
    return normalize_language(inferred) if inferred else ""


def filter_search_results(
    songs: List[Dict[str, Any]],
    query: str,
    allowed_languages: Optional[List[str]] = None,
) -> List[Dict[str, Any]]:
    allowed = list(allowed_languages or [])
    named = named_languages(query)
    allowed_set = {normalize_language(lang) for lang in allowed} | named
    if not allowed_set:
        return list(songs or [])
    out: List[Dict[str, Any]] = []
    for song in songs or []:
        if not isinstance(song, dict):
            continue
        lang = _song_language_value(song)
        if not lang or lang in allowed_set:
            out.append(song)
    return out


def _title_tokens(text: Any) -> List[str]:
    value = html.unescape(str(text or "")).lower()
    value = re.sub(r"\([^)]*\)|\[[^\]]*\]", " ", value)
    value = re.split(r"\s[-–—|]\s", value)[0]
    raw_tokens = [t for t in re.split(r"[^a-z0-9]+", value) if t]
    mapped = [TOKEN_ALIASES.get(t, t) for t in raw_tokens]
    return [t for t in mapped if t not in VARIANT_WORDS]


def title_key(song_or_title: Any) -> str:
    if isinstance(song_or_title, dict):
        return " ".join(_title_tokens(song_or_title.get("title"))).strip()
    return " ".join(_title_tokens(song_or_title)).strip()


def _album_key(song: Dict[str, Any]) -> str:
    album = str(song.get("album") or song.get("film") or "").strip().lower()
    return re.sub(r"[^a-z0-9]+", " ", album).strip()


def _is_compilation_album(album: str) -> bool:
    low = str(album or "").lower()
    if not low:
        return False
    return any(re.search(rf"(^|[^a-z]){re.escape(word)}([^a-z]|$)", low) for word in COMPILATION_WORDS)


def diversify_songs(
    songs: List[Dict[str, Any]],
    limit: Optional[int] = None,
    compilation_cap: int = 1,
    album_cap: int = 2,
) -> List[Dict[str, Any]]:
    """Remove repeated titles and repeated compilation covers from one row."""
    out: List[Dict[str, Any]] = []
    seen_titles: set[str] = set()
    album_counts: Counter[str] = Counter()
    for song in songs or []:
        if not isinstance(song, dict):
            continue
        key = title_key(song)
        if key and key in seen_titles:
            continue
        album = _album_key(song)
        if album:
            cap = compilation_cap if _is_compilation_album(album) else album_cap
            if album_counts[album] >= cap:
                continue
        if key:
            seen_titles.add(key)
        if album:
            album_counts[album] += 1
        out.append(song)
        if limit and len(out) >= limit:
            break
    return out


def filter_and_mix_songs(
    songs: List[Dict[str, Any]],
    context: Dict[str, Any],
    limit: Optional[int] = None,
    query: str = "",
) -> List[Dict[str, Any]]:
    """Keep allowed languages and return a row with the user's language mix."""
    allowed = list(context.get("allowed") or context.get("languages") or [])
    mix = dict(context.get("mix") or {})
    named = named_languages(query)
    if mix and not named:
        allowed = list(mix.keys())
    allowed_set = {normalize_language(lang) for lang in allowed} | named
    if named and not mix:
        mix = {lang: round(1.0 / len(named), 4) for lang in named}
    if not allowed_set:
        return diversify_songs(list(songs or []), limit)
    buckets: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    seen_ids: set[str] = set()
    for song in songs or []:
        if not isinstance(song, dict):
            continue
        lang = _song_language_value(song)
        if allowed_set and (not lang or lang not in allowed_set):
            continue
        sid = str(song.get("id") or "")
        if sid and sid in seen_ids:
            continue
        if sid:
            seen_ids.add(sid)
        buckets[lang].append(song)
    # Give named query languages a fair share even if they were not in the mix.
    weights = dict(mix)
    for lang, items in buckets.items():
        if items and lang not in weights:
            weights[lang] = max(0.1, 1.0 / (len(allowed_set) + 1))
    total_weight = sum(weights.values()) or 1.0
    order = sorted(weights.items(), key=lambda kv: kv[1], reverse=True)
    target_limit = limit or sum(len(v) for v in buckets.values())
    result: List[Dict[str, Any]] = []
    counts: Counter[str] = Counter()
    positions: Counter[str] = Counter()
    while len(result) < target_limit:
        available = [lang for lang, _ in order if positions[lang] < len(buckets.get(lang, []))]
        if not available:
            break
        chosen = max(
            available,
            key=lambda lang: ((weights[lang] / total_weight) * (len(result) + 1) - counts[lang], weights[lang]),
        )
        bucket = buckets.get(chosen) or []
        pos = positions[chosen]
        # Pick the next song in the bucket that does not repeat a title/album.
        picked = None
        while pos < len(bucket):
            candidate = bucket[pos]
            pos += 1
            positions[chosen] = pos
            trial = result + [candidate]
            if len(diversify_songs(trial, target_limit)) == len(trial):
                picked = candidate
                break
        if picked is None:
            positions[chosen] = len(bucket)
            if not available:
                break
            # Remove exhausted language to avoid an infinite loop.
            order = [(lang, w) for lang, w in order if positions[lang] < len(buckets.get(lang, []))]
            continue
        result.append(picked)
        counts[chosen] += 1
    return result[:target_limit]
