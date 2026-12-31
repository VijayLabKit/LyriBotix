import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppContext } from "../hooks/useApp";
import {
  addSongToPlaylist,
  clearToken,
  createPlaylist as apiCreatePlaylist,
  deletePlaylist as apiDeletePlaylist,
  getArtistProfiles,
  getLikedSongs,
  getMe,
  getPlaylists,
  getRecentlyPlayed,
  getToken,
  likeSongOnServer,
  saveArtistProfileOnServer,
  setToken,
  trackExtendedInteraction,
  unlikeSongOnServer,
  updateMe,
  updatePlaylist as apiUpdatePlaylist,
} from "../api";
import { readJSON, writeJSON } from "../hooks/useLocalStorage";
import { normalizeSong, songId } from "../utils/song";

const LIKED_SONGS_KEY = "lyribotix_liked_songs";
const LIKED_IDS_KEY = "lyribotix_liked_ids";
const RECENT_PLAYED_KEY = "lyribotix_recently_played";
const RECENT_SEARCHES_KEY = "lyribotix_recent_searches";
const PLAYLIST_OVERRIDES_KEY = "lyribotix_playlist_overrides";
const ARTIST_PROFILES_KEY = "lyribotix_artist_profiles";
const SESSION_IDLE_MS = 30 * 60 * 1000;

function loadInitialLiked() {
  const songs = readJSON(LIKED_SONGS_KEY, []);
  return Array.isArray(songs) ? songs.map(normalizeSong).filter((s) => s.id) : [];
}

function persistLiked(list) {
  writeJSON(LIKED_SONGS_KEY, list);
  writeJSON(LIKED_IDS_KEY, list.map((s) => songId(s)).filter(Boolean));
}

function dedupeSongs(list) {
  const seen = new Set();
  const out = [];
  for (const raw of list) {
    const song = normalizeSong(raw);
    if (!song?.id || seen.has(song.id)) continue;
    seen.add(song.id);
    out.push(song);
  }
  return out;
}

