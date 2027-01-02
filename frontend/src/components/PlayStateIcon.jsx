import { Loader2, Pause, Play } from "lucide-react";
import { usePlayer } from "../hooks/usePlayer";
import { songId } from "../utils/song";

/** One shared play/pause/spinner icon driven by the global player state. */
export default function PlayStateIcon({ song, size = 16, className = "" }) {
  const { currentSong, isPlaying, isLoading } = usePlayer();
  const id = songId(song);
  const active = Boolean(id && currentSong && songId(currentSong) === id);
  const loading = active && isLoading;
  const playing = active && isPlaying;
  if (loading) {
    return <Loader2 size={size} className={`spin ${className}`.trim()} aria-hidden="true" />;
  }
  if (playing) {
    return <Pause size={size} fill="currentColor" className={className} aria-hidden="true" />;
  }
  return <Play size={size} fill="currentColor" className={`play-nudge-sm ${className}`.trim()} aria-hidden="true" />;
}
