import AlbumArt from "./AlbumArt";
import { usePlayer } from "../hooks/usePlayer";

export default function CompactTrackCard({ song, index = 0, list }) {
  const { playTrack } = usePlayer();

  return (
    <button className="compact-card" onClick={() => playTrack(song, list)}>
      <AlbumArt image={song.image || song.image_url} size={48} colorIndex={index} />
      <div className="compact-card-info">
        <div className="row-title">{song.title || song.name || "Untitled Track"}</div>
        <div className="sub-title">{song.artist || song.artist_name || "Unknown Artist"}</div>
      </div>
    </button>
  );
}
