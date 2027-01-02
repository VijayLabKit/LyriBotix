/**
 * LyriBotix – API Client
 *
 * All HTTP calls to the FastAPI backend go through this module.
 * The base URL is read from the VITE_API_BASE_URL environment variable.
 * No API keys or secrets are stored here.
 * Music streaming API client.
 */

const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL ||
  import.meta.env.VITE_API_URL ||
  "http://127.0.0.1:8000";

// ── Token helpers ─────────────────────────────────────────────────────────────

export function getToken() {
  return localStorage.getItem("lyribotix_token");
}

export function setToken(token) {
  localStorage.setItem("lyribotix_token", token);
}

export function clearToken() {
  localStorage.removeItem("lyribotix_token");
  localStorage.removeItem("lyribotix_user");
}

// Remove every cached user value, session value and readable cookie.
export function clearBrowserSession() {
  try {
    Object.keys(localStorage)
      .filter((key) => key.startsWith("lyribotix_"))
      .forEach((key) => localStorage.removeItem(key));
  } catch {
    // Storage may be unavailable.
  }
  try {
    sessionStorage.clear();
  } catch {
    // Storage may be unavailable.
  }
  try {
    document.cookie.split(";").forEach((part) => {
      const name = part.split("=")[0]?.trim();
      if (!name) return;
      document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
    });
  } catch {
    // Cookies may be unavailable.
  }
}

// ── Core request helper ───────────────────────────────────────────────────────

async function apiRequest(path, options = {}) {
  const token = getToken();

  const headers = {
    "Content-Type": "application/json",
    ...(options.headers || {}),
  };

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  let response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      ...options,
      headers,
    });
  } catch (cause) {
    throw new Error(
      "Cannot reach the LyriBotix server. Please make sure the backend is running.",
      { cause }
    );
  }

  // Try to parse JSON; fall back to null if the response has no body
  const data = await response.json().catch(() => null);

  if (!response.ok) {
    const isAuthCall =
      path.startsWith("/auth/login") || path.startsWith("/auth/signup");
    const message =
      data?.detail ||
      data?.message ||
      (typeof data === "string" ? data : null) ||
      `Request failed with status ${response.status}`;

    if (response.status === 401 && !isAuthCall && token) {
      clearBrowserSession();
      window.location.reload();
      throw new Error("Authentication expired. Please log in again.");
    }
    throw new Error(
      Array.isArray(message) ? message.map((m) => m?.msg || m).join(", ") : message
    );
  }

  return data;
}

// ── Auth ──────────────────────────────────────────────────────────────────────

export async function signup(name, email, password, preferredLanguages = []) {
  const data = await apiRequest("/auth/signup", {
    method: "POST",
    body: JSON.stringify({
      name,
      email,
      password,
      preferred_languages: Array.isArray(preferredLanguages) ? preferredLanguages : [],
    }),
  });
  setToken(data.access_token);
  return data;
}

export async function login(email, password) {
  const data = await apiRequest("/auth/login", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
  setToken(data.access_token);
  return data;
}

export async function getMe() {
  return apiRequest("/auth/me");
}

// Invalidate the server session. Never throws: logout must work offline too.
export async function logoutOnServer(token = getToken()) {
  if (!token) return;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    await fetch(`${API_BASE_URL}/auth/logout`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal,
    });
  } catch {
    // Local logout already happened.
  } finally {
    clearTimeout(timer);
  }
}

// ── Recent & trending searches ───────────────────────────────────────────────
export async function getRecentSearches() {
  const data = await apiRequest("/search/recent");
  return Array.isArray(data?.items) ? data.items : [];
}

export async function saveRecentSearch(query, image = null) {
  const data = await apiRequest("/search/recent", {
    method: "POST",
    body: JSON.stringify({ query, image }),
  });
  return Array.isArray(data?.items) ? data.items : [];
}

export async function deleteRecentSearch(query) {
  const data = await apiRequest(`/search/recent?q=${encodeURIComponent(query)}`, {
    method: "DELETE",
  });
  return Array.isArray(data?.items) ? data.items : [];
}

export async function clearRecentSearches() {
  await apiRequest("/search/recent/all", { method: "DELETE" });
  return [];
}

export async function getTrendingSearches() {
  const data = await apiRequest("/search/trending");
  return Array.isArray(data?.items) ? data.items : [];
}

export async function updateMe(payload) {
  return apiRequest("/auth/me", {
    method: "PUT",
    body: JSON.stringify(payload),
  });
}

// ── Chat ──────────────────────────────────────────────────────────────────────

export async function sendChatMessage(message) {
  return apiRequest("/chat/message", {
    method: "POST",
    body: JSON.stringify({ message }),
  });
}

export async function getChatHistory(limit = 20) {
  return apiRequest(`/chat/history?limit=${limit}`);
}

