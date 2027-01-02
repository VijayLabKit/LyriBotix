"""YouTube provider using Data API v3 and the official IFrame Player API.

Rules followed:
- API key stays on the server (YOUTUBE_API_KEY).
- Only embeddable videos in the Music category (10) are searched.
- Results are cached in MongoDB for YOUTUBE_CACHE_DAYS (default 30) and purged.
- Daily search limit (default 100) is tracked; local cache is served when it runs out.
- Official label / artist channels ("Topic", "VEVO", "Official") are preferred.
- Never calls the API on every keystroke: local cache is checked first and calls are throttled.
"""

import html
import logging
import re
import time
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

import httpx

from app import database
from app.config import get_settings
from app.services.providers.base import SongProvider, classify_category

logger = logging.getLogger("lyribotix.providers.youtube")
settings = get_settings()

_API = "https://www.googleapis.com/youtube/v3"
_MEMORY_CACHE: Dict[str, Dict[str, Any]] = {}
_MEMORY_QUOTA: Dict[str, int] = {}
_LAST_API_CALL = 0.0
_MIN_API_INTERVAL = 1.5


def _prefix_id(video_id: Any) -> str:
    value = str(video_id or "")
    return value if value.startswith("youtube:") else f"youtube:{value}"


def _bare_id(track_id: str) -> str:
    return str(track_id or "").replace("youtube:", "", 1)


def _tokens(text: Any) -> List[str]:
    return [t for t in re.split(r"[^a-z0-9]+", str(text or "").lower()) if t]


def _parse_duration(value: str) -> int:
    match = re.match(r"P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?", str(value or ""))
    if not match:
        return 0
    days, hours, minutes, seconds = match.groups()
    total = (
        int(days or 0) * 86400
        + int(hours or 0) * 3600
        + int(minutes or 0) * 60
        + int(float(seconds or 0))
    )
    return total


def _is_official_channel(channel: str, artist: str = "") -> bool:
    low = str(channel or "").lower()
    if any(word in low for word in ("topic", "vevo", "official", "records", "music", "label")):
        return True
    if any(word in low for word in (
        "t-series", "tips", "saregama", "sony", "zee", "universal", "warner",
        "times music", "speed records", "aditya", "lahari", "eros", "yrf",
        "dharma", "white hill", "desi music factory", "republic", "sun nxt",
    )):
        return True
    artist_tokens = _tokens(artist)
    channel_tokens = set(_tokens(low))
    return bool(artist_tokens) and all(tok in channel_tokens for tok in artist_tokens)


def _normalize(
    video: Dict[str, Any],
    query: str = "",
    rank_bonus: float = 0.0,
) -> Optional[Dict[str, Any]]:
    snippet = video.get("snippet") or {}
    video_id = video.get("id") or video.get("videoId")
    if isinstance(video_id, dict):
        video_id = video_id.get("videoId")
    if not video_id:
        return None
    content = video.get("contentDetails") or {}
    status = video.get("status") or {}
    title = html.unescape(str(snippet.get("title") or "Untitled Video"))
    channel = html.unescape(str(snippet.get("channelTitle") or "YouTube"))
    artist = re.sub(r"\s+-\s+Topic$", "", channel, flags=re.IGNORECASE)
    thumbs = snippet.get("thumbnails") or {}
    image = (
        (thumbs.get("maxres") or {}).get("url")
        or (thumbs.get("high") or {}).get("url")
        or (thumbs.get("medium") or {}).get("url")
        or (thumbs.get("default") or {}).get("url")
        or ""
    )
    duration = _parse_duration(content.get("duration") or "")
    embeddable = bool(status.get("embeddable", True))
    official = _is_official_channel(channel, artist)
    return {
        "id": _prefix_id(video_id),
        "title": title,
        "artist": artist,
        "album": "",
        "duration": f"{duration // 60}:{str(duration % 60).zfill(2)}" if duration else None,
        "duration_seconds": duration,
        "genre": None,
        "language": None,
        "mood_tag": None,
        "tags": [],
        "source": "youtube",
        "license": "YouTube Terms of Service. Played only in the official embedded IFrame player.",
        "attribution": f"{channel} — {title} (YouTube)",
        "stream_type": "embed",
        "embed_url": f"https://www.youtube.com/embed/{video_id}",
        "video_id": video_id,
        "embeddable": embeddable,
        "official_channel": official,
        "is_preview": False,
        "category": classify_category(None, title, channel, query),
        "audio_url": "",
        "preview_url": "",
        "audiodownload": "",
        "image": image,
        "image_url": image,
        "external_url": f"https://www.youtube.com/watch?v={video_id}",
        "popularity": 0,
        "score": round(rank_bonus + (2.0 if official else 0.0), 4),
        "search_query": query,
    }


def _get_db():
    return database.db


def _cache_doc_from_song(song: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "_id": _bare_id(song["id"]),
        "title": song.get("title"),
        "channel": song.get("artist"),
        "image": song.get("image"),
        "duration_seconds": song.get("duration_seconds"),
        "category": song.get("category"),
        "official": bool(song.get("official_channel")),
        "embeddable": bool(song.get("embeddable", True)),
        "fetched_at": datetime.now(timezone.utc),
        "last_seen": datetime.now(timezone.utc),
    }


