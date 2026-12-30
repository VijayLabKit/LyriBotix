import { useCallback, useEffect, useState } from "react";
import { ListMusic, Pencil, Play, Trash2 } from "lucide-react";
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
import { extractList, playlistCount, playlistCover } from "../utils/song";
import AlbumArt from "../components/AlbumArt";
import CategoryTile from "../components/CategoryTile";
import CompactTrackCard from "../components/CompactTrackCard";
import TrackRow from "../components/TrackRow";
import TrackMenu from "../components/TrackMenu";
import EditPlaylistDialog from "../components/EditPlaylistDialog";
import { EmptyState, ErrorState, SkeletonRows, SkeletonTiles } from "../components/StateViews";

const TABS = ["Trending", "Recommended", "Mood Mixes", "Top 50", "Ambient"];
const MOODS = Object.keys(MOOD_COLORS);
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

  const hasFeedContent = feed.length > 0 || mixes.length > 0;

  return (
    <div className="home-page">
      <div className="section-head">
        <h2 className="section-title">New Releases</h2>
      </div>
      {newLoading ? (
        <SkeletonTiles count={6} />
      ) : newReleases.length ? (
        <div className="compact-scroll">
          {newReleases.map((song, i) => (
            <CompactTrackCard key={song.id || i} song={song} index={i} list={newReleases} />
          ))}
        </div>
      ) : (
        <EmptyState message="No new releases available right now." />
      )}

      {(forYouLoading || forYou.length > 0) && (
        <>
          <div className="section-head">
            <h2 className="section-title">Recommended for you</h2>
          </div>
          {forYouLoading ? (
            <SkeletonTiles count={6} />
          ) : (
            <div className="compact-scroll">
              {forYou.map((song, i) => (
                <CompactTrackCard key={song.id || i} song={song} index={i} list={forYou} />
              ))}
            </div>
          )}
        </>
      )}

      {(becauseLoading || because.songs.length > 0) && (
        <>
          <div className="section-head">
            <h2 className="section-title">{because.title || "Because you listened to"}</h2>
          </div>
          {becauseLoading ? (
            <SkeletonTiles count={6} />
          ) : (
            <div className="compact-scroll">
              {because.songs.map((song, i) => (
                <CompactTrackCard key={song.id || i} song={song} index={i} list={because.songs} />
              ))}
            </div>
          )}
        </>
      )}

      <div className="section-head">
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
              <AlbumArt image={song.image || song.image_url} size={112} colorIndex={i} />
              <span className="row-title">{song.title}</span>
            </button>
          ))}
        </div>
      ) : (
        <EmptyState message="Songs you play will appear here." />
      )}

      <div className="section-head">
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

      <div className="section-head">
        <h2 className="section-title">Playlists</h2>
        <button className="link-action" onClick={() => navigate("playlists")}>
          See all
        </button>
      </div>
      {playlists.length ? (
        <div className="playlists-grid">
          {playlists.map((pl, i) => {
            const cover = playlistCover(pl);
            const plDescription =
              typeof pl.description === "string" ? pl.description.trim() : "";
            return (
              <div key={pl.id || pl._id} className="playlist-row playlist-card">
                <button
                  className="playlist-row-btn"
                  onClick={() => navigate("playlist", { playlistId: pl.id || pl._id })}
                >
                  <span
                    className="playlist-cover"
                    style={cover ? undefined : { background: CATEGORY_COLORS[i % CATEGORY_COLORS.length] }}
                  >
                    {cover ? <img src={cover} alt="" className="playlist-cover-img" /> : <ListMusic size={22} />}
                  </span>
                  <span className="playlist-row-main">
                    <span className="row-title">{pl.name}</span>
                    <span className="sub-title">
                      {playlistCount(pl)} {playlistCount(pl) === 1 ? "song" : "songs"}
                      {plDescription ? ` · ${plDescription}` : ""}
                    </span>
                  </span>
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
              </div>
            );
          })}
        </div>
      ) : (
        <EmptyState message="Create a playlist to see it here." />
      )}

      <div className="section-head">
        <h2 className="section-title">Discover</h2>
      </div>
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

      <div className="tab-feed" role="tabpanel" aria-label={activeTab}>
        <div className="section-head tight">
          <h3 className="section-title tab-feed-title">{activeTab}</h3>
        </div>
        {feedLoading ? (
          <SkeletonRows count={6} />
        ) : feedError ? (
          <ErrorState message={feedError} onRetry={() => setFeedReload((n) => n + 1)} />
        ) : activeTab === "Mood Mixes" ? (
          mixes.length ? (
            <div className="mixes-grid">
              {mixes.map((mix) => (
                <section key={mix.mood} className="mix-card" aria-label={`${mix.label} mix`}>
                  <div className="mix-head">
                    <div>
                      <h4 className="mix-title">{mix.label}</h4>
                      <span className="sub-title">{mix.tracks.length} tracks</span>
                    </div>
                    <button
                      type="button"
                      className="btn btn-accent btn-sm"
                      onClick={() => mix.tracks.length && playTrack(mix.tracks[0], mix.tracks)}
                    >
                      <Play size={14} /> Play
                    </button>
                  </div>
                  <div className="track-list">
                    {mix.tracks.map((song, i) => (
                      <TrackRow key={song.id || i} song={song} index={i} list={mix.tracks} showMood />
                    ))}
                  </div>
                </section>
              ))}
            </div>
          ) : (
            <EmptyState title="No mood mixes right now" message="Mood mixes will show here when songs are available. Try another Discover tab." />
          )
        ) : hasFeedContent ? (
          <div className="track-list">
            {feed.map((song, i) => (
              <TrackRow key={song.id || i} song={song} index={i} list={feed} showMood />
            ))}
          </div>
        ) : (
          <EmptyState title={`No songs in ${activeTab} right now`} message="Check back later or try another Discover tab." />
        )}
      </div>

      {editingPlaylist && (
        <EditPlaylistDialog
          playlist={editingPlaylist}
          onClose={() => setEditingPlaylist(null)}
        />
      )}
    </div>
  );
}
