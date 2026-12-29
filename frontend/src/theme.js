/**
 * LyriBotix — Flat Design Tokens
 * Solid surfaces, Inter typography, 8px spacing grid.
 */

export const THEME = {
  // Solid surfaces
  bg: "#1C252B",
  surface: "#232F36",
  input: "#263238",

  // Accents
  accent: "#7B71EE",
  volume: "#E5AC6F",

  // Text
  textPrimary: "#FFFFFF",
  textSecondary: "#8A979F",

  // Category tile palette
  categories: ["#9B1FE0", "#FFC043", "#008ED8", "#A82B47", "#05898A", "#DF653D"],

  // Typography
  font: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
  wordmarkFont: "'Syne', 'Inter', sans-serif",

  // Radii
  radius: "4px",
  radiusPanel: "16px",
  radiusRound: "9999px",
};

export const CATEGORY_COLORS = THEME.categories;

export const MOOD_COLORS = {
  calm: { color: "#008ED8", label: "Calm", icon: "🌊" },
  happy: { color: "#FFC043", label: "Happy", icon: "✨" },
  sad: { color: "#A82B47", label: "Sad", icon: "🌧️" },
  energetic: { color: "#DF653D", label: "Energetic", icon: "⚡" },
  romantic: { color: "#9B1FE0", label: "Romantic", icon: "💖" },
  angry: { color: "#A82B47", label: "Intense", icon: "🔥" },
  focused: { color: "#05898A", label: "Focused", icon: "🧠" },
  relaxed: { color: "#05898A", label: "Relaxed", icon: "🌙" },
  motivated: { color: "#DF653D", label: "Motivated", icon: "🚀" },
  stressed: { color: "#9B1FE0", label: "Stressed", icon: "🌿" },
};

export const CHART_COLORS = [
  THEME.accent,
  "#9B1FE0",
  "#FFC043",
  "#008ED8",
  "#A82B47",
  "#05898A",
  "#DF653D",
];
