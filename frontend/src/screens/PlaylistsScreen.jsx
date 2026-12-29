import { useState } from "react";
import { ListMusic, Pencil, Trash2 } from "lucide-react";
import { useApp } from "../hooks/useApp";
import { CATEGORY_COLORS } from "../theme";
import { playlistCount, playlistCover } from "../utils/song";
import TrackMenu from "../components/TrackMenu";
import EditPlaylistDialog from "../components/EditPlaylistDialog";
import { EmptyState } from "../components/StateViews";

export default function PlaylistsScreen() {
  const { playlists, createPlaylist, deletePlaylist, navigate, confirm, toast } = useApp();
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState(false);
  const [editingPlaylist, setEditingPlaylist] = useState(null);

  const handleCreate = async (e) => {
    e.preventDefault();
    const name = newName.trim();
    if (!name || busy) return;
    setBusy(true);
    try {
      await createPlaylist(name);
      setNewName("");
      setCreating(false);
    } catch (err) {
      toast(err.message || "Could not create playlist", "error");
    } finally {
      setBusy(false);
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
      await deletePlaylist(pl.id || pl._id);
    } catch (err) {
      toast(err.message || "Could not delete playlist", "error");
    }
  };

  return (
    <div className="playlists-screen">
      <div className="section-head tight">
        <h1 className="section-title">Playlists</h1>
        <button
          className="link-action"
          onClick={() => setCreating((v) => !v)}
          aria-expanded={creating}
        >
          {creating ? "Cancel" : "New playlist"}
        </button>
      </div>

      {creating && (
        <form className="panel create-form" onSubmit={handleCreate}>
          <input
            className="input-field"
            placeholder="Playlist name"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            aria-label="Playlist name"
            autoFocus
          />
          <button type="submit" className="btn btn-accent" disabled={busy || !newName.trim()}>
            {busy ? "Creating..." : "Create"}
          </button>
        </form>
      )}

      {playlists.length ? (
        <div className="playlists-grid">
          {playlists.map((pl, i) => {
            const plId = pl.id || pl._id;
            const count = playlistCount(pl);
            const art = playlistCover(pl);
            const color = CATEGORY_COLORS[i % CATEGORY_COLORS.length];
            const description = typeof pl.description === "string" ? pl.description.trim() : "";
            return (
              <article key={plId} className="playlist-card">
                <button
                  className="playlist-card-btn"
                  onClick={() => navigate("playlist", { playlistId: plId })}
                  aria-label={`Open playlist ${pl.name}`}
                >
                  <span
                    className="playlist-card-art"
                    style={art ? undefined : { background: color }}
                  >
                    {art ? (
                      <img src={art} alt="" className="playlist-card-img" loading="lazy" />
                    ) : (
                      <ListMusic size={22} />
                    )}
                  </span>
                  <span className="playlist-card-main">
                    <span className="row-title">{pl.name}</span>
                    <span className="sub-title">
                      {count} {count === 1 ? "song" : "songs"}
                      {description ? ` · ${description}` : ""}
                    </span>
                  </span>
                </button>
                <span className="playlist-card-menu">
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
                </span>
              </article>
            );
          })}
        </div>
      ) : (
        <EmptyState
          title="No playlists yet"
          message="Tap New playlist to start collecting your favourite tracks."
        />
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
