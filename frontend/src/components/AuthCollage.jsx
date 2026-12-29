import { useEffect, useState } from "react";
import { Music2 } from "lucide-react";
import { getPopularTracks } from "../api";
import { CATEGORY_COLORS } from "../theme";
import { extractList } from "../utils/song";

export default function AuthCollage() {
  const [images, setImages] = useState([]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const tracks = extractList(await getPopularTracks(6));
        const urls = tracks
          .map((t) => t.image || t.image_url)
          .filter(Boolean)
          .slice(0, 6);
        if (active) setImages(urls);
      } catch {
        // Offline / unauthenticated: show abstract colour tiles instead.
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const cells = Array.from({ length: 6 }, (_, i) => images[i] || null);

  return (
    <div className="auth-collage" aria-hidden="true">
      {cells.map((src, i) =>
        src ? (
          <img key={i} className="auth-collage-cell" src={src} alt="" />
        ) : (
          <div
            key={i}
            className="auth-collage-abstract"
            style={{ background: CATEGORY_COLORS[i % CATEGORY_COLORS.length] }}
          >
            <Music2 size={32} color="rgba(255,255,255,0.85)" />
          </div>
        )
      )}
    </div>
  );
}
