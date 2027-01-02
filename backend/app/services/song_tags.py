"""Shared mood, tempo and language tagging for every song.

Every provider result and stored interaction gets a mood from the fixed set,
a tempo estimate (BPM) and a language. Moods drive mood mixes, charts and the
mood-locked queue.
"""

import re
from typing import Any, Dict, Iterable, List, Optional

MOODS = (
    "party", "happy", "sad", "romantic", "calm", "energetic",
    "devotional", "focused", "relaxed", "motivated", "angry", "stressed",
)
VALID_MOODS = set(MOODS)

# A close mood can appear in about 2 of 10 queue songs. Opposite moods such
# as party and sad are never in the same close group.
CLOSE_MOODS: Dict[str, List[str]] = {
    "party": ["energetic", "happy"],
    "happy": ["party", "energetic", "romantic"],
    "sad": ["romantic", "calm"],
    "romantic": ["calm", "sad", "happy"],
    "calm": ["relaxed", "romantic", "focused", "devotional"],
    "energetic": ["party", "motivated", "happy"],
    "devotional": ["calm", "focused"],
    "focused": ["calm", "relaxed"],
    "relaxed": ["calm", "romantic"],
    "motivated": ["energetic", "happy", "focused"],
    "angry": ["energetic", "stressed"],
    "stressed": ["calm", "sad", "relaxed"],
}

# Explicit opposites used as a hard safety filter for queue candidates.
OPPOSITE_MOODS: Dict[str, List[str]] = {
    "party": ["sad", "devotional"],
    "sad": ["party", "energetic"],
    "devotional": ["party"],
    "energetic": ["sad"],
}

MOOD_ALIASES: Dict[str, str] = {
    "dance": "party", "club": "party", "bhangra": "party", "celebration": "party",
    "upbeat": "happy", "joy": "happy", "cheerful": "happy", "fun": "happy",
    "emotional": "sad", "heartbreak": "sad", "heartbroken": "sad", "breakup": "sad",
    "love": "romantic", "romance": "romantic", "romantic": "romantic",
    "peace": "calm", "peaceful": "calm", "chill": "relaxed", "soothing": "calm",
    "energetic": "energetic", "energy": "energetic", "workout": "energetic",
    "devotional": "devotional", "bhakti": "devotional", "spiritual": "devotional",
    "focus": "focused", "study": "focused", "lofi": "focused",
    "relax": "relaxed", "relaxed": "relaxed", "sleep": "relaxed",
    "motivation": "motivated", "motivational": "motivated", "inspirational": "motivated",
    "rage": "angry", "angry": "angry", "stress": "stressed", "anxious": "stressed",
    "popular": "happy", "trending": "happy",
}

MOOD_KEYWORDS: Dict[str, Iterable[str]] = {
    "party": (
        "party", "club", "dance", "dancing", "bhangra", "dj", "celebration",
        "masti", "nach", "dhol", "drink", "liquor", "hookah", "desi party",
        "punjabi party", "dance hits", "party hits",
    ),
    "sad": (
        "sad", "dard", "heartbreak", "breakup", "broken", "alone", "cry", "crying",
        "tears", "bewafa", "judai", "tanha", "emotional", "sad songs", "sad melody",
        "b praak", "grief", "farewell",
    ),
    "romantic": (
        "romantic", "romance", "love", "pyaar", "pyar", "ishq", "mohabbat", "prem",
        "dil", "jaan", "heart", "love song", "lovers", "kabir singh",
    ),
    "calm": (
        "calm", "peaceful", "peace", "soothing", "acoustic", "sufi", "ambient",
        "soft", "flute", "meditation", "quiet", "serene", "unplugged", "coke studio calm",
    ),
    "energetic": (
        "energetic", "energy", "workout", "gym", "rock", "punk", "metal", "rap",
        "hip hop", "hip-hop", "beat", "bass", "power", "running", "exercise",
        "sidhu moosewala", "karan aujla", "dance workout",
    ),
    "devotional": (
        "devotional", "bhajan", "bhakti", "aarti", "bhagwan", "god", "prayer",
        "temple", "mandir", "mantra", "kirtan", "ram", "krishna", "shiva", "gurbani",
        "qawwali", "spiritual", "chalisa", "hanuman",
    ),
    "happy": (
        "happy", "joy", "cheerful", "fun", "sunshine", "smile", "khushi", "feel good",
        "feel-good", "celebration", "good mood",
    ),
    "focused": (
        "focus", "study", "lofi", "lo-fi", "instrumental", "concentration", "coding",
        "reading", "study beats", "exam",
    ),
    "relaxed": (
        "relax", "relaxed", "chill", "lounge", "sleep", "bedtime", "lullaby",
        "slow", "easy listening",
    ),
    "motivated": (
        "motivated", "motivation", "inspirational", "anthem", "rise", "win",
        "champion", "josh", "target", "success", "hustle", "never give up",
    ),
    "angry": (
        "angry", "rage", "revenge", "hate", "fight", "intense", "aggressive",
        "underground", "hardcore", "high energy",
    ),
    "stressed": (
        "stressed", "stress", "anxiety", "anxious", "tension", "overwhelmed",
        "healing", "breathe",
    ),
}

