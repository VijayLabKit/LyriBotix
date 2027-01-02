from collections import Counter
from datetime import datetime, timedelta, timezone

from app.services.language_service import (
    compute_language_mix_from,
    filter_and_mix_songs,
    filter_search_results,
    normalize_language,
)
from app.services.providers import dedupe_songs, relevance_score
from app.services.saavn_service import _score_song_match, _canonical_tokens, _base_title_key


def _song(title, album, language="Hindi", **extra):
    data = {
        "id": extra.pop("id", f"{title}-{album}"),
        "title": title,
        "artist": extra.pop("artist", "Sajid-Wajid"),
        "album": album,
        "language": language,
        "duration_seconds": extra.pop("duration_seconds", 240),
        "source": "saavn",
        "popularity": extra.pop("popularity", 0),
    }
    data.update(extra)
    return data


def test_compact_query_matches_lele_maza_le():
    q = "lele maza le"
    tokens = _canonical_tokens(q)
    match = _score_song_match(
        _song("Le Le Mazaa Le", "Wanted"),
        tokens,
        " ".join(tokens),
        [t for t in tokens if t not in {"la", "re"}],
        [],
        "",
    )
    assert match is not None
    assert match[0] == 3
    assert relevance_score(q, _song("Le Le Mazaa Le", "Wanted")) == 1.0
    assert relevance_score(q, _song("Maza Le Le Tani Tani", "Kaise Ho Jala Pyar", "Bhojpuri")) < 1.0


def test_dedupe_keeps_original_film_version():
    original = _song(
        "Le Le Mazaa Le", "Wanted", label="T-Series", is_official=True,
        is_variant=False, popularity=14345651, id="wanted",
    )
    compilation = _song(
        "Le Le Mazaa Le", "Salman's Swag Anthems", label="T-Series",
        is_official=True, is_variant=False, popularity=14345600, id="comp",
    )
    mashup = _song(
        "Le Le Mazaa Le (Mashup)", "Le Le Mazaa Le", is_variant=True,
        variant_kind="mashup", popularity=15, id="mash",
    )
    out = dedupe_songs([compilation, mashup, original])
    assert len(out) == 1
    assert out[0]["album"] == "Wanted"
    assert _base_title_key("Le Le Mazaa Le") == _base_title_key("Le Le Maza Le")


def test_filter_search_preferred_language_and_named_override():
    songs = [
        _song("Le Le Mazaa Le", "Wanted", "Hindi"),
        _song("Le Le Lele Mazza Le", "Jaanmar Kajra", "Bhojpuri"),
        _song("Le Le", "SOMOTRO", "French"),
    ]
    hindi = filter_search_results(songs, "lele maza le", ["Hindi"])
    assert [s["language"] for s in hindi] == ["Hindi"]
    named = filter_search_results(songs, "bhojpuri lele maza le", ["Hindi"])
    assert Counter(s["language"] for s in named) == Counter({"Hindi": 1, "Bhojpuri": 1})


def _event(language, days, event_type="song_played", now=None):
    return {
        "event_type": event_type,
        "language": language,
        "timestamp": now - timedelta(days=days),
    }


def _catalogue():
    rows = []
    for i in range(60):
        for code, language in (("hi", "Hindi"), ("en", "English"), ("pb", "Punjabi")):
            rows.append(_song(f"{language} Song {i}", f"{language} Album {i}", language, id=f"{code}{i}"))
    return rows


def test_language_mix_hindi_only_english_only_and_mixed():
    now = datetime.now(timezone.utc)
    hindi_ctx = compute_language_mix_from(
        {"preferred_languages": ["Hindi"]},
        [_event("Hindi", d, now=now) for d in range(20)],
        [],
        now,
    )
    hindi_row = filter_and_mix_songs(_catalogue(), hindi_ctx, 30)
    assert Counter(s["language"] for s in hindi_row) == Counter({"Hindi": 30})

    english_ctx = compute_language_mix_from(
        {"preferred_languages": ["English"]},
        [_event("English", d, now=now) for d in range(20)],
        [],
        now,
    )
    english_row = filter_and_mix_songs(_catalogue(), english_ctx, 30)
    assert Counter(s["language"] for s in english_row) == Counter({"English": 30})

    mixed_ctx = compute_language_mix_from(
        {"preferred_languages": ["Hindi", "English"]},
        [_event("Hindi", d % 7, now=now) for d in range(14)]
        + [_event("English", d, now=now) for d in range(6)],
        [],
        now,
    )
    mixed_row = filter_and_mix_songs(_catalogue(), mixed_ctx, 30)
    counts = Counter(s["language"] for s in mixed_row)
    assert counts["Hindi"] == 21
    assert counts["English"] == 9
    assert counts["Punjabi"] == 0


def test_stray_play_and_skips_do_not_change_mix():
    now = datetime.now(timezone.utc)
    base_events = [_event("Hindi", d, now=now) for d in range(10)]
    base_ctx = compute_language_mix_from(
        {"preferred_languages": ["Hindi", "Punjabi"]}, base_events, [], now
    )
    stray_ctx = compute_language_mix_from(
        {"preferred_languages": ["Hindi", "Punjabi"]},
        base_events + [_event("Punjabi", 0, now=now)],
        [],
        now,
    )
    assert base_ctx["mix"] == stray_ctx["mix"] == {"Hindi": 1.0}

    skipped_ctx = compute_language_mix_from(
        {"preferred_languages": ["Hindi", "English"]},
        base_events + [_event("English", d, "song_skipped", now=now) for d in range(8)],
        [],
        now,
    )
    assert skipped_ctx["mix"] == {"Hindi": 1.0}
    assert normalize_language("hindi") == "Hindi"
