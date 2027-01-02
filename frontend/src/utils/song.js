export function songId(song) {
  return song?.id ?? song?.song_id ?? null;
}

export function songImage(song) {
  return song?.image || song?.image_url || song?.album_image || null;
}

export function songAudio(song) {
  return song?.audio_url || song?.preview_url || song?.audio || null;
}

export function normalizeSong(song) {
  if (!song) return null;
  const id = songId(song);
  return {
    ...song,
    id,
    song_id: id,
    title: song.title || song.name || "Untitled Track",
    artist: song.artist || song.artist_name || "Unknown Artist",
    image: songImage(song),
    image_url: songImage(song),
    audio_url: songAudio(song),
    preview_url: songAudio(song),
    duration: song.duration || song.duration_seconds || 0,
    source: song.source || (String(id || "").includes(":") ? String(id).split(":")[0] : "saavn"),
    stream_type: song.stream_type || (song.source === "youtube" ? "embed" : "audio"),
    embed_url: song.embed_url || null,
    video_id: song.video_id || (String(id || "").startsWith("youtube:") ? String(id).slice(8) : null),
    category: song.category || null,
    license: song.license || null,
    attribution: song.attribution || null,
    is_preview: Boolean(song.is_preview),
  };
}

export function playlistCount(playlist) {
  if (!playlist || typeof playlist !== "object") return 0;
  if (Array.isArray(playlist.songs)) return playlist.songs.length;
  if (Array.isArray(playlist.tracks)) return playlist.tracks.length;
  const count = playlist.song_count ?? playlist.songs_count ?? playlist.total_songs ?? playlist.track_count;
  return Number.isFinite(Number(count)) ? Number(count) : 0;
}

export function playlistCover(playlist) {
  if (!playlist || typeof playlist !== "object") return null;
  const explicit =
    playlist.image_url ||
    playlist.image ||
    playlist.cover_image ||
    playlist.cover_url ||
    playlist.cover ||
    null;
  if (typeof explicit === "string" && explicit.trim()) return explicit.trim();
  const list = Array.isArray(playlist.songs)
    ? playlist.songs
    : Array.isArray(playlist.tracks)
      ? playlist.tracks
      : [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const art = songImage(item);
    if (art) return art;
  }
  return null;
}

export function userAvatar(user) {
  if (!user || typeof user !== "object") return null;
  const src =
    user.avatar_url ||
    user.avatar ||
    user.profile_picture ||
    user.profile_image ||
    user.picture ||
    null;
  return typeof src === "string" && src.trim() ? src.trim() : null;
}

export function formatSec(sec) {
  const value = Number(sec);
  if (!Number.isFinite(value) || value < 0) return "0:00";
  const m = Math.floor(value / 60);
  const s = Math.floor(value % 60);
  return `${m}:${s < 10 ? "0" : ""}${s}`;
}

function flattenSongs(list) {
  const out = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const children = Array.isArray(item.tracks)
      ? item.tracks
      : Array.isArray(item.songs)
        ? item.songs
        : null;
    if (children) {
      const parentImage = songImage(item);
      for (const child of children) {
        const normalized = normalizeSong(child);
        if (normalized && !normalized.image && parentImage) {
          normalized.image = parentImage;
          normalized.image_url = parentImage;
        }
        out.push(normalized);
      }
    } else {
      out.push(normalizeSong(item));
    }
  }
  return out.filter(Boolean);
}

export function extractList(res) {
  if (!res) return [];
  if (Array.isArray(res)) return flattenSongs(res);
  if (typeof res !== "object") return [];

  const candidates = [
    res.tracks,
    res.songs,
    res.items,
    res.recommendations,
    res.results,
    res.playlists,
    res.mixes,
    res.data,
  ];
  for (const candidate of candidates) {
    if (Array.isArray(candidate)) return flattenSongs(candidate);
    if (candidate && typeof candidate === "object") {
      const nested = extractList(candidate);
      if (nested.length) return nested;
    }
  }

  // Object keyed by mood/playlist name -> list of songs.
  const values = Object.values(res);
  if (values.length && values.every((v) => Array.isArray(v))) {
    return values.flatMap((v) => flattenSongs(v));
  }

  return [];
}
