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
import difflib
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
from app.services.song_tags import ensure_song_tags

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
    "party":     ["Party Hindi Hits", "Bollywood Party Songs", "Punjabi Party Hits", "Club Dance Hits", "Bhangra Party"],
    "devotional": ["Devotional Bhajan", "Hindi Bhakti Songs", "Aarti Bhajan", "Krishna Bhajan", "Shiv Bhajan"],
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
    "party":     "Party / Dance",
    "devotional": "Devotional",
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

def _singer_names(item: Dict, more_info: Dict) -> str:
    """Return only performer names from JioSaavn's artist map.

    JioSaavn sometimes puts lyricists/composers in artist fields; those must
    never be shown as singers or counted as Top Artists.
    """
    artist_map = item.get("artistMap") or more_info.get("artistMap") or {}
    if isinstance(artist_map, dict):
        names: List[str] = []
        for role_key in ("primary_artists", "singers", "featured_artists"):
            entries = artist_map.get(role_key)
            if isinstance(entries, list):
                for entry in entries:
                    if isinstance(entry, dict):
                        role = str(entry.get("role") or role_key).lower()
                        name = str(entry.get("name") or "").strip()
                        if not name:
                            continue
                        if role in {"lyricist", "music", "composer", "director", "producer", "starring"}:
                            continue
                        if name not in names:
                            names.append(name)
                    elif str(entry).strip():
                        name = str(entry).strip()
                        if name not in names:
                            names.append(name)
        if names:
            return ", ".join(names)
    raw = (
        item.get("primary_artists")
        or item.get("singers")
        or item.get("artist")
        or ""
    )
    return str(raw).strip() or "JioSaavn Artist"


OFFICIAL_LABEL_HINTS = (
    "t-series", "tips", "saregama", "sony", "zee music", "universal",
    "warner", "times music", "speed records", "aditya music", "lahari",
    "eros", "yrf", "yash raj", "dharma", "white hill", "desi music factory",
    "shemaroo", "republic", "sun nxt", "think music", "divo", "saga music",
    "sri devi", "super cassettes", "pen audio", "dhrun", "wave music",
    "goldmines", "vip records", "jjust music", "blive", "ishtar",
)
COMPILATION_WORDS = (
    "hits", "top 50", "top 100", "best of", "best", "collection", "anthems",
    "swag", "mashup", "party", "sad songs", "romantic hits", "bollywood",
    "punjabi", "bhojpuri", "jukebox", "playlist", "chart", "trending",
    "hunk", "vol.", "volume", "all time", "golden", "superhit", "cover",
)
VARIANT_KINDS = {
    "cover": ("cover", "covered by", "acoustic cover"),
    "remix": ("remix", "remixed", "mix by", "dj mix", "club mix", "trap mix", "mix"),
    "mashup": ("mashup", "mash up"),
    "karaoke": ("karaoke", "sing along"),
    "ringtone": ("ringtone", "ring tone", "ringtones"),
    "slowed": ("slowed", "slowed down", "reverb", "reverbed", "nightcore"),
    "lofi": ("lofi", "lo-fi", "lo fi"),
    "instrumental": ("instrumental", "karaoke version", "flute version"),
    "version": ("version", "edit", "flip", "reprise", "female version", "male version", "duet"),
    "live": ("live", "concert", "unplugged"),
    "dj": (" dj", "dj ", "dj"),
    "unofficial": (
        "full song", "full video", "lyrical", "audio song", "audiosong",
        "official music video", "with lyrics", "top 15", "top 10", "top 20",
        "top 5", "jukebox", "playlist",
    ),
}


def _is_official_label(label: Any) -> bool:
    low = _clean_html(label).lower()
    if not low:
        return False
    if "independent" in low or "self" in low or "youtube" in low:
        return False
    return any(hint in low for hint in OFFICIAL_LABEL_HINTS)


def _is_compilation_album(album: Any) -> bool:
    low = _clean_html(album).lower()
    if not low:
        return False
    return any(re.search(rf"(^|[^a-z]){re.escape(word)}([^a-z]|$)", low) for word in COMPILATION_WORDS)


def _variant_kind_for(title: Any, album: Any = "") -> str:
    raw_title = _plain_text(title)
    if "___" in raw_title or "audiosong" in raw_title or "_full_song_" in raw_title:
        return "unofficial"
    text = f" {raw_title} {_plain_text(album)} "
    for kind, words in VARIANT_KINDS.items():
        if kind == "dj":
            if re.search(r"\bdj\b", text):
                return kind
            continue
        if any(re.search(rf"\b{re.escape(word)}\b", text) for word in words):
            return kind
    return ""


