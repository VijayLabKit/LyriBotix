"""
LyriBotix – JioSaavn Music Service
===================================
Centralized JioSaavn API client for Indian and global music streaming.

Features:
- Full Bollywood, Punjabi, Regional Indian, and International music catalog
- 320kbps / 160kbps direct high-res audio streaming
- 500x500 high-resolution cover artwork
- Decrypts encrypted media URLs using DES cipher
- Mood-to-genre acoustic mapping
- Normalized SongOut-compatible output
"""

import asyncio
import base64
import html
import json
import logging
import random
import re
import urllib.parse
import urllib.request
from typing import Any, Dict, List, Optional

import httpx
try:
    from cryptography.hazmat.decrepit.ciphers.algorithms import TripleDES
except ImportError:
    from cryptography.hazmat.primitives.ciphers.algorithms import TripleDES
from cryptography.hazmat.primitives.ciphers import Cipher, modes
from cryptography.hazmat.primitives import padding

from app.config import get_settings

logger = logging.getLogger("lyribotix.saavn")
settings = get_settings()

SAAVN_API_BASE = settings.SAAVN_API_BASE or "https://www.jiosaavn.com/api.php"
DES_KEY = b"38346591"

_HTTP_CLIENT: Optional[httpx.AsyncClient] = None


def _get_http_client() -> httpx.AsyncClient:
    global _HTTP_CLIENT
    if _HTTP_CLIENT is None or _HTTP_CLIENT.is_closed:
        _HTTP_CLIENT = httpx.AsyncClient(
            timeout=float(settings.SAAVN_TIMEOUT),
            limits=httpx.Limits(
                max_connections=30,
                max_keepalive_connections=15,
                keepalive_expiry=60.0,
            ),
        )
    return _HTTP_CLIENT


async def close_http_client() -> None:
    global _HTTP_CLIENT
    if _HTTP_CLIENT is not None and not _HTTP_CLIENT.is_closed:
        await _HTTP_CLIENT.aclose()
    _HTTP_CLIENT = None

# ── Mood → Saavn Search Keywords & Tags ───────────────────────────────────────

MOOD_TO_SAAVN_TAGS: Dict[str, List[str]] = {
    "happy":     ["Bollywood Dance Hits", "Happy Hindi Songs", "Upbeat Punjabi Hits", "Feel Good Bollywood", "Party Hindi"],
    "sad":       ["Arijit Singh Sad Songs", "Heartbreak Hindi Hits", "Dard Bhare Geet", "Sad Bollywood Melodies", "B Praak Sad"],
    "calm":      ["Acoustic Hindi Hits", "Sufi Relaxing Hindi", "Arijit Singh Acoustic", "Peaceful Bollywood", "Coke Studio Calm"],
    "energetic": ["Punjabi Party Hits", "Desi Hip Hop Hits", "Bollywood Workout Songs", "Sidhu Moosewala", "Karan Aujla Hits"],
    "focused":   ["Hindi Lofi Focus", "Bollywood Instrumental Flute", "Indian Classical Sitar Focus", "Study Beats Hindi", "Slowed Reverb Hindi"],
    "stressed":  ["Sufi Healing Hindi", "Acoustic Peace Hindi", "Soft Bollywood Melodies", "Soulful Hindi Acoustic", "Atif Aslam Unplugged"],
    "romantic":  ["Romantic Bollywood Hits", "Arijit Singh Love Songs", "Latest Romantic Hindi", "Shreya Ghoshal Romantic", "Pritam Romantic"],
    "motivated": ["Motivational Hindi Songs", "Desi Rock Hits", "Josh Bollywood Hits", "Gym Punjabi Hits", "Target Bollywood"],
    "angry":     ["Desi Hip Hop Underground", "Intense Punjabi Beats", "Hard Rock Hindi", "Emiway Bantai", "DIVINE Rap"],
    "relaxed":   ["Bollywood Unplugged", "Prateek Kuhad Chill", "Anuv Jain", "Ghazal Relaxing Hits", "Hindi Acoustic Lounge"],
    "popular":   ["Trending Hindi Hits", "Top 50 Bollywood", "Latest Punjabi Hits", "Top Indian Hits"],
}

DEFAULT_TAGS = MOOD_TO_SAAVN_TAGS["calm"]

