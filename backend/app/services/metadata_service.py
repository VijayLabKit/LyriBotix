"""Backfill song genre and mood metadata for lightweight analytics.

Sources:
- Genre: iTunes Search API (public catalogue metadata, no key needed).
- Mood: Gemini batch classification when a key is configured, with a
  conservative genre-based fallback. Only moods from the app's fixed set
  are stored.
Results are cached in MongoDB (`song_metadata`) so each song is looked up once.
"""

import asyncio
import logging
import re
import time
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import quote

import httpx

from app import database
from app.config import get_settings

logger = logging.getLogger("lyribotix.metadata")
settings = get_settings()

VALID_MOODS = {
    "happy", "sad", "calm", "energetic", "romantic",
    "angry", "stressed", "focused", "relaxed", "motivated",
}
_LAST_RUN: Dict[str, float] = {}
_COOLDOWN_SECONDS = 300


def _key(title: Any, artist: Any) -> str:
    title_norm = re.sub(r"\s+", " ", str(title or "").strip().lower())
    artist_norm = re.sub(r"\s+", " ", str(artist or "").strip().lower())
    return f"{title_norm}|{artist_norm}"[:300]


def _genre_to_mood(genre: Any, title: str = "") -> Optional[str]:
    text = f"{genre or ''} {title or ''}".lower()
    if not text.strip():
        return None
    if any(w in text for w in ("sad", "heartbreak", "breakup", "dard", "emotional", "blues", "tragic")):
        return "sad"
    if any(w in text for w in ("romantic", "love", "ghazal", "romance", "ishq", "pyar")):
        return "romantic"
    if any(w in text for w in ("devotional", "bhajan", "sufi", "spiritual", "meditation", "ambient", "acoustic", "classical", "new age", "lullaby")):
        return "calm"
    if any(w in text for w in ("dance", "electronic", "edm", "hip-hop", "hip hop", "rap", "party", "punjabi", "bhangra", "rock", "metal")):
        return "energetic"
    if any(w in text for w in ("instrumental", "lofi", "lo-fi", "study", "focus")):
        return "focused"
    if any(w in text for w in ("motivational", "anthem", "workout")):
        return "motivated"
    if any(w in text for w in ("metal", "punk", "hardcore")):
        return "angry"
    # Broad film/catalogue genres get a sensible default when no title
    # keyword points to another mood.
    if any(w in text for w in ("bollywood", "filmi", "indian", "soundtrack", "showtune", "world")):
        return "romantic"
    return None


async def _itunes_genre(title: str, artist: str) -> Optional[str]:
    if not title:
        return None
    term = f"{title} {artist or ''}".strip()
    url = (
        "https://itunes.apple.com/search?term="
        f"{quote(term)}&entity=song&limit=5&country=IN"
    )
    try:
        async with httpx.AsyncClient(timeout=settings.PROVIDER_TIMEOUT) as client:
            res = await client.get(url)
        if res.status_code != 200:
            return None
        results = res.json().get("results") or []
    except Exception as exc:
        logger.debug("iTunes lookup failed for %s: %s", term, exc)
        return None
    title_tokens = set(re.findall(r"[a-z0-9]+", title.lower()))
    artist_tokens = set(re.findall(r"[a-z0-9]+", (artist or "").lower()))
    for item in results:
        track = str(item.get("trackName") or "").lower()
        item_artist = str(item.get("artistName") or "").lower()
        genre = item.get("primaryGenreName")
        if not genre:
            continue
        track_tokens = set(re.findall(r"[a-z0-9]+", track))
        if title_tokens and not (title_tokens & track_tokens):
            continue
        if artist_tokens and not any(tok in item_artist for tok in artist_tokens):
            continue
        return str(genre).strip()
    # Fall back to the first result when matching metadata is sparse.
    for item in results:
        if item.get("primaryGenreName"):
            return str(item["primaryGenreName"]).strip()
    return None


async def _gemini_moods(items: List[Tuple[str, str, str]]) -> Dict[str, str]:
    """Classify a batch of songs into one of the fixed moods with Gemini."""
    if not settings.GEMINI_API_KEY or not items:
        return {}
    lines = [
        f'{i + 1}. "{title}" by {artist} (genre: {genre or "unknown"})'
        for i, (title, artist, genre) in enumerate(items)
    ]
    prompt = (
        "Classify each song into exactly one mood from this list: "
        + ", ".join(sorted(VALID_MOODS))
        + ". Return ONLY a JSON array of objects like "
        '{"index": 1, "mood": "romantic"}. Songs:\n'
        + "\n".join(lines)
    )
    url = (
        "https://generativelanguage.googleapis.com/v1beta/models/"
        f"{settings.GEMINI_MODEL}:generateContent?key={settings.GEMINI_API_KEY}"
    )
    try:
        async with httpx.AsyncClient(timeout=max(settings.GEMINI_TIMEOUT, 15)) as client:
            res = await client.post(
                url,
                json={
                    "contents": [{"parts": [{"text": prompt}]}],
                    "generationConfig": {"temperature": 0, "responseMimeType": "application/json"},
                },
            )
        if res.status_code != 200:
            return {}
        text = res.json()["candidates"][0]["content"]["parts"][0]["text"]
        import json

        parsed = json.loads(text)
        out: Dict[str, str] = {}
        for row in parsed if isinstance(parsed, list) else []:
            idx = int(row.get("index", 0)) - 1
            mood = str(row.get("mood") or "").lower().strip()
            if 0 <= idx < len(items) and mood in VALID_MOODS:
                out[_key(items[idx][0], items[idx][1])] = mood
        return out
    except Exception as exc:
        logger.debug("Gemini mood batch failed: %s", exc)
        return {}


