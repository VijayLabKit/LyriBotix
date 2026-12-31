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
const PAGE_SIZE = 50;
const MAX_RESULTS = 100;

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
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const [resultLimit, setResultLimit] = useState(PAGE_SIZE);
  const [hasMore, setHasMore] = useState(false);
  const [showAllRecent, setShowAllRecent] = useState(false);

  useEffect(() => {
    const q = searchQuery.trim();
    if (!q) return;

    let active = true;
    const isLoadMore = resultLimit > PAGE_SIZE;
    const timer = setTimeout(async () => {
      if (isLoadMore) setLoadingMore(true);
      else setLoading(true);
      try {
        const list = extractList(await searchMusic(q, resultLimit));
        if (!active) return;
        setResults(list);
        setError("");
        setHasMore(list.length >= resultLimit && resultLimit < MAX_RESULTS);
        if (!isLoadMore) addRecentSearch(q, list[0]?.image || null);
      } catch (err) {
        if (active) setError(err.message || "Search failed.");
      } finally {
        if (active) {
          if (isLoadMore) setLoadingMore(false);
          else setLoading(false);
        }
      }
    }, isLoadMore ? 0 : 300);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [searchQuery, resultLimit, addRecentSearch]);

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
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setResultLimit(PAGE_SIZE);
            }}
            onKeyDown={(e) => e.key === "Enter" && addRecentSearch(searchQuery)}
            aria-label="Search music"
          />
        </div>
        <button
          className="link-action search-cancel"
          onClick={() => {
            setSearchQuery("");
            setResultLimit(PAGE_SIZE);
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
                      onClick={() => {
                        setResultLimit(PAGE_SIZE);
                        setSearchQuery(q);
                      }}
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
            <>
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
              {hasMore && (
                <div className="search-load-more">
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={loadingMore}
                    onClick={() => setResultLimit((value) => Math.min(MAX_RESULTS, value + PAGE_SIZE))}
                  >
                    {loadingMore ? "Loading..." : "Load more songs"}
                  </button>
                </div>
              )}
            </>
          ) : (
            <EmptyState title="No results" message={`Nothing found for "${searchQuery}".`} />
          )}
        </>
      )}
    </div>
  );
}
