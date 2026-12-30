import { useEffect, useState } from "react";
import {
  ChevronDown,
  Heart,
  ListPlus,
  Pause,
  Play,
  Plus,
  Repeat,
  Repeat1,
  ScrollText,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume1,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { usePlayer } from "../hooks/usePlayer";
import { useApp } from "../hooks/useApp";
import { formatSec } from "../utils/song";
import AlbumArt from "./AlbumArt";
import MoodBadge from "./MoodBadge";
import RangeSlider from "./RangeSlider";
import TrackMenu from "./TrackMenu";
import LyricsPanel from "./LyricsPanel";
import NowPlayingDetails from "./NowPlayingDetails";

const REPEAT_LABELS = { off: "Repeat off", all: "Repeat all", one: "Repeat one" };

export default function NowPlaying() {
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
    playNext,
    addToQueue,
  } = usePlayer();
  const { nowPlayingOpen, setNowPlayingOpen, isLiked, toggleLike, setAddToPlaylistTrack, navigate } = useApp();
  const [lyricsOpen, setLyricsOpen] = useState(false);

  useEffect(() => {
    if (!nowPlayingOpen) return;
    const onKeyDown = (e) => {
      if (e.key !== "Escape") return;
      if (lyricsOpen) setLyricsOpen(false);
      else setNowPlayingOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [nowPlayingOpen, lyricsOpen, setNowPlayingOpen]);

  if (!nowPlayingOpen || !currentSong) return null;

  const artistName = currentSong.artist || "Unknown Artist";
  const openArtist = () => {
    setLyricsOpen(false);
    setNowPlayingOpen(false);
    navigate("artist", { artist: artistName });
  };

  const liked = isLiked(currentSong);
  const effectiveVolume = muted ? 0 : volume;
  const VolumeIcon = effectiveVolume === 0 ? VolumeX : effectiveVolume < 0.5 ? Volume1 : Volume2;

  const menuItems = [
    {
      label: liked ? "Remove from Liked Songs" : "Like this song",
      icon: Heart,
      onClick: () => toggleLike(currentSong),
    },
    {
      label: "Play next",
      icon: SkipForward,
      onClick: () => playNext(currentSong),
    },
    {
      label: "Add to queue",
      icon: ListPlus,
      onClick: () => addToQueue(currentSong),
    },
    {
      label: "Add to Playlist",
      icon: Plus,
      onClick: () => setAddToPlaylistTrack(currentSong),
    },
  ];

  return (
    <>
      <div className="now-playing-backdrop" onClick={() => setNowPlayingOpen(false)} role="presentation" />
      <section className="now-playing" role="dialog" aria-modal="true" aria-label="Now Playing">
        <div className="now-playing-top">
          <button className="btn-icon" aria-label="Close Now Playing" onClick={() => setNowPlayingOpen(false)}>
            <ChevronDown size={24} />
          </button>
          <span className="label">Now Playing</span>
          <div className="now-playing-top-actions">
            <button
              className="btn-icon"
              aria-label="Show lyrics"
              onClick={() => setLyricsOpen(true)}
            >
              <ScrollText size={20} />
            </button>
            <TrackMenu items={menuItems} label="Track options" />
          </div>
        </div>

        <div className="now-playing-cover-wrap">
          <AlbumArt
            image={currentSong.image || currentSong.image_url}
            alt={currentSong.title}
            size="100%"
            radius="4px"
          />
        </div>

        <div className="now-playing-meta">
          <div className="now-playing-meta-text">
            <h2>{currentSong.title}</h2>
            <button className="artist-link" onClick={openArtist}>
              {artistName}
            </button>
          </div>
          {currentSong.mood && <MoodBadge mood={currentSong.mood} />}
        </div>

        <div className="now-playing-actions">
          <button
            type="button"
            className="chip-action"
            aria-pressed={liked}
            aria-label={liked ? "Remove from Liked Songs" : "Like this song"}
            onClick={() => toggleLike(currentSong)}
          >
            <Heart size={16} color={liked ? "var(--accent-bright)" : "currentColor"} fill={liked ? "var(--accent-bright)" : "none"} />
            {liked ? "Liked" : "Like"}
          </button>
          <button
            type="button"
            className="chip-action"
            onClick={() => setAddToPlaylistTrack(currentSong)}
          >
            <Plus size={16} /> Add to playlist
          </button>
        </div>

        <div className="now-playing-controls">
          <div className="progress-row">
            <span className="time">{formatSec(currentTime)}</span>
            <RangeSlider value={currentTime} max={duration || 100} onChange={seek} label="Seek" />
            <span className="time">{formatSec(duration)}</span>
          </div>

          <div className="transport-row">
            <button
              className={`transport-btn transport-mode${shuffle ? " active" : ""}`}
              aria-label={shuffle ? "Shuffle on" : "Shuffle off"}
              aria-pressed={shuffle}
              onClick={toggleShuffle}
            >
              <Shuffle size={20} />
            </button>
            <button className="transport-btn" aria-label="Previous" onClick={previous}>
              <SkipBack size={22} fill="currentColor" />
            </button>
            <button className="transport-play" aria-label={isPlaying ? "Pause" : "Play"} onClick={togglePlay}>
              {isPlaying ? <Pause size={28} fill="currentColor" /> : <Play size={28} fill="currentColor" className="play-nudge" />}
            </button>
            <button className="transport-btn" aria-label="Next" onClick={next}>
              <SkipForward size={22} fill="currentColor" />
            </button>
            <button
              className={`transport-btn transport-mode${repeat !== "off" ? " active" : ""}`}
              aria-label={REPEAT_LABELS[repeat]}
              aria-pressed={repeat !== "off"}
              onClick={cycleRepeat}
            >
              {repeat === "one" ? <Repeat1 size={20} /> : <Repeat size={20} />}
            </button>
          </div>

          <div className="volume-row">
            <button className="btn-icon" aria-label={muted ? "Unmute" : "Mute"} onClick={toggleMute}>
              <VolumeIcon size={20} />
            </button>
            <RangeSlider
              value={effectiveVolume}
              max={1}
              onChange={setVolume}
              variant="volume"
              label="Volume"
            />
          </div>
        </div>

        <NowPlayingDetails />
      </section>

      {lyricsOpen && (
        <div
          className="modal-backdrop lyrics-backdrop"
          role="presentation"
          onClick={() => setLyricsOpen(false)}
        >
          <div
            className="modal-card lyrics-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Lyrics"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="dialog-head">
              <div>
                <h3 className="modal-title">Lyrics</h3>
                <div className="sub-title">
                  {currentSong.title} · {artistName}
                </div>
              </div>
              <button
                className="btn-icon"
                aria-label="Close lyrics"
                onClick={() => setLyricsOpen(false)}
              >
                <X size={18} />
              </button>
            </div>
            <LyricsPanel song={currentSong} className="lyrics-panel-modal" />
          </div>
        </div>
      )}
    </>
  );
}
