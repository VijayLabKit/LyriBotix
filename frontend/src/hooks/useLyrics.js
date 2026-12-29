import { useEffect, useState } from "react";
import { getTrackLyrics } from "../api";

function extractLyrics(data) {
  if (!data) return "";
  if (typeof data === "string") return data;
  const candidate =
    data.lyrics ||
    data.lyrics_text ||
    data.text ||
    data.content ||
    data.track?.lyrics ||
    data.data?.lyrics ||
    "";
  return typeof candidate === "string" ? candidate : "";
}

export default function useLyrics(song) {
  const id = song?.id ?? song?.song_id ?? null;
  const inline =
    typeof song?.lyrics === "string" && song.lyrics.trim() ? song.lyrics : "";
  const [lyrics, setLyrics] = useState(inline);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (inline) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setLyrics(inline);
      setLoading(false);
      return undefined;
    }
    if (!id) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setLyrics("");
      setLoading(false);
      return undefined;
    }
    let active = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLyrics("");
    setLoading(true);
    getTrackLyrics(id)
      .then((data) => {
        if (active) setLyrics(extractLyrics(data));
      })
      .catch(() => {
        if (active) setLyrics("");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [id, inline]);

  return { lyrics, loading };
}
