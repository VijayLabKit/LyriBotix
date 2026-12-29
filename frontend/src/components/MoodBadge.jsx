import { MOOD_COLORS } from "../theme";

export default function MoodBadge({ mood }) {
  const key = (mood || "calm").toLowerCase();
  const data = MOOD_COLORS[key] || MOOD_COLORS.calm;

  return (
    <span className="mood-badge" style={{ background: data.color }}>
      <span className="mood-badge-dot" />
      {data.label}
    </span>
  );
}
