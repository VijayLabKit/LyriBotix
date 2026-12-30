"""Tests for the learning taste engine, scoring, profile updates and analytics."""

from datetime import datetime, timedelta, timezone

import pytest

from ml.taste_engine import (
    build_taste_profile,
    normalize_genre_language,
    score_candidate,
    select_recommendations,
    split_artists,
)
from ml.user_profile_builder import (
    _compute_discovery_appetite,
    _compute_genre_diversity,
    _compute_loyalty_index,
    _compute_mood_volatility,
)


def _song(sid, artist="Artist A", genre="Pop", language="Hindi", mood="calm", score=None):
    data = {
        "id": sid,
        "title": f"Track {sid}",
        "artist": artist,
        "genre": genre,
        "language": language,
        "mood_tag": mood,
    }
    if score is not None:
        data["score"] = score
    return data


def _event(event_type, artist="Artist A", genre="Pop", language="Hindi", mood="calm", days_ago=0, **extra):
    return {
        "event_type": event_type,
        "effective_event": event_type,
        "artist": artist,
        "genre": genre,
        "language": language,
        "mood": mood,
        "timestamp": datetime.now(timezone.utc) - timedelta(days=days_ago),
        "extra": {},
        **extra,
    }


class TestNormalization:
    def test_split_multi_artist_strings(self):
        assert split_artists("Elektrofobia, Shyam Jeet") == ["Elektrofobia", "Shyam Jeet"]
        assert split_artists("Arijit Singh & Shreya Ghoshal") == ["Arijit Singh", "Shreya Ghoshal"]
        assert split_artists("Artist A feat. Artist B") == ["Artist A", "Artist B"]
        assert split_artists("") == []
        assert split_artists(None) == []

    def test_language_is_not_stored_as_genre(self):
        genre, language = normalize_genre_language("Punjabi Music", None)
        assert genre is None
        assert language == "Punjabi"

        genre, language = normalize_genre_language("Punjabi Music", "Punjabi")
        assert genre is None
        assert language == "Punjabi"

        genre, language = normalize_genre_language("Pop", "Punjabi")
        assert genre == "Pop"
        assert language == "Punjabi"


class TestTasteProfile:
    def test_weights_raise_for_likes_and_completions(self):
        events = [
            _event("song_played", artist="Artist A"),
            _event("song_completed", artist="Artist A"),
            _event("song_liked", artist="Artist A"),
            _event("song_played", artist="Artist B"),
        ]
        profile = build_taste_profile(events)
        assert profile["artists"]["Artist A"] > profile["artists"]["Artist B"]
        assert profile["top_artists"][0]["name"] == "Artist A"

    def test_skips_lower_weight(self):
        events = [
            _event("song_played", artist="Liked"),
            _event("song_liked", artist="Liked"),
            _event("early_skip", artist="Skipped", listen_time_seconds=5),
        ]
        profile = build_taste_profile(events)
        assert profile["artists"].get("Skipped", 0) == 0
        assert profile["artists"]["Liked"] > 0

    def test_older_events_decay(self):
        now = datetime.now(timezone.utc)
        fresh = _event("song_liked", artist="Fresh")
        old = _event("song_liked", artist="Old")
        old["timestamp"] = now - timedelta(days=60)
        profile = build_taste_profile([fresh, old], now=now)
        assert profile["artist_weights"]["Fresh"] > profile["artist_weights"]["Old"] * 2

    def test_profile_splits_artists_and_separates_language(self):
        events = [
            _event("song_liked", artist="Elektrofobia, Shyam Jeet", genre="Punjabi Music", language=None),
            _event("song_completed", artist="Elektrofobia", genre="Pop", language="Hindi"),
        ]
        profile = build_taste_profile(events)
        assert "Elektrofobia" in profile["artists"]
        assert "Shyam Jeet" in profile["artists"]
        assert "Punjabi Music" not in profile["genres"]
        assert "Punjabi" in profile["languages"]

    def test_cold_start_flag(self):
        assert build_taste_profile([])["is_cold_start"] is True
        assert build_taste_profile([_event("song_liked")])["is_cold_start"] is True
        events = [_event("song_liked") for _ in range(3)]
        assert build_taste_profile(events)["is_cold_start"] is False


