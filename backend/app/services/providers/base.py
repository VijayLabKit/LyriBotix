"""Common provider interface for all music sources."""

from abc import ABC, abstractmethod
from typing import Any, Dict, List, Optional


def classify_category(
    language: Optional[str] = None,
    title: str = "",
    channel: str = "",
    query: str = "",
) -> str:
    """Map a song to our catalogue categories: Bollywood, Tollywood, Hollywood."""
    lang = str(language or "").strip().lower()
    if lang in {"telugu", "tamil", "kannada", "malayalam"}:
        return "Tollywood"
    if lang in {
        "hindi", "punjabi", "urdu", "marathi", "gujarati", "bengali",
        "bhojpuri", "haryanvi", "rajasthani", "odia", "assamese", "sanskrit",
    }:
        return "Bollywood"
    if lang == "english":
        return "Hollywood"

    haystack = " ".join(str(v or "").lower() for v in (title, channel, query))
    if any(word in haystack for word in ("tollywood", "telugu", "tamil song", "kollywood")):
        return "Tollywood"
    if any(word in haystack for word in ("hollywood", "english song", "billboard", "grammy")):
        return "Hollywood"
    if any(
        word in haystack
        for word in ("bollywood", "hindi", "punjabi", "haryanvi", "bhojpuri", "urdu")
    ):
        return "Bollywood"
    return "Other"


class SongProvider(ABC):
    """One music source. All providers return the same song dict shape."""

    name: str = ""
    display_name: str = ""
    requires_key: bool = False

    def is_configured(self) -> bool:
        return True

    def terms(self) -> Dict[str, Any]:
        return {
            "provider": self.name,
            "display_name": self.display_name or self.name,
            "terms_url": "",
            "license": "",
            "attribution": "",
            "notes": "",
        }

    @abstractmethod
    async def search(
        self,
        query: str,
        limit: int = 10,
        deep: bool = False,
        taste: Optional[Dict[str, Any]] = None,
    ) -> List[Dict[str, Any]]:
        """Search this source and return normalised songs."""

    @abstractmethod
    async def metadata(self, track_id: str) -> Optional[Dict[str, Any]]:
        """Return one normalised song by id."""

    @abstractmethod
    async def stream(self, track_id: str) -> Optional[Dict[str, Any]]:
        """Return stream info: url or embed_url plus licence fields."""

    async def close(self) -> None:
        return None

    def default_enabled(self) -> bool:
        return self.is_configured()
