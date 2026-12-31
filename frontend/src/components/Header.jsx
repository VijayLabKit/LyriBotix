import { Bell } from "lucide-react";
import { useApp } from "../hooks/useApp";
import { LyriBotixLogo } from "./LyriBotixLogo";
import UserAvatar from "./UserAvatar";

export default function Header() {
  const { currentUser, setProfileOpen, navigate } = useApp();

  return (
    <header className="mobile-header">
      <LyriBotixLogo size="sm" onClick={() => navigate("home")} />
      <div className="header-actions">
        <button
          type="button"
          className="header-icon-btn"
          aria-label="Notifications"
          onClick={() => navigate("notifications")}
        >
          <Bell size={18} />
        </button>
        <button
          className="avatar-btn"
          aria-label="Open profile"
          onClick={() => setProfileOpen(true)}
        >
          <UserAvatar user={currentUser} />
        </button>
      </div>
    </header>
  );
}
