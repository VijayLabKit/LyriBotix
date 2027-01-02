import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppContext } from "../hooks/useApp";
import {
  addSongToPlaylist,
  clearBrowserSession,
  clearRecentSearches as apiClearRecentSearches,
  clearToken,
  createPlaylist as apiCreatePlaylist,
  deletePlaylist as apiDeletePlaylist,
  deleteRecentSearch as apiDeleteRecentSearch,
  getArtistProfiles,
  getLikedSongs,
  getMe,
  getPlaylists,
  getRecentSearches,
  getRecentlyPlayed,
  getToken,
  likeSongOnServer,
  logoutOnServer,
  saveArtistProfileOnServer,
  saveRecentSearch,
  setToken,
  trackExtendedInteraction,
  unlikeSongOnServer,
  updateMe,
  updatePlaylist as apiUpdatePlaylist,
} from "../api";
import { readJSON, writeJSON } from "../hooks/useLocalStorage";
import { normalizeSong, songId } from "../utils/song";
import useOverlayBack, {
  forgetClosedOverlayLayer,
  isClosedOverlayLayer,
} from "../hooks/useOverlayBack";

const LIKED_SONGS_KEY = "lyribotix_liked_songs";
const LIKED_IDS_KEY = "lyribotix_liked_ids";
const RECENT_PLAYED_KEY = "lyribotix_recently_played";
const RECENT_SEARCHES_KEY = "lyribotix_recent_searches";
const MAX_RECENT_SEARCHES = 10;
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


const TAB_SLUGS = {
  Trending: "trending",
  Recommended: "recommended",
  "Mood Mixes": "mood-mixes",
  "Top 50": "top-50",
  Ambient: "ambient",
};
const SLUG_TO_TAB = Object.fromEntries(
  Object.entries(TAB_SLUGS).map(([label, slug]) => [slug, label])
);
const PAGE_PATHS = {
  home: "/",
  search: "/search",
  library: "/library",
  liked: "/liked",
  playlists: "/playlists",
  "mood-mix": "/mood-mix",
  chat: "/chat",
  insights: "/insights",
  artist: "/artist",
  playlist: "/playlist",
  notifications: "/notifications",
  admin: "/admin",
};
const PAGE_ALIASES = { dna: "insights", analytics: "insights" };

function cleanOptions(options = {}) {
  const out = {};
  for (const key of ["artist", "playlistId", "mood", "tab", "query"]) {
    const value = options[key];
    if (value !== undefined && value !== null && value !== "") out[key] = String(value);
  }
  return out;
}

function routeUrl(page, options = {}) {
  const target = PAGE_ALIASES[page] || page;
  if (target === "artist") return `/artist/${encodeURIComponent(options.artist || "")}`;
  if (target === "playlist") return `/playlist/${encodeURIComponent(options.playlistId || "")}`;
  if (target === "home") {
    const slug = TAB_SLUGS[options.tab];
    return slug ? `/?tab=${slug}` : "/";
  }
  return PAGE_PATHS[target] || "/";
}

function parseLocation() {
  try {
    const path = (window.location.pathname || "/").replace(/\/+$/, "") || "/";
    const params = new URLSearchParams(window.location.search || "");
    if (path === "/" || path === "/index.html") {
      const tab = SLUG_TO_TAB[params.get("tab")] || "Trending";
      return { page: "home", options: tab !== "Trending" ? { tab } : {} };
    }
    const segs = path.split("/").filter(Boolean).map((part) => decodeURIComponent(part));
    if (segs[0] === "artist" && segs[1]) return { page: "artist", options: { artist: segs[1] } };
    if (segs[0] === "playlist" && segs[1]) return { page: "playlist", options: { playlistId: segs[1] } };
    const page = PAGE_ALIASES[segs[0]] || segs[0];
    if (PAGE_PATHS[page] && page !== "home") {
      const opts = {};
      if (page === "search" && params.get("q")) opts.query = params.get("q");
      return { page, options: opts };
    }
    return { page: "home", options: {} };
  } catch {
    return { page: "home", options: {} };
  }
}

