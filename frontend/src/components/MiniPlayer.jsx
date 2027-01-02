import { Loader2, Pause, Play } from "lucide-react";
import { usePlayer } from "../hooks/usePlayer";
import { useApp } from "../hooks/useApp";
import AlbumArt from "./AlbumArt";

export default function MiniPlayer() {
  const { currentSong, isPlaying, isLoading, currentTime, duration, togglePlay } = usePlayer();
  const { setNowPlayingOpen } = useApp();

  if (!currentSong) return null;

  const progress = duration > 0 ? Math.min(1, currentTime / duration) : 0;
  const radius = 20;
  const circumference = 2 * Math.PI * radius;

  return (
    <div className="mini-player">
      <button
        className="mini-player-main"
        aria-label="Open Now Playing"
        onClick={() => setNowPlayingOpen(true)}
      >
        <AlbumArt
          image={currentSong.image || currentSong.image_url}
          size={48}
          radius="9999px"
        />
        <div className="mini-player-info">
          <div className="row-title">{currentSong.title}</div>
          <div className="sub-title">{currentSong.artist}</div>
        </div>
      </button>
      <button
        className="mini-ring-btn"
        aria-label={isLoading ? "Loading" : isPlaying ? "Pause" : "Play"}
        onClick={(e) => {
          e.stopPropagation();
          togglePlay();
        }}
      >
        <svg className="mini-ring-svg" width="48" height="48" viewBox="0 0 48 48" aria-hidden="true">
          <circle className="mini-ring-track" cx="24" cy="24" r={radius} />
          <circle
            className="mini-ring-progress"
            cx="24"
            cy="24"
            r={radius}
            strokeDasharray={circumference}
            strokeDashoffset={circumference * (1 - progress)}
          />
        </svg>
        {isLoading ? (
          <Loader2 size={18} className="spin" aria-hidden="true" />
        ) : isPlaying ? (
          <Pause size={18} fill="currentColor" />
        ) : (
          <Play size={18} className="play-nudge-sm" />
        )}
      </button>
    </div>
  );
}
