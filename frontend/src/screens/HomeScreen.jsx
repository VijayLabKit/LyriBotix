import { useCallback, useEffect, useState } from "react";
import {
  Brain,
  Heart,
  ListMusic,
  Moon,
  Pencil,
  Play,
  PlayCircle,
  Trash2,
  Waves,
  Zap,
} from "lucide-react";
import {
  getAmbientTracks,
  getBecauseYouListened,
  getForYou,
  getMoodMixes,
  getPopularTracks,
  getTop50Tracks,
  getTrendingTracks,
} from "../api";
import { useApp } from "../hooks/useApp";
import { usePlayer } from "../hooks/usePlayer";
import { CATEGORY_COLORS, MOOD_COLORS } from "../theme";
import { extractList, formatSec, playlistCount, playlistCover } from "../utils/song";
import AlbumArt from "../components/AlbumArt";
import CategoryTile from "../components/CategoryTile";
import CompactTrackCard from "../components/CompactTrackCard";
import TrackRow from "../components/TrackRow";
import TrackMenu from "../components/TrackMenu";
import EditPlaylistDialog from "../components/EditPlaylistDialog";
import { EmptyState, ErrorState, SkeletonRows, SkeletonTiles } from "../components/StateViews";

const TABS = ["Trending", "Recommended", "Mood Mixes", "Top 50", "Ambient"];
const MOODS = Object.keys(MOOD_COLORS);
const MIX_ICONS = {
  calm: Waves,
  focused: Brain,
  energetic: Zap,
  relaxed: Moon,
};
const TAB_SLUGS = {
  Trending: "trending",
  Recommended: "recommended",
  "Mood Mixes": "mood-mixes",
  "Top 50": "top-50",
  Ambient: "ambient",
};
const SLUG_TO_TAB = Object.fromEntries(
  Object.entries(TAB_SLUGS).map(([label, slug]) => [slug, label])
);

function tabFromUrl() {
  try {
    const slug = new URLSearchParams(window.location.search).get("tab");
    return SLUG_TO_TAB[slug] || "Trending";
  } catch {
    return "Trending";
  }
}

async function loadTab(tab) {
  if (tab === "Recommended") {
    return { list: extractList(await getForYou(12)), mixes: [] };
  }
  if (tab === "Mood Mixes") {
    const res = await getMoodMixes();
    return { list: [], mixes: Array.isArray(res?.mixes) ? res.mixes : [] };
  }
  if (tab === "Top 50") {
    return { list: extractList(await getTop50Tracks()), mixes: [] };
  }
  if (tab === "Ambient") {
    return { list: extractList(await getAmbientTracks(12)), mixes: [] };
  }
  return { list: extractList(await getTrendingTracks(12)), mixes: [] };
}

