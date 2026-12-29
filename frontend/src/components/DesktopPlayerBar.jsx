import {
  Heart,
  Maximize2,
  Pause,
  Play,
  Plus,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume1,
  Volume2,
  VolumeX,
} from "lucide-react";
import { usePlayer } from "../hooks/usePlayer";
import { useApp } from "../hooks/useApp";
import { formatSec } from "../utils/song";
import AlbumArt from "./AlbumArt";
import RangeSlider from "./RangeSlider";

const REPEAT_LABELS = { off: "Repeat off", all: "Repeat all", one: "Repeat one" };

export default function DesktopPlayerBar() {
  const {
    currentSong,
    isPlaying,
    currentTime,
    duration,
    volume,
    muted,
    shuffle,
    repeat,
    togglePlay,
    next,
    previous,
    seek,
    setVolume,
    toggleMute,
    toggleShuffle,
    cycleRepeat,
  } = usePlayer();
  const { isLiked, toggleLike, setAddToPlaylistTrack, setNowPlayingOpen } = useApp();

  if (!currentSong) return null;

  const liked = isLiked(currentSong);
  const effectiveVolume = muted ? 0 : volume;
  const VolumeIcon = effectiveVolume === 0 ? VolumeX : effectiveVolume < 0.5 ? Volume1 : Volume2;

  return (
    <div className="desktop-player">
      <div className="desktop-player-track">
        <AlbumArt image={currentSong.image || currentSong.image_url} size={48} />
        <div className="desktop-player-meta">
          <div className="row-title truncate">{currentSong.title}</div>
          <div className="sub-title truncate">{currentSong.artist}</div>
        </div>
        <button className="btn-icon" aria-label={liked ? "Unlike" : "Like"} onClick={() => toggleLike(currentSong)}>
          <Heart size={18} color={liked ? "var(--accent)" : "var(--text-secondary)"} fill={liked ? "var(--accent)" : "none"} />
        </button>
        <button
          className="btn-icon desktop-player-add"
          aria-label="Add to playlist"
          onClick={() => setAddToPlaylistTrack(currentSong)}
        >
          <Plus size={18} />
        </button>
      </div>

      <div className="desktop-player-center">
        <div className="transport-row">
          <button
            className={`transport-btn transport-mode${shuffle ? " active" : ""}`}
            aria-label={shuffle ? "Shuffle on" : "Shuffle off"}
            aria-pressed={shuffle}
            onClick={toggleShuffle}
          >
            <Shuffle size={18} />
          </button>
          <button className="transport-btn" aria-label="Previous" onClick={previous}>
            <SkipBack size={20} fill="currentColor" />
          </button>
          <button className="transport-play" aria-label={isPlaying ? "Pause" : "Play"} onClick={togglePlay}>
            {isPlaying ? <Pause size={22} fill="currentColor" /> : <Play size={22} fill="currentColor" className="play-nudge-sm" />}
          </button>
          <button className="transport-btn" aria-label="Next" onClick={next}>
            <SkipForward size={20} fill="currentColor" />
          </button>
          <button
            className={`transport-btn transport-mode${repeat !== "off" ? " active" : ""}`}
            aria-label={REPEAT_LABELS[repeat]}
            aria-pressed={repeat !== "off"}
            onClick={cycleRepeat}
          >
            {repeat === "one" ? <Repeat1 size={18} /> : <Repeat size={18} />}
          </button>
        </div>
        <div className="progress-row">
          <span className="time">{formatSec(currentTime)}</span>
          <RangeSlider
            value={currentTime}
            max={duration || 100}
            onChange={seek}
            label="Seek"
          />
          <span className="time">{formatSec(duration)}</span>
        </div>
      </div>

      <div className="desktop-player-right">
        <button className="btn-icon" aria-label={muted ? "Unmute" : "Mute"} onClick={toggleMute}>
          <VolumeIcon size={18} />
        </button>
        <RangeSlider
          value={effectiveVolume}
          max={1}
          onChange={setVolume}
          variant="volume"
          label="Volume"
        />
        <button className="btn-icon" aria-label="Open Now Playing" onClick={() => setNowPlayingOpen(true)}>
          <Maximize2 size={18} />
        </button>
      </div>
    </div>
  );
}
