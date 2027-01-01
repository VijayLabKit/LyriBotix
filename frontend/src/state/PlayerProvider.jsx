import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PlayerContext } from "../hooks/usePlayer";
import { getMusicRecommendations, getQueueRecommendations, logMusicEvent } from "../api";
import { extractList } from "../utils/song";
import {
  addToManualQueue,
  appendAutofill,
  buildQueue,
  getUpNext,
  pickNext,
  previousFromHistory,
  removeFromManualQueue,
  titleKey,
  trackId,
} from "../utils/queue";

const PLAYBACK_STORAGE_KEY = "lyribotix_playback_state";

function getSrc(song) {
  return song?.audio_url || song?.preview_url || song?.audio || "";
}

function playbackStorageKey() {
  try {
    const raw = localStorage.getItem("lyribotix_user");
    const user = raw ? JSON.parse(raw) : null;
    const id = user?.id || user?._id;
    return id ? `${PLAYBACK_STORAGE_KEY}:${id}` : PLAYBACK_STORAGE_KEY;
  } catch {
    return PLAYBACK_STORAGE_KEY;
  }
}

function loadSavedPlayback() {
  try {
    const raw = localStorage.getItem(playbackStorageKey());
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!data?.song || !trackId(data.song)) return null;
    return data;
  } catch {
    return null;
  }
}

