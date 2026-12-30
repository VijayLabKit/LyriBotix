import { useState } from "react";
import { ArrowLeft, ListMusic, Pencil, Shuffle, Trash2 } from "lucide-react";
import { useApp } from "../hooks/useApp";
import { usePlayer } from "../hooks/usePlayer";
import { CATEGORY_COLORS } from "../theme";
import { extractList, playlistCover, songId } from "../utils/song";
import TrackRow from "../components/TrackRow";
import EditPlaylistDialog from "../components/EditPlaylistDialog";
import { EmptyState } from "../components/StateViews";
import RelatedTracks from "../components/RelatedTracks";

export default function PlaylistScreen({ playlistId }) {
  const { playlists, navigate, deletePlaylist, confirm, toast } = useApp();
  const { playTrack } = usePlayer();
  const [editing, setEditing] = useState(false);

  const playlist = playlists.find((pl) => (pl.id || pl._id) === playlistId);
  const songs = playlist ? extractList(playlist.songs || playlist.tracks || []) : [];
  const description =
    typeof playlist?.description === "string" ? playlist.description.trim() : "";
  const cover = playlistCover(playlist);
  const colorIndex = Math.max(
    0,
    playlists.findIndex((pl) => (pl.id || pl._id) === playlistId)
  );

  const shufflePlay = () => {
    if (!songs.length) return;
    const shuffled = [...songs].sort(() => Math.random() - 0.5);
    playTrack(shuffled[0], shuffled);
  };

  const handleDelete = async () => {
    const ok = await confirm({
      title: "Delete playlist?",
      message: `Remove "${playlist?.name}" from your library?`,
      confirmLabel: "Delete",
      danger: true,
    });
    if (!ok) return;
    try {
      await deletePlaylist(playlistId);
      navigate("playlists");
    } catch (err) {
      toast(err.message || "Could not delete playlist", "error");
    }
  };

  return (
    <div>
      <div className="screen-top">
        <button className="btn-icon" aria-label="Back to Playlists" onClick={() => navigate("playlists")}>
          <ArrowLeft size={20} />
        </button>
        <h1 className="screen-heading">
          {playlist?.name || "Playlist"}
        </h1>
        {playlist && (
          <>
            <button
              className="btn-icon"
              aria-label="Edit playlist"
              onClick={() => setEditing(true)}
            >
              <Pencil size={18} />
            </button>
            <button className="btn-icon" aria-label="Delete playlist" onClick={handleDelete}>
              <Trash2 size={18} />
            </button>
          </>
        )}
      </div>

      <div className="liked-hero">
        <div
          className="playlist-cover lg"
          style={cover ? undefined : { background: CATEGORY_COLORS[colorIndex % CATEGORY_COLORS.length] }}
        >
          {cover ? (
            <img src={cover} alt="" className="playlist-cover-img" />
          ) : (
            <ListMusic size={30} />
          )}
        </div>
        <div className="playlist-hero-text">
          <div className="sub-title on-accent-sub">Playlist</div>
          <div className="section-title">{songs.length} {songs.length === 1 ? "song" : "songs"}</div>
          {description && <p className="playlist-description">{description}</p>}
        </div>
      </div>

      <div className="action-row">
        <button className="btn btn-accent" onClick={shufflePlay} disabled={!songs.length}>
          <Shuffle size={16} /> Shuffle Play
        </button>
        {playlist && (
          <button className="btn btn-secondary" onClick={() => setEditing(true)}>
            <Pencil size={16} /> Edit playlist
          </button>
        )}
      </div>

      <div className="section-head">
        <h2 className="section-title">Songs</h2>
      </div>

      {songs.length ? (
        <div className="track-list">
          {songs.map((song, i) => (
            <TrackRow key={songId(song) || i} song={song} index={i} list={songs} />
          ))}
        </div>
      ) : (
        <EmptyState message="This playlist has no songs yet." />
      )}

      <RelatedTracks />

      {editing && playlist && (
        <EditPlaylistDialog playlist={playlist} onClose={() => setEditing(false)} />
      )}
    </div>
  );
}