MOOD_TO_GENRE: Dict[str, str] = {
    "happy":     "Bollywood Dance",
    "sad":       "Emotional / Sad",
    "calm":      "Sufi / Acoustic",
    "energetic": "Punjabi / Dance",
    "focused":   "Instrumental / Lofi",
    "stressed":  "Chillout / Ambient",
    "romantic":  "Romantic Hindi",
    "motivated": "Motivational / Pop",
    "angry":     "Hip Hop / Rock",
    "relaxed":   "Indie / Ghazal",
    "popular":   "Top Charts",
}


# ── Direct Stream URL Decryption ──────────────────────────────────────────────

def _decrypt_media_url(enc_url: str) -> str:
    """
    Decrypts JioSaavn encrypted_media_url to a direct playable MP4/MP3 audio link.
    Upgrades stream quality to 320kbps/160kbps.
    """
    if not enc_url:
        return ""
    try:
        cipher = Cipher(TripleDES(DES_KEY * 3), modes.ECB())
        decryptor = cipher.decryptor()
        ct = base64.b64decode(enc_url.strip())
        pt = decryptor.update(ct) + decryptor.finalize()
        unpadder = padding.PKCS7(64).unpadder()
        decrypted = (unpadder.update(pt) + unpadder.finalize()).decode("utf-8")
        
        # Upgrade quality from 96k to 320k or 160k
        high_res = re.sub(r"_[0-9]+\.(mp4|mp3)", "_320.mp4", decrypted)
        return high_res
    except Exception as e:
        logger.debug("DES decryption error: %s", e)
        return ""


# ── HTTP Helper ───────────────────────────────────────────────────────────────

async def _saavn_get(
    params: Dict[str, Any],
    retries: int = 2,
) -> Optional[Dict]:
    """
    Makes a request to JioSaavn API with user-agent headers and retries.
    """
    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        "Accept": "application/json, text/plain, */*",
        "Accept-Language": "en-US,en;q=0.9,hi;q=0.8",
    }

    base_params: Dict[str, Any] = {
        "_format": "json",
        "_marker": "0",
        "ctx": "web6dot0",
    }
    base_params.update(params)

    for attempt in range(retries + 1):
        try:
            client = _get_http_client()
            res = await client.get(SAAVN_API_BASE, params=base_params, headers=headers)
            if res.status_code == 200:
                text = res.text.strip()
                # Clean any leading/trailing json wrappers if present
                if text.startswith("{") and text.endswith("}"):
                    return res.json()
                elif text.startswith("[") and text.endswith("]"):
                    return {"results": res.json()}
            await asyncio.sleep(0.3 * (attempt + 1))
        except Exception as exc:
            logger.debug("Saavn request error: %s (attempt %d)", exc, attempt + 1)
            if attempt >= retries:
                return None
            await asyncio.sleep(0.5 * (attempt + 1))

    return None


# ── Track Normalization ────────────────────────────────────────────────────────

def _normalize_track(
    item: Dict,
    mood: str = "",
    recommendation_reason: str = "",
) -> Dict[str, Any]:
    """
    Converts a JioSaavn track object into LyriBotix's standard SongOut dict.
    """
    track_id = str(item.get("id", ""))
    
    # Title & clean html entities
    raw_title = item.get("song") or item.get("title") or item.get("name") or "Unknown Track"
    title = raw_title.replace("&quot;", '"').replace("&amp;", "&").replace("&#039;", "'")
    
    # Artist & Album
    artist = (
        item.get("primary_artists")
        or item.get("singers")
        or item.get("music")
        or item.get("artist")
        or "JioSaavn Artist"
    ).replace("&quot;", '"').replace("&amp;", "&").replace("&#039;", "'")
    
    album = (item.get("album") or "").replace("&quot;", '"').replace("&amp;", "&").replace("&#039;", "'")

    # Duration
    duration_val = item.get("duration", 0)
    try:
        duration_sec = int(duration_val)
    except (ValueError, TypeError):
        duration_sec = 180
    duration_str = f"{duration_sec // 60}:{str(duration_sec % 60).zfill(2)}"

    # Direct audio stream URL
    enc_media = item.get("encrypted_media_url") or item.get("more_info", {}).get("encrypted_media_url", "")
    audio_url = _decrypt_media_url(enc_media) if enc_media else (item.get("media_preview_url") or "")

    # Artwork URL — upgrade to 500x500
    raw_image = item.get("image", "") or item.get("more_info", {}).get("image", "")
    image_url = raw_image.replace("50x50", "500x500").replace("150x150", "500x500")

    # External URL
    external_url = item.get("perma_url") or f"https://www.jiosaavn.com/song/{track_id}"

    # Genre & Language (stored separately; 'Punjabi Music' is a language)
    more_info = item.get("more_info") or {}
    language = (item.get("language") or more_info.get("language") or "Hindi").capitalize()
    raw_genre = (
        item.get("genre")
        or more_info.get("genre")
        or ""
    )
    if isinstance(raw_genre, str) and raw_genre.strip().lower() in {
        "", "popular", "popular music", "hits", "trending", "top charts", "latest", "new"
    }:
        raw_genre = ""
    # Use real genre metadata when present. A mood-derived genre is only a
    # fallback, and "Popular" is never stored as a genre.
    genre = raw_genre.strip().title() if isinstance(raw_genre, str) and raw_genre.strip() else (MOOD_TO_GENRE.get(mood) or None)

    if not recommendation_reason:
        if mood:
            recommendation_reason = f"Recommended for your {mood} mood — matched with {artist}."
        else:
            recommendation_reason = f"Top track from {language} catalog."

    return {
        "id": track_id,
        "title": title,
        "artist": artist,
        "album": album,
        "duration": duration_str,
        "duration_seconds": duration_sec,
        "genre": genre,
        "language": language,
        "mood_tag": mood,
        "tags": [tag for tag in (language, genre, mood) if tag],
        "source": "saavn",
        "audio_url": audio_url,
        "preview_url": audio_url,
        "audiodownload": audio_url,
        "image": image_url,
        "image_url": image_url,
        "external_url": external_url,
        "popularity": int(item.get("play_count", 500) or 500),
        "score": 0.0,
        "recommendation_reason": recommendation_reason,
    }


