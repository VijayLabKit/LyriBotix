import {
  Waves,
  Sparkles,
  CloudRain,
  Zap,
  Heart,
  Flame,
  Brain,
  Moon,
  Rocket,
  Leaf,
} from "lucide-react";
import { MOOD_COLORS } from "../theme";

const MOOD_ICONS = {
  calm: Waves,
  happy: Sparkles,
  sad: CloudRain,
  energetic: Zap,
  romantic: Heart,
  angry: Flame,
  focused: Brain,
  relaxed: Moon,
  motivated: Rocket,
  stressed: Leaf,
};

export default function CategoryTile({ mood, selected = false, onClick }) {
  const data = MOOD_COLORS[mood] || MOOD_COLORS.calm;
  const Icon = MOOD_ICONS[mood] || Waves;

  return (
    <button
      type="button"
      className={`category-tile${selected ? " selected" : ""}`}
      style={{ background: data.color, "--tile-tint": data.tint }}
      onClick={() => onClick?.(mood)}
    >
      <span className="tile-icon" aria-hidden="true">
        <Icon size={20} strokeWidth={1.8} />
      </span>
      <span>{data.label}</span>
    </button>
  );
}