export default function PlayerProvider({ children, onTrackPlayed }) {
  const audioRef = useRef(null);
  const [initialPlayback] = useState(loadSavedPlayback);
  const [currentSong, setCurrentSong] = useState(() => initialPlayback?.song || null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [queue, setQueue] = useState(() =>
    Array.isArray(initialPlayback?.queue) ? initialPlayback.queue : []
  );
  const [manualQueue, setManualQueue] = useState(() =>
    Array.isArray(initialPlayback?.manualQueue) ? initialPlayback.manualQueue : []
  );
  const [history, setHistory] = useState(() =>
    Array.isArray(initialPlayback?.history) ? initialPlayback.history : []
  );
  const [autofillLoading, setAutofillLoading] = useState(false);
  const [currentTime, setCurrentTime] = useState(() =>
    Math.max(0, Number(initialPlayback?.currentTime) || 0)
  );
  const [duration, setDuration] = useState(0);
  const [shuffle, setShuffle] = useState(Boolean(initialPlayback?.shuffle));
  const [repeat, setRepeat] = useState(initialPlayback?.repeat || "off");

  // Refs keep async callbacks (next / autofill / logging) on fresh values.
  const queueRef = useRef(Array.isArray(initialPlayback?.queue) ? initialPlayback.queue : []);
  const manualRef = useRef(Array.isArray(initialPlayback?.manualQueue) ? initialPlayback.manualQueue : []);
  const historyRef = useRef(Array.isArray(initialPlayback?.history) ? initialPlayback.history : []);
  const currentRef = useRef(initialPlayback?.song || null);
  const timeRef = useRef(Math.max(0, Number(initialPlayback?.currentTime) || 0));
  const durationRef = useRef(0);
  const shuffleRef = useRef(Boolean(initialPlayback?.shuffle));
  const repeatRef = useRef(initialPlayback?.repeat || "off");
  const searchQueueRef = useRef(false);
  const completedRef = useRef(false);
  const pendingSeekRef = useRef(Math.max(0, Number(initialPlayback?.currentTime) || 0));
  const restoringRef = useRef(Boolean(initialPlayback?.song));
  const lastSavedRef = useRef(0);
  const sessionPlayedIdsRef = useRef(new Set());
  const sessionPlayedTitlesRef = useRef(new Set());
  const autofillInFlightRef = useRef(false);
  const pendingAutofillRef = useRef(null);
  const autofillRef = useRef(null);

  useEffect(() => { queueRef.current = queue; }, [queue]);
  useEffect(() => { manualRef.current = manualQueue; }, [manualQueue]);
  useEffect(() => { historyRef.current = history; }, [history]);
  useEffect(() => { shuffleRef.current = shuffle; }, [shuffle]);
  useEffect(() => { repeatRef.current = repeat; }, [repeat]);
  useEffect(() => { timeRef.current = currentTime; }, [currentTime]);
  useEffect(() => { durationRef.current = duration; }, [duration]);

  // Save the current song, queue and position so login resumes playback.
  const savePlayback = useCallback(() => {
    const song = currentRef.current;
    const key = playbackStorageKey();
    if (!song || !trackId(song)) {
      try { localStorage.removeItem(key); } catch { /* ignore */ }
      return;
    }
    try {
      localStorage.setItem(key, JSON.stringify({
        song,
        queue: queueRef.current.slice(0, 100),
        manualQueue: manualRef.current.slice(0, 50),
        history: historyRef.current.slice(-50),
        shuffle: shuffleRef.current,
        repeat: repeatRef.current,
        currentTime: Math.round(timeRef.current || 0),
        savedAt: Date.now(),
      }));
    } catch {
      // Storage can be full or blocked; playback must still work.
    }
  }, []);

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
    if (autofillInFlightRef.current) {
      pendingAutofillRef.current = song;
      return;
    }
    autofillInFlightRef.current = true;
    setAutofillLoading(true);
    try {
      let songs = [];
      const exclude = Array.from(sessionPlayedIdsRef.current);
      try {
        songs = extractList(await getQueueRecommendations(song, 10, exclude));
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
        const currentId = trackId(song);
        const currentKey = titleKey(song);
        const playedIds = sessionPlayedIdsRef.current;
        const playedTitles = sessionPlayedTitlesRef.current;
        // Exclude the current song, its versions/remixes and anything already
        // played this session.
        const fresh = songs.filter((item) => {
          const id = trackId(item);
          if (!id || id === currentId || playedIds.has(id)) return false;
          const key = titleKey(item);
          if (key && key === currentKey) return false;
          if (key && playedTitles.has(key)) return false;
          return true;
        });
        if (mixSearch) {
          // Next songs after a search follow the current song, not the other
          // search results. Recalculate after every skip or new search.
          const next = appendAutofill([song], fresh, max);
          queueRef.current = next;
          setQueue(next);
        } else {
          let base = queueRef.current;
          const index = base.findIndex((item) => trackId(item) === currentId);
          // Drop already played tracks when the queue is full so new tracks fit.
          if (base.length >= max && index > 0) base = base.slice(index);
          // Never add another version of a song that is already in the queue.
          const presentTitles = new Set(base.map(titleKey).filter(Boolean));
          const filtered = fresh.filter((item) => {
            const key = titleKey(item);
            return !key || !presentTitles.has(key);
          });
          const next = appendAutofill(base, filtered, max);
          if (next.length !== base.length || base !== queueRef.current) {
            queueRef.current = next;
            setQueue(next);
          }
        }
      }
    } finally {
      autofillInFlightRef.current = false;
      setAutofillLoading(false);
      const pending = pendingAutofillRef.current;
      if (pending) {
        pendingAutofillRef.current = null;
        autofillRef.current?.(pending);
      }
    }
  }, []);

  useEffect(() => {
    autofillRef.current = autofill;
  }, [autofill]);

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
      // After a search play, related songs follow the played song instead of
      // the other search results.
      const nextQueue = options.source === "search"
        ? buildQueue(song, null)
        : buildQueue(song, trackList);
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

      // Never continue with another version of the same song.
      const currentKey = titleKey(current);
      const pickDifferent = (res) => {
        if (!res.song) return res;
        const key = titleKey(res.song);
        if (!currentKey || !key || key !== currentKey) return res;
        const q = queueRef.current;
        const currentId = trackId(current);
        const fallback = q.find((item) => {
          const id = trackId(item);
          if (!id || id === currentId) return false;
          const k = titleKey(item);
          return !k || k !== currentKey;
        });
        if (fallback) return { ...res, song: fallback };
        return { ...res, song: null };
      };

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

      result = pickDifferent(result);

      // Never stop the music. If recommendations are not ready yet, replay a
      // different song from history and fetch more in the background.
      if (!result.song && auto) {
        const currentTitle = titleKey(current);
        const fallback = [...historyRef.current]
          .reverse()
          .find((item) => {
            const id = trackId(item);
            if (!id || id === trackId(current)) return false;
            const key = titleKey(item);
            return !currentTitle || !key || key !== currentTitle;
          });
        if (fallback) result = { ...result, song: fallback };
      }
      if (!result.song && auto) {
        result = { ...result, song: current };
        setTimeout(() => autofill(current), 2000);
      }

      if (result.manualQueue !== manualRef.current) {
        manualRef.current = result.manualQueue;
        setManualQueue(result.manualQueue);
      }

      if (!result.song) return;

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
      // Output level stays at 100% so only the device volume controls sound.
      audio.volume = 1;
      audio.muted = false;
      audio.src = src;
      const pendingSeek = pendingSeekRef.current;
      pendingSeekRef.current = 0;
      const start = () => {
        if (pendingSeek > 0) {
          try {
            const maxTime = Number.isFinite(audio.duration) && audio.duration > 0
              ? Math.max(0, audio.duration - 0.5)
              : pendingSeek;
            const target = Math.min(pendingSeek, maxTime);
            audio.currentTime = target;
            timeRef.current = target;
            setCurrentTime(target);
          } catch { /* ignore */ }
        }
        audio
          .play()
          .then(() => {
            restoringRef.current = false;
            setIsPlaying(true);
          })
          .catch(() => {
            setIsPlaying(false);
            // Browsers can block autoplay after login. Resume on the first tap or key.
            if (restoringRef.current) {
              const resume = () => {
                if (!restoringRef.current) return;
                restoringRef.current = false;
                audio.volume = 1;
                audio.muted = false;
                audio.play().then(() => setIsPlaying(true)).catch(() => {});
              };
              window.addEventListener("pointerdown", resume, { once: true });
              window.addEventListener("keydown", resume, { once: true });
            }
          });
      };
      if (audio.readyState >= 1) start();
      else audio.addEventListener("loadedmetadata", start, { once: true });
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
      } catch {
        // Media metadata unsupported
      }
    }
  }, [currentSong]);

  // Register lock-screen / headphone controls once so they keep working after
  // the phone sleeps or the page stays idle for a long time.
  useEffect(() => {
    if (!("mediaSession" in navigator)) return undefined;
    const audio = audioRef.current;
    if (!audio) return undefined;
    const setHandler = (name, handler) => {
      try {
        navigator.mediaSession.setActionHandler(name, handler);
      } catch {
        // This action is not supported by the browser
      }
    };
    const resume = () => {
      if (!audio.src) return;
      audio.volume = 1;
      audio.muted = false;
      const go = () => audio.play().then(() => setIsPlaying(true)).catch(() => { try { audio.load(); audio.play().then(() => setIsPlaying(true)).catch(() => {}); } catch { /* ignore */ } });
      try {
        const attempt = audio.play();
        if (attempt && typeof attempt.catch === "function") attempt.catch(() => { setIsPlaying(false); go(); });
      } catch {
        go();
      }
    };
    const pause = () => {
      audio.pause();
      setIsPlaying(false);
    };
    setHandler("play", resume);
    setHandler("pause", pause);
    setHandler("nexttrack", () => {
      handlersRef.current.next().catch(() => {});
    });
    setHandler("previoustrack", () => handlersRef.current.previous());
    setHandler("seekbackward", (details) => {
      const delta = Number(details?.seekOffset) || 10;
      audio.currentTime = Math.max(0, audio.currentTime - delta);
    });
    setHandler("seekforward", (details) => {
      const delta = Number(details?.seekOffset) || 10;
      audio.currentTime = Math.min(audio.duration || audio.currentTime + delta, audio.currentTime + delta);
    });
    setHandler("seekto", (details) => {
      if (typeof details?.seekTime === "number") audio.currentTime = details.seekTime;
    });
    return () => {
      for (const name of ["play", "pause", "nexttrack", "previoustrack", "seekbackward", "seekforward", "seekto"]) {
        try { navigator.mediaSession.setActionHandler(name, null); } catch { /* ignore */ }
      }
    };
  }, []);

  // Tell the lock screen and headphones whether audio is playing.
  useEffect(() => {
    if (!("mediaSession" in navigator)) return;
    try {
      navigator.mediaSession.playbackState = isPlaying ? "playing" : "paused";
    } catch {
      // Ignore unsupported playbackState
    }
  }, [isPlaying]);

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

  // Keep the element volume at 100% and never muted: device volume is the only control.
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return undefined;
    audio.volume = 1;
    audio.muted = false;
    const onVolumeChange = () => {
      if (audio.volume !== 1) audio.volume = 1;
      if (audio.muted) audio.muted = false;
    };
    audio.addEventListener("volumechange", onVolumeChange);
    return () => audio.removeEventListener("volumechange", onVolumeChange);
  }, []);

  // Remember everything played this session so related songs do not repeat it.
  useEffect(() => {
    const id = trackId(currentSong);
    if (id) sessionPlayedIdsRef.current.add(id);
    const key = titleKey(currentSong);
    if (key) sessionPlayedTitlesRef.current.add(key);
  }, [currentSong]);

  // Persist playback so the next login continues from the same song and second.
  useEffect(() => {
    if (currentSong) savePlayback();
  }, [currentSong, savePlayback]);

  useEffect(() => {
    savePlayback();
  }, [queue, manualQueue, shuffle, repeat, savePlayback]);

  // Log listen time and save position when the app is closed or refreshed mid-track.
  useEffect(() => {
    const flush = () => {
      flushListen("silent");
      savePlayback();
    };
    const onVisibility = () => {
      if (document.hidden) savePlayback();
    };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onVisibility);
      savePlayback();
    };
  }, [flushListen, savePlayback]);

  const currentId = trackId(currentSong);
  const upNext = useMemo(
    () => getUpNext(queue, currentId, manualQueue, 5),
    [queue, currentId, manualQueue]
  );

  // Keep the queue filled ahead of time so music never stops at a song end,
  // even when the phone is locked and the tab is in the background.
  useEffect(() => {
    if (
      !currentSong ||
      queue.length === 0 ||
      upNext.length > 2 ||
      autofillLoading ||
      autofillInFlightRef.current
    ) {
      return undefined;
    }
    const timer = setTimeout(() => autofill(currentSong), 0);
    return () => clearTimeout(timer);
  }, [currentSong, queue.length, upNext.length, autofillLoading, autofill]);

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
        preload="auto"
        onTimeUpdate={() => {
          if (audioRef.current) {
            timeRef.current = audioRef.current.currentTime;
            setCurrentTime(audioRef.current.currentTime);
            const now = Date.now();
            if (now - lastSavedRef.current >= 5000) {
              lastSavedRef.current = now;
              savePlayback();
            }
          }
        }}
        playsInline
        onLoadedMetadata={() => {
          if (audioRef.current && Number.isFinite(audioRef.current.duration)) {
            durationRef.current = audioRef.current.duration;
            setDuration(audioRef.current.duration);
          }
        }}
        onPlay={() => setIsPlaying(true)}
        onPause={() => setIsPlaying(false)}
        onEnded={handleEnded}
        onError={() => {
          // A broken stream must not stop the queue.
          if (!currentRef.current) return;
          setTimeout(() => next({ auto: true }), 300);
        }}
      />
    </PlayerContext.Provider>
  );
}
