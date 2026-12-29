import { useState } from "react";
import { Music2 } from "lucide-react";
import { CATEGORY_COLORS } from "../theme";

export default function AlbumArt({ image, alt = "Cover", size = 48, radius = 4, colorIndex = 0, className = "" }) {
  const [failed, setFailed] = useState(false);
  const style = {
    width: size,
    height: size,
    borderRadius: radius,
  };

  if (image && !failed) {
    return (
      <img
        className={`cover-img ${className}`}
        src={image}
        alt={alt}
        style={style}
        onError={() => setFailed(true)}
      />
    );
  }

  return (
    <div
      className={`cover-fallback ${className}`}
      style={{
        ...style,
        background: CATEGORY_COLORS[colorIndex % CATEGORY_COLORS.length],
      }}
      aria-hidden="true"
    >
      <Music2 size={Math.max(16, Math.round(size * 0.4))} color="#FFFFFF" />
    </div>
  );
}
