import { useEffect, useState } from "react";
import { Play, Search, X } from "lucide-react";
import { searchMusicGrouped } from "../api";
import { useApp } from "../hooks/useApp";
import { usePlayer } from "../hooks/usePlayer";
import { normalizeSong, songId } from "../utils/song";
import AlbumArt from "../components/AlbumArt";
import TrackRow from "../components/TrackRow";
import { EmptyState, ErrorState, SkeletonRows } from "../components/StateViews";

const PAGE_SIZE = 50;
const MAX_RESULTS = 100;

const EMPTY_GROUP = {
  top: null,
  songs: [],
  artists: [],
  albums: [],
  message: "",
  total: 0,
};

function normalizeGroup(data) {
  if (!data || typeof data !== "object") return EMPTY_GROUP;
  const top = data.top_result ? normalizeSong(data.top_result) : null;
  const songs = Array.isArray(data.songs)
    ? data.songs.map(normalizeSong).filter(Boolean)
    : [];
  const artists = Array.isArray(data.artists) ? data.artists : [];
  const albums = Array.isArray(data.albums)
    ? data.albums.map((album) => ({
        ...album,
        songs: Array.isArray(album.songs)
          ? album.songs.map(normalizeSong).filter(Boolean)
          : [],
      }))
    : [];
  return {
    top,
    songs,
    artists,
    albums,
    message: data.message || "",
    total: Number(data.total) || (top ? 1 : 0) + songs.length,
  };
}

export default function SearchScreen() {
  const { playTrack } = usePlayer();
  const {
    searchQuery,
    setSearchQuery,
    recentSearches,
    addRecentSearch,
    removeRecentSearch,
    navigate,
    goBack,
  } = useApp();

  const [grouped, setGrouped] = useState(EMPTY_GROUP);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const [resultLimit, setResultLimit] = useState(PAGE_SIZE);
  const [hasMore, setHasMore] = useState(false);
  const [showAllRecent, setShowAllRecent] = useState(false);

  useEffect(() => {
    const q = searchQuery.trim();
    if (!q) return undefined;

    let active = true;
    const isLoadMore = resultLimit > PAGE_SIZE;
    const timer = setTimeout(async () => {
      if (isLoadMore) setLoadingMore(true);
      else setLoading(true);
      try {
        const data = await searchMusicGrouped(q, resultLimit);
        if (!active) return;
        const next = normalizeGroup(data);
        setGrouped(next);
        setError("");
        setHasMore(next.total >= resultLimit && resultLimit < MAX_RESULTS);
        if (!isLoadMore) {
          addRecentSearch(q, next.top?.image || next.songs[0]?.image || null);
        }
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
  const visibleGroup = hasQuery ? grouped : EMPTY_GROUP;
  const visibleError = hasQuery ? error : "";
  const visibleLoading = hasQuery && loading;
  const visibleRecents = showAllRecent ? recentSearches : recentSearches.slice(0, 5);
  const hasResults = Boolean(
    visibleGroup.top || visibleGroup.songs.length || visibleGroup.artists.length || visibleGroup.albums.length
  );

  const playFromSearch = (song, list = null) =>
    playTrack(song, list, { source: "search", searchQuery: searchQuery.trim() });

  return (
    <div className="search-page">
      <div className="search-row">
        <div className="search-with-icon">
          <Search size={18} />
          <input
            type="search"
            className="input-pill"
            placeholder="Search songs, lyrics, artists, actors..."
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
            goBack("home");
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
        </>
      ) : (
        <>
          <div className="section-head tight">
            <h2 className="section-title search-results-title">
              Results for &ldquo;{searchQuery.trim()}&rdquo;
            </h2>
            {visibleGroup.total > 0 && (
              <span className="sub-title">
                {visibleGroup.total} {visibleGroup.total === 1 ? "match" : "matches"}
              </span>
            )}
          </div>
          {visibleLoading ? (
            <SkeletonRows count={5} />
          ) : visibleError ? (
            <ErrorState message={visibleError} />
          ) : hasResults ? (
            <>
              {visibleGroup.top && (
                <>
                  <div className="section-head tight">
                    <h2 className="section-title">Top result</h2>
                  </div>
                  <button
                    type="button"
                    className="top-result-card"
                    onClick={() => playFromSearch(visibleGroup.top, [visibleGroup.top])}
                  >
                    <AlbumArt
                      image={visibleGroup.top.image || visibleGroup.top.image_url}
                      size={72}
                      colorIndex={0}
                    />
                    <span className="top-result-info">
                      <span className="row-title top-result-title">{visibleGroup.top.title}</span>
                      <span className="sub-title">
                        {visibleGroup.top.artist}
                        {visibleGroup.top.album ? ` • ${visibleGroup.top.album}` : ""}
                        {visibleGroup.top.year ? ` • ${visibleGroup.top.year}` : ""}
                      </span>
                    </span>
                    <span className="top-result-play" aria-hidden="true">
                      <Play size={18} />
                    </span>
                  </button>
                </>
              )}

              {visibleGroup.songs.length > 0 && (
                <>
                  <div className="section-head tight">
                    <h2 className="section-title">Songs</h2>
                  </div>
                  <div className="track-list search-results-list">
                    {visibleGroup.songs.map((song, i) => (
                      <TrackRow
                        key={songId(song) || i}
                        song={song}
                        index={i}
                        list={visibleGroup.songs}
                        showMood
                        onPlay={(s) => playFromSearch(s, visibleGroup.songs)}
                      />
                    ))}
                  </div>
                </>
              )}

              {visibleGroup.artists.length > 0 && (
                <>
                  <div className="section-head tight">
                    <h2 className="section-title">Artists</h2>
                  </div>
                  <div className="search-card-row">
                    {visibleGroup.artists.map((artist) => (
                      <button
                        key={artist.id || artist.name}
                        type="button"
                        className="search-result-card"
                        onClick={() => navigate("artist", { artist: artist.name })}
                      >
                        <AlbumArt
                          image={artist.image}
                          size={56}
                          radius="50%"
                          colorIndex={0}
                        />
                        <span className="row-title">{artist.name}</span>
                        <span className="sub-title">
                          {artist.song_count} {artist.song_count === 1 ? "song" : "songs"}
                        </span>
                      </button>
                    ))}
                  </div>
                </>
              )}

              {visibleGroup.albums.length > 0 && (
                <>
                  <div className="section-head tight">
                    <h2 className="section-title">Albums</h2>
                  </div>
                  <div className="search-card-row">
                    {visibleGroup.albums.map((album) => (
                      <button
                        key={album.id || album.name}
                        type="button"
                        className="search-result-card"
                        onClick={() =>
                          album.songs?.length &&
                          playTrack(album.songs[0], album.songs, { source: "album" })
                        }
                      >
                        <AlbumArt
                          image={album.image}
                          size={56}
                          radius="10px"
                          colorIndex={0}
                        />
                        <span className="row-title">{album.name}</span>
                        <span className="sub-title">
                          {album.year ? `${album.year} • ` : ""}
                          {album.song_count} {album.song_count === 1 ? "song" : "songs"}
                        </span>
                      </button>
                    ))}
                  </div>
                </>
              )}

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
            <EmptyState
              title="No close match"
              message={visibleGroup.message || `No close match for "${searchQuery.trim()}".`}
            />
          )}
        </>
      )}
    </div>
  );
}
