import { useEffect, useState } from "react";
import { ChevronDown, ChevronUp, ListMusic, UserRound } from "lucide-react";
import { usePlayer } from "../hooks/usePlayer";
import { useApp } from "../hooks/useApp";
import { searchMusic } from "../api";
import { extractList, songId } from "../utils/song";
import useLyrics from "../hooks/useLyrics";
import AlbumArt from "./AlbumArt";
import PlayStateIcon from "./PlayStateIcon";
import useOverlayBack from "../hooks/useOverlayBack";

/**
 * Shared Now Playing detail sections used by the desktop sidebar and the
 * mobile/desktop Now Playing dialog. Sections with no data are hidden.
 * Up Next always renders content (queue first, then recommendations).
 */
export default function NowPlayingDetails() {
  const {
    currentSong,
    upNext,
    queue,
    manualQueue,
    autofillLoading,
    playFromQueue,
    playTrack,
    togglePlay,
  } = usePlayer();
  const { getArtistProfile, navigate } = useApp();
  const { lyrics, loading: lyricsLoading } = useLyrics(currentSong);

  const [showQueue, setShowQueue] = useState(false);
  useOverlayBack(showQueue, setShowQueue);
  const [lyricsOpen, setLyricsOpen] = useState(false);
  const [artistSongs, setArtistSongs] = useState([]);
  const [artistSongsLoading, setArtistSongsLoading] = useState(false);

  const currentId = songId(currentSong);
  const artistName = (currentSong?.artist || currentSong?.artist_name || "").trim();
  const profile = artistName ? getArtistProfile(artistName) : { about: "", image_url: "" };
  const lyricsText = (lyrics || "").trim();
  const lyricLines = lyricsText ? lyricsText.split(/\r?\n/).filter((line) => line.trim()) : [];

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setShowQueue(false);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLyricsOpen(false);
  }, [currentId]);

  useEffect(() => {
    let active = true;
    if (!artistName) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setArtistSongs([]);
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setArtistSongsLoading(false);
      return undefined;
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setArtistSongsLoading(true);
    searchMusic(artistName, 8)
      .then((data) => {
        if (!active) return;
        const target = artistName.toLowerCase();
        const list = extractList(data);
        const matching = list.filter((song) => {
          const names = String(song?.artist || "").toLowerCase();
          return names.includes(target);
        });
        const songs = (matching.length ? matching : list).filter(
          (song) => songId(song) !== currentId
        );
        setArtistSongs(songs.slice(0, 4));
      })
      .catch(() => {
        if (active) setArtistSongs([]);
      })
      .finally(() => {
        if (active) setArtistSongsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [artistName, currentId]);

  if (!currentSong) return null;

  // Full queue view for "See queue": manual items first, then queue order.
  const manualIds = new Set((manualQueue || []).map(songId));
  const seen = new Set([currentId]);
  const fullQueue = [];
  for (const song of [...(manualQueue || []), ...(queue || [])]) {
    const id = songId(song);
    if (!id || seen.has(id) || manualIds.has(id) && fullQueue.includes(song)) continue;
    seen.add(id);
    fullQueue.push(song);
  }
  const visibleQueue = showQueue ? fullQueue : upNext;
  const artistImage = profile.image_url || artistSongs.find((s) => s.image || s.image_url)?.image || artistSongs.find((s) => s.image || s.image_url)?.image_url || null;

  return (
    <div className="np-details">
      <section className="np-section" aria-label="Up Next">
        <div className="np-section-head">
          <h3>Up Next</h3>
          {fullQueue.length > 0 && (
            <button type="button" className="link-action np-link" onClick={() => setShowQueue((v) => !v)}>
              {showQueue ? "Show less" : "See queue"}
            </button>
          )}
        </div>
        {visibleQueue.length > 0 ? (
          <div className="np-list">
            {visibleQueue.map((song, i) => {
              const id = songId(song) || i;
              return (
                <button
                  type="button"
                  key={`${id}-${i}`}
                  className="np-track"
                  onClick={() => playFromQueue(song)}
                  aria-label={`Play ${song.title || "track"} next`}
                >
                  <AlbumArt image={song.image || song.image_url} size={40} colorIndex={i} />
                  <span className="np-track-text">
                    <span className="row-title truncate">{song.title || song.name || "Untitled Track"}</span>
                    <span className="sub-title truncate">{song.artist || song.artist_name || "Unknown Artist"}</span>
                  </span>
                </button>
              );
            })}
          </div>
        ) : autofillLoading ? (
          <div className="np-list" role="status" aria-label="Loading recommendations">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="skeleton skeleton-row np-skeleton" />
            ))}
          </div>
        ) : (
          <div className="np-list">
            <p className="sub-title np-note">
              No more tracks in the queue. Press Next to load recommendations.
            </p>
          </div>
        )}
      </section>

      {(lyricsLoading || lyricLines.length > 0) && (
        <section className="np-section" aria-label="Lyrics">
          <div className="np-section-head">
            <h3>Lyrics</h3>
            {lyricLines.length > 6 && (
              <button type="button" className="link-action np-link" onClick={() => setLyricsOpen((v) => !v)}>
                {lyricsOpen ? "Collapse" : "Expand"}
              </button>
            )}
          </div>
          {lyricsLoading ? (
            <div className="np-lyrics" role="status" aria-label="Loading lyrics">
              <div className="skeleton lyrics-skeleton" />
              <div className="skeleton lyrics-skeleton short" />
              <div className="skeleton lyrics-skeleton" />
            </div>
          ) : (
            <div className={`np-lyrics${lyricsOpen ? " expanded" : ""}`}>
              {(lyricsOpen ? lyricLines : lyricLines.slice(0, 6)).map((line, i) => (
                <p key={i} className="lyrics-line">{line}</p>
              ))}
              {lyricLines.length > 6 && !lyricsOpen && (
                <button type="button" className="link-action np-link np-lyrics-more" onClick={() => setLyricsOpen(true)}>
                  More <ChevronDown size={14} />
                </button>
              )}
              {lyricsOpen && lyricLines.length > 6 && (
                <button type="button" className="link-action np-link np-lyrics-more" onClick={() => setLyricsOpen(false)}>
                  Less <ChevronUp size={14} />
                </button>
              )}
            </div>
          )}
        </section>
      )}

      {artistName && (
        <section className="np-section" aria-label="About the artist">
          <div className="np-section-head">
            <h3>About the artist</h3>
          </div>
          <div className="np-artist-head">
            <span className="np-artist-avatar" aria-hidden="true">
              {artistImage ? (
                <img src={artistImage} alt="" />
              ) : (
                <UserRound size={22} />
              )}
            </span>
            <button type="button" className="np-artist-name" onClick={() => navigate("artist", { artist: artistName })}>
              {artistName}
            </button>
          </div>
          {profile.about ? (
            <p className="np-artist-bio">{profile.about}</p>
          ) : null}
          {(artistSongsLoading || artistSongs.length > 0) && (
            <div className="np-artist-songs">
              <div className="np-subhead">
                <ListMusic size={14} /> More songs by {artistName}
              </div>
              {artistSongsLoading ? (
                <div className="np-list" role="status" aria-label="Loading artist songs">
                  {Array.from({ length: 3 }).map((_, i) => (
                    <div key={i} className="skeleton skeleton-row np-skeleton" />
                  ))}
                </div>
              ) : (
                <div className="np-list">
                  {artistSongs.map((song, i) => (
                    <button
                      type="button"
                      key={songId(song) || i}
                      className={`np-track${songId(song) === currentId ? " active" : ""}`}
                      onClick={() => {
                        if (songId(song) === currentId) togglePlay();
                        else playTrack(song, artistSongs);
                      }}
                      aria-label={`${songId(song) === currentId ? "Toggle" : "Play"} ${song.title || "track"}`}
                    >
                      <AlbumArt image={song.image || song.image_url} size={40} colorIndex={i} />
                      <span className="np-track-text">
                        <span className="row-title truncate">{song.title || "Untitled Track"}</span>
                        <span className="sub-title truncate">{song.album || artistName}</span>
                      </span>
                      <PlayStateIcon song={song} size={14} className="np-play-icon" />
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
