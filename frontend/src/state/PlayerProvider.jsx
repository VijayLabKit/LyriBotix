import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PlayerContext } from "../hooks/usePlayer";
import { getMusicRecommendations, getQueueRecommendations, logMusicEvent } from "../api";
import { extractList } from "../utils/song";
import {
  addToManualQueue,
  appendAutofill,
  blendAutofill,
  buildQueue,
  getUpNext,
  pickNext,
  previousFromHistory,
  removeFromManualQueue,
  trackId,
} from "../utils/queue";

function getSrc(song) {
  return song?.audio_url || song?.preview_url || song?.audio || "";
}

export default function PlayerProvider({ children, onTrackPlayed }) {
  const audioRef = useRef(null);
  const [currentSong, setCurrentSong] = useState(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [queue, setQueue] = useState([]);
  const [manualQueue, setManualQueue] = useState([]);
  const [history, setHistory] = useState([]);
  const [autofillLoading, setAutofillLoading] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [shuffle, setShuffle] = useState(false);
  const [repeat, setRepeat] = useState("off");

  // Refs keep async callbacks (next / autofill / logging) on fresh values.
  const queueRef = useRef([]);
  const manualRef = useRef([]);
  const historyRef = useRef([]);
  const currentRef = useRef(null);
  const timeRef = useRef(0);
  const durationRef = useRef(0);
  const shuffleRef = useRef(false);
  const repeatRef = useRef("off");
  const searchQueueRef = useRef(false);
  const completedRef = useRef(false);

  useEffect(() => { queueRef.current = queue; }, [queue]);
  useEffect(() => { manualRef.current = manualQueue; }, [manualQueue]);
  useEffect(() => { historyRef.current = history; }, [history]);
  useEffect(() => { shuffleRef.current = shuffle; }, [shuffle]);
  useEffect(() => { repeatRef.current = repeat; }, [repeat]);
  useEffect(() => { timeRef.current = currentTime; }, [currentTime]);
  useEffect(() => { durationRef.current = duration; }, [duration]);

  // ── Event logging ──────────────────────────────────────────────────────────
  const logEvent = useCallback((eventType, song, extra = {}) => {
    if (!song) return;
    const dur = Number(song.duration_seconds ?? song.duration) || undefined;
    logMusicEvent({
      event_type: eventType,
      song_id: trackId(song),
      song_title: song.title || song.name || null,
      artist: song.artist || song.artist_name || null,
      genre: song.genre || null,
      language: song.language || null,
      mood: song.mood_tag || song.mood || null,
      tags: Array.isArray(song.tags) ? song.tags : null,
      image_url: song.image || song.image_url || null,
      audio_url: song.audio_url || song.preview_url || null,
      album: song.album || null,
      duration_seconds: dur || null,
      ...extra,
    })
      .then(() => {
        window.dispatchEvent(new Event("lyribotix:taste-updated"));
      })
      .catch(() => {
        // Playback must never stop because an analytics call failed.
      });
  }, []);

  const flushListen = useCallback((reason) => {
    const song = currentRef.current;
    if (!song) return;
    const seconds = Math.round(timeRef.current || 0);
    const total = durationRef.current || Number(song.duration_seconds || song.duration) || 0;
    if (seconds >= 1) {
      logEvent("song_listened", song, {
        listen_time_seconds: seconds,
        completion_rate: total > 0 ? Math.min(1, seconds / total) : undefined,
      });
    }
    // Skip = moved away before 30 seconds, unless the track finished naturally.
    if (reason === "skip" && !completedRef.current && seconds < 30) {
      logEvent("song_skipped", song, { listen_time_seconds: seconds });
    }
  }, [logEvent]);

  // ── Queue autofill from the recommendation engine ─────────────────────────
  const autofill = useCallback(async (song) => {
    if (!song) return;
    setAutofillLoading(true);
    try {
      let songs = [];
      try {
        songs = extractList(await getQueueRecommendations(song, 10));
      } catch {
        // Fall through to mood recommendations.
      }
      if (!songs.length) {
        try {
          const mood = String(song.mood_tag || song.mood || "calm").toLowerCase();
          songs = extractList(await getMusicRecommendations(mood, 10));
        } catch {
          // No network: the queue fallback still keeps playback going.
        }
      }
      if (songs.length) {
        const mixSearch = searchQueueRef.current;
        const max = mixSearch ? 60 : 30;
        let base = queueRef.current;
        const currentId = trackId(song);
        const index = base.findIndex((item) => trackId(item) === currentId);
        // Drop already played tracks when the queue is full so new tracks fit.
        if (base.length >= max && index > 0) base = base.slice(index);
        const next = mixSearch
          ? blendAutofill(base, songs, currentId, { every: 3, max })
          : appendAutofill(base, songs, max);
        if (next.length !== base.length || base !== queueRef.current) {
          queueRef.current = next;
          setQueue(next);
        }
      }
    } finally {
      setAutofillLoading(false);
    }
  }, []);

  // ── Track switching ────────────────────────────────────────────────────────
  const beginSong = useCallback((song, { pushHistory = true, source = "default", searchQuery = "", logPlay = true } = {}) => {
    const previous = currentRef.current;
    if (pushHistory && previous && trackId(previous) !== trackId(song)) {
      const nextHistory = [...historyRef.current, previous].slice(-100);
      historyRef.current = nextHistory;
      setHistory(nextHistory);
    }
    completedRef.current = false;
    timeRef.current = 0;
    setCurrentTime(0);
    setDuration(Number(song.duration_seconds ?? song.duration) || 0);
    currentRef.current = song;
    setCurrentSong(song);
    setIsPlaying(Boolean(getSrc(song)));
    if (logPlay) {
      if (source === "search") {
        logEvent("search_then_play", song, { search_query: searchQuery || null });
      }
      logEvent("song_played", song, {
        search_query: source === "search" ? searchQuery || null : null,
      });
    }
    onTrackPlayed?.(song);
    // Always top up the queue with related recommendations.
    autofill(song);
  }, [autofill, logEvent, onTrackPlayed]);

  const playTrack = useCallback(
    (song, trackList = null, options = {}) => {
      if (!song) return;
      searchQueueRef.current = options.source === "search";
      const current = currentRef.current;
      if (current && trackId(current) === trackId(song)) {
        // Replaying the same track: restart and log a replay event.
        logEvent("song_replayed", song, { listen_time_seconds: Math.round(timeRef.current || 0) });
        completedRef.current = false;
        setCurrentTime(0);
        const audio = audioRef.current;
        if (audio) {
          try { audio.currentTime = 0; } catch { /* ignore */ }
          if (getSrc(song)) {
            audio.play().then(() => setIsPlaying(true)).catch(() => setIsPlaying(false));
          }
        }
        return;
      }
      flushListen("skip");
      const nextQueue = buildQueue(song, trackList);
      queueRef.current = nextQueue;
      setQueue(nextQueue);
      beginSong(song, {
        pushHistory: true,
        source: options.source || "default",
        searchQuery: options.searchQuery || "",
      });
    },
    [beginSong, flushListen, logEvent]
  );

  const playFromQueue = useCallback(
    (song) => {
      if (!song) return;
      const current = currentRef.current;
      if (current && trackId(current) === trackId(song)) return;
      flushListen("skip");
      // Remove it from the manual queue if it lives there.
      const nextManual = removeFromManualQueue(manualRef.current, song);
      manualRef.current = nextManual;
      setManualQueue(nextManual);
      beginSong(song, { pushHistory: true });
    },
    [beginSong, flushListen]
  );

  const next = useCallback(
    async (options = {}) => {
      const auto = Boolean(options?.auto);
      const current = currentRef.current;
      if (!current) return;

      let result = pickNext({
        queue: queueRef.current,
        currentId: trackId(current),
        manualQueue: manualRef.current,
        shuffle: shuffleRef.current,
        repeat: repeatRef.current,
        auto,
      });

      // End of queue: fetch related recommendations and continue.
      if (!result.song && auto) {
        await autofill(current);
        result = pickNext({
          queue: queueRef.current,
          currentId: trackId(current),
          manualQueue: manualRef.current,
          shuffle: shuffleRef.current,
          repeat: repeatRef.current,
          auto,
        });
      }

      // Never stop at the end of a queue: wrap around until the user stops or changes it.
      if (!result.song && auto && queueRef.current.length) {
        const q = queueRef.current;
        const currentId = trackId(current);
        const index = q.findIndex((item) => trackId(item) === currentId);
        const nextSong = q.length === 1 ? q[0] : q[(index + 1 + q.length) % q.length];
        result = { ...result, song: nextSong, wrapped: true };
      }

      if (result.manualQueue !== manualRef.current) {
        manualRef.current = result.manualQueue;
        setManualQueue(result.manualQueue);
      }

      if (!result.song) {
        if (auto) setIsPlaying(false);
        return;
      }

      flushListen("skip");
      beginSong(result.song, { pushHistory: true });
    },
    [autofill, beginSong, flushListen]
  );

  const handleEnded = useCallback(() => {
    const audio = audioRef.current;
    const song = currentRef.current;
    if (repeatRef.current === "one" && song) {
      logEvent("song_replayed", song, { completion_rate: 1 });
      completedRef.current = false;
      setCurrentTime(0);
      if (audio) {
        try { audio.currentTime = 0; } catch { /* ignore */ }
        if (getSrc(song)) {
          audio.play().then(() => setIsPlaying(true)).catch(() => setIsPlaying(false));
        }
      }
      return;
    }
    completedRef.current = true;
    if (song) {
      logEvent("song_completed", song, {
        completion_rate: 1,
        listen_time_seconds: Math.round(durationRef.current || Number(song.duration_seconds || song.duration) || 0),
      });
    }
    next({ auto: true });
  }, [logEvent, next]);

  const toggleShuffle = useCallback(() => setShuffle((value) => !value), []);
  const cycleRepeat = useCallback(
    () => setRepeat((value) => (value === "off" ? "all" : value === "all" ? "one" : "off")),
    []
  );

  const previous = useCallback(() => {
    const audio = audioRef.current;
    if (audio && audio.currentTime > 3) {
      audio.currentTime = 0;
      timeRef.current = 0;
      setCurrentTime(0);
      return;
    }
    const current = currentRef.current;
    if (!current) return;
    // Previous follows real listening history, not the queue list.
    const { song, history: nextHistory } = previousFromHistory(historyRef.current, trackId(current));
    if (!song) {
      if (audio) {
        try { audio.currentTime = 0; } catch { /* ignore */ }
        setCurrentTime(0);
      }
      return;
    }
    historyRef.current = nextHistory;
    setHistory(nextHistory);
    flushListen("silent");
    beginSong(song, { pushHistory: false });
  }, [beginSong, flushListen]);

  const togglePlay = useCallback(() => {
    const audio = audioRef.current;
    const song = currentRef.current;
    if (!audio || !song || !getSrc(song)) return;
    if (isPlaying) {
      audio.pause();
      setIsPlaying(false);
      const seconds = Math.round(timeRef.current || 0);
      if (seconds >= 1) logEvent("song_listened", song, { listen_time_seconds: seconds });
    } else {
      audio
        .play()
        .then(() => setIsPlaying(true))
        .catch(() => setIsPlaying(false));
    }
  }, [isPlaying, logEvent]);

  const seek = useCallback((seconds) => {
    const audio = audioRef.current;
    if (!audio) return;
    const capped = Math.min(Math.max(0, Number(seconds) || 0), audio.duration || Number(seconds) || 0);
    audio.currentTime = capped;
    timeRef.current = capped;
    setCurrentTime(capped);
  }, []);

  const addToQueue = useCallback((song) => {
    if (!song) return;
    const nextManual = addToManualQueue(manualRef.current, song, "add");
    manualRef.current = nextManual;
    setManualQueue(nextManual);
  }, []);

  const playNext = useCallback((song) => {
    if (!song) return;
    const nextManual = addToManualQueue(manualRef.current, song, "next");
    manualRef.current = nextManual;
    setManualQueue(nextManual);
  }, []);

  const removeFromQueue = useCallback((song) => {
    if (!song) return;
    const id = trackId(song);
    const nextManual = removeFromManualQueue(manualRef.current, song);
    manualRef.current = nextManual;
    setManualQueue(nextManual);
    if (!nextManual.some((s) => trackId(s) === id)) {
      const nextQueue = queueRef.current.filter((s) => trackId(s) !== id);
      queueRef.current = nextQueue;
      setQueue(nextQueue);
    }
  }, []);

  const clearQueue = useCallback(() => {
    manualRef.current = [];
    setManualQueue([]);
  }, []);

  // Keep Media Session handlers pointing at the latest queue / shuffle state.
  const handlersRef = useRef({ next, previous });
  useEffect(() => {
    handlersRef.current = { next, previous };
  }, [next, previous]);

  // Load & autoplay when the track changes (not when the queue changes).
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !currentSong) return;

    const src = getSrc(currentSong);

    if (src) {
      audio.src = src;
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
  }, [currentSong]);

  // Keyboard & hardware media shortcuts
  useEffect(() => {
    const onKeyDown = (e) => {
      const tag = document.activeElement?.tagName;
      if (["INPUT", "TEXTAREA", "SELECT"].includes(tag) || document.activeElement?.isContentEditable) {
        return;
      }

      if (e.code === "Space" || e.key === "MediaPlayPause") {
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
  }, [togglePlay, next, previous]);

  // Log listen time when the app is closed or refreshed mid-track.
  useEffect(() => {
    const flush = () => flushListen("silent");
    window.addEventListener("pagehide", flush);
    return () => window.removeEventListener("pagehide", flush);
  }, [flushListen]);

  const currentId = trackId(currentSong);
  const upNext = useMemo(
    () => getUpNext(queue, currentId, manualQueue, 5),
    [queue, currentId, manualQueue]
  );

  // Up Next must never be empty: top it up from recommendations when needed.
  useEffect(() => {
    if (!currentSong || upNext.length > 0 || autofillLoading) return undefined;
    const timer = setTimeout(() => autofill(currentSong), 0);
    return () => clearTimeout(timer);
  }, [currentSong, upNext.length, autofillLoading, autofill]);

  const value = {
    currentSong,
    isPlaying,
    queue,
    manualQueue,
    history,
    upNext,
    autofillLoading,
    currentTime,
    duration,
    shuffle,
    repeat,
    playTrack,
    playFromQueue,
    addToQueue,
    playNext,
    removeFromQueue,
    clearQueue,
    togglePlay,
    next,
    previous,
    seek,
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
          if (audioRef.current) {
            timeRef.current = audioRef.current.currentTime;
            setCurrentTime(audioRef.current.currentTime);
          }
        }}
        onLoadedMetadata={() => {
          if (audioRef.current && Number.isFinite(audioRef.current.duration)) {
            durationRef.current = audioRef.current.duration;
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