async def _purge_stale_cache() -> None:
    cutoff = datetime.now(timezone.utc) - timedelta(days=max(1, int(settings.YOUTUBE_CACHE_DAYS)))
    db = _get_db()
    if db is not None:
        try:
            await db.youtube_cache.delete_many({"fetched_at": {"$lt": cutoff}})
        except Exception:
            logger.debug("YouTube cache purge failed", exc_info=True)
    for key, doc in list(_MEMORY_CACHE.items()):
        fetched = doc.get("fetched_at")
        if isinstance(fetched, datetime) and fetched < cutoff:
            _MEMORY_CACHE.pop(key, None)


async def _local_cache(query: str, limit: int) -> List[Dict[str, Any]]:
    tokens = _tokens(query)
    if not tokens:
        return []
    db = _get_db()
    docs: List[Dict[str, Any]] = []
    if db is not None:
        try:
            docs = await db.youtube_cache.find({}).sort("fetched_at", -1).to_list(length=400)
        except Exception:
            docs = []
    if not docs:
        docs = list(_MEMORY_CACHE.values())
    scored = []
    for doc in docs:
        hay = " ".join(
            str(doc.get(k) or "")
            for k in ("title", "channel", "queries")
        ).lower()
        if isinstance(doc.get("queries"), list):
            hay = " ".join(
                [str(doc.get("title") or ""), str(doc.get("channel") or "")]
                + [str(q) for q in doc.get("queries") or []]
            ).lower()
        overlap = sum(1 for tok in tokens if tok in hay)
        if overlap == 0:
            continue
        score = overlap + (0.5 if doc.get("official") else 0.0)
        scored.append((score, doc))
    scored.sort(key=lambda item: item[0], reverse=True)
    results = []
    for score, doc in scored[:limit]:
        video = {
            "id": doc.get("video_id") or doc.get("_id"),
            "snippet": {
                "title": doc.get("title"),
                "channelTitle": doc.get("channel"),
                "thumbnails": {"high": {"url": doc.get("image") or ""}},
            },
            "contentDetails": {
                "duration": f"PT{int(doc.get('duration_seconds') or 0)}S",
            },
            "status": {"embeddable": doc.get("embeddable", True)},
        }
        song = _normalize(video, query, rank_bonus=score)
        if song:
            song["from_cache"] = True
            results.append(song)
    return results


async def _consume_quota() -> bool:
    limit = max(1, int(settings.YOUTUBE_DAILY_SEARCH_QUOTA))
    day = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    key = f"youtube:{day}"
    db = _get_db()
    if db is None:
        current = _MEMORY_QUOTA.get(key, 0)
        if current >= limit:
            return False
        _MEMORY_QUOTA.clear()
        _MEMORY_QUOTA[key] = current + 1
        return True
    try:
        doc = await db.provider_quota.find_one({"_id": key})
        current = int((doc or {}).get("count", 0))
        if current >= limit:
            return False
        await db.provider_quota.update_one(
            {"_id": key}, {"$inc": {"count": 1}}, upsert=True
        )
        return True
    except Exception:
        return False


async def _quota_remaining() -> int:
    limit = max(1, int(settings.YOUTUBE_DAILY_SEARCH_QUOTA))
    day = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    key = f"youtube:{day}"
    db = _get_db()
    current = 0
    if db is not None:
        try:
            doc = await db.provider_quota.find_one({"_id": key})
            current = int((doc or {}).get("count", 0))
        except Exception:
            current = 0
    else:
        current = _MEMORY_QUOTA.get(key, 0)
    return max(0, limit - current)