# ── Public Service API ─────────────────────────────────────────────────────────

def _plain_text(value: Any) -> str:
    return html.unescape(str(value or "")).lower()


def _search_tokens(value: Any) -> List[str]:
    return [token for token in re.split(r"[^a-z0-9]+", _plain_text(value)) if token]


def _artist_query_core(query: str) -> str:
    tokens = _search_tokens(query)
    suffixes = {
        "song", "songs", "hit", "hits", "music", "top",
        "popular", "best", "latest", "all", "singer",
    }
    while tokens and tokens[-1] in suffixes:
        tokens.pop()
    return " ".join(tokens)


def _artist_name_matches(query: str, artist_name: str) -> bool:
    core = _artist_query_core(query)
    name = " ".join(_search_tokens(artist_name))
    if not core or not name:
        return False
    if core == name or (len(core) >= 4 and name.startswith(core)):
        return True
    query_tokens = core.split()
    name_tokens = name.split()
    return len(query_tokens) >= 2 and all(token in name_tokens for token in query_tokens)


def _search_relevance(song: Dict[str, Any], query: str) -> float:
    q = " ".join(_search_tokens(query))
    q_tokens = q.split()
    if not q_tokens:
        return 0.0
    title = " ".join(_search_tokens(song.get("title")))
    artist = " ".join(_search_tokens(song.get("artist")))
    album = " ".join(_search_tokens(song.get("album")))
    haystack = f"{title} {artist} {album}"
    title_tokens = set(title.split())
    artist_tokens = set(artist.split())

    score = 0.0
    if title == q:
        score += 120
    elif title.startswith(q):
        score += 80
    elif q in title:
        score += 55
    if artist == q:
        score += 100
    elif q in artist:
        score += 65
    elif all(token in artist_tokens for token in q_tokens):
        score += 50
    if len(q_tokens) > 1 and all(token in title_tokens for token in q_tokens):
        score += 40
    score += sum(8 for token in q_tokens if token in haystack)
    return score


