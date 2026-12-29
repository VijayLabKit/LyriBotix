import { Home, Search, Library, MessageCircle } from "lucide-react";
import { useApp } from "../hooks/useApp";

const ITEMS = [
  { id: "home", label: "Home", icon: Home },
  { id: "search", label: "Search", icon: Search },
  { id: "library", label: "Library", icon: Library },
  { id: "chat", label: "AI Chat", icon: MessageCircle },
];

const LIBRARY_PAGES = new Set(["library", "liked", "playlists", "playlist", "artist"]);

export default function BottomNav() {
  const { activePage, navigate } = useApp();

  return (
    <nav className="bottom-nav" aria-label="Bottom navigation">
      {ITEMS.map((item) => {
        const Icon = item.icon;
        const active = activePage === item.id || (item.id === "library" && LIBRARY_PAGES.has(activePage));
        return (
          <button
            key={item.id}
            className={`bottom-nav-item${active ? " active" : ""}`}
            aria-current={active ? "page" : undefined}
            onClick={() => navigate(item.id)}
          >
            <Icon size={20} />
            <span>{item.label}</span>
          </button>
        );
      })}
    </nav>
  );
}
