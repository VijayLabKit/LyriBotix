import { useEffect, useState } from "react";
import { Search, X } from "lucide-react";
import { searchMusic } from "../api";
import { useApp } from "../hooks/useApp";
import { usePlayer } from "../hooks/usePlayer";
import { MOOD_COLORS } from "../theme";
import { extractList } from "../utils/song";
import AlbumArt from "../components/AlbumArt";
import CategoryTile from "../components/CategoryTile";
import TrackRow from "../components/TrackRow";
import { EmptyState, ErrorState, SkeletonRows } from "../components/StateViews";

const MOODS = Object.keys(MOOD_COLORS);

export default function SearchScreen() {
  const { playTrack } = usePlayer();
  const {
    searchQuery,
    setSearchQuery,
    recentSearches,
    addRecentSearch,
    removeRecentSearch,
    navigate,
  } = useApp();

  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [showAllRecent, setShowAllRecent] = useState(false);

  useEffect(() => {
    const q = searchQuery.trim();
    if (!q) return;

    let active = true;
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const list = extractList(await searchMusic(q, 16));
        if (!active) return;
        setResults(list);
        setError("");
        addRecentSearch(q, list[0]?.image || null);
      } catch (err) {
        if (active) setError(err.message || "Search failed.");
      } finally {
        if (active) setLoading(false);
      }
    }, 300);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [searchQuery, addRecentSearch]);

  const hasQuery = Boolean(searchQuery.trim());
  const visibleResults = hasQuery ? results : [];
  const visibleError = hasQuery ? error : "";
  const visibleLoading = hasQuery && loading;
  const visibleRecents = showAllRecent ? recentSearches : recentSearches.slice(0, 5);

  return (
    <div className="search-page">
      <div className="search-row">
        <div className="search-with-icon">
          <Search size={18} />
          <input
            type="search"
            className="input-pill"
            placeholder="Search tracks, artists, moods..."
            value={searchQuery}
            autoFocus
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && addRecentSearch(searchQuery)}
            aria-label="Search music"
          />
        </div>
        <button
          className="link-action search-cancel"
          onClick={() => {
            setSearchQuery("");
            navigate("home");
          }}
        >
          Cancel
        </button>
      </div>

      {!searchQuery.trim() ? (
        <>
          <div className="section-head tight">
            <h2 className="section-title">Recent Searches</h2>
            {recentSearches.length > 5 && (
              <button className="link-action" onClick={() => setShowAllRecent((v) => !v)}>
                {showAllRecent ? "Show less" : "See all"}
              </button>
            )}
          </div>
          {recentSearches.length ? (
            <div className="recent-search-list">
              {visibleRecents.map((item) => {
                const q = typeof item === "string" ? item : item.query;
                const image = typeof item === "string" ? null : item.image;
                return (
                  <div key={q} className="recent-search-row">
                    <button
                      className="recent-search-btn"
                      onClick={() => setSearchQuery(q)}
                    >
                      <AlbumArt image={image} size={40} radius="8px" />
                      <span className="row-title recent-label">{q}</span>
                    </button>
                    <button
                      className="btn-icon"
                      aria-label={`Remove ${q}`}
                      onClick={() => removeRecentSearch(q)}
                    >
                      <X size={16} />
                    </button>
                  </div>
                );
              })}
            </div>
          ) : (
            <EmptyState message="Your recent searches will appear here." />
          )}

          <div className="section-head">
            <h2 className="section-title">Browse by Mood</h2>
          </div>
          <div className="category-grid">
            {MOODS.map((mood, i) => (
              <CategoryTile
                key={mood}
                mood={mood}
                index={i}
                onClick={(m) => navigate("mood-mix", { mood: m })}
              />
            ))}
          </div>
        </>
      ) : (
        <>
          <div className="section-head tight">
            <h2 className="section-title search-results-title">
              Results for &ldquo;{searchQuery.trim()}&rdquo;
            </h2>
            {visibleResults.length > 0 && (
              <span className="sub-title">
                {visibleResults.length} {visibleResults.length === 1 ? "track" : "tracks"}
              </span>
            )}
          </div>
          {visibleLoading ? (
            <SkeletonRows count={5} />
          ) : visibleError ? (
            <ErrorState message={visibleError} />
          ) : visibleResults.length ? (
            <div className="track-list search-results-list">
              {visibleResults.map((song, i) => (
                <TrackRow
                  key={song.id || i}
                  song={song}
                  index={i}
                  list={visibleResults}
                  showMood
                  onPlay={(s) => playTrack(s, visibleResults, { source: "search", searchQuery })}
                />
              ))}
            </div>
          ) : (
            <EmptyState title="No results" message={`Nothing found for "${searchQuery}".`} />
          )}
        </>
      )}
    </div>
  );
}