async def _fetch_search_pages(query: str, limit: int) -> List[Dict[str, Any]]:
    per_page = min(max(limit, 10), 50)
    page_count = min(6, max(1, (min(limit, 240) + 39) // 40))
    requests = [
        _saavn_get({
            "__call": "search.getResults",
            "q": query.strip(),
            "n": per_page,
            "p": page,
        })
        for page in range(1, page_count + 1)
    ]
    batches = await asyncio.gather(*requests, return_exceptions=True)

    raw: List[Dict[str, Any]] = []
    seen = set()
    for data in batches:
        if not isinstance(data, dict):
            continue
        for item in data.get("results") or []:
            if not isinstance(item, dict):
                continue
            song_id = str(item.get("id") or "")
            if not song_id or song_id in seen:
                continue
            seen.add(song_id)
            raw.append(item)
    return raw


async def _find_artist(query: str) -> Optional[Dict[str, Any]]:
    data = await _saavn_get({
        "__call": "search.getArtistResults",
        "q": query.strip(),
        "n": 5,
        "p": 1,
    })
    if not isinstance(data, dict):
        return None
    for item in data.get("results") or []:
        if (
            isinstance(item, dict)
            and item.get("id")
            and _artist_name_matches(query, item.get("name", ""))
        ):
            return item
    return None


async def _artist_other_top_songs(
    artist: Optional[Dict[str, Any]],
    seed_song: Optional[Dict[str, Any]],
    limit: int,
) -> List[Dict[str, Any]]:
    if not artist or not seed_song:
        return []
    params: Dict[str, Any] = {
        "__call": "search.artistOtherTopSongs",
        "artist_ids": str(artist.get("id") or ""),
        "song_id": str(seed_song.get("id") or ""),
        "n": min(max(limit, 10), 50),
    }
    language = str(seed_song.get("language") or "").lower().strip()
    if language:
        params["language"] = language
    data = await _saavn_get(params)
    if isinstance(data, dict):
        items = data.get("results") or data.get("songs") or []
    elif isinstance(data, list):
        items = data
    else:
        items = []
    return [item for item in items if isinstance(item, dict)]


GENIUS_SEARCH_URL = "https://genius.com/api/search/multi"


def _looks_like_lyric_query(query: str) -> bool:
    tokens = _search_tokens(query)
    return len(tokens) >= 3 and len(query.strip()) >= 12


def _clean_lyric_title(value: Any) -> str:
    text = html.unescape(str(value or ""))
    text = re.split(r"\s+by\s+", text, flags=re.IGNORECASE)[0]
    text = re.sub(r"\s*[\(\[][^\)\]]*(romanized|remix|version|from)[^\)\]]*[\)\]]", " ", text, flags=re.IGNORECASE)
    return re.sub(r"\s+", " ", text).strip(" -–—|")


def _genius_search_sync(query: str) -> Optional[Dict[str, Any]]:
    url = f"{GENIUS_SEARCH_URL}?{urllib.parse.urlencode({'q': query.strip()})}"
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "Mozilla/5.0 LyriBotix/1.0",
            "Accept": "application/json",
        },
    )
    with urllib.request.urlopen(req, timeout=5) as res:  # noqa: S310
        status = getattr(res, "status", 200)
        if status != 200:
            return None
        return json.loads(res.read().decode("utf-8", "ignore"))


async def _genius_lyric_targets(query: str) -> List[Dict[str, str]]:
    """Resolve a lyric line to the real song title and artist via Genius search."""
    try:
        payload = await asyncio.wait_for(
            asyncio.to_thread(_genius_search_sync, query),
            timeout=5.5,
        )
    except Exception as exc:
        logger.debug("Genius lyric lookup failed: %s", exc)
        return []
    if not isinstance(payload, dict):
        return []

    sections = (payload.get("response") or {}).get("sections") or []
    hits: List[tuple[int, Dict[str, Any]]] = []
    for section in sections:
        if not isinstance(section, dict):
            continue
        if section.get("type") not in ("top_hit", "song", "lyric"):
            continue
        for hit in section.get("hits") or []:
            if not isinstance(hit, dict) or hit.get("type") != "song":
                continue
            result = hit.get("result") or {}
            if isinstance(result, dict):
                hits.append((int(hit.get("matched_words") or 0), result))
    hits.sort(key=lambda item: item[0], reverse=True)

    targets: List[Dict[str, str]] = []
    seen = set()
    for matched, result in hits[:6]:
        if matched < 3:
            continue
        raw_title = html.unescape(str(result.get("title") or "")).strip()
        artist = html.unescape(str(result.get("artist_names") or "")).strip()
        if " - " in raw_title:
            left, right = raw_title.split(" - ", 1)
            if not artist or "genius" in artist.lower():
                artist = left
            raw_title = right
        title = _clean_lyric_title(raw_title)
        artist = html.unescape(str((result.get("primary_artist") or {}).get("name") or artist))
        if "genius" in artist.lower() and " - " in html.unescape(str(result.get("full_title") or "")):
            full = _clean_lyric_title(result.get("full_title"))
            if " - " in full:
                artist = full.split(" - ", 1)[0]
        artist = re.split(r"\s*\(ft\.?|\s+feat\.?|\s+ft\.?\s|\s+with\s", artist, maxsplit=1, flags=re.IGNORECASE)[0]
        artist = re.sub(r"\s+", " ", artist).strip(" -–—|")
        if not title or "genius" in artist.lower():
            # Keep the parsed artist from the title when Genius lists a translator.
            if " - " in html.unescape(str(result.get("title") or "")):
                artist = _clean_lyric_title(str(result.get("title")).split(" - ", 1)[0])
            else:
                artist = ""
        if not title:
            continue
        key = (title.lower(), artist.lower())
        if key in seen:
            continue
        seen.add(key)
        targets.append({"title": title, "artist": artist})
        if len(targets) >= 3:
            break
    return targets


