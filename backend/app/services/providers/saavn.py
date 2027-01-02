"""JioSaavn provider behind the common provider interface."""

from typing import Any, Dict, List, Optional

from app.services import saavn_service
from app.services.providers.base import SongProvider, classify_category


class SaavnProvider(SongProvider):
    name = "saavn"
    display_name = "JioSaavn"
    requires_key = False

    def terms(self) -> Dict[str, Any]:
        return {
            "provider": self.name,
            "display_name": self.display_name,
            "terms_url": "https://www.jiosaavn.com/terms-of-use",
            "license": "Licensed catalogue via JioSaavn. Playback and metadata follow JioSaavn terms.",
            "attribution": "Artist and track metadata from JioSaavn.",
            "notes": "Streams are the licensed full tracks provided by JioSaavn.",
        }

    def _decorate(self, song: Dict[str, Any]) -> Dict[str, Any]:
        if not isinstance(song, dict):
            return song
        song.setdefault("source", "saavn")
        song["license"] = song.get("license") or self.terms()["license"]
        artist = song.get("artist") or "Unknown Artist"
        title = song.get("title") or "Untitled Track"
        song["attribution"] = song.get("attribution") or f"{artist} — {title} (via JioSaavn)"
        song["stream_type"] = "audio"
        song["is_preview"] = False
        song["category"] = song.get("category") or classify_category(
            song.get("language"), title, artist
        )
        return song

    async def search(self, query, limit=10, deep=False, taste=None) -> List[Dict[str, Any]]:
        songs = await saavn_service.search_tracks(
            query=query, limit=limit, deep=deep, taste=taste
        )
        return [self._decorate(dict(song)) for song in songs or []]

    async def metadata(self, track_id: str) -> Optional[Dict[str, Any]]:
        song = await saavn_service.get_track_by_id(track_id)
        return self._decorate(song) if song else None

    async def stream(self, track_id: str) -> Optional[Dict[str, Any]]:
        song = await self.metadata(track_id)
        if not song:
            return None
        return {
            "stream_type": "audio",
            "url": song.get("audio_url") or "",
            "license": song.get("license"),
            "attribution": song.get("attribution"),
            "source": "saavn",
        }
