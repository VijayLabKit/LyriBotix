/**
 * LyriBotix — Design Tokens
 * Single source of truth for brand colours and spacing.
 */

export const THEME = {
  bg: "#110E18",
  surface: "#181C2E",
  raised: "#222842",
  input: "#222842",
  primary: "#2E50A3",
  accent: "#44BAED",
  highlight: "#ADDEF5",
  textPrimary: "#F4F7FB",
  textSecondary: "#9AA6C0",
  border: "#2A3354",
  focus: "#44BAED",
  volume: "#44BAED",
  font: "'Montserrat', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
  wordmarkFont: "'Syne', 'Montserrat', sans-serif",
  monoFont: "'Source Code Pro', ui-monospace, monospace",
  radius: "8px",
  radiusSmall: "4px",
  radiusPanel: "16px",
  radiusRound: "9999px",
  space: { 1: "4px", 2: "8px", 3: "12px", 4: "16px", 5: "24px", 6: "32px", 7: "48px" },
};

// Subtle surfaces with one accent; no bright category blocks.
export const CATEGORY_COLORS = [
  "#1E2A45",
  "#20304A",
  "#1B3147",
  "#21344E",
  "#1D2C40",
  "#24314F",
];

export const MOOD_COLORS = {
  calm: { color: "#1B3147", label: "Calm", tint: "#44BAED" },
  happy: { color: "#1E2A45", label: "Happy", tint: "#ADDEF5" },
  sad: { color: "#20304A", label: "Sad", tint: "#7FB6DA" },
  energetic: { color: "#21344E", label: "Energetic", tint: "#44BAED" },
  romantic: { color: "#1D2C40", label: "Romantic", tint: "#9CC9E8" },
  angry: { color: "#20304A", label: "Intense", tint: "#6FA8D6" },
  focused: { color: "#1B3147", label: "Focused", tint: "#44BAED" },
  relaxed: { color: "#1E2A45", label: "Relaxed", tint: "#ADDEF5" },
  motivated: { color: "#21344E", label: "Motivated", tint: "#44BAED" },
  stressed: { color: "#1D2C40", label: "Stressed", tint: "#9CC9E8" },
};

export const CHART_COLORS = [
  "#44BAED",
  "#2E50A3",
  "#7FB6DA",
  "#ADDEF5",
  "#3A6BC4",
  "#5D7A9E",
  "#9AA6C0",
];