export async function clearChatHistory() {
  return apiRequest("/chat/history", { method: "DELETE" });
}

// ── Music ─────────────────────────────────────────────────────────────────────

export async function getMusicRecommendations(mood = "calm", limit = 10) {
  return apiRequest(`/music/recommendations?mood=${encodeURIComponent(mood)}&limit=${limit}`);
}

export async function searchMusic(query, limit = 10) {
  return apiRequest(`/music/search?query=${encodeURIComponent(query)}&limit=${limit}`);
}

export async function searchMusicGrouped(query, limit = 50) {
  return apiRequest(`/music/search/grouped?query=${encodeURIComponent(query)}&limit=${limit}`);
}

export async function getTrack(trackId) {
  return apiRequest(`/music/track/${encodeURIComponent(trackId)}`);
}

export async function getTrackLyrics(trackId) {
  return apiRequest(`/music/lyrics/${encodeURIComponent(trackId)}`);
}

export async function getPopularTracks(limit = 10) {
  return apiRequest(`/music/popular?limit=${limit}`);
}

export async function getMoodMixPlaylists() {
  return apiRequest("/music/mood-mix");
}

export async function getTrendingTracks(limit = 12) {
  return apiRequest(`/music/trending?limit=${limit}`);
}

export async function getTop50Tracks() {
  return apiRequest("/music/top50?limit=50");
}

export async function getMoodMixes() {
  return apiRequest("/music/mood-mixes");
}

export async function getAmbientTracks(limit = 12) {
  return apiRequest(`/music/ambient?limit=${limit}`);
}

// ── Interactions & Feedback ───────────────────────────────────────────────────

