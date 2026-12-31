/**
 * Queue helpers (pure, testable).
 * - Search play -> keep the search results, then autofill recommendations.
 * - Playlist / album play -> keep order, then autofill recommendations.
 * - Manual "Play next" / "Add to queue" always take priority.
 */

export function trackId(song) {
  return String(song?.id ?? song?.song_id ?? "");
}

export function buildQueue(song, list) {
  if (!song) return [];
  const id = trackId(song);
  const validList = Array.isArray(list) ? list.filter(Boolean) : [];
  if (validList.length <= 1) return [song];
  const existingIndex = validList.findIndex((item) => trackId(item) === id);
  if (existingIndex === -1) return [song, ...validList];
  return validList;
}

export function addToManualQueue(manualQueue, song, mode = "add") {
  if (!song) return manualQueue || [];
  const id = trackId(song);
  const rest = (manualQueue || []).filter((item) => trackId(item) !== id);
  if (mode === "next") return [song, ...rest];
  return [...rest, song];
}

export function removeFromManualQueue(manualQueue, song) {
  const id = trackId(song);
  return (manualQueue || []).filter((item) => trackId(item) !== id);
}

export function appendAutofill(queue, songs, max = 30) {
  const next = Array.isArray(queue) ? [...queue] : [];
  const seen = new Set(next.map(trackId));
  for (const song of songs || []) {
    const id = trackId(song);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    next.push(song);
    if (next.length >= max) break;
  }
  return next;
}

export function blendAutofill(queue, songs, currentId, { every = 3, max = 60 } = {}) {
  const base = Array.isArray(queue) ? [...queue] : [];
  const index = base.findIndex((song) => trackId(song) === currentId);
  const head = index >= 0 ? base.slice(0, index + 1) : [];
  const tail = index >= 0 ? base.slice(index + 1) : base;
  const seen = new Set([...head, ...tail].map(trackId));
  const additions = [];
  for (const song of songs || []) {
    const id = trackId(song);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    additions.push(song);
    if (additions.length >= 10) break;
  }

  const merged = [...head];
  let additionIndex = 0;
  for (let i = 0; i < tail.length; i += 1) {
    merged.push(tail[i]);
    if ((i + 1) % every === 0 && additionIndex < additions.length) {
      merged.push(additions[additionIndex]);
      additionIndex += 1;
    }
  }
  while (additionIndex < additions.length) {
    merged.push(additions[additionIndex]);
    additionIndex += 1;
  }
  return merged.slice(0, Math.max(max, head.length));
}

export function getUpNext(queue, currentId, manualQueue, limit = 5) {
  const manual = (manualQueue || []).filter((s) => trackId(s) !== currentId);
  const q = Array.isArray(queue) ? queue : [];
  const idx = q.findIndex((s) => trackId(s) === currentId);
  const rest = idx >= 0 ? q.slice(idx + 1) : q;
  const seen = new Set([currentId, ...manual.map(trackId)]);
  const auto = [];
  for (const song of rest) {
    const id = trackId(song);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    auto.push(song);
  }
  return [...manual, ...auto].slice(0, limit);
}

/**
 * Work out the next track.
 * Returns { song, manualQueue, wrapped }. `song` is null when nothing is left.
 */
export function pickNext({
  queue,
  currentId,
  manualQueue,
  shuffle = false,
  repeat = "off",
  auto = false,
  random = Math.random,
}) {
  const manual = Array.isArray(manualQueue) ? [...manualQueue] : [];
  if (manual.length) {
    const song = manual.shift();
    return { song, manualQueue: manual, wrapped: false };
  }
  const q = Array.isArray(queue) ? queue : [];
  if (!q.length) return { song: null, manualQueue: manual, wrapped: false };

  const index = q.findIndex((s) => trackId(s) === currentId);

  if (shuffle && q.length > 1) {
    let pick = index;
    for (let i = 0; i < 10 && pick === index; i += 1) {
      pick = Math.floor(random() * q.length);
    }
    if (pick === index) pick = (index + 1) % q.length;
    return { song: q[pick], manualQueue: manual, wrapped: false };
  }

  if (index >= 0 && index < q.length - 1) {
    return { song: q[index + 1], manualQueue: manual, wrapped: false };
  }
  if (!auto || repeat === "all") {
    return { song: q[0], manualQueue: manual, wrapped: true };
  }
  return { song: null, manualQueue: manual, wrapped: false };
}

export function previousFromHistory(history, currentId) {
  const list = Array.isArray(history) ? [...history] : [];
  while (list.length) {
    const song = list.pop();
    if (trackId(song) && trackId(song) !== currentId) {
      return { song, history: list };
    }
  }
  return { song: null, history: list };
}
