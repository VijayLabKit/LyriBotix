import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { useApp } from "../hooks/useApp";
import ImagePicker from "./ImagePicker";
import useOverlayBack from "../hooks/useOverlayBack";

export default function EditPlaylistDialog({ playlist, onClose }) {
  const { updatePlaylist, toast } = useApp();
  const [name, setName] = useState(playlist?.name || "");
  const [description, setDescription] = useState(playlist?.description || "");
  const [cover, setCover] = useState(
    playlist?.image_url || playlist?.image || playlist?.cover_image || ""
  );
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const playlistId = playlist?.id ?? playlist?._id;
  // Close this dialog on phone Back.
  useOverlayBack(true, (open) => { if (!open) onClose?.(); });

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    const cleanName = name.trim();
    if (!cleanName) {
      setError("Playlist name is required.");
      return;
    }
    if (cleanName.length > 80) {
      setError("Playlist name must be 80 characters or fewer.");
      return;
    }
    setError("");
    setSaving(true);
    try {
      const result = await updatePlaylist(playlistId, {
        name: cleanName,
        description: description.trim(),
        image_url: cover.trim(),
      });
      toast(result?.synced ? "Playlist updated" : "Playlist saved on this device", "success");
      onClose();
    } catch (err) {
      toast(err.message || "Could not update playlist", "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <div
        className="modal-card edit-playlist-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="edit-playlist-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="dialog-head">
          <h3 id="edit-playlist-title" className="modal-title">
            Edit playlist
          </h3>
          <button type="button" className="btn-icon" aria-label="Close" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <form className="account-form" onSubmit={handleSubmit} noValidate>
          <div className="form-field">
            <label className="form-label" htmlFor="edit-playlist-name">
              Playlist name
            </label>
            <input
              id="edit-playlist-name"
              className="input-field"
              type="text"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (error) setError("");
              }}
              placeholder="Playlist name"
              autoFocus
              aria-invalid={Boolean(error)}
              aria-describedby={error ? "edit-playlist-name-error" : undefined}
            />
            {error && (
              <span id="edit-playlist-name-error" className="form-error" role="alert">
                {error}
              </span>
            )}
          </div>

          <div className="form-field">
            <span className="form-label">Playlist cover</span>
            <ImagePicker
              value={cover}
              onChange={setCover}
              label="Playlist cover"
              shape="square"
              hint="Upload a JPG, PNG or WebP up to 1.5 MB, or paste an image URL."
            />
          </div>

          <div className="form-field">
            <label className="form-label" htmlFor="edit-playlist-description">
              Description <span className="form-optional">(optional)</span>
            </label>
            <textarea
              id="edit-playlist-description"
              className="input-field textarea-field"
              rows={3}
              maxLength={240}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="What is this playlist about?"
            />
            <span className="form-hint">{description.length}/240</span>
          </div>

          <div className="form-actions">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={onClose}
              disabled={saving}
            >
              Cancel
            </button>
            <button type="submit" className="btn btn-accent" disabled={saving}>
              {saving ? "Saving..." : "Save changes"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