export default function HomeScreen() {
  const {
    activeTab,
    setActiveTab,
    recentlyPlayed,
    playlists,
    navigate,
    deletePlaylist,
    confirm,
    toast,
    isLiked,
    toggleLike,
  } = useApp();
  const { playTrack } = usePlayer();

  const [newReleases, setNewReleases] = useState([]);
  const [newLoading, setNewLoading] = useState(true);
  const [feed, setFeed] = useState([]);
  const [mixes, setMixes] = useState([]);
  const [feedLoading, setFeedLoading] = useState(true);
  const [feedError, setFeedError] = useState("");
  const [feedReload, setFeedReload] = useState(0);
  const [editingPlaylist, setEditingPlaylist] = useState(null);

  // Recommendation rows that update when new listening events arrive.
  const [forYou, setForYou] = useState([]);
  const [forYouLoading, setForYouLoading] = useState(true);
  const [because, setBecause] = useState({ title: "", songs: [] });
  const [becauseLoading, setBecauseLoading] = useState(true);

  // Keep the selected tab in the URL so refresh and Back work.
  useEffect(() => {
    const initial = tabFromUrl();
    if (initial !== activeTab) setActiveTab(initial);
    const onPop = () => {
      const next = tabFromUrl();
      setActiveTab(next);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const list = extractList(await getPopularTracks(12));
        if (active) setNewReleases(list);
      } catch {
        // empty state shown
      } finally {
        if (active) setNewLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const loadForYouRows = useCallback(async () => {
    setForYouLoading(true);
    setBecauseLoading(true);
    const [forYouRes, becauseRes] = await Promise.allSettled([
      getForYou(10),
      getBecauseYouListened(8),
    ]);
    if (forYouRes.status === "fulfilled") {
      setForYou(extractList(forYouRes.value));
    }
    if (becauseRes.status === "fulfilled") {
      setBecause({
        title: becauseRes.value?.title || "Because you listened to",
        songs: extractList(becauseRes.value),
      });
    }
    setForYouLoading(false);
    setBecauseLoading(false);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadForYouRows();
    const onTasteUpdated = () => {
      loadForYouRows();
    };
    window.addEventListener("lyribotix:taste-updated", onTasteUpdated);
    return () => window.removeEventListener("lyribotix:taste-updated", onTasteUpdated);
  }, [loadForYouRows]);

  useEffect(() => {
    let active = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setFeedLoading(true);
    setFeedError("");
    setFeed([]);
    setMixes([]);
    (async () => {
      try {
        const data = await loadTab(activeTab);
        if (!active) return;
        setFeed(data.list);
        setMixes(data.mixes);
        setFeedError("");
      } catch (err) {
        if (!active) return;
        setFeed([]);
        setMixes([]);
        setFeedError(err?.message || "Could not load this feed.");
      } finally {
        if (active) setFeedLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [activeTab, feedReload]);

  const selectTab = (tab) => {
    if (tab === activeTab) return;
    setActiveTab(tab);
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("tab", TAB_SLUGS[tab]);
      window.history.pushState({ tab }, "", url);
    } catch {
      // URL sync is non-critical.
    }
  };

  const handleDeletePlaylist = async (pl) => {
    const ok = await confirm({
      title: "Delete playlist?",
      message: `Remove "${pl.name}" from your library?`,
      confirmLabel: "Delete",
      danger: true,
    });
    if (!ok) return;
    try {
      await deletePlaylist(pl.id || pl._id);
    } catch (err) {
      toast(err.message || "Could not delete playlist", "error");
    }
  };

  const featured = newReleases[0] || forYou[0] || null;
  const hasFeedContent = feed.length > 0 || mixes.length > 0;

  return (
    <div className="home-page">
      {newLoading ? (
        <div className="home-hero hero-loading" aria-hidden="true">
          <div className="skeleton hero-cover-skeleton" />
          <div className="hero-copy">
            <div className="skeleton skeleton-line" />
            <div className="skeleton skeleton-title" />
            <div className="skeleton skeleton-line short" />
          </div>
        </div>
      ) : featured ? (
        <section className="home-hero" aria-label="Featured release">
          <div className="hero-main">
            <AlbumArt
              image={featured.image || featured.image_url}
              alt={featured.title || "Featured release"}
              size={112}
              radius="12px"
              colorIndex={0}
              className="hero-cover"
            />
            <div className="hero-copy">
              <span className="hero-label">Featured Release</span>
              <h1 className="hero-title">{featured.title || "Untitled Track"}</h1>
              <p className="hero-meta">
                {featured.artist || "Unknown Artist"}
                {featured.genre ? ` · ${featured.genre}` : ""}
                {Number(featured.duration || featured.duration_seconds) > 0
                  ? ` · ${formatSec(featured.duration || featured.duration_seconds)}`
                  : ""}
              </p>
            </div>
          </div>
          <div className="hero-actions">
            <button
              type="button"
              className="btn btn-accent"
              onClick={() => playTrack(featured, newReleases.length ? newReleases : [featured])}
            >
              <Play size={16} fill="currentColor" />
              Play Now
            </button>
            <button
              type="button"
              className="btn-icon hero-like"
              aria-label={isLiked(featured) ? "Remove from Liked Songs" : "Save to library"}
              onClick={() => toggleLike(featured)}
            >
              <Heart
                size={18}
                color={isLiked(featured) ? "var(--accent-bright)" : "var(--text-secondary)"}
                fill={isLiked(featured) ? "var(--accent-bright)" : "none"}
              />
            </button>
          </div>
        </section>
      ) : null}

      <section className="home-section">
        <div className="section-head home-section-head">
          <h2 className="section-title">New Releases</h2>
          <button type="button" className="link-action" onClick={() => navigate("search")}>
            See all
          </button>
        </div>
        {newLoading ? (
          <SkeletonTiles count={4} />
        ) : newReleases.length ? (
          <div className="release-grid">
            {newReleases.slice(0, 8).map((song, i) => (
              <article
                key={song.id || i}
                className="release-card"
                role="button"
                tabIndex={0}
                onClick={() => playTrack(song, newReleases)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    playTrack(song, newReleases);
                  }
                }}
              >
                <div className="release-art">
                  <AlbumArt
                    image={song.image || song.image_url}
                    alt={song.title || "Release cover"}
                    size="100%"
                    radius="8px"
                    colorIndex={i}
                  />
                </div>
                <div className="release-info">
                  <h3 className="row-title truncate">{song.title || song.name || "Untitled Track"}</h3>
                  <p className="sub-title truncate">{song.artist || song.artist_name || "Unknown Artist"}</p>
                </div>
                <div className="release-foot">
                  <span className="release-duration">
                    {formatSec(song.duration || song.duration_seconds)}
                  </span>
                  <PlayCircle size={18} className="release-play" aria-hidden="true" />
                </div>
              </article>
            ))}
          </div>
        ) : (
          <EmptyState message="No new releases available right now." />
        )}
      </section>

      <section className="home-section discover-section">
        <div className="discover-head">
          <h2 className="section-title">Discover</h2>
          <div className="tab-row" role="tablist" aria-label="Discover feeds">
            {TABS.map((tab) => (
              <button
                key={tab}
                type="button"
                role="tab"
                aria-selected={activeTab === tab}
                className={`tab-chip${activeTab === tab ? " active" : ""}`}
                onClick={() => selectTab(tab)}
              >
                {tab}
              </button>
            ))}
          </div>
        </div>

        <div className="tab-feed" role="tabpanel" aria-label={activeTab}>
          <div className="discover-panel">
            {feedLoading ? (
              <SkeletonRows count={6} />
            ) : feedError ? (
              <ErrorState message={feedError} onRetry={() => setFeedReload((n) => n + 1)} />
            ) : activeTab === "Mood Mixes" ? (
              mixes.length ? (
                <div className="mixes-grid">
                  {mixes.map((mix) => {
                    const Icon = MIX_ICONS[mix.mood] || Waves;
                    const tracks = Array.isArray(mix.tracks) ? mix.tracks : [];
                    return (
                      <button
                        key={mix.mood}
                        type="button"
                        className="mix-card"
                        aria-label={`Play ${mix.label} mix`}
                        onClick={() => tracks.length && playTrack(tracks[0], tracks)}
                      >
                        <span className="mix-icon" aria-hidden="true">
                          <Icon size={20} strokeWidth={1.8} />
                        </span>
                        <span className="mix-card-text">
                          <span className="row-title">{mix.label}</span>
                          <span className="sub-title">{tracks.length} tracks</span>
                        </span>
                        <span className="mix-play" aria-hidden="true">
                          <Play size={15} fill="currentColor" />
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <EmptyState
                  title="No mood mixes right now"
                  message="Mood mixes will show here when songs are available. Try another Discover tab."
                />
              )
            ) : hasFeedContent ? (
              <div className="track-list">
                {feed.map((song, i) => (
                  <TrackRow key={song.id || i} song={song} index={i} list={feed} showMood />
                ))}
              </div>
            ) : (
              <EmptyState
                title={`No songs in ${activeTab} right now`}
                message="Check back later or try another Discover tab."
              />
            )}
          </div>
        </div>
      </section>

      <section className="home-section">
        <div className="section-head home-section-head">
          <h2 className="section-title">Your Playlists</h2>
          <button type="button" className="link-action" onClick={() => navigate("playlists")}>
            Manage
          </button>
        </div>
        {playlists.length ? (
          <div className="playlists-grid home-playlists-grid">
            {playlists.map((pl, i) => {
              const cover = playlistCover(pl);
              const plSongs = extractList(pl.songs || pl.tracks || []);
              const count = playlistCount(pl);
              const plDescription =
                typeof pl.description === "string" ? pl.description.trim() : "";
              return (
                <article key={pl.id || pl._id} className="playlist-card">
                  <button
                    type="button"
                    className="playlist-card-btn"
                    onClick={() => navigate("playlist", { playlistId: pl.id || pl._id })}
                  >
                    <span
                      className="playlist-card-art"
                      style={cover ? undefined : { background: CATEGORY_COLORS[i % CATEGORY_COLORS.length] }}
                    >
                      {cover ? (
                        <img src={cover} alt="" className="playlist-card-img" loading="lazy" />
                      ) : (
                        <ListMusic size={22} />
                      )}
                    </span>
                    <span className="playlist-card-main">
                      <span className="row-title">{pl.name}</span>
                      <span className="sub-title">
                        {count} {count === 1 ? "song" : "songs"}
                        {plDescription ? ` · ${plDescription}` : ""}
                      </span>
                    </span>
                  </button>
                  <span className="playlist-card-actions">
                    <button
                      type="button"
                      className="playlist-play-btn"
                      aria-label={`Play ${pl.name}`}
                      disabled={!plSongs.length}
                      onClick={() => plSongs.length && playTrack(plSongs[0], plSongs)}
                    >
                      <Play size={15} fill="currentColor" />
                    </button>
                    <TrackMenu
                      label={`Options for ${pl.name}`}
                      items={[
                        {
                          label: "Edit playlist",
                          icon: Pencil,
                          onClick: () => setEditingPlaylist(pl),
                        },
                        {
                          label: "Delete playlist",
                          icon: Trash2,
                          danger: true,
                          onClick: () => handleDeletePlaylist(pl),
                        },
                      ]}
                    />
                  </span>
                </article>
              );
            })}
          </div>
        ) : (
          <EmptyState message="Create a playlist to see it here." />
        )}
      </section>

      {(forYouLoading || forYou.length > 0) && (
        <section className="home-section">
          <div className="section-head home-section-head">
            <h2 className="section-title">Recommended for you</h2>
          </div>
          {forYouLoading ? (
            <SkeletonTiles count={4} />
          ) : (
            <div className="compact-scroll">
              {forYou.map((song, i) => (
                <CompactTrackCard key={song.id || i} song={song} index={i} list={forYou} />
              ))}
            </div>
          )}
        </section>
      )}

      {(becauseLoading || because.songs.length > 0) && (
        <section className="home-section">
          <div className="section-head home-section-head">
            <h2 className="section-title">{because.title || "Because you listened to"}</h2>
          </div>
          {becauseLoading ? (
            <SkeletonTiles count={4} />
          ) : (
            <div className="compact-scroll">
              {because.songs.map((song, i) => (
                <CompactTrackCard key={song.id || i} song={song} index={i} list={because.songs} />
              ))}
            </div>
          )}
        </section>
      )}

      <section className="home-section">
        <div className="section-head home-section-head">
          <h2 className="section-title">Recently Played</h2>
        </div>
        {recentlyPlayed.length ? (
          <div className="cover-scroll">
            {recentlyPlayed.map((song, i) => (
              <button
                key={song.id || i}
                className="cover-card"
                onClick={() => playTrack(song, recentlyPlayed)}
              >
                <AlbumArt image={song.image || song.image_url} size="100%" radius="8px" colorIndex={i} />
                <span className="row-title">{song.title}</span>
              </button>
            ))}
          </div>
        ) : (
          <EmptyState message="Songs you play will appear here." />
        )}
      </section>

      <section className="home-section">
        <div className="section-head home-section-head">
          <h2 className="section-title">Categories</h2>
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
      </section>

      {editingPlaylist && (
        <EditPlaylistDialog
          playlist={editingPlaylist}
          onClose={() => setEditingPlaylist(null)}
        />
      )}
    </div>
  );
}