VARIANT_TITLE_WORDS = {
    "lofi", "lo", "fi", "remix", "mix", "mashup", "slowed", "reverb", "reverbed",
    "cover", "teaser", "instrumental", "karaoke", "version", "live", "audio",
    "lyric", "lyrics", "video", "remastered", "female", "male", "duet", "reprise",
}


def _base_title_key(title: Any) -> str:
    text = _plain_text(title)
    text = re.sub(r"\([^)]*\)|\[[^\]]*\]", " ", text)
    text = re.split(r"\s[-–—]\s|\s\|\s", text)[0]
    text = re.sub(r"\b(feat|ft|featuring|with)\b.*$", " ", text)
    tokens = [tok for tok in _search_tokens(text) if tok not in VARIANT_TITLE_WORDS]
    return " ".join(tokens) or " ".join(_search_tokens(text))


def _lyric_target_bonus(song: Dict[str, Any], targets: List[Dict[str, str]]) -> float:
    if not targets:
        return 0.0
    title = " ".join(_search_tokens(song.get("title")))
    raw_title = _plain_text(song.get("title"))
    artist = " ".join(_search_tokens(song.get("artist")))
    artist_tokens = set(artist.split())
    best = 0.0
    for target in targets:
        wanted_title = " ".join(_search_tokens(target.get("title")))
        if not wanted_title or not title:
            continue
        score = 0.0
        if title == wanted_title:
            score += 220
        elif title.startswith(wanted_title) or wanted_title in title:
            score += 160
        elif title in wanted_title:
            score += 110
        else:
            shared = set(title.split()) & set(wanted_title.split())
            score += 25 * len(shared)
        artist_tokens_wanted = [t for t in _search_tokens(target.get("artist")) if len(t) >= 3]
        if artist_tokens_wanted:
            hits = sum(1 for tok in artist_tokens_wanted if tok in artist_tokens)
            if hits == len(artist_tokens_wanted):
                score += 80
            elif hits:
                score += 30 * hits / len(artist_tokens_wanted)
        # Prefer the original song over teasers, remixes, lofi flips and covers.
        if any(word in raw_title for word in ("teaser", "lofi", "remix", "cover", "mashup", "instrumental", "karaoke", "slowed", "reverb")):
            score -= 70
        elif "version" in raw_title or "from \"" in raw_title:
            score -= 15
        best = max(best, score)
    return best


async def search_tracks(query: str, limit: int = 12, deep: bool = False) -> List[Dict[str, Any]]:
    """Search JioSaavn across multiple pages and rank matches by relevance."""
    if not query or not query.strip():
        return []

    target = max(1, min(int(limit or 12), 240))
    lyric_targets: List[Dict[str, str]] = []
    if deep:
        want_lyrics = _looks_like_lyric_query(query)
        results = await asyncio.gather(
            _fetch_search_pages(query, target),
            _find_artist(query),
            _genius_lyric_targets(query) if want_lyrics else asyncio.sleep(0, result=[]),
        )
        search_raw = results[0] or []
        artist = results[1]
        lyric_targets = results[2] or []
        # An artist name query is not a lyric query.
        if artist is not None:
            lyric_targets = []
        artist_raw = await _artist_other_top_songs(
            artist,
            search_raw[0] if search_raw else None,
            target,
        )
        lyric_raw: List[Dict[str, Any]] = []
        if lyric_targets:
            lyric_queries = []
            for item in lyric_targets[:2]:
                text = f"{item['title']} {item['artist']}".strip()
                if text and text.lower() != query.strip().lower():
                    lyric_queries.append(text)
            if lyric_queries:
                batches = await asyncio.gather(
                    *[_fetch_search_pages(q, 30) for q in lyric_queries],
                    return_exceptions=True,
                )
                for batch in batches:
                    if isinstance(batch, list):
                        lyric_raw.extend(batch)
        raw_items = lyric_raw + artist_raw + search_raw
    else:
        raw_items = await _fetch_search_pages(query, target)

    reason = f'Search result for "{query}".'
    songs: List[Dict[str, Any]] = []
    seen = set()
    for item in raw_items:
        song_id = str(item.get("id") or "")
        if not song_id or song_id in seen:
            continue
        seen.add(song_id)
        song = _normalize_track(item, recommendation_reason=reason)
        if song.get("id"):
            songs.append(song)

    if deep:
        songs.sort(
            key=lambda song: (
                _lyric_target_bonus(song, lyric_targets),
                _search_relevance(song, query),
                int(song.get("popularity") or 0),
            ),
            reverse=True,
        )
        # Collapse different releases of the same base title so one song does
        # not fill the whole result list with covers and remixes.
        unique: List[Dict[str, Any]] = []
        seen_titles = set()
        for song in songs:
            key = _base_title_key(song.get("title"))
            if key and key in seen_titles:
                continue
            if key:
                seen_titles.add(key)
            unique.append(song)
        songs = unique
    return songs[:target]


