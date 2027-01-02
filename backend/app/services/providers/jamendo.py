"""Jamendo provider (non-commercial use only). Requires JAMENDO_CLIENT_ID."""

import logging
from typing import Any, Dict, List, Optional

import httpx

from app.config import get_settings
from app.services.providers.base import SongProvider, classify_category

logger = logging.getLogger("lyribotix.providers.jamendo")
settings = get_settings()


def _prefix_id(track_id: Any) -> str:
    value = str(track_id or "")
    return value if value.startswith("jamendo:") else f"jamendo:{value}"


def _bare_id(track_id: str) -> str:
    return str(track_id or "").replace("jamendo:", "", 1)


class JamendoProvider(SongProvider):
    name = "jamendo"
    display_name = "Jamendo"
    requires_key = True

    def is_configured(self) -> bool:
        return bool(settings.JAMENDO_CLIENT_ID)

    def terms(self) -> Dict[str, Any]:
        return {
            "provider": self.name,
            "display_name": self.display_name,
            "terms_url": "https://www.jamendo.com/legal/terms",
            "license": "Creative Commons licence of each track via Jamendo. Non-commercial use only in this app.",
            "attribution": "Track by the artist on Jamendo.",
            "notes": "Jamendo API terms require the client id and artist attribution. Only full tracks are used.",
        }

    def _normalize(self, item: Dict[str, Any]) -> Optional[Dict[str, Any]]:
        if not isinstance(item, dict):
            return None
        audio = item.get("audio") or ""
        if not audio:
            # No full stream available; never use a preview as a full song.
            return None
        raw_id = item.get("id")
        if not raw_id:
            return None
        title = item.get("name") or "Untitled Track"
        artist = item.get("artist_name") or "Jamendo Artist"
        duration = int(float(item.get("duration") or 0))
        musicinfo = item.get("musicinfo") or {}
        tags = musicinfo.get("tags") or {}
        genres = musicinfo.get("genres") or []
        genre = None
        if isinstance(genres, list) and genres:
            genre = str(genres[0]).title()
        elif isinstance(tags, dict):
            for key in ("genres", "vartags", "instruments"):
                vals = tags.get(key)
                if isinstance(vals, list) and vals:
                    genre = str(vals[0]).title()
                    break
        license_url = item.get("license_ccurl") or ""
        image = item.get("image") or item.get("album_image") or ""
        return {
            "id": _prefix_id(raw_id),
            "title": title,
            "artist": artist,
            "album": item.get("album_name") or "",
            "duration": f"{duration // 60}:{str(duration % 60).zfill(2)}",
            "duration_seconds": duration,
            "genre": genre,
            "language": None,
            "mood_tag": None,
            "tags": [tag for tag in (genre,) if tag],
            "source": "jamendo",
            "license": f"{self.terms()['license']} {license_url}".strip(),
            "attribution": f"{artist} — {title} (Jamendo)",
            "stream_type": "audio",
            "embed_url": None,
            "is_preview": False,
            "category": classify_category(None, title, artist),
            "audio_url": audio,
            "preview_url": audio,
            "audiodownload": item.get("audiodownload") or audio,
            "image": image,
            "image_url": image,
            "external_url": item.get("shareurl") or "https://www.jamendo.com",
            "popularity": int(item.get("playcount") or 0),
            "score": 0.0,
        }

    async def search(self, query, limit=10, deep=False, taste=None) -> List[Dict[str, Any]]:
        if not self.is_configured() or not query or not str(query).strip():
            return []
        params = {
            "client_id": settings.JAMENDO_CLIENT_ID,
            "format": "json",
            "limit": max(1, min(int(limit or 10), 50)),
            "search": str(query),
            "include": "musicinfo",
            "audioformat": "mp32",
            "order": "relevance",
        }
        try:
            async with httpx.AsyncClient(timeout=settings.PROVIDER_TIMEOUT) as client:
                res = await client.get("https://api.jamendo.com/v3.0/tracks/", params=params)
            if res.status_code != 200:
                return []
            items = res.json().get("results") or []
        except Exception as exc:
            logger.debug("Jamendo search failed: %s", exc)
            return []
        return [song for song in (self._normalize(item) for item in items) if song]

    async def metadata(self, track_id: str) -> Optional[Dict[str, Any]]:
        raw_id = _bare_id(track_id)
        if not raw_id or not self.is_configured():
            return None
        params = {
            "client_id": settings.JAMENDO_CLIENT_ID,
            "format": "json",
            "id": raw_id,
            "include": "musicinfo",
            "audioformat": "mp32",
        }
        try:
            async with httpx.AsyncClient(timeout=settings.PROVIDER_TIMEOUT) as client:
                res = await client.get("https://api.jamendo.com/v3.0/tracks/", params=params)
            if res.status_code != 200:
                return None
            items = res.json().get("results") or []
        except Exception:
            return None
        return self._normalize(items[0]) if items else None

    async def stream(self, track_id: str) -> Optional[Dict[str, Any]]:
        song = await self.metadata(track_id)
        if not song:
            return None
        return {
            "stream_type": "audio",
            "url": song.get("audio_url"),
            "license": song.get("license"),
            "attribution": song.get("attribution"),
            "source": "jamendo",
        }
