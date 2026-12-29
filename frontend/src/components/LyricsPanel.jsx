import { Music2 } from "lucide-react";
import useLyrics from "../hooks/useLyrics";

export default function LyricsPanel({ song, className = "" }) {
  const { lyrics, loading } = useLyrics(song);

  if (loading) {
    return (
      <div className={`lyrics-panel${className ? ` ${className}` : ""}`} role="status" aria-label="Loading lyrics">
        <div className="skeleton lyrics-skeleton" />
        <div className="skeleton lyrics-skeleton short" />
        <div className="skeleton lyrics-skeleton" />
        <div className="skeleton lyrics-skeleton short" />
      </div>
    );
  }

  if (!lyrics.trim()) {
    return (
      <div className={`lyrics-panel lyrics-empty${className ? ` ${className}` : ""}`}>
        <Music2 size={20} color="var(--text-secondary)" />
        <span>Lyrics aren&apos;t available for this track yet.</span>
      </div>
    );
  }

  return (
    <div className={`lyrics-panel${className ? ` ${className}` : ""}`}>
      {lyrics
        .split(/\r?\n/)
        .map((line, i) =>
          line.trim() ? (
            <p key={i} className="lyrics-line">
              {line}
            </p>
          ) : (
            <div key={i} className="lyrics-gap" aria-hidden="true" />
          )
        )}
    </div>
  );
}
