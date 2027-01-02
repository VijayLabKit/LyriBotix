"""Audius provider (public API, non-commercial use only)."""

import logging
from typing import Any, Dict, List, Optional

import httpx

from app.config import get_settings
from app.services.providers.base import SongProvider, classify_category

logger = logging.getLogger("lyribotix.providers.audius")
settings = get_settings()

_API_ROOT = "https://api.audius.co"
_HOST_CACHE: Optional[str] = None


def _prefix_id(track_id: Any) -> str:
    value = str(track_id or "")
    return value if value.startswith("audius:") else f"audius:{value}"


def _bare_id(track_id: str) -> str:
    return str(track_id or "").replace("audius:", "", 1)


class AudiusProvider(SongProvider):
    name = "audius"
    display_name = "Audius"
    requires_key = False

    def is_configured(self) -> bool:
        # Works without a key; AUDIUS_API_KEY raises limits when present.
        return True

    def terms(self) -> Dict[str, Any]:
        return {
            "provider": self.name,
            "display_name": self.display_name,
            "terms_url": "https://audius.co/terms",
            "license": "Audius artist terms. Non-commercial use only in this app.",
            "attribution": "Track by the artist on Audius.",
            "notes": "Uses the public Audius API. App name and optional API key are sent on requests.",
        }

    async def _base_url(self) -> str:
        global _HOST_CACHE
        if _HOST_CACHE:
            return _HOST_CACHE
        try:
            async with httpx.AsyncClient(timeout=settings.PROVIDER_TIMEOUT) as client:
                res = await client.get(_API_ROOT)
            data = res.json().get("data") if res.status_code == 200 else None
            if isinstance(data, list) and data:
                _HOST_CACHE = str(data[0]).rstrip("/")
                return _HOST_CACHE
        except Exception as exc:
            logger.debug("Audius host discovery failed: %s", exc)
        _HOST_CACHE = "https://discoveryprovider.audius.co"
        return _HOST_CACHE

    def _params(self) -> Dict[str, Any]:
        params: Dict[str, Any] = {"app_name": "LyriBotix"}
        if settings.AUDIUS_API_KEY:
            params["api_key"] = settings.AUDIUS_API_KEY
        return params

    def _normalize(self, track: Dict[str, Any], host: str) -> Optional[Dict[str, Any]]:
        if not isinstance(track, dict):
            return None
        if track.get("is_streamable") is False:
            # Do not offer an unplayable/preview-only track as a full song.
            return None
        raw_id = track.get("id")
        if not raw_id:
            return None
        user = track.get("user") or {}
        artist = user.get("name") or user.get("handle") or "Audius Artist"
        title = track.get("title") or "Untitled Track"
        artwork = track.get("artwork") or {}
        image = (
            artwork.get("480x480")
            or artwork.get("1000x1000")
            or artwork.get("150x150")
            or ""
        )
        duration = int(track.get("duration") or 0)
        stream_url = f"{host}/v1/tracks/{raw_id}/stream?{httpx.QueryParams(self._params())}"
        permalink = track.get("permalink") or ""
        genre = track.get("genre") or None
        mood = track.get("mood") or None
        return {
            "id": _prefix_id(raw_id),
            "title": title,
            "artist": artist,
            "album": track.get("album_backlink") and "" or "",
            "duration": f"{duration // 60}:{str(duration % 60).zfill(2)}",
            "duration_seconds": duration,
            "genre": genre,
            "language": None,
            "mood_tag": mood,
            "tags": [tag for tag in (genre, mood) if tag],
            "source": "audius",
            "license": self.terms()["license"],
            "attribution": f"{artist} — {title} (Audius)",
            "stream_type": "audio",
            "embed_url": None,
            "is_preview": False,
            "category": classify_category(None, title, artist),
            "audio_url": stream_url,
            "preview_url": stream_url,
            "audiodownload": stream_url,
            "image": image,
            "image_url": image,
            "external_url": f"https://audius.co{permalink}" if permalink else "https://audius.co",
            "popularity": int(track.get("play_count") or 0) + int(track.get("favorite_count") or 0),
            "score": 0.0,
        }

    async def search(self, query, limit=10, deep=False, taste=None) -> List[Dict[str, Any]]:
        if not query or not str(query).strip():
            return []
        host = await self._base_url()
        params = {"query": str(query), "limit": max(1, min(int(limit or 10), 50)), **self._params()}
        try:
            async with httpx.AsyncClient(timeout=settings.PROVIDER_TIMEOUT) as client:
                res = await client.get(f"{host}/v1/tracks/search", params=params)
            if res.status_code != 200:
                return []
            items = res.json().get("data") or []
        except Exception as exc:
            logger.debug("Audius search failed: %s", exc)
            return []
        out = []
        for item in items:
            song = self._normalize(item, host)
            if song:
                out.append(song)
        return out

    async def metadata(self, track_id: str) -> Optional[Dict[str, Any]]:
        raw_id = _bare_id(track_id)
        if not raw_id:
            return None
        host = await self._base_url()
        try:
            async with httpx.AsyncClient(timeout=settings.PROVIDER_TIMEOUT) as client:
                res = await client.get(f"{host}/v1/tracks/{raw_id}", params=self._params())
            if res.status_code != 200:
                return None
            data = res.json().get("data")
        except Exception:
            return None
        return self._normalize(data, host) if isinstance(data, dict) else None

    async def stream(self, track_id: str) -> Optional[Dict[str, Any]]:
        song = await self.metadata(track_id)
        if not song:
            return None
        return {
            "stream_type": "audio",
            "url": song.get("audio_url"),
            "license": song.get("license"),
            "attribution": song.get("attribution"),
            "source": "audius",
        }
