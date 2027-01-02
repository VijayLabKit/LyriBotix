import { useMemo, useState } from "react";
import { Heart, ListMusic, Pencil, Trash2, User2 } from "lucide-react";
import { useApp } from "../hooks/useApp";
import { CATEGORY_COLORS } from "../theme";
import { normalizeSong, playlistCount, playlistCover, songId } from "../utils/song";
import AlbumArt from "../components/AlbumArt";
import TrackMenu from "../components/TrackMenu";
import EditPlaylistDialog from "../components/EditPlaylistDialog";
import { EmptyState } from "../components/StateViews";
import RelatedTracks from "../components/RelatedTracks";

export default function LibraryScreen() {
  const {
    likedSongs,
    playlists,
    createPlaylist,
    deletePlaylist,
    navigate,
    confirm,
    toast,
  } = useApp();
  const [tab, setTab] = useState("Playlists");
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [editingPlaylist, setEditingPlaylist] = useState(null);

  // Liked Songs has its own row, so never show a duplicate "Liked" playlist.
  const visiblePlaylists = useMemo(
    () =>
      (playlists || []).filter((pl) => {
        const name = String(pl?.name || "").trim().toLowerCase();
        return name !== "liked" && name !== "liked songs";
      }),
    [playlists]
  );

  const artists = useMemo(() => {
    const map = new Map();
    const all = [...likedSongs];
    playlists.forEach((pl) => {
      if (Array.isArray(pl.songs)) all.push(...pl.songs);
    });
    all.forEach((raw) => {
      const song = normalizeSong(raw);
      const name = song?.artist;
      if (!name || name === "Unknown Artist") return;
      if (!map.has(name)) map.set(name, { name, image: song.image, count: 0 });
      const entry = map.get(name);
      entry.count += 1;
      if (!entry.image && song.image) entry.image = song.image;
    });
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [likedSongs, playlists]);

  const handleCreate = async (e) => {
    e.preventDefault();
    const name = newName.trim();
    if (!name) return;
    try {
      await createPlaylist(name);
      setNewName("");
      setCreating(false);
    } catch (err) {
      toast(err.message || "Could not create playlist", "error");
    }
  };

  const handleDelete = async (pl) => {
    const ok = await confirm({
      title: "Delete playlist?",
      message: `Remove "${pl.name}" from your library?`,
      confirmLabel: "Delete",
      danger: true,
    });
    if (!ok) return;
    try {
      await deletePlaylist(songId(pl) || pl.id || pl._id);
    } catch (err) {
      toast(err.message || "Could not delete playlist", "error");
    }
  };

  return (
    <div className="library-page">
      <div className="section-head tight library-head">
        <h1 className="section-title">Library</h1>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() => {
            setTab("Playlists");
            setCreating((v) => !v);
          }}
        >
          {creating ? "Cancel" : "New"}
        </button>
      </div>
      <div className="library-tabs" role="tablist" aria-label="Library sections">
        <button
          role="tab"
          aria-selected={tab === "Playlists"}
          className={`library-tab${tab === "Playlists" ? " active" : ""}`}
          onClick={() => setTab("Playlists")}
        >
          Playlists
        </button>
        {artists.length > 0 && (
          <button
            role="tab"
            aria-selected={tab === "Artists"}
            className={`library-tab${tab === "Artists" ? " active" : ""}`}
            onClick={() => setTab("Artists")}
          >
            Artists
          </button>
        )}
      </div>

      {tab === "Playlists" ? (
        <>
          <div className="section-head tight">
            <h2 className="section-title">Your Playlists</h2>
            <button
              className="link-action"
              onClick={() => setCreating((v) => !v)}
            >
              {creating ? "Cancel" : "New"}
            </button>
          </div>

          {creating && (
            <form className="panel create-form" onSubmit={handleCreate}>
              <input
                className="input-field"
                placeholder="Playlist name"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                autoFocus
              />
              <button type="submit" className="btn btn-accent">Create</button>
            </form>
          )}

          <div className="playlist-row">
            <button className="playlist-row-btn" onClick={() => navigate("liked")}>
              <span className="playlist-cover accent">
                <Heart size={22} fill="currentColor" />
              </span>
              <span className="playlist-row-main">
                <span className="row-title">Liked Songs</span>
                <span className="sub-title">{likedSongs.length} songs</span>
              </span>
            </button>
          </div>

          {visiblePlaylists.map((pl, i) => {
            const count = playlistCount(pl);
            const plId = songId(pl) || pl.id || pl._id;
            const cover = playlistCover(pl);
            return (
              <div key={plId} className="playlist-row">
                <button
                  className="playlist-row-btn"
                  onClick={() => navigate("playlist", { playlistId: plId })}
                >
                  <span
                    className="playlist-cover"
                    style={cover ? undefined : { background: CATEGORY_COLORS[i % CATEGORY_COLORS.length] }}
                  >
                    {cover ? <img src={cover} alt="" className="playlist-cover-img" /> : <ListMusic size={22} />}
                  </span>
                  <span className="playlist-row-main">
                    <span className="row-title">{pl.name}</span>
                    <span className="sub-title">{count} {count === 1 ? "song" : "songs"}</span>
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
                      onClick: () => handleDelete(pl),
                    },
                  ]}
                />
              </div>
            );
          })}
        </>
      ) : (
        <>
          <div className="section-head tight">
            <h2 className="section-title">Artists</h2>
          </div>
          {artists.map((artist, i) => (
            <button
              key={artist.name}
              className="playlist-row"
              onClick={() => navigate("artist", { artist: artist.name })}
            >
              <AlbumArt
                image={artist.image}
                size={48}
                radius="9999px"
                colorIndex={i}
              />
              <span className="playlist-row-main">
                <span className="row-title">{artist.name}</span>
                <span className="sub-title">{artist.count} {artist.count === 1 ? "song" : "songs"}</span>
              </span>
              <User2 size={18} color="var(--text-secondary)" />
            </button>
          ))}
          {artists.length === 0 && <EmptyState message="Artists from your saved tracks will appear here." />}
        </>
      )}

      <RelatedTracks />

      {editingPlaylist && (
        <EditPlaylistDialog
          playlist={editingPlaylist}
          onClose={() => setEditingPlaylist(null)}
        />
      )}
    </div>
  );
}