async def get_recommendations_by_mood(
    mood: str,
    tags: Optional[List[str]] = None,
    limit: int = 12,
) -> List[Dict[str, Any]]:
    """
    Get JioSaavn tracks matching a mood using keyword search and mood queries.
    """
    mood_key = (mood or "calm").lower()
    queries = MOOD_TO_SAAVN_TAGS.get(mood_key, DEFAULT_TAGS)
    selected_query = random.choice(queries) if queries else f"{mood_key} Hindi songs"

    if tags and len(tags) > 0:
        tag_choice = random.choice(tags[:3])
        custom_query = tag_choice if " " in tag_choice else f"{tag_choice} Hindi"
        tracks = await search_tracks(custom_query, limit=limit)
        if len(tracks) >= limit // 2:
            return tracks

    return await search_tracks(selected_query, limit=limit)


async def get_track_by_id(track_id: str) -> Optional[Dict[str, Any]]:
    """Fetch a single song by its JioSaavn ID."""
    if not track_id:
        return None

    data = await _saavn_get({
        "__call": "song.getDetails",
        "pids": str(track_id),
    })

    if not data:
        return None

    # JioSaavn returns {track_id: {...}} or {songs: [{...}]}
    song_data = data.get(str(track_id)) or (data.get("songs", [{}])[0] if data.get("songs") else None)
    if not song_data:
        return None

    return _normalize_track(song_data)


async def get_popular_tracks(limit: int = 12) -> List[Dict[str, Any]]:
    """Return top trending tracks."""
    queries = ["Trending Hindi", "Top 50 Hindi", "Bollywood Top Hits", "Latest Punjabi"]
    q = random.choice(queries)
    return await search_tracks(q, limit=limit)


async def search_by_artist(artist: str, limit: int = 10) -> List[Dict[str, Any]]:
    """Search tracks by artist name."""
    if not artist:
        return []
    return await search_tracks(f"{artist} hits", limit=limit)


async def get_genre_tracks(genre: str, limit: int = 10) -> List[Dict[str, Any]]:
    """Search tracks by genre."""
    if not genre:
        return []
    return await search_tracks(f"{genre} songs", limit=limit)


async def get_track_lyrics(track_id: str) -> str:
    """Fetch lyrics for a JioSaavn track id. Returns an empty string when
    the provider has no lyrics (never fabricates content)."""
    if not track_id:
        return ""

    data = await _saavn_get({"__call": "lyrics.getLyrics", "pids": str(track_id)})
    raw = ""
    if isinstance(data, dict):
        raw = data.get("lyrics") or data.get("lyrics_text") or ""
        if not raw and isinstance(data.get("songs"), list) and data["songs"]:
            first = data["songs"][0]
            if isinstance(first, dict):
                raw = first.get("lyrics") or first.get("snippet") or ""
    if not raw:
        return ""

    text = str(raw)
    text = re.sub(r"<br\s*/?>", "\n", text, flags=re.IGNORECASE)
    text = re.sub(r"<[^>]+>", "", text)
    text = html.unescape(text)
    lines = [line.strip() for line in text.splitlines()]
    return "\n".join(lines).strip()


async def get_mood_mix_playlists() -> List[Dict[str, Any]]:
    """Get curated mood-based mix playlists."""
    moods = ["romantic", "energetic", "calm", "focused", "happy", "sad"]
    tasks = [get_recommendations_by_mood(m, limit=3) for m in moods]
    results = await asyncio.gather(*tasks, return_exceptions=True)

    all_tracks = []
    for res in results:
        if isinstance(res, list):
            all_tracks.extend(res)

    return all_tracks
