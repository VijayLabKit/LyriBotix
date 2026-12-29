import { useState } from "react";
import { Plus, X } from "lucide-react";
import { useApp } from "../hooks/useApp";
import AlbumArt from "./AlbumArt";

export default function AddToPlaylistSheet() {
  const {
    addToPlaylistTrack,
    setAddToPlaylistTrack,
    playlists,
    addSongToCurrentPlaylist,
    createPlaylist,
    toast: notify,
  } = useApp();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");

  if (!addToPlaylistTrack) return null;

  const handleAdd = async (playlistId) => {
    try {
      await addSongToCurrentPlaylist(playlistId, addToPlaylistTrack);
    } catch (err) {
      notify(err.message || "Failed to add song to playlist", "error");
    }
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    if (!name.trim()) return;
    try {
      const created = await createPlaylist(name.trim());
      const id = created?.id || created?._id || created?.playlist?.id || created?.playlist?._id;
      setName("");
      setCreating(false);
      if (id) await handleAdd(id);
    } catch (err) {
      notify(err.message || "Could not create playlist", "error");
    }
  };

  return (
    <div className="modal-backdrop" onClick={() => setAddToPlaylistTrack(null)} role="presentation">
      <div
        className="bottom-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="Add to playlist"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === "Escape" && setAddToPlaylistTrack(null)}
        tabIndex={-1}
      >
        <div className="sheet-head">
          <h3 className="modal-title sheet-title">Add to Playlist</h3>
          <button className="btn-icon" aria-label="Close" onClick={() => setAddToPlaylistTrack(null)}>
            <X size={20} />
          </button>
        </div>

        <div className="sheet-track">
          <AlbumArt image={addToPlaylistTrack.image || addToPlaylistTrack.image_url} size={40} />
          <div className="sheet-track-info">
            <div className="row-title truncate">{addToPlaylistTrack.title}</div>
            <div className="sub-title truncate">{addToPlaylistTrack.artist}</div>
          </div>
        </div>

        {creating && (
          <form className="sheet-create-form" onSubmit={handleCreate}>
            <input
              className="input-field"
              placeholder="New playlist name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoFocus
            />
            <button type="submit" className="btn btn-accent">Create</button>
          </form>
        )}

        <div className="sheet-list">
          {playlists.map((pl) => (
            <button
              key={pl.id || pl._id}
              className="sheet-item"
              onClick={() => handleAdd(pl.id || pl._id)}
            >
              <span className="sheet-item-label">{pl.name}</span>
              <Plus size={16} color="var(--accent)" />
            </button>
          ))}
          <button className="sheet-item" onClick={() => setCreating((v) => !v)}>
            <span>{creating ? "Cancel" : "New playlist"}</span>
            <Plus size={16} color="var(--accent)" />
          </button>
        </div>
      </div>
    </div>
  );
}
