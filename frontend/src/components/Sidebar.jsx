import { Home, Search, Library, MessageCircle, LogOut, Brain, BarChart2, ListMusic, Shield } from "lucide-react";
import { useApp } from "../hooks/useApp";
import { LyriBotixLogo } from "./LyriBotixLogo";
import UserAvatar from "./UserAvatar";

const NAV = [
  { id: "home", label: "Home", icon: Home },
  { id: "search", label: "Search", icon: Search },
  { id: "library", label: "Library", icon: Library },
  { id: "playlists", label: "Playlists", icon: ListMusic },
  { id: "chat", label: "AI Chat", icon: MessageCircle },
  { id: "dna", label: "Music DNA", icon: Brain },
  { id: "analytics", label: "Analytics", icon: BarChart2 },
];

export default function Sidebar() {
  const { activePage, navigate, logout, confirm, setProfileOpen, currentUser } = useApp();
  const navItems = currentUser?.is_admin
    ? [...NAV, { id: "admin", label: "Admin", icon: Shield }]
    : NAV;

  const handleLogout = async () => {
    const ok = await confirm({
      title: "Log out?",
      message: "You will need to sign in again to access your playlists and library.",
      confirmLabel: "Log out",
      danger: true,
    });
    if (ok) logout();
  };

  return (
    <aside className="sidebar" aria-label="Main navigation">
      <div className="sidebar-logo">
        <LyriBotixLogo size="sm" onClick={() => navigate("home")} />
      </div>

      <nav className="sidebar-nav">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active =
            activePage === item.id ||
            (item.id === "library" && activePage === "artist");
          return (
            <button
              key={item.id}
              className={`sidebar-link${active ? " active" : ""}`}
              onClick={() => navigate(item.id)}
              aria-label={item.label}
              title={item.label}
            >
              <Icon size={18} />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="sidebar-footer">
        <button
          className="sidebar-link sidebar-profile"
          onClick={() => setProfileOpen(true)}
          aria-label="Open profile"
          title="Profile"
        >
          <span className="avatar-btn sm" aria-hidden="true">
            <UserAvatar user={currentUser} />
          </span>
          <span>Profile</span>
        </button>
        <button className="btn-icon" aria-label="Log out" title="Log out" onClick={handleLogout}>
          <LogOut size={18} />
        </button>
      </div>
    </aside>
  );
}
