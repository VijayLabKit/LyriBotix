import { CATEGORY_COLORS, MOOD_COLORS } from "../theme";

export default function CategoryTile({ mood, index = 0, selected = false, onClick }) {
  const data = MOOD_COLORS[mood] || MOOD_COLORS.calm;
  const color = CATEGORY_COLORS[index % CATEGORY_COLORS.length];

  return (
    <button
      className={`category-tile${selected ? " selected" : ""}`}
      style={{ background: color }}
      onClick={() => onClick?.(mood)}
    >
      <span className="tile-icon" aria-hidden="true">{data.icon}</span>
      <span>{data.label}</span>
    </button>
  );
}
