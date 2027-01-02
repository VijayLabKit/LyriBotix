import { useEffect, useState } from "react";
import {
  BarChart2,
  Bell,
  Home,
  Library,
  LogOut,
  Menu,
  MessageCircle,
  Search,
  Shield,
  User,
  X,
} from "lucide-react";
import { useApp } from "../hooks/useApp";
import useOverlayBack from "../hooks/useOverlayBack";

const ITEMS = [
  { id: "home", label: "Home", icon: Home },
  { id: "search", label: "Search", icon: Search },
  { id: "library", label: "Library", icon: Library },
  { id: "notifications", label: "Alerts", icon: Bell },
];
const LIBRARY_PAGES = new Set(["library", "liked", "playlists", "playlist", "artist"]);
const MORE_PAGES = new Set(["chat", "insights", "dna", "analytics", "admin"]);

export default function BottomNav() {
  const { activePage, navigate, setProfileOpen, currentUser, logout, confirm } = useApp();
  const [moreOpen, setMoreOpen] = useState(false);
  useOverlayBack(moreOpen, setMoreOpen);

  useEffect(() => {
    if (!moreOpen) return;
    const onKey = (e) => e.key === "Escape" && setMoreOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [moreOpen]);

  const moreItems = [
    { id: "chat", label: "AI Chat", icon: MessageCircle },
    { id: "insights", label: "Insights", icon: BarChart2 },
  ];
  const go = (page) => {
    setMoreOpen(false);
    navigate(page);
  };
  const handleProfile = () => {
    setMoreOpen(false);
    setProfileOpen(true);
  };
  const handleLogout = async () => {
    setMoreOpen(false);
    const ok = await confirm({
      title: "Log out?",
      message: "You will need to sign in again to access your playlists and library.",
      confirmLabel: "Log out",
      danger: true,
    });
    if (ok) logout();
  };

  return (
    <>
      <nav className="bottom-nav" aria-label="Bottom navigation">
        {ITEMS.map((item) => {
          const Icon = item.icon;
          const active =
            activePage === item.id || (item.id === "library" && LIBRARY_PAGES.has(activePage));
          return (
            <button
              key={item.id}
              type="button"
              className={`bottom-nav-item${active ? " active" : ""}`}
              aria-current={active ? "page" : undefined}
              onClick={() => navigate(item.id)}
            >
              <Icon size={20} />
              <span>{item.label}</span>
            </button>
          );
        })}
        <button
          type="button"
          className={`bottom-nav-item${MORE_PAGES.has(activePage) ? " active" : ""}`}
          aria-haspopup="dialog"
          aria-expanded={moreOpen}
          onClick={() => setMoreOpen(true)}
        >
          <Menu size={20} />
          <span>More</span>
        </button>
      </nav>

      {moreOpen && (
        <div
          className="modal-backdrop more-backdrop"
          role="presentation"
          onClick={() => setMoreOpen(false)}
        >
          <div
            className="bottom-sheet more-sheet"
            role="dialog"
            aria-modal="true"
            aria-label="More"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="dialog-head">
              <h2 className="modal-title">More</h2>
              <button className="btn-icon" aria-label="Close More menu" onClick={() => setMoreOpen(false)}>
                <X size={18} />
              </button>
            </div>
            <div className="more-list">
              {moreItems.map((item) => {
                const Icon = item.icon;
                return (
                  <button key={item.id} type="button" className="more-item" onClick={() => go(item.id)}>
                    <Icon size={18} color="var(--accent-bright)" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
              {currentUser?.is_admin && (
                <button type="button" className="more-item" onClick={() => go("admin")}>
                  <Shield size={18} color="var(--accent-bright)" />
                  <span>Admin Panel</span>
                </button>
              )}
              <button type="button" className="more-item" onClick={handleProfile}>
                <User size={18} color="var(--accent-bright)" />
                <span>Profile</span>
              </button>
              <button type="button" className="more-item danger" onClick={handleLogout}>
                <LogOut size={18} />
                <span>Log out</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
