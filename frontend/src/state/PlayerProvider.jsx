import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PlayerContext } from "../hooks/usePlayer";
import { getMusicRecommendations, getQueueRecommendations, getToken, getTrack, logMusicEvent } from "../api";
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

function sessionMoodOf(song) {
  return String(song?.mood_tag || song?.mood || "calm").trim().toLowerCase() || "calm";
}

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
    const removedSources = new Set(["youtube", "jamendo", "audius"]);
    if (removedSources.has(data.song.source) || data.song.stream_type === "embed") {
      localStorage.removeItem(playbackStorageKey());
      return null;
    }
    for (const key of ["queue", "manualQueue", "history"]) {
      if (Array.isArray(data[key])) {
        data[key] = data[key].filter(
          (item) =>
            item &&
            !removedSources.has(item.source) &&
            item.stream_type !== "embed"
        );
      }
    }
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
  const [isLoading, setIsLoading] = useState(false);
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
  const sessionMoodRef = useRef(sessionMoodOf(initialPlayback?.song));
  const completedRef = useRef(false);
  const pendingSeekRef = useRef(Math.max(0, Number(initialPlayback?.currentTime) || 0));
  const restoringRef = useRef(Boolean(initialPlayback?.song));
  const lastSavedRef = useRef(0);
  const sessionPlayedIdsRef = useRef(new Set());
  const sessionPlayedTitlesRef = useRef(new Set());
  const autofillInFlightRef = useRef(false);
  const pendingAutofillRef = useRef(null);
  const autofillRef = useRef(null);
  const prefetchedUrlsRef = useRef(new Map());
  const prefetchInFlightRef = useRef(new Set());
  const errorRetriesRef = useRef(0);
  const wantPlayingRef = useRef(false);
  const suppressPauseRef = useRef(false);
  const startedSongRef = useRef(null);
  const audioEventLogRef = useRef([]);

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
    if (!getToken() || !song || !trackId(song)) {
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

  // ── Audio diagnostics ──────────────────────────────────────────────────────
  // Ring buffer of the last audio events so background pauses can be traced:
  // position === duration/ended means between songs; mid-song means a stall or
  // network error. Also visible as window.__lbAudioLog in DevTools.
  const logAudioEvent = useCallback((event, extra = {}) => {
    const song = currentRef.current;
    const entry = {
      event,
      at: new Date().toISOString(),
      songId: trackId(song),
      position: Math.round(timeRef.current || 0),
      hidden: typeof document !== "undefined" ? document.hidden : false,
      ...extra,
    };
    const log = audioEventLogRef.current;
    log.push(entry);
    if (log.length > 120) log.shift();
    if (typeof window !== "undefined") window.__lbAudioLog = log;
    console.debug("[audio]", event, entry);
  }, []);

  // Fetch a fresh stream URL ahead of time so the next song can start from
  // the "ended" event without waiting for a network round trip.
  const prefetchStreamUrl = useCallback((song) => {
    if (!song) return;
    const id = trackId(song);
    if (!id) return;
    const cached = prefetchedUrlsRef.current.get(id);
    if (cached && Date.now() - cached.fetchedAt < 10 * 60 * 1000) return;
    if (prefetchInFlightRef.current.has(id)) return;
    prefetchInFlightRef.current.add(id);
    getTrack(id)
      .then((fresh) => {
        const url = fresh?.audio_url || fresh?.preview_url || "";
        if (!url) return;
        prefetchedUrlsRef.current.set(id, { url, fetchedAt: Date.now() });
        if (prefetchedUrlsRef.current.size > 40) {
          const oldest = prefetchedUrlsRef.current.keys().next().value;
          prefetchedUrlsRef.current.delete(oldest);
        }
      })
      .catch(() => {})
      .finally(() => {
        prefetchInFlightRef.current.delete(id);
      });
  }, []);

  // Single entry point for loading a direct-audio song into the persistent
  // <audio> element. Called synchronously from track changes and from the
  // "ended" handler so playback does not wait for React to paint.
  const loadAudioForSong = useCallback(
    (song, { position = null, autoplay = true, usePrefetch = true } = {}) => {
      const audio = audioRef.current;
      if (!audio || !song) return;
      const id = trackId(song);
      const prefetched = prefetchedUrlsRef.current.get(id);
      const src = (usePrefetch && prefetched?.url) || getSrc(song) || prefetched?.url || "";
      if (!src) {
        wantPlayingRef.current = false;
        audio.pause();
        audio.removeAttribute("src");
        startedSongRef.current = null;
        setIsPlaying(false);
        setIsLoading(false);
        return;
      }
      startedSongRef.current = id;
      pendingSeekRef.current = position == null ? 0 : Math.max(0, Number(position) || 0);
      wantPlayingRef.current = Boolean(autoplay);
      suppressPauseRef.current = true;
      try {
        audio.pause();
      } catch {
        // ignore
      }
      audio.volume = 1;
      audio.muted = false;
      audio.preload = "auto";
      audio.src = src;
      try {
        audio.load();
      } catch {
        // ignore
      }
      if (autoplay) {
        setIsPlaying(true);
        setIsLoading(true);
        const attempt = audio.play();
        if (attempt && typeof attempt.then === "function") {
          attempt
            .then(() => {
              suppressPauseRef.current = false;
              restoringRef.current = false;
              setIsPlaying(true);
              setIsLoading(false);
            })
            .catch(() => {
              suppressPauseRef.current = false;
              setIsPlaying(false);
              setIsLoading(false);
              // Browsers can block autoplay after login. Resume on the first tap or key.
              if (restoringRef.current) {
                const resume = () => {
                  if (!restoringRef.current) return;
                  restoringRef.current = false;
                  wantPlayingRef.current = true;
                  audio.volume = 1;
                  audio.muted = false;
                  audio.play().then(() => setIsPlaying(true)).catch(() => {});
                };
                window.addEventListener("pointerdown", resume, { once: true });
                window.addEventListener("keydown", resume, { once: true });
              }
            });
        }
      } else {
        suppressPauseRef.current = false;
        setIsPlaying(false);
        setIsLoading(false);
      }
    },
    []
  );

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
      const mood = sessionMoodRef.current || sessionMoodOf(song);
      try {
        songs = extractList(await getQueueRecommendations({ ...song, mood_tag: mood }, 10, exclude));
      } catch {
        // Fall through to mood recommendations.
      }
      if (!songs.length) {
        try {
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
    errorRetriesRef.current = 0;
    timeRef.current = 0;
    setCurrentTime(0);
    setDuration(Number(song.duration_seconds ?? song.duration) || 0);
    setIsLoading(true);
    currentRef.current = song;
    setCurrentSong(song);
    // Start the audio synchronously, even when called from the "ended" event,
    // so the next song never waits for a React render or a timer.
    loadAudioForSong(song, { position: 0, autoplay: true, usePrefetch: true });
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
  }, [autofill, loadAudioForSong, logEvent, onTrackPlayed]);

  const playTrack = useCallback(
    (song, trackList = null, options = {}) => {
      if (!song) return;
      void trackList;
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
      // A chosen song sets the session mood. Rebuild the autofilled queue
      // around that mood and keep anything the user added manually.
      sessionMoodRef.current = sessionMoodOf(song);
      searchQueueRef.current = true;
      const nextQueue = buildQueue(song, null);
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
      sessionMoodRef.current = sessionMoodOf(song);
      searchQueueRef.current = true;
      const nextQueue = buildQueue(song, null);
      queueRef.current = nextQueue;
      setQueue(nextQueue);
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

  // Synchronous next-track pick from the refs. No network, no timers, no
  // React state, so it can run directly inside the audio "ended" event.
  const pickNextSync = useCallback((current, { auto = true } = {}) => {
    if (!current) return { song: null };
    let result = pickNext({
      queue: queueRef.current,
      currentId: trackId(current),
      manualQueue: manualRef.current,
      shuffle: shuffleRef.current,
      repeat: repeatRef.current,
      auto,
    });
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
    result = pickDifferent(result);
    if (!result.song && auto && queueRef.current.length) {
      const q = queueRef.current;
      const currentId = trackId(current);
      const index = q.findIndex((item) => trackId(item) === currentId);
      const nextSong = q.length === 1 ? q[0] : q[(index + 1 + q.length) % q.length];
      result = pickDifferent({ ...result, song: nextSong, wrapped: true });
    }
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
    return result;
  }, []);

  const handleEnded = useCallback(() => {
    const song = currentRef.current;
    if (repeatRef.current === "one" && song) {
      logEvent("song_replayed", song, { completion_rate: 1 });
      completedRef.current = false;
      errorRetriesRef.current = 0;
      setCurrentTime(0);
      loadAudioForSong(song, { position: 0, autoplay: true, usePrefetch: true });
      return;
    }
    completedRef.current = true;
    if (song) {
      logEvent("song_completed", song, {
        completion_rate: 1,
        listen_time_seconds: Math.round(durationRef.current || Number(song.duration_seconds || song.duration) || 0),
      });
    }
    errorRetriesRef.current = 0;
    const current = currentRef.current;
    if (!current) return;
    // Direct start from the ended event: no await, no state wait.
    const result = pickNextSync(current, { auto: true });
    if (result?.manualQueue && result.manualQueue !== manualRef.current) {
      manualRef.current = result.manualQueue;
      setManualQueue(result.manualQueue);
    }
    if (result?.song) {
      beginSong(result.song, { pushHistory: true });
      return;
    }
    // Queue is empty: fetch related songs, then continue.
    next({ auto: true }).catch(() => {});
  }, [beginSong, loadAudioForSong, logEvent, next, pickNextSync]);

  // Network / expired-URL recovery: refresh the stream URL from the backend and
  // resume from the same position. After three failed attempts, skip the track.
  const handleAudioError = useCallback(() => {
    const audio = audioRef.current;
    const song = currentRef.current;
    if (!audio || !song) return;
    const position = Math.max(0, Number(timeRef.current || audio.currentTime || 0) || 0);
    logAudioEvent("error", {
      code: audio.error?.code ?? null,
      message: audio.error?.message ?? null,
      attempt: errorRetriesRef.current + 1,
    });
    if (errorRetriesRef.current >= 3) {
      errorRetriesRef.current = 0;
      next({ auto: true }).catch(() => {});
      return;
    }
    errorRetriesRef.current += 1;
    const attemptNumber = errorRetriesRef.current;
    const songId = trackId(song);
    const retry = (url) => {
      if (trackId(currentRef.current) !== songId) return;
      const retrySong = url ? { ...song, audio_url: url, preview_url: url } : song;
      currentRef.current = retrySong;
      if (url) prefetchedUrlsRef.current.set(songId, { url, fetchedAt: Date.now() });
      logAudioEvent("retry", { attempt: attemptNumber, position: Math.round(position) });
      loadAudioForSong(retrySong, { position, autoplay: true, usePrefetch: false });
    };
    if (!navigator.onLine) {
      // Offline: retry the same URL at the same position shortly.
      setTimeout(() => retry(""), 800 * attemptNumber);
      return;
    }
    getTrack(songId)
      .then((fresh) => {
        const url = fresh?.audio_url || fresh?.preview_url || "";
        retry(url);
      })
      .catch(() => {
        // Could not refresh the URL (network error). Retry the existing URL.
        setTimeout(() => retry(""), 800 * attemptNumber);
      });
  }, [loadAudioForSong, logAudioEvent, next]);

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
    if (!audio || !song) return;
    if (isPlaying) {
      wantPlayingRef.current = false;
      audio.pause();
      setIsPlaying(false);
      setIsLoading(false);
      const seconds = Math.round(timeRef.current || 0);
      if (seconds >= 1) logEvent("song_listened", song, { listen_time_seconds: seconds });
    } else {
      wantPlayingRef.current = true;
      if (!audio.src || audio.error) {
        errorRetriesRef.current = 0;
        loadAudioForSong(song, { position: timeRef.current || 0, autoplay: true, usePrefetch: true });
        return;
      }
      setIsLoading(true);
      audio
        .play()
        .then(() => {
          setIsPlaying(true);
          setIsLoading(false);
        })
        .catch(() => {
          setIsPlaying(false);
          setIsLoading(false);
          // The stream URL may have expired while paused; refresh and resume.
          errorRetriesRef.current = 0;
          handleAudioError();
        });
    }
  }, [handleAudioError, isPlaying, loadAudioForSong, logEvent]);

  const seek = useCallback((seconds) => {
    const audio = audioRef.current;
    if (!audio) return;
    const capped = Math.min(Math.max(0, Number(seconds) || 0), audio.duration || Number(seconds) || 0);
    try {
      audio.currentTime = capped;
    } catch {
      // Metadata may not be loaded yet; store the position for loadedmetadata.
      pendingSeekRef.current = capped;
    }
    timeRef.current = capped;
    setCurrentTime(capped);
    if ("mediaSession" in navigator && Number.isFinite(audio.duration) && audio.duration > 0) {
      try {
        navigator.mediaSession.setPositionState({
          duration: audio.duration,
          playbackRate: 1,
          position: Math.min(capped, audio.duration),
        });
      } catch {
        // Ignore unsupported position state.
      }
    }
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
  const handlersRef = useRef({ next, previous, seek, handleAudioError });
  useEffect(() => {
    handlersRef.current = { next, previous, seek, handleAudioError };
  }, [next, previous, seek, handleAudioError]);

  // Restore saved playback once on mount into the persistent audio element.
  useEffect(() => {
    const song = currentRef.current;
    if (!song) return;
    if (startedSongRef.current === trackId(song)) return;
    loadAudioForSong(song, {
      position: pendingSeekRef.current,
      autoplay: true,
      usePrefetch: false,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Track changes only update metadata here. Audio loading is done
  // synchronously by loadAudioForSong (from beginSong / ended), so the
  // persistent <audio> element is never recreated or waited on.
  useEffect(() => {
    if (!currentSong) return;
    if (startedSongRef.current !== trackId(currentSong)) {
      // Safety net for any state change that did not go through beginSong.
      loadAudioForSong(currentSong, { position: pendingSeekRef.current, autoplay: true, usePrefetch: true });
    }

    if ("mediaSession" in navigator) {
      try {
        const artworkUrl = currentSong.image || currentSong.image_url;
        navigator.mediaSession.metadata = new MediaMetadata({
          title: currentSong.title || "Unknown Title",
          artist: currentSong.artist || "LyriBotix",
          album: currentSong.album || "LyriBotix",
          artwork: artworkUrl
            ? [
                { src: artworkUrl, sizes: "96x96", type: "image/jpeg" },
                { src: artworkUrl, sizes: "256x256", type: "image/jpeg" },
                { src: artworkUrl, sizes: "512x512", type: "image/jpeg" },
              ]
            : [],
        });
      } catch {
        // Media metadata unsupported
      }
    }
  }, [currentSong, loadAudioForSong]);

  // Log audio element lifecycle events for diagnosing background pauses.
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return undefined;
    const events = ["pause", "stalled", "waiting", "error", "ended", "play", "playing", "canplay", "loadstart"];
    const handlers = {};
    for (const name of events) {
      handlers[name] = () => {
        const extra = {};
        if (name === "error") {
          extra.code = audio.error?.code ?? null;
          extra.message = audio.error?.message ?? null;
          extra.src = audio.currentSrc || audio.src || "";
        }
        if (name === "playing" || name === "play") {
          errorRetriesRef.current = 0;
        }
        logAudioEvent(name, extra);
      };
      audio.addEventListener(name, handlers[name]);
    }
    return () => {
      for (const name of events) audio.removeEventListener(name, handlers[name]);
    };
  }, [logAudioEvent]);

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
      const song = currentRef.current;
      if (!song) return;
      wantPlayingRef.current = true;
      audio.volume = 1;
      audio.muted = false;
      if (!audio.src || audio.error) {
        errorRetriesRef.current = 0;
        loadAudioForSong(song, { position: timeRef.current || 0, autoplay: true, usePrefetch: true });
        return;
      }
      try {
        const attempt = audio.play();
        if (attempt && typeof attempt.then === "function") {
          attempt
            .then(() => setIsPlaying(true))
            .catch(() => {
              setIsPlaying(false);
              // Stream URL may have expired; refresh and resume at the same position.
              handlersRef.current.handleAudioError?.();
            });
        }
      } catch {
        handlersRef.current.handleAudioError?.();
      }
    };
    const pause = () => {
      wantPlayingRef.current = false;
      audio.pause();
      setIsPlaying(false);
    };
    const seekBy = (delta) => {
      const nextPos = Math.max(0, Math.min(audio.duration || audio.currentTime + delta, (audio.currentTime || 0) + delta));
      handlersRef.current.seek?.(nextPos);
    };
    setHandler("play", resume);
    setHandler("pause", pause);
    setHandler("nexttrack", () => {
      handlersRef.current.next().catch(() => {});
    });
    setHandler("previoustrack", () => handlersRef.current.previous());
    setHandler("seekbackward", (details) => {
      seekBy(-(Number(details?.seekOffset) || 10));
    });
    setHandler("seekforward", (details) => {
      seekBy(Number(details?.seekOffset) || 10);
    });
    setHandler("seekto", (details) => {
      if (typeof details?.seekTime === "number") handlersRef.current.seek?.(details.seekTime);
    });
    return () => {
      for (const name of ["play", "pause", "nexttrack", "previoustrack", "seekbackward", "seekforward", "seekto"]) {
        try { navigator.mediaSession.setActionHandler(name, null); } catch { /* ignore */ }
      }
    };
  }, [loadAudioForSong]);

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

  // Stop all audio when the user logs out.
  useEffect(
    () => () => {
      wantPlayingRef.current = false;
      const audio = audioRef.current;
      if (audio) {
        try { audio.pause(); } catch { /* ignore */ }
        try { audio.removeAttribute("src"); audio.load(); } catch { /* ignore */ }
      }
      if ("mediaSession" in navigator) {
        try { navigator.mediaSession.metadata = null; } catch { /* ignore */ }
        try { navigator.mediaSession.playbackState = "none"; } catch { /* ignore */ }
      }
    },
    []
  );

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

  // Fetch the next stream URL in advance so "ended" can start it instantly.
  useEffect(() => {
    if (!currentSong) return;
    const candidate = pickNextSync(currentSong, { auto: true })?.song;
    if (!candidate) return;
    if (trackId(candidate) === trackId(currentSong)) return;
    prefetchStreamUrl(candidate);
  }, [currentSong, queue, manualQueue, shuffle, repeat, pickNextSync, prefetchStreamUrl]);

  const value = {
    currentSong,
    isPlaying,
    isLoading,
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
          if (!audioRef.current) return;
          timeRef.current = audioRef.current.currentTime;
          setCurrentTime(audioRef.current.currentTime);
          const now = Date.now();
          if (now - lastSavedRef.current >= 5000) {
            lastSavedRef.current = now;
            savePlayback();
          }
          if ("mediaSession" in navigator && Number.isFinite(audioRef.current.duration) && audioRef.current.duration > 0) {
            try {
              navigator.mediaSession.setPositionState({
                duration: audioRef.current.duration,
                playbackRate: 1,
                position: Math.min(audioRef.current.currentTime, audioRef.current.duration),
              });
            } catch {
              // Ignore unsupported position state.
            }
          }
        }}
        playsInline
        onLoadedMetadata={() => {
          const audio = audioRef.current;
          if (!audio) return;
          if (Number.isFinite(audio.duration)) {
            durationRef.current = audio.duration;
            setDuration(audio.duration);
          }
          const target = pendingSeekRef.current;
          if (target > 0) {
            try {
              const maxTime = Number.isFinite(audio.duration) && audio.duration > 0
                ? Math.max(0, audio.duration - 0.5)
                : target;
              const seekTarget = Math.min(target, maxTime);
              audio.currentTime = seekTarget;
              timeRef.current = seekTarget;
              setCurrentTime(seekTarget);
            } catch {
              // ignore
            }
            pendingSeekRef.current = 0;
          }
          if (wantPlayingRef.current && audio.paused) {
            audio.play().then(() => setIsPlaying(true)).catch(() => { /* retried on canplay or error */ });
          }
        }}
        onCanPlay={() => {
          const audio = audioRef.current;
          if (audio && wantPlayingRef.current && audio.paused && !audio.ended) {
            audio.play().then(() => { setIsPlaying(true); setIsLoading(false); }).catch(() => setIsLoading(false));
          } else {
            setIsLoading(false);
          }
        }}
        onPlaying={() => setIsLoading(false)}
        onWaiting={() => { if (wantPlayingRef.current) setIsLoading(true); }}
        onStalled={() => { if (wantPlayingRef.current) setIsLoading(true); }}
        onPlay={() => {
          suppressPauseRef.current = false;
          setIsPlaying(true);
          setIsLoading(false);
        }}
        onPause={() => {
          const audio = audioRef.current;
          setIsLoading(false);
          if (suppressPauseRef.current || audio?.ended) return;
          setIsPlaying(false);
        }}
        onEnded={handleEnded}
        onError={handleAudioError}
      />
    </PlayerContext.Provider>
  );
}