export default function AppProvider({ children }) {
  const [booting, setBooting] = useState(() => Boolean(getToken()));
  const [isAuthed, setIsAuthed] = useState(() => Boolean(getToken()));
  const [currentUser, setCurrentUser] = useState(() =>
    readJSON("lyribotix_user", null)
  );

  const [activePage, setActivePage] = useState("home");
  const [searchQuery, setSearchQuery] = useState("");
  const [activeTab, setActiveTab] = useState("Trending");
  const [selectedMood, setSelectedMood] = useState("calm");
  const [selectedPlaylistId, setSelectedPlaylistId] = useState(null);
  const [selectedArtist, setSelectedArtist] = useState("");
  const [nowPlayingOpen, setNowPlayingOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [addToPlaylistTrack, setAddToPlaylistTrack] = useState(null);

  const [playlists, setPlaylists] = useState([]);
  const [artistProfiles, setArtistProfiles] = useState(
    () => readJSON(ARTIST_PROFILES_KEY, {}) || {}
  );
  const [likedSongs, setLikedSongs] = useState(loadInitialLiked);
  const [recentlyPlayed, setRecentlyPlayed] = useState(() =>
    readJSON(RECENT_PLAYED_KEY, [])
  );
  const [recentSearches, setRecentSearches] = useState(() =>
    (readJSON(RECENT_SEARCHES_KEY, []) || [])
      .map((item) => (typeof item === "string" ? { query: item, image: null } : item))
      .filter((item) => item?.query)
  );

  const [toasts, setToasts] = useState([]);
  const [confirmState, setConfirmState] = useState(null);
  const confirmResolver = useRef(null);

  const toast = useCallback((message, type = "info") => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-2), { id, message, type }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4000);
  }, []);

  const confirm = useCallback((options) => {
    return new Promise((resolve) => {
      confirmResolver.current = resolve;
      setConfirmState({
        title: options.title || "Are you sure?",
        message: options.message || "",
        confirmLabel: options.confirmLabel || "Confirm",
        cancelLabel: options.cancelLabel || "Cancel",
        danger: Boolean(options.danger),
      });
    });
  }, []);

  const closeConfirm = useCallback((result) => {
    setConfirmState(null);
    const resolve = confirmResolver.current;
    confirmResolver.current = null;
    resolve?.(result);
  }, []);

  // Validate stored token once at startup (splash is shown only while this runs).
  useEffect(() => {
    if (!getToken()) return;
    let active = true;
    getMe()
      .then((user) => {
        if (!active) return;
        if (user && typeof user === "object") {
          setCurrentUser(user);
          writeJSON("lyribotix_user", user);
        }
        setIsAuthed(true);
      })
      .catch(() => {
        if (!active) return;
        setIsAuthed(Boolean(getToken()));
      })
      .finally(() => {
        if (active) setBooting(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const applyPlaylistOverrides = useCallback((list) => {
    const overrides = readJSON(PLAYLIST_OVERRIDES_KEY, {}) || {};
    return list.map((pl) => {
      const id = pl?.id ?? pl?._id;
      const patch = id != null ? overrides[String(id)] : null;
      return patch && typeof patch === "object" ? { ...pl, ...patch } : pl;
    });
  }, []);

  const loadPlaylists = useCallback(async () => {
    if (!getToken()) return;
    try {
      const data = await getPlaylists();
      const list = Array.isArray(data) ? data : data?.playlists || [];
      setPlaylists(applyPlaylistOverrides(list));
    } catch {
      // keep existing playlists on transient errors
    }
  }, [applyPlaylistOverrides]);

  useEffect(() => {
    if (!isAuthed) return;
    let active = true;
    (async () => {
      try {
        const data = await getPlaylists();
        if (active) {
          const list = Array.isArray(data) ? data : data?.playlists || [];
          setPlaylists(applyPlaylistOverrides(list));
        }
      } catch {
        // keep existing playlists on transient errors
      }
    })();
    return () => {
      active = false;
    };
  }, [isAuthed, applyPlaylistOverrides]);

  // Sync liked songs, recently played and artist profiles with the backend.
  useEffect(() => {
    if (!isAuthed) return;
    let active = true;
    (async () => {
      try {
        const remote = await getLikedSongs();
        if (!active) return;
        const list = Array.isArray(remote) ? remote.map(normalizeSong).filter((s) => s.id) : [];
        if (list.length) {
          setLikedSongs(list);
          persistLiked(list);
        } else {
          const local = loadInitialLiked();
          if (local.length) {
            local.forEach((s) => likeSongOnServer(s).catch(() => {}));
          }
        }
      } catch {
        // keep local likes when the network is unavailable
      }
    })();

    (async () => {
      try {
        const remote = await getRecentlyPlayed(24);
        if (!active) return;
        const list = Array.isArray(remote) ? remote.map(normalizeSong).filter((s) => s.id) : [];
        if (list.length) {
          setRecentlyPlayed((prev) => {
            const merged = dedupeSongs([...prev, ...list]).slice(0, 24);
            writeJSON(RECENT_PLAYED_KEY, merged);
            return merged;
          });
        }
      } catch {
        // keep local history
      }
    })();

    (async () => {
      try {
        const remote = await getArtistProfiles();
        if (!active || !Array.isArray(remote)) return;
        const map = {};
        for (const item of remote) {
          const key = String(item?.name || "").trim().toLowerCase();
          if (!key) continue;
          map[key] = {
            about: typeof item.about === "string" ? item.about : "",
            image_url: typeof item.image_url === "string" ? item.image_url : "",
          };
        }
        setArtistProfiles((prev) => {
          const merged = { ...prev, ...map };
          writeJSON(ARTIST_PROFILES_KEY, merged);
          return merged;
        });
      } catch {
        // keep local artist profiles
      }
    })();

    return () => {
      active = false;
    };
  }, [isAuthed]);

  const onAuth = useCallback((data) => {
    if (data?.access_token) setToken(data.access_token);
    if (data?.user) {
      setCurrentUser(data.user);
      writeJSON("lyribotix_user", data.user);
    }
    setIsAuthed(true);
    setBooting(false);
    setActivePage("home");
  }, []);

  const updateProfile = useCallback(
    async (patch) => {
      const clean = {
        ...(patch.name !== undefined ? { name: String(patch.name).trim() } : {}),
        ...(patch.email !== undefined && String(patch.email).trim()
          ? { email: String(patch.email).trim() }
          : {}),
        ...(patch.phone !== undefined ? { phone: String(patch.phone).trim() } : {}),
        ...(patch.avatar_url !== undefined
          ? { avatar_url: String(patch.avatar_url || "").trim() }
          : {}),
      };
      let merged = { ...(currentUser || {}), ...clean };
      let synced = false;
      try {
        const data = await updateMe(clean);
        const remote =
          data && typeof data === "object"
            ? data.user && typeof data.user === "object"
              ? data.user
              : data
            : null;
        if (remote && (remote.name || remote.email || remote.phone || remote.id || remote.avatar_url)) {
          merged = { ...merged, ...remote };
          synced = true;
        }
      } catch {
        // The backend may not expose a profile update endpoint yet; keep the
        // edit locally so the profile still works across reloads.
      }
      setCurrentUser(merged);
      writeJSON("lyribotix_user", merged);
      return { user: merged, synced };
    },
    [currentUser]
  );

  const logout = useCallback(() => {
    clearToken();
    try {
      sessionStorage.clear();
    } catch {
      // ignore
    }
    for (const key of [
      LIKED_SONGS_KEY,
      LIKED_IDS_KEY,
      RECENT_PLAYED_KEY,
      RECENT_SEARCHES_KEY,
      ARTIST_PROFILES_KEY,
    ]) {
      try {
        localStorage.removeItem(key);
      } catch {
        // ignore
      }
    }
    setCurrentUser(null);
    setIsAuthed(false);
    setActivePage("home");
    setNowPlayingOpen(false);
    setProfileOpen(false);
    setPlaylists([]);
    setLikedSongs([]);
    setRecentlyPlayed([]);
    setRecentSearches([]);
    setArtistProfiles({});
  }, []);

  // Redirect to login when the session has no user activity for 30 minutes.
  useEffect(() => {
    if (!isAuthed) return undefined;

    let timer = null;
    let lastActivity = Date.now();

    const logoutIfIdle = () => {
      const audio = document.querySelector("audio");
      const isPlaying = audio && !audio.paused && !audio.ended;
      if (isPlaying || Date.now() - lastActivity < SESSION_IDLE_MS) {
        if (isPlaying) lastActivity = Date.now();
        schedule();
        return;
      }
      logout();
    };

    const schedule = () => {
      clearTimeout(timer);
      const remaining = Math.max(0, SESSION_IDLE_MS - (Date.now() - lastActivity));
      timer = setTimeout(logoutIfIdle, remaining);
    };

    const onActivity = () => {
      lastActivity = Date.now();
      schedule();
    };

    const onVisibility = () => {
      if (!document.hidden) logoutIfIdle();
    };

    const events = ["mousemove", "mousedown", "keydown", "touchstart", "scroll", "click"];
    for (const eventName of events) {
      window.addEventListener(eventName, onActivity, { passive: true });
    }
    window.addEventListener("focus", logoutIfIdle);
    document.addEventListener("visibilitychange", onVisibility);
    schedule();

    // Refresh the server session while music is playing, even if the screen is locked.
    const heartbeat = setInterval(() => {
      const audio = document.querySelector("audio");
      if (audio && !audio.paused && !audio.ended) {
        getMe().catch(() => {});
      }
    }, 5 * 60 * 1000);

    return () => {
      clearTimeout(timer);
      clearInterval(heartbeat);
      for (const eventName of events) {
        window.removeEventListener(eventName, onActivity);
      }
      window.removeEventListener("focus", logoutIfIdle);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [isAuthed, logout]);

  const navigate = useCallback((page, options = {}) => {
    if (options.mood) setSelectedMood(options.mood);
    if (options.tab) setActiveTab(options.tab);
    if (typeof options.artist === "string") setSelectedArtist(options.artist);
    else if (page !== "artist") setSelectedArtist("");
    if (typeof options.query === "string") setSearchQuery(options.query);
    else if (page !== "search") setSearchQuery("");
    setSelectedPlaylistId(options.playlistId ?? null);
    setProfileOpen(false);
    setActivePage(page);
    const scroller = document.querySelector(".screen-scroll");
    if (scroller) scroller.scrollTop = 0;
  }, []);

  const recordRecentlyPlayed = useCallback((song) => {
    const normalized = normalizeSong(song);
    if (!normalized?.id) return;
    setRecentlyPlayed((prev) => {
      const next = [normalized, ...prev.filter((s) => songId(s) !== normalized.id)].slice(0, 24);
      writeJSON(RECENT_PLAYED_KEY, next);
      return next;
    });

    const rawDuration = Number(normalized.duration_seconds ?? normalized.duration);
    trackExtendedInteraction({
      event_type: "song_played",
      song_id: normalized.id,
      song_title: normalized.title,
      artist: normalized.artist,
      genre: normalized.genre || null,
      mood: normalized.mood_tag || normalized.mood || null,
      image_url: normalized.image || normalized.image_url || null,
      audio_url: normalized.audio_url || normalized.preview_url || null,
      album: normalized.album || null,
      duration_seconds: Number.isFinite(rawDuration) && rawDuration > 0 ? Math.round(rawDuration) : null,
    }).catch(() => {
      // Playback tracking must never interrupt the player.
    });
  }, []);

  const isLiked = useCallback(
    (song) => {
      const id = songId(song);
      return Boolean(id && likedSongs.some((s) => songId(s) === id));
    },
    [likedSongs]
  );

  const toggleLike = useCallback(
    async (song) => {
      const normalized = normalizeSong(song);
      const id = normalized?.id;
      if (!id) return;
      const exists = likedSongs.some((s) => songId(s) === id);
      const next = exists
        ? likedSongs.filter((s) => songId(s) !== id)
        : [normalized, ...likedSongs];
      setLikedSongs(next);
      persistLiked(next);
      toast(exists ? "Removed from Liked Songs" : "Added to Liked Songs", "success");
      try {
        if (exists) await unlikeSongOnServer(id);
        else await likeSongOnServer(normalized);
      } catch (err) {
        const rollback = exists
          ? [normalized, ...next]
          : next.filter((s) => songId(s) !== id);
        setLikedSongs(rollback);
        persistLiked(rollback);
        toast(err.message || "Could not update Liked Songs", "error");
      }
    },
    [likedSongs, toast]
  );

  const addRecentSearch = useCallback((query, image = null) => {
    const q = (query || "").trim();
    if (!q) return;
    setRecentSearches((prev) => {
      const next = [
        { query: q, image },
        ...prev
          .filter((item) => {
            const name = typeof item === "string" ? item : item?.query;
            return (name || "").toLowerCase() !== q.toLowerCase();
          }),
      ].slice(0, 12);
      writeJSON(RECENT_SEARCHES_KEY, next);
      return next;
    });
  }, []);

  const removeRecentSearch = useCallback((query) => {
    setRecentSearches((prev) => {
      const next = prev.filter((item) => {
        const name = typeof item === "string" ? item : item?.query;
        return name !== query;
      });
      writeJSON(RECENT_SEARCHES_KEY, next);
      return next;
    });
  }, []);

  const createPlaylist = useCallback(
    async (name) => {
      const data = await apiCreatePlaylist(name);
      await loadPlaylists();
      toast("Playlist created", "success");
      return data;
    },
    [loadPlaylists, toast]
  );

  const deletePlaylist = useCallback(
    async (id) => {
      await apiDeletePlaylist(id);
      setPlaylists((prev) => prev.filter((pl) => (pl.id || pl._id) !== id));
      toast("Playlist deleted", "success");
    },
    [toast]
  );

  const updatePlaylist = useCallback(async (id, patch) => {
    const clean = {
      ...(patch.name !== undefined ? { name: String(patch.name).trim() } : {}),
      ...(patch.description !== undefined
        ? { description: String(patch.description).trim() }
        : {}),
      ...(patch.image_url !== undefined
        ? { image_url: String(patch.image_url || "").trim() }
        : {}),
    };
    let remote = null;
    let synced = false;
    try {
      const data = await apiUpdatePlaylist(id, clean);
      const candidate =
        data && typeof data === "object"
          ? data.playlist && typeof data.playlist === "object"
            ? data.playlist
            : data
          : null;
      if (candidate && (candidate.id || candidate._id || candidate.name)) {
        remote = candidate;
        synced = true;
      }
    } catch {
      // Backend may not expose a playlist update route yet; keep the edit
      // locally so the UI stays responsive.
    }
    const overrides = readJSON(PLAYLIST_OVERRIDES_KEY, {}) || {};
    overrides[String(id)] = { ...(overrides[String(id)] || {}), ...clean };
    writeJSON(PLAYLIST_OVERRIDES_KEY, overrides);
    setPlaylists((prev) =>
      prev.map((pl) => {
        if ((pl.id || pl._id) !== id) return pl;
        const merged = { ...pl, ...clean, ...(remote || {}) };
        if (!clean.image_url) delete merged.image_url;
        return merged;
      })
    );
    return { synced };
  }, []);

  const getArtistProfile = useCallback(
    (name) => {
      const clean = String(name || "").trim();
      const key = clean.toLowerCase();
      const saved = key ? artistProfiles[key] : null;
      return {
        name: clean,
        about: typeof saved?.about === "string" ? saved.about : "",
        image_url: typeof saved?.image_url === "string" ? saved.image_url : "",
      };
    },
    [artistProfiles]
  );

  const saveArtistProfile = useCallback(
    async (name, patch) => {
      const clean = String(name || "").trim();
      const key = clean.toLowerCase();
      if (!key) return null;
      const nextPatch = {
        ...(patch.about !== undefined ? { about: String(patch.about).trim() } : {}),
        ...(patch.image_url !== undefined
          ? { image_url: String(patch.image_url || "").trim() }
          : {}),
      };
      const merged = { ...(artistProfiles[key] || {}), ...nextPatch };
      const next = { ...artistProfiles, [key]: merged };
      setArtistProfiles(next);
      writeJSON(ARTIST_PROFILES_KEY, next);
      try {
        await saveArtistProfileOnServer(clean, merged);
      } catch (err) {
        toast(err.message || "Could not save artist profile", "error");
        throw err;
      }
      return merged;
    },
    [artistProfiles, toast]
  );

  const addSongToCurrentPlaylist = useCallback(
    async (playlistId, song) => {
      const normalized = normalizeSong(song);
      const id = songId(normalized);
      // api.js reads song.id, song.image || song.image_url,
      // song.audio_url || song.preview_url and song.duration.
      // Pass every alias so the ID, artwork and duration are never dropped.
      await addSongToPlaylist(playlistId, {
        id,
        song_id: id,
        title: normalized.title,
        artist: normalized.artist,
        genre: normalized.genre || null,
        mood_tag: normalized.mood_tag || normalized.mood || null,
        image: normalized.image,
        image_url: normalized.image_url,
        audio_url: normalized.audio_url,
        preview_url: normalized.preview_url,
        duration: normalized.duration || 180,
        duration_seconds: normalized.duration || 180,
      });
      await loadPlaylists();
      setAddToPlaylistTrack(null);
      toast("Added to playlist", "success");
    },
    [loadPlaylists, toast]
  );

  const value = useMemo(
    () => ({
      booting,
      isAuthed,
      currentUser,
      onAuth,
      updateProfile,
      logout,
      activePage,
      searchQuery,
      setSearchQuery,
      activeTab,
      setActiveTab,
      selectedMood,
      selectedPlaylistId,
      selectedArtist,
      nowPlayingOpen,
      setNowPlayingOpen,
      profileOpen,
      setProfileOpen,
      addToPlaylistTrack,
      setAddToPlaylistTrack,
      navigate,
      playlists,
      loadPlaylists,
      createPlaylist,
      deletePlaylist,
      updatePlaylist,
      getArtistProfile,
      saveArtistProfile,
      addSongToCurrentPlaylist,
      likedSongs,
      isLiked,
      toggleLike,
      recentlyPlayed,
      recordRecentlyPlayed,
      recentSearches,
      addRecentSearch,
      removeRecentSearch,
      toasts,
      toast,
      confirm,
      confirmState,
      closeConfirm,
    }),
    [
      booting,
      isAuthed,
      currentUser,
      onAuth,
      updateProfile,
      logout,
      activePage,
      searchQuery,
      setSearchQuery,
      activeTab,
      setActiveTab,
      selectedMood,
      selectedPlaylistId,
      selectedArtist,
      nowPlayingOpen,
      profileOpen,
      addToPlaylistTrack,
      navigate,
      playlists,
      loadPlaylists,
      createPlaylist,
      deletePlaylist,
      updatePlaylist,
      getArtistProfile,
      saveArtistProfile,
      addSongToCurrentPlaylist,
      likedSongs,
      isLiked,
      toggleLike,
      recentlyPlayed,
      recordRecentlyPlayed,
      recentSearches,
      addRecentSearch,
      removeRecentSearch,
      toasts,
      toast,
      confirm,
      confirmState,
      closeConfirm,
    ]
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}