MOOD_TEMPO: Dict[str, int] = {
    "party": 128,
    "energetic": 130,
    "angry": 126,
    "happy": 120,
    "motivated": 122,
    "romantic": 92,
    "sad": 72,
    "calm": 78,
    "devotional": 76,
    "focused": 84,
    "relaxed": 74,
    "stressed": 88,
}

LANGUAGE_KEYWORDS: Dict[str, Iterable[str]] = {
    "Hindi": ("hindi", "bollywood", "filmi", "hindi songs"),
    "Punjabi": ("punjabi", "bhangra", "gurdas", "sidhu", "karan aujla"),
    "Telugu": ("telugu", "tollywood"),
    "Tamil": ("tamil", "kollywood"),
    "Kannada": ("kannada", "sandalwood"),
    "Malayalam": ("malayalam", "mollywood"),
    "Bengali": ("bengali", "bangla", "rabindra"),
    "Marathi": ("marathi", "marathi songs"),
    "Gujarati": ("gujarati", "garba"),
    "English": ("english", "hollywood", "billboard", "grammy"),
}


def normalize_mood(value: Any) -> Optional[str]:
    text = str(value or "").strip().lower()
    if not text:
        return None
    if text in VALID_MOODS:
        return text
    if text in MOOD_ALIASES:
        return MOOD_ALIASES[text]
    for token in re.split(r"[^a-z]+", text):
        if token in VALID_MOODS:
            return token
        if token in MOOD_ALIASES:
            return MOOD_ALIASES[token]
    return None


def close_moods(mood: str) -> List[str]:
    return list(CLOSE_MOODS.get(normalize_mood(mood) or "calm", []))


def is_opposite_mood(mood: str, other: str) -> bool:
    a = normalize_mood(mood)
    b = normalize_mood(other)
    if not a or not b:
        return False
    return b in OPPOSITE_MOODS.get(a, []) or a in OPPOSITE_MOODS.get(b, [])


def _text_of(song: Dict[str, Any], hint: str = "") -> str:
    parts = [
        song.get("title"), song.get("name"), song.get("album"), song.get("film"),
        song.get("genre"), song.get("artist"), song.get("artist_name"),
        " ".join(str(t) for t in (song.get("tags") or [])),
        song.get("search_query"), hint,
    ]
    return " ".join(str(p) for p in parts if p).lower()


def infer_mood(text: str, hint: str = "") -> str:
    body = str(text or "").lower()
    hint_text = str(hint or "").lower()
    scores: Dict[str, float] = {mood: 0.0 for mood in MOODS}
    for mood, words in MOOD_KEYWORDS.items():
        for word in words:
            if word in body:
                scores[mood] += 1.0
            if hint_text and word in hint_text:
                scores[mood] += 2.0
    best = max(scores.items(), key=lambda item: (item[1], -MOODS.index(item[0])))
    if best[1] <= 0:
        # Neutral fallback so every song still has a usable mood.
        return "calm"
    return best[0]


def infer_tempo(mood: str, genre: Any = None, existing: Any = None) -> int:
    try:
        value = int(float(existing))
        if 40 <= value <= 220:
            return value
    except (TypeError, ValueError):
        pass
    text = str(genre or "").lower()
    if any(w in text for w in ("classical", "ghazal", "sufi", "ambient", "lullaby")):
        return 76
    if any(w in text for w in ("metal", "punk", "hardcore", "rock")):
        return 132
    if any(w in text for w in ("hip hop", "hip-hop", "rap", "dance", "edm", "electronic")):
        return 124
    return MOOD_TEMPO.get(normalize_mood(mood) or "calm", 100)


def infer_language(song: Dict[str, Any], hint: str = "", default: str = "English") -> str:
    existing = str(song.get("language") or "").strip()
    if existing and existing.lower() not in {"none", "unknown", "undefined"}:
        return existing.title() if existing.islower() else existing
    title = str(song.get("title") or song.get("name") or "")
    if re.search(r"[\u0900-\u097F]", title):
        return "Hindi"
    if re.search(r"[\u0C00-\u0C7F]", title):
        return "Telugu"
    if re.search(r"[\u0B80-\u0BFF]", title):
        return "Tamil"
    if re.search(r"[\u0980-\u09FF]", title):
        return "Bengali"
    if re.search(r"[\u0A00-\u0A7F]", title):
        return "Punjabi"
    text = _text_of(song, hint)
    for language, words in LANGUAGE_KEYWORDS.items():
        if any(word in text for word in words):
            return language
    return default


def ensure_song_tags(
    song: Dict[str, Any],
    hint: str = "",
    default_language: str = "English",
) -> Dict[str, Any]:
    """Fill missing mood, tempo and language on a song dict in place."""
    if not isinstance(song, dict):
        return song
    text = _text_of(song, hint)
    mood = normalize_mood(song.get("mood_tag") or song.get("mood"))
    if not mood:
        mood = infer_mood(text, hint)
    tempo = infer_tempo(mood, song.get("genre"), song.get("tempo") or song.get("bpm"))
    language = infer_language(song, hint, default=default_language)
    song["mood_tag"] = mood
    song["tempo"] = tempo
    song["language"] = language
    tags: List[str] = []
    for tag in list(song.get("tags") or []) + [mood, language]:
        value = str(tag or "").strip()
        if value and value.lower() not in {t.lower() for t in tags}:
            tags.append(value)
    song["tags"] = tags
    return song
