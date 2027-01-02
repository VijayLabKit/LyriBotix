import { ScrollText, Sparkles, Waves } from "lucide-react";

const POINTS = [
  {
    icon: ScrollText,
    title: "Search by lyrics, artist or mood",
    text: "Find a song from a line you remember.",
  },
  {
    icon: Waves,
    title: "Mixes that match how you feel",
    text: "Calm, happy, focused or energetic.",
  },
  {
    icon: Sparkles,
    title: "Music that learns your taste",
    text: "Better picks with every song you play.",
  },
];

export default function AuthHero() {
  return (
    <section className="auth-hero" aria-label="About LyriBotix">
      <div className="auth-hero-inner">
        <div className="auth-hero-kicker">Your music companion</div>
        <p className="auth-hero-tagline">
          Music that understands your mood and remembers what you love.
        </p>
        <ul className="auth-hero-points">
          {POINTS.map(({ icon: Icon, title, text }) => (
            <li key={title} className="auth-hero-point">
              <span className="auth-hero-icon" aria-hidden="true">
                <Icon size={18} />
              </span>
              <span className="auth-hero-point-text">
                <span className="auth-hero-point-title">{title}</span>
                <span className="auth-hero-point-desc">{text}</span>
              </span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