export async function trackInteraction(payload) {
  return apiRequest("/interactions/track", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function sendSongFeedback(feedback, song_id, song_title, artist, genre, mood) {
  return apiRequest("/interactions/feedback/song", {
    method: "POST",
    body: JSON.stringify({ feedback, song_id, song_title, artist, genre, mood }),
  });
}

export async function trackExtendedInteraction(payload) {
  return apiRequest("/ml/interaction", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

// ── Library ──────────────────────────────────────────────────────────────────
export async function getLikedSongs() {
  return apiRequest("/library/liked");
}

export async function likeSongOnServer(song) {
  return apiRequest("/library/liked", {
    method: "POST",
    body: JSON.stringify({
      song_id: String(song.id || song.song_id),
      title: song.title || null,
      artist: song.artist || null,
      album: song.album || null,
      genre: song.genre || null,
      mood_tag: song.mood_tag || song.mood || null,
      image_url: song.image || song.image_url || null,
      preview_url: song.audio_url || song.preview_url || null,
      duration: song.duration || song.duration_seconds || null,
    }),
  });
}

export async function unlikeSongOnServer(songId) {
  return apiRequest(`/library/liked/${encodeURIComponent(songId)}`, {
    method: "DELETE",
  });
}

export async function getRecentlyPlayed(limit = 24) {
  return apiRequest(`/library/recent?limit=${limit}`);
}

export async function getArtistProfiles() {
  return apiRequest("/library/artist-profiles");
}

export async function saveArtistProfileOnServer(name, patch) {
  return apiRequest("/library/artist-profiles", {
    method: "PUT",
    body: JSON.stringify({
      name,
      about: patch.about ?? "",
      image_url: patch.image_url ?? "",
    }),
  });
}

// ── Playlists ─────────────────────────────────────────────────────────────────
export async function getPlaylists() {
  return apiRequest("/playlists");
}

export async function deletePlaylist(playlistId) {
  return apiRequest(`/playlists/${playlistId}`, {
    method: "DELETE",
  });
}

export async function updatePlaylist(playlistId, payload) {
  return apiRequest(`/playlists/${playlistId}`, {
    method: "PUT",
    body: JSON.stringify(payload),
  });
}

export async function createPlaylist(name) {
  return apiRequest("/playlists", {
    method: "POST",
    body: JSON.stringify({ name }),
  });
}

export async function addSongToPlaylist(playlistId, song) {
  return apiRequest(`/playlists/${playlistId}/songs`, {
    method: "POST",
    body: JSON.stringify({
      song_id: song.id,
      title: song.title,
      artist: song.artist,
      genre: song.genre || null,
      mood_tag: song.mood_tag || null,
      image_url: song.image || song.image_url || null,
      preview_url: song.audio_url || song.preview_url || null,
      duration: song.duration || null,
    }),
  });
}

export async function removeSongFromPlaylist(playlistId, songId) {
  return apiRequest(`/playlists/${playlistId}/songs/${songId}`, {
    method: "DELETE",
  });
}

// ── Dashboard ─────────────────────────────────────────────────────────────────

export async function getDashboardStats() {
  return apiRequest("/dashboard/stats");
}

export async function getUserInsights() {
  return apiRequest("/dashboard/user-insights");
}

export async function getMoodHistory(days = 30) {
  return apiRequest(`/dashboard/mood-history?days=${days}`);
}

// ── Profile ───────────────────────────────────────────────────────────────────

export async function getMusicProfile() {
  return apiRequest("/profile/music");
}

// ── ML / Music DNA ────────────────────────────────────────────────────────────

export async function getMusicDNA(refresh = false) {
  return apiRequest(`/ml/music-dna${refresh ? "?refresh=true" : ""}`);
}

export async function getMLRecommendations(mood = "calm", limit = 10) {
  return apiRequest(`/ml/recommendations?mood=${encodeURIComponent(mood)}&limit=${limit}`);
}

export async function getMoodCorrelations(mood = null) {
  const query = mood ? `?mood=${encodeURIComponent(mood)}` : "";
  return apiRequest(`/ml/mood-correlations${query}`);
}

export async function getPreferenceProfile() {
  return apiRequest("/ml/preference-profile");
}

// ── Learning / queue / rows ───────────────────────────────────────────────────
export async function getForYou(limit = 12) {
  return apiRequest(`/ml/for-you?limit=${limit}`);
}

export async function getBecauseYouListened(limit = 8) {
  return apiRequest(`/ml/because-you-listened?limit=${limit}`);
}

export async function getQueueRecommendations(seed = {}, limit = 8, excludeIds = []) {
  const params = new URLSearchParams({ limit: String(limit) });
  if (seed.id) params.set("seed_id", String(seed.id));
  if (seed.title) params.set("seed_title", seed.title);
  if (seed.artist) params.set("seed_artist", seed.artist);
  if (seed.genre) params.set("seed_genre", seed.genre);
  if (seed.language) params.set("seed_language", seed.language);
  if (seed.mood_tag || seed.mood) params.set("seed_mood", seed.mood_tag || seed.mood);
  const album = seed.album || seed.film;
  if (album) params.set("seed_album", album);
  if (seed.year) params.set("seed_year", seed.year);
  if (Array.isArray(excludeIds) && excludeIds.length) {
    params.set("exclude_ids", excludeIds.slice(-60).join(","));
  }
  return apiRequest(`/ml/queue?${params.toString()}`);
}

export async function getTasteProfileV2() {
  return apiRequest("/ml/taste-profile-v2");
}

export async function logMusicEvent(payload) {
  return apiRequest("/ml/interaction", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

// ── Notifications ─────────────────────────────────────────────────────────────
export function getApiBaseUrl() {
  return API_BASE_URL;
}

export async function getNotifications(limit = 50, offset = 0) {
  return apiRequest(`/notifications?limit=${limit}&offset=${offset}`);
}

export async function getUnreadNotificationCount() {
  return apiRequest("/notifications/unread-count");
}

export async function markNotificationRead(id) {
  return apiRequest(`/notifications/${encodeURIComponent(id)}/read`, { method: "POST" });
}

export async function markAllNotificationsRead() {
  return apiRequest("/notifications/read-all", { method: "POST" });
}

export async function deleteNotification(id) {
  return apiRequest(`/notifications/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export async function getNotificationPreferences() {
  return apiRequest("/notifications/preferences");
}

export async function updateNotificationPreferences(patch) {
  return apiRequest("/notifications/preferences", {
    method: "PUT",
    body: JSON.stringify(patch),
  });
}

// ── Admin ─────────────────────────────────────────────────────────────────────
export async function getAdminOverview() {
  return apiRequest("/admin/overview");
}

export async function getAdminUsers(limit = 50, offset = 0) {
  return apiRequest(`/admin/users?limit=${limit}&offset=${offset}`);
}

export async function getAdminLogins(limit = 50, offset = 0) {
  return apiRequest(`/admin/logins?limit=${limit}&offset=${offset}`);
}
export async function getAdminMusicSources() {
  return apiRequest("/admin/music-sources");
}

export async function setAdminMusicSource(name, enabled) {
  return apiRequest(`/admin/music-sources/${encodeURIComponent(name)}`, {
    method: "PUT",
    body: JSON.stringify({ enabled: Boolean(enabled) }),
  });
}

export async function getAdminSongMetadata(query = "") {
  const suffix = query ? `?query=${encodeURIComponent(query)}` : "";
  return apiRequest(`/admin/song-metadata${suffix}`);
}

export async function setAdminSongMetadata(payload) {
  return apiRequest("/admin/song-metadata", {
    method: "PUT",
    body: JSON.stringify(payload),
  });
}

export async function getAdminSearchRules() {
  return apiRequest("/admin/search-rules");
}

export async function createAdminSearchRule(payload) {
  return apiRequest("/admin/search-rules", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function deleteAdminSearchRule(ruleId) {
  return apiRequest(`/admin/search-rules/${encodeURIComponent(ruleId)}`, {
    method: "DELETE",
  });
}