class YouTubeProvider(SongProvider):
    name = "youtube"
    display_name = "YouTube"
    requires_key = False  # Local cache works even without a key.

    def is_configured(self) -> bool:
        # Cache-only mode is valid, so this source is always considered usable.
        return True

    def terms(self) -> Dict[str, Any]:
        return {
            "provider": self.name,
            "display_name": self.display_name,
            "terms_url": "https://developers.google.com/youtube/terms/api-services-terms-of-service",
            "license": "YouTube Terms of Service. Videos play only in the official YouTube IFrame Player.",
            "attribution": "Video title, channel name and thumbnail via YouTube Data API v3.",
            "notes": (
                "Only embeddable Music category videos are searched. Results are cached for "
                f"{settings.YOUTUBE_CACHE_DAYS} days and stale cache is deleted. "
                f"Daily search limit: {settings.YOUTUBE_DAILY_SEARCH_QUOTA}. "
                "No audio extraction, ad blocking or forced background play."
            ),
            "api_key_configured": bool(settings.YOUTUBE_API_KEY),
        }

    async def search(self, query, limit=10, deep=False, taste=None) -> List[Dict[str, Any]]:
        global _LAST_API_CALL
        query = str(query or "").strip()
        if len(query) < 2:
            return []
        await _purge_stale_cache()
        target = max(1, min(int(limit or 10), 50))
        local = await _local_cache(query, target)
        # Never call the API for every keystroke: if cache has enough results,
        # or calls are too close together, return local results only.
        if len(local) >= min(target, 8):
            return local[:target]
        if not settings.YOUTUBE_API_KEY:
            return local[:target]
        now = time.monotonic()
        if now - _LAST_API_CALL < _MIN_API_INTERVAL and local:
            return local[:target]
        if not await _consume_quota():
            logger.info("YouTube daily search quota reached; serving local cache")
            return local[:target]
        _LAST_API_CALL = now

        params = {
            "key": settings.YOUTUBE_API_KEY,
            "part": "snippet",
            "q": f"{query} song",
            "type": "video",
            "videoCategoryId": "10",  # Music
            "videoEmbeddable": "true",
            "maxResults": max(10, min(target * 2, 25)),
            "order": "relevance",
            "regionCode": "IN",
            "relevanceLanguage": "hi",
        }
        try:
            async with httpx.AsyncClient(timeout=settings.PROVIDER_TIMEOUT) as client:
                search_res = await client.get(f"{_API}/search", params=params)
                if search_res.status_code != 200:
                    logger.warning("YouTube search failed: %s", search_res.status_code)
                    return local[:target]
                search_items = search_res.json().get("items") or []
                ids = []
                for item in search_items:
                    vid = (item.get("id") or {}).get("videoId")
                    if vid:
                        ids.append(vid)
                if not ids:
                    return local[:target]
                detail_params = {
                    "key": settings.YOUTUBE_API_KEY,
                    "part": "snippet,contentDetails,status",
                    "id": ",".join(ids[:50]),
                }
                video_res = await client.get(f"{_API}/videos", params=detail_params)
                if video_res.status_code != 200:
                    return local[:target]
                videos = video_res.json().get("items") or []
        except Exception as exc:
            logger.debug("YouTube API call failed: %s", exc)
            return local[:target]

        rank_map = {vid: idx for idx, vid in enumerate(ids)}
        fetched: List[Dict[str, Any]] = []
        db = _get_db()
        for video in videos:
            status = video.get("status") or {}
            content = video.get("contentDetails") or {}
            snippet = video.get("snippet") or {}
            if not status.get("embeddable"):
                continue
            if status.get("privacyStatus") != "public":
                continue
            if status.get("uploadStatus") not in (None, "processed"):
                continue
            if snippet.get("liveBroadcastContent") in ("live", "upcoming"):
                continue
            restriction = content.get("regionRestriction") or {}
            blocked = restriction.get("blocked") or []
            allowed = restriction.get("allowed")
            if "IN" in blocked or (allowed is not None and "IN" not in allowed):
                continue
            vid = video.get("id")
            rank = rank_map.get(vid, 99)
            song = _normalize(video, query, rank_bonus=max(0.0, 1.0 - rank / 25.0))
            if not song:
                continue
            fetched.append(song)
            doc = _cache_doc_from_song(song)
            doc["video_id"] = vid
            if db is not None:
                try:
                    await db.youtube_cache.update_one(
                        {"_id": vid},
                        {"$set": doc, "$addToSet": {"queries": query.lower()}},
                        upsert=True,
                    )
                except Exception:
                    logger.debug("YouTube cache write failed", exc_info=True)
            else:
                _MEMORY_CACHE[vid] = {**doc, "queries": [query.lower()]}
        fetched.sort(key=lambda s: s.get("score", 0.0), reverse=True)
        # Merge local cache and fresh API results without duplicates.
        merged = []
        seen = set()
        for song in fetched + local:
            if song["id"] in seen:
                continue
            seen.add(song["id"])
            merged.append(song)
        return merged[:target]

    async def metadata(self, track_id: str) -> Optional[Dict[str, Any]]:
        vid = _bare_id(track_id)
        if not vid:
            return None
        await _purge_stale_cache()
        doc = None
        db = _get_db()
        if db is not None:
            try:
                doc = await db.youtube_cache.find_one({"_id": vid})
            except Exception:
                doc = None
        if not doc:
            doc = _MEMORY_CACHE.get(vid)
        if not doc:
            return None
        video = {
            "id": doc.get("video_id") or vid,
            "snippet": {
                "title": doc.get("title"),
                "channelTitle": doc.get("channel"),
                "thumbnails": {"high": {"url": doc.get("image") or ""}},
            },
            "contentDetails": {"duration": f"PT{int(doc.get('duration_seconds') or 0)}S"},
            "status": {"embeddable": doc.get("embeddable", True)},
        }
        return _normalize(video)

    async def stream(self, track_id: str) -> Optional[Dict[str, Any]]:
        song = await self.metadata(track_id)
        if not song:
            return None
        return {
            "stream_type": "embed",
            "embed_url": song.get("embed_url"),
            "url": "",
            "license": song.get("license"),
            "attribution": song.get("attribution"),
            "source": "youtube",
        }

    async def quota_remaining(self) -> int:
        return await _quota_remaining()