def _original_score_for(song: Dict[str, Any]) -> float:
    score = 0.0
    if song.get("is_official"):
        score += 2.0
    album = song.get("album") or ""
    if album and not _is_compilation_album(album):
        score += 2.0
        if song.get("film"):
            score += 1.0
    if song.get("is_variant"):
        score -= 4.0
    return score


def _requested_variants(query: str) -> set[str]:
    raw = _plain_text(query)
    found = set()
    for kind, words in VARIANT_KINDS.items():
        if kind == "dj":
            if re.search(r"\bdj\b", raw):
                found.add(kind)
            continue
        if any(re.search(rf"\b{re.escape(word)}\b", raw) for word in words):
            found.add(kind)
    if any(word in raw for word in ("cover", "remix", "mashup", "karaoke", "ringtone", "slowed", "reverb")):
        found.add("variant")
    return found


def _song_source_rank(song: Dict[str, Any], query: str) -> tuple:
    kind = str(song.get("variant_kind") or "")
    requested = _requested_variants(query)
    penalized = bool(song.get("is_variant")) and not (
        kind in requested or "variant" in requested or not requested and kind == "version" and False
    )
    return (
        1 if not penalized else 0,
        int(round(_original_score_for(song) * 10)),
        int(song.get("popularity") or 0),
        int(song.get("user_plays") or 0),
    )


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
    
    # Artist & Album — use only singers/performers, never lyricists or composers.
    more_artist_meta = item.get("more_info") or {}
    artist = _singer_names(item, more_artist_meta).replace("&quot;", '"').replace("&amp;", "&").replace("&#039;", "'")
    
    album = (item.get("album") or "").replace("&quot;", '"').replace("&amp;", "&").replace("&#039;", "'")

    # Rich metadata used by search (composer, film, actors, year).
    more_meta = item.get("more_info") or {}
    composer = _clean_html(
        item.get("music") or item.get("composer") or more_meta.get("music") or ""
    )
    year_value = item.get("year") or more_meta.get("year") or item.get("release_date") or ""
    year = str(year_value)[:4] if year_value else None
    starring_value = item.get("starring") or more_meta.get("starring") or ""
    if isinstance(starring_value, list):
        actors = [str(a).strip() for a in starring_value if str(a).strip()]
    else:
        actors = [
            a.strip()
            for a in html.unescape(str(starring_value)).split(",")
            if a.strip()
        ]
    film = _extract_film(title) or (album or None)
    label = _clean_html(
        more_meta.get("label") or item.get("label") or more_meta.get("copyright_text") or ""
    )
    variant_kind = _variant_kind_for(title, album)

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

    song = {
        "id": track_id,
        "title": title,
        "artist": artist,
        "album": album,
        "composer": composer or None,
        "film": film,
        "actors": actors,
        "starring": ", ".join(actors),
        "year": year,
        "duration": duration_str,
        "duration_seconds": duration_sec,
        "genre": genre,
        "language": language,
        "mood_tag": mood,
        "tags": [tag for tag in (language, genre, mood) if tag],
        "source": "saavn",
        "license": "JioSaavn public music catalogue. Playback uses the official JioSaavn stream URL.",
        "attribution": f"{artist} — {title} (JioSaavn)",
        "stream_type": "audio",
        "is_preview": False,
        "category": None,
        "audio_url": audio_url,
        "preview_url": audio_url,
        "audiodownload": audio_url,
        "image": image_url,
        "image_url": image_url,
        "external_url": external_url,
        "label": label or None,
        "is_official": _is_official_label(label),
        "is_variant": bool(variant_kind),
        "variant_kind": variant_kind or None,
        "user_plays": 0,
        "popularity": int(item.get("play_count", 500) or 500),
        "score": 0.0,
        "recommendation_reason": recommendation_reason,
    }
    return ensure_song_tags(song, default_language=language)


# ── Public Service API ─────────────────────────────────────────────────────────

def _plain_text(value: Any) -> str:
    return html.unescape(str(value or "")).lower()


def _search_tokens(value: Any) -> List[str]:
    return [token for token in re.split(r"[^a-z0-9]+", _plain_text(value)) if token]


