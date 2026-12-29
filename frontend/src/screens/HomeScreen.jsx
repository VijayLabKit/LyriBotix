import { useEffect, useState } from "react";
import { ListMusic, Pencil, Trash2 } from "lucide-react";
import {
  getMoodMixPlaylists,
  getMusicRecommendations,
  getPopularTracks,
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

async function loadTab(tab) {
  if (tab === "Recommended") return extractList(await getMusicRecommendations("calm", 12));
  if (tab === "Mood Mixes") return extractList(await getMoodMixPlaylists());
  if (tab === "Top 50") return extractList(await getPopularTracks(50));
  if (tab === "Ambient") return extractList(await getMusicRecommendations("relaxed", 12));
  return extractList(await getPopularTracks(12));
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
  const [feedLoading, setFeedLoading] = useState(true);
  const [feedError, setFeedError] = useState("");
  const [editingPlaylist, setEditingPlaylist] = useState(null);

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

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const list = await loadTab(activeTab);
        if (!active) return;
        setFeed(list);
        setFeedError("");
      } catch (err) {
        if (active) setFeedError(err.message || "Could not load tracks.");
      } finally {
        if (active) setFeedLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [activeTab]);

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

  return (
    <div>
      <div className="tab-row" role="tablist" aria-label="Discover feeds">
        {TABS.map((tab) => (
          <button
            key={tab}
            role="tab"
            aria-selected={activeTab === tab}
            className={`tab-chip${activeTab === tab ? " active" : ""}`}
            onClick={() => {
              if (tab === activeTab) return;
              setActiveTab(tab);
              setFeedLoading(true);
              setFeedError("");
              setFeed([]);
            }}
          >
            {tab}
          </button>
        ))}
      </div>

      <div className="section-head">
        <h2 className="section-title">New Releases</h2>
      </div>
      {newLoading ? (
        <SkeletonTiles count={4} />
      ) : newReleases.length ? (
        <div className="compact-scroll">
          {newReleases.map((song, i) => (
            <CompactTrackCard key={song.id || i} song={song} index={i} list={newReleases} />
          ))}
        </div>
      ) : (
        <EmptyState message="No new releases available right now." />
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
        <div>
          {playlists.map((pl, i) => {
            const cover = playlistCover(pl);
            const plDescription =
              typeof pl.description === "string" ? pl.description.trim() : "";
            return (
            <div key={pl.id || pl._id} className="playlist-row">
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
        <h2 className="section-title">{activeTab}</h2>
      </div>
      {feedLoading ? (
        <SkeletonRows count={5} />
      ) : feedError ? (
        <ErrorState message={feedError} />
      ) : feed.length ? (
        <div className="track-list">
          {feed.map((song, i) => (
            <TrackRow key={song.id || i} song={song} index={i} list={feed} showMood />
          ))}
        </div>
      ) : (
        <EmptyState message="No tracks in this feed." />
      )}

      {editingPlaylist && (
        <EditPlaylistDialog
          playlist={editingPlaylist}
          onClose={() => setEditingPlaylist(null)}
        />
      )}
    </div>
  );
}