export default function AppProvider({ children }) {
  const [booting, setBooting] = useState(() => Boolean(getToken()));
  const [isAuthed, setIsAuthed] = useState(() => Boolean(getToken()));
  const [currentUser, setCurrentUser] = useState(() =>
    readJSON("lyribotix_user", null)
  );

  const [initialRoute] = useState(parseLocation);

  const [activePage, setActivePage] = useState(initialRoute.page);
  const [searchQuery, setSearchQuery] = useState(initialRoute.options.query || "");
  const [activeTab, setActiveTabState] = useState(initialRoute.options.tab || "Trending");
  const [selectedMood, setSelectedMood] = useState(initialRoute.options.mood || "calm");
  const [selectedPlaylistId, setSelectedPlaylistId] = useState(initialRoute.options.playlistId || null);
  const [selectedArtist, setSelectedArtist] = useState(initialRoute.options.artist || "");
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
      .slice(0, MAX_RECENT_SEARCHES)
  );

  const [toasts, setToasts] = useState([]);
  const [confirmState, setConfirmState] = useState(null);
  const confirmResolver = useRef(null);
  const routeRef = useRef({ page: initialRoute.page, options: initialRoute.options });
  const depthRef = useRef(0);
  const scrollPositionsRef = useRef(new Map());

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

  // Every overlay gets a history layer so phone Back closes only the top one.
  useOverlayBack(nowPlayingOpen, setNowPlayingOpen);
  useOverlayBack(profileOpen, setProfileOpen);
  const setAddTrackOpen = useCallback((open) => {
    if (!open) setAddToPlaylistTrack(null);
  }, []);
  useOverlayBack(Boolean(addToPlaylistTrack), setAddTrackOpen);
  const setConfirmOpen = useCallback((open) => {
    if (!open) closeConfirm(false);
  }, [closeConfirm]);
  useOverlayBack(Boolean(confirmState), setConfirmOpen);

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

    // Recent searches live in the database so they follow the user.
    (async () => {
      try {
        const remote = await getRecentSearches();
        if (!active) return;
        const list = (Array.isArray(remote) ? remote : [])
          .map((item) => (typeof item === "string" ? { query: item, image: null } : item))
          .filter((item) => item?.query)
          .slice(0, MAX_RECENT_SEARCHES);
        setRecentSearches(list);
        writeJSON(RECENT_SEARCHES_KEY, list);
      } catch {
        // keep local cache until the server is reachable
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
    // Never show data cached from a previous account.
    clearBrowserSession();
    if (data?.access_token) setToken(data.access_token);
    if (data?.user) {
      setCurrentUser(data.user);
      writeJSON("lyribotix_user", data.user);
    }
    setPlaylists([]);
    setLikedSongs([]);
    setRecentlyPlayed([]);
    setRecentSearches([]);
    setArtistProfiles({});
    setIsAuthed(true);
    setBooting(false);
    try {
      window.history.replaceState({ lbPage: true, page: "home", options: {}, depth: 0 }, "", "/");
    } catch {
      // ignore
    }
    depthRef.current = 0;
    routeRef.current = { page: "home", options: {} };
    setActivePage("home");
    setSearchQuery("");
    setActiveTabState("Trending");
    setSelectedMood("calm");
    setSelectedPlaylistId(null);
    setSelectedArtist("");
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
        ...(Array.isArray(patch.preferred_languages)
          ? { preferred_languages: patch.preferred_languages }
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

  const logout = useCallback(async () => {
    const token = getToken();
    // Clear the browser first so the UI leaves signed-in pages at once.
    clearToken();
    clearBrowserSession();
    setCurrentUser(null);
    setIsAuthed(false);
    try {
      window.history.replaceState({ lbPage: true, page: "home", options: {}, depth: 0 }, "", "/");
    } catch {
      // ignore
    }
    depthRef.current = 0;
    routeRef.current = { page: "home", options: {} };
    setActivePage("home");
    setSearchQuery("");
    setActiveTabState("Trending");
    setSelectedMood("calm");
    setSelectedPlaylistId(null);
    setSelectedArtist("");
    setNowPlayingOpen(false);
    setProfileOpen(false);
    setAddToPlaylistTrack(null);
    setPlaylists([]);
    setLikedSongs([]);
    setRecentlyPlayed([]);
    setRecentSearches([]);
    setArtistProfiles({});
    // Invalidate the session on the server. Local logout already succeeded.
    try {
      await logoutOnServer(token);
    } catch {
      // Ignore network errors.
    }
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

  const saveScroll = useCallback(() => {
    const scroller = document.querySelector(".screen-scroll");
    if (!scroller) return;
    const key = window.location.pathname + window.location.search;
    scrollPositionsRef.current.set(key, scroller.scrollTop);
  }, []);

  const applyRoute = useCallback((page, options = {}) => {
    const clean = cleanOptions(options);
    routeRef.current = { page, options: clean };
    setActivePage(page);
    setSelectedMood(clean.mood || "calm");
    setActiveTabState(clean.tab || "Trending");
    setSelectedArtist(clean.artist || "");
    setSearchQuery(clean.query || "");
    setSelectedPlaylistId(clean.playlistId ?? null);
    setProfileOpen(false);
  }, []);

  const navigate = useCallback((page, options = {}) => {
    const targetPage = PAGE_ALIASES[page] || page;
    const clean = cleanOptions(options);
    const url = routeUrl(targetPage, clean);
    const currentUrl = window.location.pathname + window.location.search;
    if (url === currentUrl && targetPage === routeRef.current.page) {
      applyRoute(targetPage, clean);
      return;
    }
    saveScroll();
    depthRef.current += 1;
    try {
      window.history.pushState(
        { lbPage: true, page: targetPage, options: clean, depth: depthRef.current },
        "",
        url
      );
    } catch {
      // History may be unavailable in some embedded browsers.
    }
    applyRoute(targetPage, clean);
    requestAnimationFrame(() => {
      const scroller = document.querySelector(".screen-scroll");
      if (scroller) scroller.scrollTop = 0;
    });
  }, [saveScroll, applyRoute]);

  const goBack = useCallback((fallbackPage = "home", options = {}) => {
    if (depthRef.current > 0) {
      window.history.back();
      return;
    }
    navigate(fallbackPage, options);
  }, [navigate]);

  const setActiveTab = useCallback((tab) => {
    setActiveTabState(tab);
    if (routeRef.current.page !== "home") return;
    const options = { ...routeRef.current.options };
    if (tab && tab !== "Trending") options.tab = tab;
    else delete options.tab;
    const url = routeUrl("home", options);
    const currentUrl = window.location.pathname + window.location.search;
    if (url !== currentUrl) {
      saveScroll();
      depthRef.current += 1;
      try {
        window.history.pushState(
          { lbPage: true, page: "home", options, depth: depthRef.current },
          "",
          url
        );
      } catch {
        // ignore
      }
    }
    routeRef.current = { page: "home", options };
  }, [saveScroll]);


  // Set up the initial history entry. Deep links get Home underneath them so
  // the first Back goes Home instead of leaving the app.
  useEffect(() => {
    const route = parseLocation();
    const currentUrl = window.location.pathname + window.location.search;
    try {
      if (route.page !== "home") {
        window.history.replaceState({ lbPage: true, page: "home", options: {}, depth: 0 }, "", "/");
        window.history.pushState(
          { lbPage: true, page: route.page, options: route.options, depth: 1 },
          "",
          currentUrl
        );
        depthRef.current = 1;
      } else {
        const url = routeUrl("home", route.options);
        window.history.replaceState(
          { lbPage: true, page: "home", options: route.options, depth: 0 },
          "",
          url
        );
        depthRef.current = 0;
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    const onPop = (event) => {
      const state = event.state || {};
      // Overlay layers are closed by their own hooks; keep the page as is.
      // If Back lands on an overlay that was already closed by the UI, skip it.
      if (state.lbOverlay) {
        if (state.layerId && isClosedOverlayLayer(state.layerId)) {
          forgetClosedOverlayLayer(state.layerId);
          window.history.back();
        }
        return;
      }
      if (!state.lbPage) return;
      saveScroll();
      const page = PAGE_ALIASES[state.page] || state.page || "home";
      const options = cleanOptions(state.options || {});
      depthRef.current = Number.isFinite(state.depth) ? state.depth : 0;
      applyRoute(page, options);
      const key = window.location.pathname + window.location.search;
      const saved = scrollPositionsRef.current.get(key);
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          const scroller = document.querySelector(".screen-scroll");
          if (scroller) scroller.scrollTop = saved ?? 0;
        });
      });
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [saveScroll, applyRoute]);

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

  const normalizeRecentList = (items) =>
    (Array.isArray(items) ? items : [])
      .map((item) => (typeof item === "string" ? { query: item, image: null } : item))
      .filter((item) => item?.query)
      .slice(0, MAX_RECENT_SEARCHES);

  const addRecentSearch = useCallback(async (query, image = null) => {
    const q = (query || "").trim().replace(/\s+/g, " ");
    if (!q) return;
    setRecentSearches((prev) => {
      const next = [
        { query: q, image },
        ...prev.filter(
          (item) =>
            String(typeof item === "string" ? item : item?.query || "").toLowerCase() !==
            q.toLowerCase()
        ),
      ].slice(0, MAX_RECENT_SEARCHES);
      writeJSON(RECENT_SEARCHES_KEY, next);
      return next;
    });
    try {
      const list = normalizeRecentList(await saveRecentSearch(q, image));
      setRecentSearches(list);
      writeJSON(RECENT_SEARCHES_KEY, list);
    } catch {
      // Keep the local copy when the server is unreachable.
    }
  }, []);

  const removeRecentSearch = useCallback(async (query) => {
    setRecentSearches((prev) => {
      const next = prev.filter((item) => {
        const name = typeof item === "string" ? item : item?.query;
        return name !== query;
      });
      writeJSON(RECENT_SEARCHES_KEY, next);
      return next;
    });
    try {
      const list = normalizeRecentList(await apiDeleteRecentSearch(query));
      setRecentSearches(list);
      writeJSON(RECENT_SEARCHES_KEY, list);
    } catch {
      // The item is already hidden locally.
    }
  }, []);

  const clearRecentSearches = useCallback(async () => {
    setRecentSearches([]);
    writeJSON(RECENT_SEARCHES_KEY, []);
    try {
      await apiClearRecentSearches();
    } catch {
      // Local list is already cleared.
    }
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
      goBack,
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
      clearRecentSearches,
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
      goBack,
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
      clearRecentSearches,
      toasts,
      toast,
      confirm,
      confirmState,
      closeConfirm,
    ]
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}
