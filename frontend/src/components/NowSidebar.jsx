import { Heart } from "lucide-react";
import { usePlayer } from "../hooks/usePlayer";
import { useApp } from "../hooks/useApp";
import AlbumArt from "./AlbumArt";
import NowPlayingDetails from "./NowPlayingDetails";

export default function NowSidebar() {
  const { currentSong } = usePlayer();
  const { navigate, isLiked, toggleLike } = useApp();

  if (!currentSong) return null;

  const liked = isLiked(currentSong);
  const artistName = currentSong.artist || "Unknown Artist";
  const openArtist = () => navigate("artist", { artist: artistName });

  return (
    <aside className="now-sidebar" aria-label="Now playing details">
      <div className="now-sidebar-head">
        <span className="label">Now playing</span>
      </div>

      <div className="now-sidebar-art">
        <AlbumArt
          image={currentSong.image || currentSong.image_url}
          alt={currentSong.title}
          size="100%"
          radius="8px"
        />
      </div>

      <div className="now-sidebar-meta">
        <div className="now-sidebar-title-row">
          <div className="now-sidebar-text">
            <div className="now-sidebar-title">{currentSong.title}</div>
            <button className="artist-link now-sidebar-artist" onClick={openArtist}>
              {artistName}
            </button>
          </div>
          <button
            className="btn-icon now-sidebar-like"
            aria-label={liked ? "Unlike" : "Like"}
            onClick={() => toggleLike(currentSong)}
          >
            <Heart
              size={18}
              color={liked ? "var(--accent-bright)" : "var(--text-secondary)"}
              fill={liked ? "var(--accent-bright)" : "none"}
            />
          </button>
        </div>
      </div>

      <NowPlayingDetails />
    </aside>
  );
}