class TestScoringAndSelection:
    def test_profile_match_scores_higher(self):
        events = [
            _event("song_liked", artist="Artist A", genre="Pop", language="Hindi", mood="happy"),
            _event("song_completed", artist="Artist A", genre="Pop", language="Hindi", mood="happy"),
            _event("song_liked", artist="Artist A", genre="Pop", language="Hindi", mood="happy"),
        ]
        profile = build_taste_profile(events)
        matched = _song("1", artist="Artist A", genre="Pop", language="Hindi", mood="happy")
        other = _song("2", artist="Artist Z", genre="Rock", language="English", mood="sad")
        assert score_candidate(matched, profile) > score_candidate(other, profile)

    def test_cold_start_uses_seed_song(self):
        profile = build_taste_profile([])
        seed = _song("seed", artist="Seed Artist", genre="Sufi", language="Urdu", mood="calm")
        similar = _song("similar", artist="Seed Artist", genre="Rock")
        different = _song("different", artist="Other", genre="Rock", language="English", mood="happy")
        assert score_candidate(similar, profile, seed) > score_candidate(different, profile, seed)

    def test_excludes_recent_and_avoids_back_to_back_artist(self):
        profile = build_taste_profile([])
        seed = _song("seed", artist="Seed Artist")
        candidates = [
            _song("seed", artist="Seed Artist"),
            _song("recent", artist="Recent Artist"),
            _song("seed-same", artist="Seed Artist"),
            _song("other-1", artist="Other One", genre="Rock"),
            _song("other-2", artist="Other Two", genre="Jazz"),
        ]
        result = select_recommendations(
            candidates, profile, limit=4, seed_song=seed,
            recent_ids={"recent"}, last_artist="Seed Artist",
        )
        ids = [s["id"] for s in result]
        assert "seed" not in ids
        assert "recent" not in ids
        # The first recommendation must not repeat the seed/current artist.
        assert result[0]["artist"] != "Seed Artist"
        artists = [s["artist"] for s in result]
        for a, b in zip(artists, artists[1:]):
            assert a.lower() != b.lower()

    def test_reserves_discovery_share(self):
        profile = build_taste_profile([
            _event("song_liked", artist="Fav", genre="Pop", language="Hindi"),
            _event("song_liked", artist="Fav", genre="Pop", language="Hindi"),
            _event("song_liked", artist="Fav", genre="Pop", language="Hindi"),
        ])
        candidates = [_song(f"fav{i}", artist="Fav", genre="Pop", language="Hindi") for i in range(8)]
        candidates += [_song(f"new{i}", artist=f"New {i}", genre="Rock", language="English") for i in range(8)]
        result = select_recommendations(candidates, profile, limit=10)
        assert len(result) == 10
        discovery = [s for s in result if s["artist"].startswith("New ")]
        assert len(discovery) >= 1
        assert len(discovery) <= 4


class TestAnalyticsFixes:
    def test_mood_explorer_uses_interaction_moods(self):
        interactions = [
            {"event_type": "song_played", "mood": "happy"},
            {"event_type": "song_played", "mood": "sad"},
            {"event_type": "song_played", "mood": "calm"},
        ]
        score = _compute_mood_volatility([], interactions)
        assert score > 0

    def test_genre_diversity_multiple_genres(self):
        interactions = [
            {"event_type": "song_played", "genre": "Pop"},
            {"event_type": "song_played", "genre": "Rock"},
            {"event_type": "song_played", "genre": "Jazz"},
        ]
        assert _compute_genre_diversity(interactions) > 0

    def test_genre_diversity_ignores_language_only(self):
        interactions = [
            {"event_type": "song_played", "genre": "Punjabi Music", "language": None},
            {"event_type": "song_played", "genre": "Hindi Music", "language": None},
        ]
        assert _compute_genre_diversity(interactions) == 0

    def test_loyalty_and_discovery_split_artists(self):
        interactions = [
            {"event_type": "song_played", "artist": "A, B"},
            {"event_type": "song_played", "artist": "C"},
        ]
        assert _compute_discovery_appetite(interactions) == 100.0
        assert _compute_loyalty_index(interactions) == pytest.approx(33.3, abs=0.2)