HINGLISH_VARIANTS = {
    "pyaar": "pyar", "pyarr": "pyar", "pyar": "pyar",
    "yeh": "ye", "ye": "ye", "yee": "ye",
    "toh": "to", "to": "to", "too": "to",
    "nahi": "nahi", "nai": "nahi", "nhi": "nahi", "nahin": "nahi",
    "haan": "han", "haa": "han", "ha": "han", "han": "han",
    "hain": "hai", "hay": "hai", "hae": "hai", "hai": "hai",
    "kyun": "kyun", "kyu": "kyun", "kyon": "kyun",
    "mohabbat": "mohabbat", "mohbat": "mohabbat", "mohbbat": "mohabbat",
    "deewana": "diwana", "dewana": "diwana", "diwana": "diwana",
    "mazaa": "maza", "mazza": "maza", "maja": "maza", "mazha": "maza", "maza": "maza",
    "zindgi": "zindagi", "zindagee": "zindagi", "zindagi": "zindagi",
    "pehle": "pehle", "pahle": "pehle", "pehlee": "pehle",
    "kabhi": "kabhi", "kbhi": "kabhi", "kabhee": "kabhi",
    "nibhana": "nibhana", "nibhaana": "nibhana", "nibhanna": "nibhana",
    "tune": "tune", "tunay": "tune", "tuney": "tune",
    "sang": "sang", "saath": "sath", "sath": "sath",
    "ishq": "ishq", "ishk": "ishq",
    "chehra": "chehra", "chehre": "chehra", "chehraa": "chehra",
    "saawan": "sawan", "sawan": "sawan",
    "mein": "me", "main": "me", "mai": "me", "me": "me",
}

FILLER_WORDS = {
    "han", "na", "ho", "hey", "oh", "yeah", "hmm", "o", "aaa", "la", "re",
}


def _clean_html(value: Any) -> str:
    return html.unescape(str(value or "")).strip()


def _canonical_tokens(value: Any) -> List[str]:
    return [HINGLISH_VARIANTS.get(t, t) for t in _search_tokens(value)]


def _canonical_text(value: Any) -> str:
    return " ".join(_canonical_tokens(value))


def _compact(value: Any) -> str:
    return "".join(_canonical_tokens(value))


def _extract_film(title: Any) -> Optional[str]:
    text = html.unescape(str(title or ""))
    match = re.search(r'\bfrom\s+["\']?([^"\'\)\]]+)', text, flags=re.IGNORECASE)
    if match:
        return match.group(1).strip(" -–—|")
    return None


def _name_matches(query: str, name: str) -> bool:
    q = _compact(query)
    n = _compact(name)
    if not q or not n:
        return False
    if q == n:
        return True
    if len(q) >= 4 and (n.startswith(q) or q.startswith(n)):
        return True
    if len(q) >= 5 and abs(len(q) - len(n)) <= 2:
        return difflib.SequenceMatcher(None, q, n).ratio() >= 0.88
    return False


def _split_names(value: Any) -> List[str]:
    text = html.unescape(str(value or ""))
    parts = re.split(
        r"[,&/]|\bfeat\.?|\bft\.?|\bfeaturing\b|\bwith\b",
        text,
        flags=re.IGNORECASE,
    )
    return [p.strip(" -–—|") for p in parts if p and p.strip(" -–—|")]


def _artist_query_core(query: str) -> str:
    tokens = _canonical_tokens(query)
    suffixes = {
        "song", "songs", "hit", "hits", "music", "top",
        "popular", "best", "latest", "all", "singer", "actor",
    }
    while tokens and tokens[-1] in suffixes:
        tokens.pop()
    return " ".join(tokens)


def _artist_name_matches(query: str, artist_name: str) -> bool:
    core = _artist_query_core(query)
    if not core:
        return False
    # A combined "Name, Other" entity is not a single artist match.
    if "," in str(artist_name or "") and "," not in str(query or ""):
        return False
    name = _canonical_text(artist_name)
    if not name:
        return False
    return _name_matches(core, name)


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
    per_page = min(max(limit, 30), 50)
    needed = max(1, (min(max(limit, 30), 240) + per_page - 1) // per_page)
    page_count = min(6, max(3, needed))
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
    "flip", "edit",
}


