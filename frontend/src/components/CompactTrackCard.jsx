import AlbumArt from "./AlbumArt";
import PlayStateIcon from "./PlayStateIcon";
import { usePlayer } from "../hooks/usePlayer";
import { songId } from "../utils/song";

export default function CompactTrackCard({ song, index = 0, list }) {
  const { currentSong, playTrack, togglePlay } = usePlayer();
  const active = Boolean(songId(song) && currentSong && songId(currentSong) === songId(song));
  const onClick = () => {
    if (active) togglePlay();
    else playTrack(song, list);
  };

  return (
    <button className={`compact-card${active ? " active" : ""}`} onClick={onClick}>
      <AlbumArt image={song.image || song.image_url} size={48} colorIndex={index} />
      <div className="compact-card-info">
        <div className="row-title">{song.title || song.name || "Untitled Track"}</div>
        <div className="sub-title">{song.artist || song.artist_name || "Unknown Artist"}</div>
      </div>
      <span className="compact-play" aria-hidden="true">
        <PlayStateIcon song={song} size={16} />
      </span>
    </button>
  );
}