async def _resolve_one_title(item: Tuple[str, str]) -> Tuple[str, Optional[str]]:
    title, artist = item
    genre = await _itunes_genre(title, artist)
    return _key(title, artist), genre


async def backfill_user_metadata(user_id: str, force: bool = False) -> int:
    """Fill missing genre/mood fields on a user's listening events.
    Returns the number of distinct songs processed.
    """
    db = database.db
    if db is None:
        return 0
    now_mono = time.monotonic()
    if not force and now_mono - _LAST_RUN.get(user_id, 0.0) < _COOLDOWN_SECONDS:
        return 0

    try:
        extended = await db.user_interactions_extended.find({"user_id": user_id}).to_list(length=2000)
        basic = await db.user_interactions.find({"user_id": user_id}).to_list(length=1500)
    except Exception:
        return 0

    missing: Dict[str, Dict[str, Any]] = {}
    for doc in list(extended) + list(basic):
        title = str(doc.get("song_title") or "").strip()
        artist = str(doc.get("artist") or "").strip()
        genre = doc.get("genre")
        mood = doc.get("mood") or doc.get("mood_tag")
        if not title or (genre and mood):
            continue
        key = _key(title, artist)
        entry = missing.get(key)
        if entry is None:
            entry = {
                "title": title,
                "artist": artist,
                "genre": genre or None,
                "mood": mood or None,
                "song_ids": set(),
                "keys": set(),
            }
            missing[key] = entry
        if doc.get("song_id"):
            entry["song_ids"].add(str(doc.get("song_id")))
    if not missing:
        _LAST_RUN[user_id] = now_mono
        return 0

    items = list(missing.items())[:150]
    keys = [key for key, _ in items]

    # 1. Existing metadata cache.
    cached: Dict[str, Dict[str, Any]] = {}
    try:
        docs = await db.song_metadata.find({"_id": {"$in": keys}}).to_list(length=len(keys))
        cached = {doc["_id"]: doc for doc in docs}
    except Exception:
        cached = {}

    # 2. Fetch missing genres from iTunes with bounded concurrency.
    need_genre = [
        (entry["title"], entry["artist"])
        for key, entry in items
        if key not in cached or not (cached[key].get("genre"))
    ]
    sem = asyncio.Semaphore(6)

    async def fetch(item):
        async with sem:
            return await _resolve_one_title(item)

    if need_genre:
        resolved = await asyncio.gather(*(fetch(item) for item in need_genre))
        for key, genre in resolved:
            doc = cached.get(key) or {}
            if genre and not doc.get("genre"):
                doc["genre"] = genre
            doc["fetched_at"] = datetime.now(timezone.utc)
            cached[key] = doc

    # 3. Mood: fallback from genre first, then Gemini for still-unknown songs.
    for key, entry in items:
        doc = cached.get(key) or {}
        if not doc.get("mood"):
            doc["mood"] = _genre_to_mood(doc.get("genre") or entry.get("genre"), entry.get("title"))
        cached[key] = doc

    need_mood = [
        (entry["title"], entry["artist"], cached[key].get("genre") or entry.get("genre") or "")
        for key, entry in items
        if not cached.get(key, {}).get("mood")
    ]
    if need_mood and settings.GEMINI_API_KEY:
        chunk_size = 30
        for start in range(0, len(need_mood), chunk_size):
            chunk = need_mood[start:start + chunk_size]
            moods = await _gemini_moods(chunk)
            for title, artist, _genre in chunk:
                mood = moods.get(_key(title, artist))
                if mood:
                    cached[_key(title, artist)]["mood"] = mood

    # Persist cache and update events.
    processed = 0
    for key, entry in items:
        doc = cached.get(key) or {}
        genre = doc.get("genre") or entry.get("genre")
        mood = doc.get("mood") or entry.get("mood")
        if not genre and not mood:
            continue
        try:
            await db.song_metadata.update_one(
                {"_id": key},
                {
                    "$set": {
                        "title": entry["title"],
                        "artist": entry["artist"],
                        "genre": genre,
                        "mood": mood,
                        "source": "itunes+gemini" if settings.GEMINI_API_KEY else "itunes",
                        "fetched_at": datetime.now(timezone.utc),
                    }
                },
                upsert=True,
            )
        except Exception:
            pass
        update = {}
        if genre:
            update["genre"] = genre
        if mood:
            update["mood"] = mood
        if not update:
            continue
        query_or = []
        if entry["song_ids"]:
            query_or.append({"song_id": {"$in": list(entry["song_ids"])}})
        query_or.append({"song_title": entry["title"], "artist": entry["artist"]})
        match = {"user_id": user_id, "$or": query_or}
        try:
            await db.user_interactions_extended.update_many(match, {"$set": update})
            basic_update = dict(update)
            if "mood" in basic_update:
                basic_update["mood"] = basic_update.pop("mood")
            await db.user_interactions.update_many(match, {"$set": basic_update})
        except Exception:
            pass
        processed += 1

    _LAST_RUN[user_id] = now_mono
    if processed:
        logger.info("Backfilled metadata for %d songs (user=%s)", processed, user_id)
        # The cached DNA/taste profile may be stale after new genre/mood data.
        try:
            _LAST_RUN[user_id] = now_mono
        except Exception:
            pass
    return processed
