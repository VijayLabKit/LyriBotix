import { useCallback, useEffect, useRef, useState } from "react";
import { PlayerContext } from "../hooks/usePlayer";

function getSrc(song) {
  return song?.audio_url || song?.preview_url || song?.audio || "";
}

export default function PlayerProvider({ children, onTrackPlayed }) {
  // Single <audio> element mounted once for the entire app lifetime.
  const audioRef = useRef(null);
  const [currentSong, setCurrentSong] = useState(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [queue, setQueue] = useState([]);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolumeState] = useState(() => {
    const saved = Number(localStorage.getItem("lyribotix_volume"));
    return Number.isFinite(saved) && saved >= 0 && saved <= 1 ? saved : 0.85;
  });
  const [muted, setMuted] = useState(false);
  const [shuffle, setShuffle] = useState(false);
  const [repeat, setRepeat] = useState("off"); // "off" | "all" | "one"

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.volume = muted ? 0 : volume;
      audioRef.current.muted = muted;
    }
  }, [volume, muted]);

  const setVolume = useCallback((val) => {
    const clamped = Math.min(1, Math.max(0, Number(val) || 0));
    const rounded = Math.round(clamped * 100) / 100;
    setVolumeState(rounded);
    if (rounded > 0) setMuted(false);
    try {
      localStorage.setItem("lyribotix_volume", String(rounded));
    } catch {
      // ignore
    }
  }, []);

  const toggleMute = useCallback(() => setMuted((m) => !m), []);

  const playTrack = useCallback(
    (song, trackList = null) => {
      if (!song) return;
      setCurrentTime(0);
      setDuration(Number(song.duration || song.duration_seconds) || 0);
      setCurrentSong(song);
      setIsPlaying(Boolean(getSrc(song)));
      if (Array.isArray(trackList) && trackList.length > 0) {
        setQueue(trackList);
      } else {
        setQueue((prev) => {
          const id = song.id || song.song_id;
          if (!prev.some((s) => (s.id || s.song_id) === id)) {
            return [...prev, song];
          }
          return prev;
        });
      }
      onTrackPlayed?.(song);
    },
    [onTrackPlayed]
  );

  const next = useCallback(
    (options = {}) => {
      const auto = Boolean(options?.auto);
      if (!queue.length) return;
      const id = currentSong?.id || currentSong?.song_id;
      const index = queue.findIndex((s) => (s.id || s.song_id) === id);

      if (shuffle && queue.length > 1) {
        // Pick a random other track from the displayed list.
        let pick = index;
        for (let i = 0; i < 8 && pick === index; i += 1) {
          pick = Math.floor(Math.random() * queue.length);
        }
        if (pick === index) pick = (index + 1) % queue.length;
        playTrack(queue[pick]);
        return;
      }

      if (index >= 0 && index < queue.length - 1) {
        playTrack(queue[index + 1]);
      } else if (!auto || repeat === "all") {
        // Manual next always wraps; auto-advance only wraps when repeating all.
        playTrack(queue[0]);
      } else {
        setIsPlaying(false);
      }
    },
    [queue, currentSong, playTrack, shuffle, repeat]
  );

  const handleEnded = useCallback(() => {
    const audio = audioRef.current;
    if (repeat === "one" && currentSong) {
      setCurrentTime(0);
      if (audio && getSrc(currentSong)) {
        audio.currentTime = 0;
        audio
          .play()
          .then(() => setIsPlaying(true))
          .catch(() => setIsPlaying(false));
      }
      return;
    }
    next({ auto: true });
  }, [repeat, currentSong, next]);

  const toggleShuffle = useCallback(() => setShuffle((value) => !value), []);
  const cycleRepeat = useCallback(
    () => setRepeat((value) => (value === "off" ? "all" : value === "all" ? "one" : "off")),
    []
  );

  const previous = useCallback(() => {
    if (!queue.length) return;
    if (audioRef.current && audioRef.current.currentTime > 3) {
      audioRef.current.currentTime = 0;
      setCurrentTime(0);
      return;
    }
    const id = currentSong?.id || currentSong?.song_id;
    const index = queue.findIndex((s) => (s.id || s.song_id) === id);
    const target = index > 0 ? queue[index - 1] : queue[queue.length - 1];
    if (target) playTrack(target);
  }, [queue, currentSong, playTrack]);

  const togglePlay = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || !currentSong || !getSrc(currentSong)) return;
    if (isPlaying) {
      audio.pause();
      setIsPlaying(false);
    } else {
      audio
        .play()
        .then(() => setIsPlaying(true))
        .catch(() => setIsPlaying(false));
    }
  }, [isPlaying, currentSong]);

  const seek = useCallback((seconds) => {
    const audio = audioRef.current;
    if (!audio) return;
    const capped = Math.min(Math.max(0, Number(seconds) || 0), audio.duration || Number(seconds) || 0);
    audio.currentTime = capped;
    setCurrentTime(capped);
  }, []);

  // Keep Media Session handlers pointing at the latest queue / shuffle state.
  const handlersRef = useRef({ next, previous });
  useEffect(() => {
    handlersRef.current = { next, previous };
  }, [next, previous]);

  // Load & autoplay when the track changes (not when volume or queue changes).
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !currentSong) return;

    const src = getSrc(currentSong);

    if (src) {
      audio.src = src;
      audio.volume = muted ? 0 : volume;
      audio
        .play()
        .then(() => setIsPlaying(true))
        .catch(() => setIsPlaying(false));
    } else {
      audio.pause();
      audio.removeAttribute("src");
    }

    if ("mediaSession" in navigator) {
      try {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: currentSong.title || "Unknown Title",
          artist: currentSong.artist || "LyriBotix",
          album: currentSong.album || "LyriBotix",
          artwork: (currentSong.image || currentSong.image_url)
            ? [{ src: currentSong.image || currentSong.image_url, sizes: "500x500", type: "image/jpeg" }]
            : [],
        });
        navigator.mediaSession.setActionHandler("play", () => {
          audio.play().then(() => setIsPlaying(true)).catch(() => setIsPlaying(false));
        });
        navigator.mediaSession.setActionHandler("pause", () => {
          audio.pause();
          setIsPlaying(false);
        });
        navigator.mediaSession.setActionHandler("nexttrack", () => handlersRef.current.next());
        navigator.mediaSession.setActionHandler("previoustrack", () => handlersRef.current.previous());
        navigator.mediaSession.setActionHandler("stop", () => {
          audio.pause();
          setIsPlaying(false);
        });
      } catch {
        // Media Session unsupported or restricted
      }
    }
    // volume/muted are synced by their own effect; queue is read via callbacks.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentSong]);

  // Keyboard & hardware media shortcuts
  useEffect(() => {
    const onKeyDown = (e) => {
      const tag = document.activeElement?.tagName;
      if (["INPUT", "TEXTAREA", "SELECT"].includes(tag) || document.activeElement?.isContentEditable) {
        return;
      }

      if (e.key === "ArrowUp" || e.key === "AudioVolumeUp") {
        e.preventDefault();
        setVolume(volume + 0.05);
      } else if (e.key === "ArrowDown" || e.key === "AudioVolumeDown") {
        e.preventDefault();
        setVolume(volume - 0.05);
      } else if (e.key.toLowerCase() === "m" || e.key === "AudioVolumeMute") {
        toggleMute();
      } else if (e.code === "Space" || e.key === "MediaPlayPause") {
        if (tag === "BUTTON" || tag === "A") return;
        e.preventDefault();
        togglePlay();
      } else if (e.key === "MediaTrackNext") {
        e.preventDefault();
        next();
      } else if (e.key === "MediaTrackPrevious") {
        e.preventDefault();
        previous();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [volume, togglePlay, toggleMute, setVolume, next, previous]);

  const value = {
    currentSong,
    isPlaying,
    queue,
    currentTime,
    duration,
    volume,
    muted,
    shuffle,
    repeat,
    playTrack,
    togglePlay,
    next,
    previous,
    seek,
    setVolume,
    toggleMute,
    toggleShuffle,
    cycleRepeat,
  };

  return (
    <PlayerContext.Provider value={value}>
      {children}
      <audio
        ref={audioRef}
        preload="metadata"
        onTimeUpdate={() => {
          if (audioRef.current) setCurrentTime(audioRef.current.currentTime);
        }}
        onLoadedMetadata={() => {
          if (audioRef.current && Number.isFinite(audioRef.current.duration)) {
            setDuration(audioRef.current.duration);
          }
        }}
        onPlay={() => setIsPlaying(true)}
        onPause={() => setIsPlaying(false)}
        onEnded={handleEnded}
      />
    </PlayerContext.Provider>
  );
}
