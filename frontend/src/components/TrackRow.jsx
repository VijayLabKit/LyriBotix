import { Heart, ListPlus, Plus, SkipForward } from "lucide-react";
import AlbumArt from "./AlbumArt";
import MoodBadge from "./MoodBadge";
import TrackMenu from "./TrackMenu";
import { useApp } from "../hooks/useApp";
import { usePlayer } from "../hooks/usePlayer";
import { formatSec, songId } from "../utils/song";

export default function TrackRow({ song, index, list, showMood = false, menuItems = [], onPlay }) {
  const { isLiked, toggleLike, setAddToPlaylistTrack } = useApp();
  const { currentSong, playTrack, playNext, addToQueue } = usePlayer();
  const id = songId(song);
  const active = currentSong && (currentSong.id || currentSong.song_id) === id;
  const liked = isLiked(song);

  const handlePlay = () => {
    if (onPlay) onPlay(song);
    else playTrack(song, list);
  };

  const items = [
    {
      label: liked ? "Remove from Liked Songs" : "Like this song",
      icon: Heart,
      onClick: () => toggleLike(song),
    },
    {
      label: "Play next",
      icon: SkipForward,
      onClick: () => playNext(song),
    },
    {
      label: "Add to queue",
      icon: ListPlus,
      onClick: () => addToQueue(song),
    },
    {
      label: "Add to Playlist",
      icon: Plus,
      onClick: () => setAddToPlaylistTrack(song),
    },
    ...menuItems,
  ];

  return (
    <div
      className={`track-row${active ? " active" : ""}`}
      role="button"
      tabIndex={0}
      onClick={handlePlay}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), handlePlay())}
    >
      {typeof index === "number" && <span className="sub-title track-index">{index + 1}</span>}
      <AlbumArt image={song.image || song.image_url} size={48} colorIndex={index || 0} />
      <div className="track-row-main">
        <div className="row-title">{song.title || song.name || "Untitled Track"}</div>
        <div className="track-row-sub">
          <span className="sub-title">{song.artist || song.artist_name || "Unknown Artist"}</span>
          {showMood && (song.mood || song.mood_tag) && (
            <MoodBadge mood={song.mood || song.mood_tag} />
          )}
        </div>
      </div>
      <div className="track-row-actions">
        {Number(song.duration || song.duration_seconds) > 0 && (
          <span className="sub-title track-duration">
            {formatSec(song.duration || song.duration_seconds)}
          </span>
        )}
        <button
          className="btn-icon"
          aria-label={liked ? "Unlike" : "Like"}
          onClick={(e) => {
            e.stopPropagation();
            toggleLike(song);
          }}
        >
          <Heart size={18} color={liked ? "var(--accent-bright)" : "var(--text-secondary)"} fill={liked ? "var(--accent-bright)" : "none"} />
        </button>
        <TrackMenu items={items} label={`More options for ${song.title}`} />
      </div>
    </div>
  );
}
