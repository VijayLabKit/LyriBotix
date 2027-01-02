import { useEffect, useState } from "react";
import { ArrowLeft, Pencil, Shuffle, UserRound } from "lucide-react";
import { searchMusic } from "../api";
import { useApp } from "../hooks/useApp";
import { usePlayer } from "../hooks/usePlayer";
import { extractList, songId } from "../utils/song";
import TrackRow from "../components/TrackRow";
import PlayStateIcon from "../components/PlayStateIcon";
import ImagePicker from "../components/ImagePicker";
import { EmptyState, ErrorState, SkeletonRows } from "../components/StateViews";

export default function ArtistScreen() {
  const { selectedArtist, goBack, getArtistProfile, saveArtistProfile, toast } = useApp();
  const { playTrack, togglePlay, currentSong } = usePlayer();

  const artistName = (selectedArtist || "").trim();
  const profile = getArtistProfile(artistName);

  const [songs, setSongs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);
  const [aboutDraft, setAboutDraft] = useState("");
  const [imageDraft, setImageDraft] = useState("");

  useEffect(() => {
    let active = true;
    if (!artistName) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setSongs([]);
      setLoading(false);
      return undefined;
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true);
    setError("");
    searchMusic(artistName, 50)
      .then((data) => {
        if (!active) return;
        const list = extractList(data);
        const target = artistName.toLowerCase();
        const matching = list.filter((song) =>
          String(song?.artist || "").toLowerCase().includes(target)
        );
        setSongs(matching.length ? matching : list);
      })
      .catch((err) => {
        if (active) setError(err.message || "Could not load artist tracks.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [artistName]);

  const startEdit = () => {
    setAboutDraft(profile.about);
    setImageDraft(profile.image_url);
    setEditing(true);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    try {
      await saveArtistProfile(artistName, {
        about: aboutDraft.trim(),
        image_url: imageDraft.trim(),
      });
      setEditing(false);
      toast("Artist profile updated", "success");
    } catch {
      // The app provider already shows the error toast.
    }
  };

  const shufflePlay = () => {
    if (!songs.length) return;
    const shuffled = [...songs].sort(() => Math.random() - 0.5);
    playTrack(shuffled[0], shuffled);
  };

  return (
    <div className="artist-page">
      <div className="screen-top">
        <button className="btn-icon" aria-label="Back" onClick={() => goBack("library")}>
          <ArrowLeft size={20} />
        </button>
        <h1 className="screen-heading">{artistName || "Artist"}</h1>
        {artistName && !editing && (
          <button className="link-action" onClick={startEdit}>
            <Pencil size={14} className="link-action-icon" /> Edit
          </button>
        )}
      </div>

      {!artistName ? (
        <EmptyState
          title="No artist selected"
          message="Open an artist from Now Playing, your library or the artists tab."
        />
      ) : (
        <>
          <div className="artist-hero">
            <div className="artist-hero-avatar">
              {profile.image_url ? (
                <img src={profile.image_url} alt="" />
              ) : (
                <UserRound size={36} />
              )}
            </div>
            <div className="artist-hero-info">
              <div className="sub-title on-accent-sub">Artist</div>
              <div className="section-title artist-hero-name">{artistName}</div>
              <div className="artist-hero-stats">
                {loading
                  ? "Loading songs..."
                  : `${songs.length} ${songs.length === 1 ? "song" : "songs"} on LyriBotix`}
              </div>
            </div>
          </div>

          {editing ? (
            <form className="panel account-card artist-edit-card" onSubmit={handleSave}>
              <div className="account-head">
                <h2 className="section-title">Edit artist profile</h2>
              </div>

              <div className="form-field">
                <span className="form-label">Artist photo</span>
                <ImagePicker
                  value={imageDraft}
                  onChange={setImageDraft}
                  label="Artist photo"
                  shape="round"
                  hint="Upload a JPG, PNG or WebP up to 1.5 MB, or paste an image URL."
                />
              </div>

              <div className="form-field">
                <label className="form-label" htmlFor="artist-about">
                  About
                </label>
                <textarea
                  id="artist-about"
                  className="input-field textarea-field"
                  rows={5}
                  maxLength={600}
                  value={aboutDraft}
                  onChange={(e) => setAboutDraft(e.target.value)}
                  placeholder={`Tell listeners about ${artistName}...`}
                />
                <span className="form-hint">{aboutDraft.length}/600</span>
              </div>

              <div className="form-actions">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setEditing(false)}
                >
                  Cancel
                </button>
                <button type="submit" className="btn btn-accent">
                  Save profile
                </button>
              </div>
            </form>
          ) : (
            <div className="panel artist-about-card">
              <div className="account-head">
                <h2 className="section-title">About</h2>
              </div>
              <p className="artist-about-text">
                {profile.about ||
                  "No artist bio yet. Tap Edit to add an about section and a photo."}
              </p>
            </div>
          )}

          <div className="action-row">
            <button
              className="btn btn-accent"
              onClick={() => {
                if (!songs.length) return;
                if (currentSong?.id === songs[0].id) togglePlay();
                else playTrack(songs[0], songs);
              }}
              disabled={!songs.length}
            >
              <PlayStateIcon song={songs[0]} size={16} /> Play
            </button>
            <button
              className="btn btn-secondary"
              onClick={shufflePlay}
              disabled={!songs.length}
            >
              <Shuffle size={16} /> Shuffle
            </button>
          </div>

          <div className="section-head">
            <h2 className="section-title">Top songs</h2>
          </div>

          {loading ? (
            <SkeletonRows count={5} />
          ) : error ? (
            <ErrorState message={error} />
          ) : songs.length ? (
            <div className="track-list">
              {songs.map((song, i) => (
                <TrackRow
                  key={songId(song) || i}
                  song={song}
                  index={i}
                  list={songs}
                  showMood
                />
              ))}
            </div>
          ) : (
            <EmptyState message="No tracks found for this artist yet." />
          )}
        </>
      )}
    </div>
  );
}
