"""LyriBotix - Music service across all enabled providers.

Keeps the old function names while routing search, lookup and streams through
the provider layer (JioSaavn, Audius, Jamendo, YouTube).
"""

from typing import Any, Dict, List, Optional

from app.services import providers
from app.services.saavn_service import (
    get_mood_mix_playlists as _saavn_mood_mix,
    get_recommendations_by_mood as _saavn_mood,
    get_popular_tracks as _saavn_popular,
    get_track_lyrics as _saavn_lyrics,
    search_by_artist as _saavn_artist_tracks,
    get_genre_tracks as _saavn_genre,
)


# ── Public API ─────────────────────────────────────────────────────────────────

async def get_recommendations_by_mood(
    mood: str,
    tags: Optional[List[str]] = None,
    limit: int = 12,
) -> List[Dict[str, Any]]:
    """Fetch music recommendations for the given mood."""
    return await _saavn_mood(mood=mood, tags=tags, limit=limit)


async def search_tracks(
    query: str,
    limit: int = 12,
    deep: bool = False,
    taste: Optional[Dict[str, Any]] = None,
) -> List[Dict[str, Any]]:
    """Search all enabled sources in parallel, merge and rank."""
    return await providers.search_all(query=query, limit=limit, deep=deep, taste=taste)


async def search_tracks_grouped(
    query: str,
    limit: int = 50,
    taste: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Search and group results as Top result, Songs, Artists and Albums."""
    return await providers.search_grouped_all(query=query, limit=limit, taste=taste)


async def get_track_by_id(track_id: str) -> Optional[Dict[str, Any]]:
    """Fetch a single track by its source-prefixed or Saavn id."""
    return await providers.get_track_by_id(track_id)


async def get_stream_info(track_id: str) -> Optional[Dict[str, Any]]:
    """Return fresh stream info (URL or embed) for a track."""
    return await providers.get_stream_info(track_id)


async def list_sources() -> List[Dict[str, Any]]:
    """List providers with enabled state and terms."""
    return await providers.list_source_statuses()


async def set_source_enabled(name: str, enabled: bool) -> bool:
    """Admin toggle for one source."""
    return await providers.set_source_enabled(name, enabled)


async def get_popular_tracks(limit: int = 12) -> List[Dict[str, Any]]:
    """Return top trending tracks."""
    return await _saavn_popular(limit=limit)


async def search_by_artist(artist_name: str, limit: int = 10) -> List[Dict[str, Any]]:
    """Search tracks by artist name."""
    return await _saavn_artist_tracks(artist=artist_name, limit=limit)


async def get_genre_tracks(genre: str, limit: int = 10) -> List[Dict[str, Any]]:
    """Get tracks for a specific genre."""
    return await _saavn_genre(genre=genre, limit=limit)


async def get_mood_mix_playlists(user_id: Optional[str] = None) -> List[Dict[str, Any]]:
    """Get curated mood-based playlist previews."""
    return await _saavn_mood_mix()


async def get_track_lyrics(track_id: str) -> str:
    """Fetch licensed plain-text lyrics for a JioSaavn track."""
    raw = str(track_id or "")
    if ":" in raw:
        source, rest = raw.split(":", 1)
        if source != "saavn":
            return ""
        raw = rest
    return await _saavn_lyrics(raw)
