import { Search, X } from "lucide-react";
import { useApp } from "../hooks/useApp";

export default function DesktopTopBar() {
  const { searchQuery, setSearchQuery, navigate } = useApp();

  const update = (value) => {
    setSearchQuery(value);
    if (value.trim()) navigate("search");
  };

  return (
    <div className="desktop-topbar">
      <div className="topbar-search">
        <Search size={18} color="var(--text-secondary)" />
        <input
          type="search"
          placeholder="Search tracks, artists, moods..."
          value={searchQuery}
          onChange={(e) => update(e.target.value)}
          aria-label="Search"
        />
        {searchQuery && (
          <button className="btn-icon topbar-clear" aria-label="Clear search" onClick={() => setSearchQuery("")}>
            <X size={16} />
          </button>
        )}
      </div>
    </div>
  );
}
