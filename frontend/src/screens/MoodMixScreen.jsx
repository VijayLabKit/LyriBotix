import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { getMusicRecommendations } from "../api";
import { useApp } from "../hooks/useApp";
import { MOOD_COLORS } from "../theme";
import { extractList } from "../utils/song";
import TrackRow from "../components/TrackRow";
import { EmptyState, ErrorState, SkeletonRows } from "../components/StateViews";

const MOODS = Object.keys(MOOD_COLORS);

export default function MoodMixScreen() {
  const { selectedMood, navigate } = useApp();
  const [mood, setMood] = useState(selectedMood || "calm");
  const [songs, setSongs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const list = extractList(await getMusicRecommendations(mood, 20));
        if (!active) return;
        setSongs(list);
        setError("");
      } catch (err) {
        if (active) setError(err.message || "Could not load this mood mix.");
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [mood, reloadKey]);

  const selectMood = (next) => {
    if (next === mood) return;
    setLoading(true);
    setSongs([]);
    setMood(next);
    navigate("mood-mix", { mood: next });
  };

  const info = MOOD_COLORS[mood] || MOOD_COLORS.calm;

  return (
    <div>
      <div className="section-head tight">
        <h1 className="section-title">Mood Mix</h1>
      </div>

      <div className="mood-hero mood-mix-hero">
        <div className="mood-mix-hero-main">
          <div className="sub-title">AI Mood Mix</div>
          <div className="section-title">{info.label}</div>
        </div>
        <label className="mood-mix-picker">
          <span className="sub-title">Change mood</span>
          <select
            className="input-field mood-mix-select"
            value={mood}
            aria-label="Change mood"
            onChange={(e) => selectMood(e.target.value)}
          >
            {MOODS.map((m) => (
              <option key={m} value={m}>{MOOD_COLORS[m]?.label || m}</option>
            ))}
          </select>
        </label>
      </div>

      <div className="section-head">
        <h2 className="section-title">Recommended for you</h2>
        <button
          className="link-action"
          onClick={() => {
            setLoading(true);
            setReloadKey((k) => k + 1);
          }}
          aria-label="Refresh recommendations"
        >
          <RefreshCw size={14} className="link-action-icon" />
          Refresh
        </button>
      </div>

      {loading ? (
        <SkeletonRows count={6} />
      ) : error ? (
        <ErrorState
          message={error}
          onRetry={() => {
            setLoading(true);
            setReloadKey((k) => k + 1);
          }}
        />
      ) : songs.length ? (
        <div className="track-list">
          {songs.map((song, i) => (
            <TrackRow key={song.id || i} song={song} index={i} list={songs} showMood />
          ))}
        </div>
      ) : (
        <EmptyState
          title={`No ${info.label.toLowerCase()} tracks yet`}
          message="Try another mood or check back later."
        />
      )}
    </div>
  );
}