def _base_title_key(title: Any) -> str:
    text = html.unescape(str(title or "")).lower()
    text = re.sub(r"\([^)]*\)|\[[^\]]*\]", " ", text)
    text = re.split(r"\s[-–—]\s|\s\|\s", text)[0]
    text = re.sub(r"\b(feat|ft|featuring|with)\b.*$", " ", text)
    tokens = [tok for tok in _canonical_tokens(text) if tok not in VARIANT_TITLE_WORDS]
    return " ".join(tokens) or " ".join(_canonical_tokens(text))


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


def _dedupe_tokens(tokens: List[str]) -> List[str]:
    seen = set()
    out: List[str] = []
    for token in tokens:
        if token not in seen:
            seen.add(token)
            out.append(token)
    return out


def _query_variants(query: str) -> List[str]:
    raw = re.sub(r"\s+", " ", str(query or "").strip())
    canon = _canonical_text(raw)
    tokens = _canonical_tokens(raw)
    content = [t for t in _dedupe_tokens(tokens) if t not in FILLER_WORDS]
    reduced = " ".join(content)
    compact = "".join(tokens)
    candidates: List[str] = [raw, canon]
    # A repeated single word such as "lele" is also searched as "le le".
    if len(tokens) == 1 and len(compact) >= 4 and len(compact) % 2 == 0:
        half = compact[: len(compact) // 2]
        if half == compact[len(compact) // 2:]:
            candidates.append(f"{half} {half}")
    if " " in raw and compact:
        candidates.append(compact)
    candidates.append(reduced)
    variants: List[str] = []
    for item in candidates:
        item = re.sub(r"\s+", " ", item).strip()
        if item and item.lower() not in {v.lower() for v in variants}:
            variants.append(item)
    return variants[:4] or ([raw] if raw else [])


def _is_contiguous_phrase(needle: List[str], haystack: List[str]) -> bool:
    if not needle or len(needle) > len(haystack):
        return False
    width = len(needle)
    for index in range(len(haystack) - width + 1):
        if haystack[index:index + width] == needle:
            return True
    return False


def _song_artist_names(song: Dict[str, Any]) -> List[str]:
    names: List[str] = []
    for value in (
        song.get("primary_artists"),
        song.get("artist"),
        song.get("singers"),
        song.get("featured_artists"),
    ):
        for name in _split_names(value):
            if name and name not in names:
                names.append(name)
    return names


def _song_actor_names(song: Dict[str, Any]) -> List[str]:
    actors = song.get("actors")
    if isinstance(actors, list):
        names = [str(a).strip() for a in actors if str(a).strip()]
    else:
        names = _split_names(actors)
    for name in _split_names(song.get("starring")):
        if name and name not in names:
            names.append(name)
    return names


def _song_composer_names(song: Dict[str, Any]) -> List[str]:
    return _split_names(song.get("composer") or song.get("music"))


def _taste_bonus(song: Dict[str, Any], taste: Optional[Dict[str, Any]]) -> float:
    if not isinstance(taste, dict) or not taste:
        return 0.0
    artists = taste.get("artists") or taste.get("artist_weights") or {}
    genres = taste.get("genres") or taste.get("genre_weights") or {}
    languages = taste.get("languages") or taste.get("language_weights") or {}
    score = 0.0
    for name in _song_artist_names(song):
        score = max(score, float(artists.get(name) or artists.get(name.lower()) or 0.0))
    genre = (song.get("genre") or "").lower()
    if genre:
        score += 0.3 * float(genres.get(genre) or genres.get(song.get("genre")) or 0.0)
    language = (song.get("language") or "").lower()
    if language:
        score += 0.1 * float(languages.get(language) or languages.get(song.get("language")) or 0.0)
    return round(min(1.0, score), 4)


def _score_song_match(
    song: Dict[str, Any],
    q_tokens: List[str],
    q_norm: str,
    q_content: List[str],
    lyric_targets: List[Dict[str, str]],
    lyrics_text: str,
) -> Optional[tuple]:
    title_tokens = _canonical_tokens(song.get("title"))
    title_norm = " ".join(title_tokens)
    base_tokens = _canonical_tokens(_base_title_key(song.get("title")))
    base_norm = " ".join(base_tokens)
    q_compact = "".join(q_tokens)
    title_compact = "".join(title_tokens)
    base_compact = "".join(base_tokens)
    repeated_half = ""
    if len(q_tokens) == 1 and len(q_compact) >= 4 and len(q_compact) % 2 == 0:
        half = q_compact[: len(q_compact) // 2]
        if half == q_compact[len(q_compact) // 2:]:
            repeated_half = half
    if repeated_half and title_tokens[:2] == [repeated_half, repeated_half]:
        return (3, 1.0)
    same_compact = q_compact == title_compact and not (
        repeated_half and len(title_tokens) == 1 and title_tokens[0] == q_compact
    )

    if q_norm and (q_norm == title_norm or same_compact):
        return (3, 1.0)
    if q_compact and title_compact and len(q_compact) >= 4 and title_compact.startswith(q_compact):
        if repeated_half and len(title_tokens) == 1 and title_tokens[0] == q_compact:
            return (2, 0.9)
        return (3, 0.96)
    if q_norm and (q_norm == base_norm or q_compact == base_compact):
        raw_title = html.unescape(str(song.get("title") or "")).lower()
        has_variant = any(
            re.search(rf"\b{re.escape(word)}\b", raw_title)
            for word in VARIANT_TITLE_WORDS
        )
        return (3, 0.9 if has_variant else 0.98)

    for needle in (q_content, [t for t in q_tokens if t not in FILLER_WORDS], q_tokens):
        if needle and _is_contiguous_phrase(needle, title_tokens):
            unique = set(needle)
            coverage = len(unique & set(title_tokens)) / max(1, len(unique))
            return (2, round(0.65 + 0.35 * coverage, 4))
    if base_tokens and len(base_tokens) >= 2 and _is_contiguous_phrase(base_tokens, q_tokens):
        return (2, 0.8)

    lyric_score = 0.0
    for target in lyric_targets or []:
        target_tokens = _canonical_tokens(target.get("title"))
        if not target_tokens:
            continue
        if target_tokens == title_tokens or target_tokens == base_tokens:
            lyric_score = max(lyric_score, 0.96)
        elif _is_contiguous_phrase(target_tokens, title_tokens):
            lyric_score = max(lyric_score, 0.9)
        else:
            target_norm = " ".join(target_tokens)
            if title_norm and (target_norm in title_norm or title_norm in target_norm):
                lyric_score = max(lyric_score, 0.82)
    if lyrics_text:
        lyric_tokens = _canonical_tokens(lyrics_text)
        lyric_set = set(lyric_tokens)
        content_unique = [t for t in _dedupe_tokens(q_content)]
        if content_unique:
            if all(t in lyric_set for t in content_unique):
                bonus = 0.15 if _is_contiguous_phrase(content_unique, lyric_tokens) else 0.0
                lyric_score = max(lyric_score, 0.78 + bonus)
            else:
                shared = set(content_unique) & lyric_set
                frac = len(shared) / len(set(content_unique))
                if len(shared) >= 2 and frac >= 0.75:
                    lyric_score = max(lyric_score, 0.45 + 0.35 * frac)
    if q_content and title_tokens:
        content_set = set(q_content)
        overlap = len(content_set & set(title_tokens)) / len(content_set)
        if len(content_set) >= 2 and overlap >= 0.99:
            lyric_score = max(lyric_score, 0.76)
        elif len(content_set) >= 2 and overlap >= 0.6:
            lyric_score = max(lyric_score, 0.4 + 0.3 * overlap)
    if lyric_score > 0:
        return (1, round(lyric_score, 4))

    if q_norm and base_tokens:
        ratio = difflib.SequenceMatcher(None, q_compact, base_compact).ratio()
        shared = set(q_content) & set(base_tokens)
        overlap = len(shared) / max(1, len(set(q_content))) if q_content else 0.0
        score = max(ratio, overlap)
        if score >= 0.72 or (overlap >= 0.75 and len(shared) >= 2):
            return (0, round(score, 4))
    return None


async def _search_core(
    query: str,
    target: int,
    deep: bool,
    taste: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    if not deep:
        raw_items = await _fetch_search_pages(query, target)
        songs_legacy: List[Dict[str, Any]] = []
        seen_legacy = set()
        reason = f'Search result for "{query}".'
        for item in raw_items:
            song_id = str(item.get("id") or "")
            if not song_id or song_id in seen_legacy:
                continue
            seen_legacy.add(song_id)
            songs_legacy.append(_normalize_track(item, recommendation_reason=reason))
        songs_legacy.sort(
            key=lambda s: (
                _search_relevance(s, query),
                _song_source_rank(s, query),
            ),
            reverse=True,
        )
        unique_legacy: List[Dict[str, Any]] = []
        seen_titles_legacy = set()
        for song in songs_legacy:
            key = _base_title_key(song.get("title"))
            if key and key in seen_titles_legacy:
                continue
            if key:
                seen_titles_legacy.add(key)
            unique_legacy.append(song)
        return {"ranked": unique_legacy[:target], "artist": None, "intent": "legacy"}

    q_tokens = _canonical_tokens(query)
    q_norm = " ".join(q_tokens)
    q_content = [t for t in _dedupe_tokens(q_tokens) if t not in FILLER_WORDS]
    variants = _query_variants(query)
    want_lyrics = _looks_like_lyric_query(query)

    page_limit = min(target, 50)
    fetch_tasks = [_fetch_search_pages(v, page_limit) for v in variants]
    gather_results = await asyncio.gather(
        *fetch_tasks,
        _find_artist(query),
        _genius_lyric_targets(query) if want_lyrics else asyncio.sleep(0, result=[]),
        return_exceptions=True,
    )
    raw_batches = gather_results[:len(fetch_tasks)]
    artist_index = len(fetch_tasks)
    artist_entity = gather_results[artist_index]
    if isinstance(artist_entity, Exception) or not isinstance(artist_entity, dict):
        artist_entity = None
    raw_targets = gather_results[artist_index + 1]
    if isinstance(raw_targets, Exception) or not isinstance(raw_targets, list):
        raw_targets = []

    raw_items: List[Dict[str, Any]] = []
    seen_raw = set()
    for batch in raw_batches:
        if not isinstance(batch, list):
            continue
        for item in batch:
            if not isinstance(item, dict):
                continue
            song_id = str(item.get("id") or "")
            if not song_id or song_id in seen_raw:
                continue
            seen_raw.add(song_id)
            raw_items.append(item)

    reason = f'Search result for "{query}".'
    songs: List[Dict[str, Any]] = []
    seen = set()
    for item in raw_items:
        song_id = str(item.get("id") or "")
        if not song_id or song_id in seen:
            continue
        seen.add(song_id)
        songs.append(_normalize_track(item, recommendation_reason=reason))

    # Validate lyric targets against the query so noisy Genius matches do not
    # outrank a real title match.
    content_set = set(q_content)
    valid_targets: List[Dict[str, str]] = []
    for item in raw_targets or []:
        if not isinstance(item, dict):
            continue
        target_tokens = _canonical_tokens(item.get("title"))
        if not target_tokens:
            continue
        shared = content_set & set(target_tokens)
        if len(shared) >= 2 or set(target_tokens) <= set(q_tokens):
            valid_targets.append(item)
    if valid_targets:
        lyric_queries = []
        for item in valid_targets[:2]:
            text = f"{item.get('title', '')} {item.get('artist', '')}".strip()
            if text and text.lower() != query.strip().lower():
                lyric_queries.append(text)
        if lyric_queries:
            batches = await asyncio.gather(
                *[_fetch_search_pages(q, min(target, 30)) for q in lyric_queries],
                return_exceptions=True,
            )
            for batch in batches:
                if not isinstance(batch, list):
                    continue
                for item in batch:
                    if not isinstance(item, dict):
                        continue
                    song_id = str(item.get("id") or "")
                    if not song_id or song_id in seen:
                        continue
                    seen.add(song_id)
                    songs.append(_normalize_track(item, recommendation_reason=reason))

    actor_hits = sum(
        1 for song in songs
        if any(_name_matches(query, actor) for actor in _song_actor_names(song))
    )
    artist_hits = sum(
        1 for song in songs
        if any(_name_matches(query, artist) for artist in _song_artist_names(song))
    )
    q_compact = "".join(q_tokens)
    title_hits = 0
    for song in songs:
        title_tokens = _canonical_tokens(song.get("title"))
        title_compact = "".join(title_tokens)
        if not title_tokens:
            continue
        if (
            (q_norm and " ".join(title_tokens) == q_norm)
            or (q_compact and title_compact == q_compact)
            or (len(q_compact) >= 4 and title_compact.startswith(q_compact))
            or (q_content and _is_contiguous_phrase(q_content, title_tokens))
        ):
            title_hits += 1
    matched_artist: Optional[str] = None
    if actor_hits >= 1 and title_hits == 0 and (artist_entity is None or actor_hits > artist_hits):
        intent = "actor"
    elif (artist_entity is not None and title_hits == 0) or (
        artist_hits >= 2 and title_hits == 0 and artist_hits >= max(2, len(songs) // 3)
    ):
        intent = "artist"
        matched_artist = (artist_entity or {}).get("name") or query
    else:
        intent = "title"

    ranked: List[Dict[str, Any]] = []
    if intent == "actor":
        actor_query = f"{query} songs"
        if actor_query.lower() != query.strip().lower():
            extra = await _fetch_search_pages(actor_query, page_limit)
            for item in extra or []:
                if not isinstance(item, dict):
                    continue
                song_id = str(item.get("id") or "")
                if not song_id or song_id in seen:
                    continue
                seen.add(song_id)
                songs.append(_normalize_track(item, recommendation_reason=reason))
        q_compact = _compact(query)
        filtered = []
        for song in songs:
            actors_match = any(_name_matches(query, a) for a in _song_actor_names(song))
            artists_match = any(_name_matches(query, a) for a in _song_artist_names(song))
            album_compact = _compact(song.get("album") or song.get("film") or "")
            album_match = bool(q_compact) and q_compact in album_compact
            if actors_match or artists_match or album_match:
                filtered.append(song)
        filtered.sort(
            key=lambda s: (_song_source_rank(s, query), _taste_bonus(s, taste)),
            reverse=True,
        )
        grouped: List[Dict[str, Any]] = []
        seen_titles = set()
        for song in filtered:
            key = _base_title_key(song.get("title"))
            if key and key in seen_titles:
                continue
            if key:
                seen_titles.add(key)
            grouped.append(song)
        ranked = grouped
    elif intent == "artist":
        artist_seed = next(
            (
                s for s in songs
                if matched_artist and any(
                    _name_matches(matched_artist, n) for n in _song_artist_names(s)
                )
            ),
            songs[0] if songs else None,
        )
        if artist_entity and artist_seed:
            artist_raw = await _artist_other_top_songs(
                artist_entity, artist_seed, max(target, 20)
            )
            for item in artist_raw:
                if not isinstance(item, dict):
                    continue
                song_id = str(item.get("id") or "")
                if not song_id or song_id in seen:
                    continue
                seen.add(song_id)
                songs.append(_normalize_track(item, recommendation_reason=reason))
        filtered = []
        for song in songs:
            names = _song_artist_names(song) + _song_composer_names(song)
            if any(_name_matches(matched_artist or query, name) for name in names):
                filtered.append(song)
        filtered.sort(
            key=lambda s: (_song_source_rank(s, query), _taste_bonus(s, taste)),
            reverse=True,
        )
        grouped = []
        seen_titles = set()
        for song in filtered:
            key = _base_title_key(song.get("title"))
            if key and key in seen_titles:
                continue
            if key:
                seen_titles.add(key)
            grouped.append(song)
        ranked = grouped
    else:
        lyrics_map: Dict[str, str] = {}
        if want_lyrics:
            def pre_key(song: Dict[str, Any]):
                match = _score_song_match(
                    song, q_tokens, q_norm, q_content, valid_targets, ""
                )
                tier = match[0] if match else -1
                rel = match[1] if match else 0.0
                title_tokens = set(_canonical_tokens(song.get("title")))
                overlap = len(set(q_content) & title_tokens)
                return (tier, rel, overlap, int(song.get("popularity") or 0))

            candidates = sorted(songs, key=pre_key, reverse=True)[:16]
            ids = [str(s.get("id")) for s in candidates if s.get("id")]
            fetched = await asyncio.gather(
                *[get_track_lyrics(i) for i in ids],
                return_exceptions=True,
            )
            for song_id, value in zip(ids, fetched):
                if isinstance(value, str) and value:
                    lyrics_map[song_id] = value
        scored = []
        for song in songs:
            song_id = str(song.get("id"))
            match = _score_song_match(
                song,
                q_tokens,
                q_norm,
                q_content,
                valid_targets,
                lyrics_map.get(song_id, ""),
            )
            if not match:
                continue
            tier, rel = match
            scored.append(
                (tier, rel, _song_source_rank(song, query), song)
            )
        scored.sort(key=lambda item: item[:3], reverse=True)
        deduped: List[Dict[str, Any]] = []
        seen_titles = set()
        for _tier, _rel, _source_rank, song in scored:
            key = _base_title_key(song.get("title"))
            if key and key in seen_titles:
                continue
            if key:
                seen_titles.add(key)
            deduped.append(song)
        ranked = deduped

    return {"ranked": ranked[:target], "artist": artist_entity, "intent": intent}


async def search_tracks(
    query: str,
    limit: int = 12,
    deep: bool = False,
    taste: Optional[Dict[str, Any]] = None,
) -> List[Dict[str, Any]]:
    """Search JioSaavn across query variants and rank matches by relevance."""
    if not query or not query.strip():
        return []
    target = max(1, min(int(limit or 12), 240))
    core = await _search_core(query, target, deep, taste)
    return core["ranked"][:target]


def _build_artist_cards(
    songs: List[Dict[str, Any]],
    artist_entity: Optional[Dict[str, Any]],
) -> List[Dict[str, Any]]:
    cards: List[Dict[str, Any]] = []
    seen = set()
    if isinstance(artist_entity, dict) and artist_entity.get("name"):
        name = str(artist_entity.get("name"))
        key = _compact(name)
        if key:
            seen.add(key)
            cards.append({
                "id": str(artist_entity.get("id") or key),
                "name": name,
                "image": artist_entity.get("image") or "",
                "role": "Artist",
                "song_count": len(songs),
            })
    counts: Dict[str, int] = {}
    names: Dict[str, str] = {}
    images: Dict[str, str] = {}
    for song in songs:
        for name in _song_artist_names(song):
            key = _compact(name)
            if not key:
                continue
            counts[key] = counts.get(key, 0) + 1
            names.setdefault(key, name)
            images.setdefault(key, song.get("image") or "")
    for key, count in sorted(counts.items(), key=lambda kv: kv[1], reverse=True):
        if len(cards) >= 5:
            break
        if key in seen:
            continue
        seen.add(key)
        cards.append({
            "id": key,
            "name": names[key],
            "image": images.get(key) or "",
            "role": "Artist",
            "song_count": count,
        })
    return cards


def _build_album_cards(songs: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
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


def _group_search_response(
    query: str,
    ranked: List[Dict[str, Any]],
    artist_entity: Optional[Dict[str, Any]],
) -> Dict[str, Any]:
    top = ranked[0] if ranked else None
    return {
        "query": query,
        "top_result": top,
        "songs": ranked if ranked else [],
        "artists": _build_artist_cards(ranked, artist_entity),
        "albums": _build_album_cards(ranked),
        "total": len(ranked),
        "message": None if ranked else (
            f'No close match for "{query}". Try a song title, artist, actor or lyric line.'
        ),
    }


async def search_tracks_grouped(
    query: str,
    limit: int = 50,
    taste: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Search and group results as Top result, Songs, Artists and Albums."""
    if not query or not query.strip():
        return _group_search_response(str(query or ""), [], None)
    target = max(1, min(int(limit or 50), 240))
    core = await _search_core(query, target, True, taste)
    return _group_search_response(query, core["ranked"][:target], core["artist"])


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


_LYRICS_CACHE: Dict[str, str] = {}


async def get_track_lyrics(track_id: str) -> str:
    """Fetch licensed lyrics for a JioSaavn track id. Returns an empty string
    when the provider has no lyrics (never fabricates content)."""
    if not track_id:
        return ""
    key = str(track_id)
    if key in _LYRICS_CACHE:
        return _LYRICS_CACHE[key]

    data = await _saavn_get({"__call": "lyrics.getLyrics", "lyrics_id": key})
    raw = ""
    if isinstance(data, dict):
        raw = data.get("lyrics") or data.get("lyrics_text") or ""
        if not raw and isinstance(data.get("songs"), list) and data["songs"]:
            first = data["songs"][0]
            if isinstance(first, dict):
                raw = first.get("lyrics") or first.get("snippet") or ""
    if not raw:
        if len(_LYRICS_CACHE) > 500:
            _LYRICS_CACHE.clear()
        _LYRICS_CACHE[key] = ""
        return ""

    text = str(raw)
    text = re.sub(r"<br\s*/?>", "\n", text, flags=re.IGNORECASE)
    text = re.sub(r"<[^>]+>", "", text)
    text = html.unescape(text)
    lines = [line.strip() for line in text.splitlines()]
    result = "\n".join(lines).strip()
    if len(_LYRICS_CACHE) > 500:
        _LYRICS_CACHE.clear()
    _LYRICS_CACHE[key] = result
    return result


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
