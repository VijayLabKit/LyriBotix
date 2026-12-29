/**
 * Tolerant helpers for backend payloads whose exact field names vary.
 */

export function firstDefined(...values) {
  for (const value of values) {
    if (value !== undefined && value !== null) return value;
  }
  return undefined;
}

export function asArray(value) {
  if (Array.isArray(value)) return value;
  if (value && typeof value === "object") return Object.values(value);
  return [];
}

/**
 * Convert common leaderboard/distribution payloads to [{ name, value }].
 * Accepts:
 *  - [{ genre: "pop", count: 4, ... }]  (any object with a label + numeric field)
 *  - { pop: 4, rock: 2 }
 *  - ["pop", "rock"] or [4, 2] (uses the provided fallback names)
 */
export function toChartData(raw, fallbackLabel = "Item") {
  if (!raw) return [];

  if (Array.isArray(raw)) {
    return raw
      .map((item, index) => {
        if (typeof item === "string") return { name: item, value: 1 };
        if (typeof item === "number") return { name: `${fallbackLabel} ${index + 1}`, value: item };
        if (!item || typeof item !== "object") return null;
        const name = String(
          firstDefined(
            item.name,
            item.label,
            item.genre,
            item.mood,
            item.artist,
            item.title,
            item.key,
            item.date,
            item.day,
            `${fallbackLabel} ${index + 1}`
          )
        );
        const numeric = Object.entries(item).find(
          ([key, val]) => typeof val === "number" && !["id", "rank", "position", "year"].includes(key)
        );
        const value = Number(
          firstDefined(
            item.value,
            item.count,
            item.score,
            item.total,
            item.plays,
            item.percentage,
            item.weight,
            numeric?.[1],
            0
          )
        );
        return { name, value: Number.isFinite(value) ? value : 0 };
      })
      .filter((d) => d && Number.isFinite(d.value));
  }

  if (typeof raw === "object") {
    return Object.entries(raw)
      .map(([name, value]) => ({
        name,
        value:
          typeof value === "number"
            ? value
            : Number(value?.count ?? value?.value ?? value?.score ?? 0),
      }))
      .filter((d) => Number.isFinite(d.value) && d.value > 0);
  }

  return [];
}

export function humanizeKey(key) {
  return String(key)
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function formatNumber(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return "0";
  if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (Math.abs(n) >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(Math.round(n * 10) / 10);
}
