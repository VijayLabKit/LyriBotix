import { useMemo, useState } from "react";
import { ArrowLeft, Heart, Plus, Search, Shuffle } from "lucide-react";
import { useApp } from "../hooks/useApp";
import { usePlayer } from "../hooks/usePlayer";
import { normalizeSong } from "../utils/song";
import TrackRow from "../components/TrackRow";
import { EmptyState } from "../components/StateViews";
import RelatedTracks from "../components/RelatedTracks";

export default function LikedSongsScreen() {
  const { likedSongs, navigate , goBack } = useApp();
  const { playTrack } = usePlayer();
  const [query, setQuery] = useState("");

  const songs = useMemo(() => likedSongs.map(normalizeSong).filter((s) => s.id), [likedSongs]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return songs;
    return songs.filter(
      (s) =>
        (s.title || "").toLowerCase().includes(q) ||
        (s.artist || "").toLowerCase().includes(q)
    );
  }, [songs, query]);

  const shufflePlay = () => {
    if (!filtered.length) return;
    const shuffled = [...filtered].sort(() => Math.random() - 0.5);
    playTrack(shuffled[0], shuffled);
  };

  return (
    <div>
      <div className="screen-top">
        <button
          className="btn-icon"
          aria-label="Back to Library"
          onClick={() => goBack("library")}
        >
          <ArrowLeft size={20} />
        </button>
        <h1 className="screen-heading">Liked Songs</h1>
      </div>

      <div className="liked-hero">
        <div className="liked-hero-icon">
          <Heart size={32} color="var(--accent)" fill="var(--accent)" />
        </div>
        <div>
          <div className="sub-title on-accent-sub">Playlist</div>
          <div className="section-title">{songs.length} {songs.length === 1 ? "song" : "songs"}</div>
        </div>
      </div>

      <div className="liked-search">
        <div className="search-with-icon">
          <Search size={18} />
          <input
            className="input-pill"
            type="search"
            placeholder="Search in Liked Songs"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Search liked songs"
          />
        </div>
      </div>

      <div className="action-row">
        <button className="btn btn-accent" onClick={shufflePlay} disabled={!filtered.length}>
          <Shuffle size={16} /> Shuffle Play
        </button>
        <button className="btn btn-secondary" onClick={() => navigate("search")}>
          <Plus size={16} /> Add Songs
        </button>
      </div>

      <div className="section-head">
        <h2 className="section-title">Songs</h2>
      </div>

      {filtered.length ? (
        <div className="track-list">
          {filtered.map((song, i) => (
            <TrackRow
              key={song.id || i}
              song={song}
              index={i}
              list={filtered}
              onPlay={(s) => playTrack(s, filtered)}
            />
          ))}
        </div>
      ) : (
        <EmptyState
          title={songs.length ? "No matching songs" : "No liked songs yet"}
          message={songs.length ? "Try another search term." : "Tap the heart on any track to save it here."}
        />
      )}

      <RelatedTracks />
    </div>
  );
}
