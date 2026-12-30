import { useEffect, useState } from "react";
import { getForYou } from "../api";
import { extractList } from "../utils/song";
import CompactTrackCard from "./CompactTrackCard";

/** Related recommendations shown below short pages so they never feel empty. */
export default function RelatedTracks({ title = "Recommended for you", limit = 6 }) {
  const [songs, setSongs] = useState([]);

  useEffect(() => {
    let active = true;
    getForYou(limit)
      .then((data) => {
        if (active) setSongs(extractList(data).slice(0, limit));
      })
      .catch(() => {
        if (active) setSongs([]);
      });
    return () => {
      active = false;
    };
  }, [limit]);

  if (!songs.length) return null;

  return (
    <section className="related-tracks" aria-label={title}>
      <div className="section-head">
        <h2 className="section-title">{title}</h2>
      </div>
      <div className="compact-scroll">
        {songs.map((song, i) => (
          <CompactTrackCard key={song.id || i} song={song} index={i} list={songs} />
        ))}
      </div>
    </section>
  );
}
