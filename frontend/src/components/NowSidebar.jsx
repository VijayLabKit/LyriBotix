import { Heart } from "lucide-react";
import { usePlayer } from "../hooks/usePlayer";
import { useApp } from "../hooks/useApp";
import AlbumArt from "./AlbumArt";

export default function NowSidebar() {
  const { currentSong } = usePlayer();
  const { navigate, isLiked, toggleLike } = useApp();

  if (!currentSong) return null;

  const liked = isLiked(currentSong);
  const artistName = currentSong.artist || "Unknown Artist";
  const openArtist = () => navigate("artist", { artist: artistName });

  return (
    <aside className="now-sidebar" aria-label="Now playing, lyrics and artist">
      <div className="now-sidebar-head">
        <span className="label">Now playing</span>
      </div>

      <div className="now-sidebar-art">
        <AlbumArt
          image={currentSong.image || currentSong.image_url}
          alt={currentSong.title}
          size="100%"
          radius="4px"
        />
      </div>

      <div className="now-sidebar-meta">
        <div className="now-sidebar-title-row">
          <div className="now-sidebar-title">{currentSong.title}</div>
          <button
            className="btn-icon"
            aria-label={liked ? "Unlike" : "Like"}
            onClick={() => toggleLike(currentSong)}
          >
            <Heart
              size={18}
              color={liked ? "var(--accent)" : "var(--text-secondary)"}
              fill={liked ? "var(--accent)" : "none"}
            />
          </button>
        </div>
        <button className="artist-link" onClick={openArtist}>
          {artistName}
        </button>
      </div>
    </aside>
  );
}
