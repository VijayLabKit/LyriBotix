import { Heart, UserRound } from "lucide-react";
import { usePlayer } from "../hooks/usePlayer";
import { useApp } from "../hooks/useApp";
import AlbumArt from "./AlbumArt";
import LyricsPanel from "./LyricsPanel";

export default function NowSidebar() {
  const { currentSong } = usePlayer();
  const { navigate, isLiked, toggleLike, getArtistProfile } = useApp();

  if (!currentSong) return null;

  const liked = isLiked(currentSong);
  const artistName = currentSong.artist || "Unknown Artist";
  const profile = getArtistProfile(artistName);
  const openArtist = () => navigate("artist", { artist: artistName });

  return (
    <aside className="now-sidebar" aria-label="Now playing, lyrics and artist">
      <div className="now-sidebar-head">
        <span className="label">Now playing</span>
      </div>

      <div className="now-sidebar-art">
        <AlbumArt
          image={currentSong.image || currentSong.image_url}
          alt={currentSong.title}
          size="100%"
          radius="4px"
        />
      </div>

      <div className="now-sidebar-meta">
        <div className="now-sidebar-title-row">
          <div className="now-sidebar-title">{currentSong.title}</div>
          <button
            className="btn-icon"
            aria-label={liked ? "Unlike" : "Like"}
            onClick={() => toggleLike(currentSong)}
          >
            <Heart
              size={18}
              color={liked ? "var(--accent)" : "var(--text-secondary)"}
              fill={liked ? "var(--accent)" : "none"}
            />
          </button>
        </div>
        <button className="artist-link" onClick={openArtist}>
          {artistName}
        </button>
      </div>

      <section className="now-sidebar-section" aria-label="Lyrics">
        <div className="now-sidebar-section-head">
          <h3>Lyrics</h3>
        </div>
        <LyricsPanel song={currentSong} className="lyrics-panel-sidebar" />
      </section>

      <section className="now-sidebar-section" aria-label="About the artist">
        <div className="now-sidebar-section-head">
          <h3>About the artist</h3>
        </div>
        <p className="now-sidebar-about">
          {profile.about || `${artistName} hasn't added a bio yet.`}
        </p>
        <button className="btn btn-secondary now-sidebar-artist-btn" onClick={openArtist}>
          <UserRound size={16} /> View artist
        </button>
      </section>
    </aside>
  );
}
