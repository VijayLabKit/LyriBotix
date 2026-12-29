import { useApp } from "../hooks/useApp";
import { LyriBotixLogo } from "./LyriBotixLogo";
import UserAvatar from "./UserAvatar";

export default function Header() {
  const { currentUser, setProfileOpen, navigate } = useApp();

  return (
    <header className="mobile-header">
      <LyriBotixLogo size="sm" onClick={() => navigate("home")} />
      <button
        className="avatar-btn"
        aria-label="Open profile"
        onClick={() => setProfileOpen(true)}
      >
        <UserAvatar user={currentUser} />
      </button>
    </header>
  );
}
