import { useCallback, useEffect, useState } from "react";
import { Bell, CheckCheck, ExternalLink, Trash2 } from "lucide-react";
import {
  deleteNotification,
  getNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from "../api";
import { useApp } from "../hooks/useApp";
import { EmptyState, ErrorState, SkeletonRows } from "../components/StateViews";

function openLink(link, navigate) {
  if (!link) return;
  const clean = String(link).replace(/^\/+/, "");
  if (!clean) return;
  const [path, query = ""] = clean.split("?");
  if (path === "notifications") return;
  const known = ["home", "search", "library", "liked", "playlists", "chat", "insights", "dna", "analytics", "admin", "mood-mix"];
  if (known.includes(path)) {
    const options = {};
    const params = new URLSearchParams(query);
    if (params.get("mood")) options.mood = params.get("mood");
    if (params.get("artist")) options.artist = params.get("artist");
    if (params.get("playlistId")) options.playlistId = params.get("playlistId");
    navigate(path, options);
  }
}

export default function NotificationsScreen() {
  const { navigate, toast } = useApp();
  const [items, setItems] = useState([]);
  const [unread, setUnread] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const data = await getNotifications(80, 0);
      setItems(Array.isArray(data?.items) ? data.items : []);
      setUnread(Number(data?.unread_count || 0));
      setError("");
    } catch (err) {
      setError(err?.message || "Could not load notifications.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      await load();
      if (!active) return;
    })();
    const onUpdated = () => load();
    window.addEventListener("lyribotix:notifications-updated", onUpdated);
    return () => {
      active = false;
      window.removeEventListener("lyribotix:notifications-updated", onUpdated);
    };
  }, [load]);

  const handleOpen = async (item) => {
    if (!item.read) {
      try {
        const res = await markNotificationRead(item.id);
        setUnread(Number(res?.unread_count || 0));
        setItems((prev) => prev.map((n) => (n.id === item.id ? { ...n, read: true } : n)));
      } catch {
        // Opening the content still works if marking read fails.
      }
    }
    openLink(item.link, navigate);
  };

  const handleReadAll = async () => {
    try {
      await markAllNotificationsRead();
      setItems((prev) => prev.map((n) => ({ ...n, read: true })));
      setUnread(0);
    } catch (err) {
      toast(err?.message || "Could not mark all as read", "error");
    }
  };

  const handleDelete = async (item) => {
    try {
      await deleteNotification(item.id);
      setItems((prev) => prev.filter((n) => n.id !== item.id));
      if (!item.read) setUnread((n) => Math.max(0, n - 1));
    } catch (err) {
      toast(err?.message || "Could not delete notification", "error");
    }
  };

  return (
    <div className="notifications-page">
      <div className="section-head tight">
        <h1 className="section-title">Notifications</h1>
        {unread > 0 && (
          <button type="button" className="link-action" onClick={handleReadAll}>
            <CheckCheck size={14} className="link-action-icon" /> Mark all read
          </button>
        )}
      </div>

      {loading ? (
        <SkeletonRows count={5} />
      ) : error ? (
        <ErrorState message={error} onRetry={load} />
      ) : items.length === 0 ? (
        <EmptyState title="No notifications yet" message="Messages from LyriBotix will appear here." />
      ) : (
        <div className="notification-list">
          {items.map((item) => (
            <article key={item.id} className={`notification-card${item.read ? "" : " unread"}`}>
              <div className="notification-main">
                <span className="notification-icon" aria-hidden="true">
                  <Bell size={16} />
                </span>
                <div className="notification-text">
                  <div className="row-title">{item.title}</div>
                  {item.body && <p className="notification-body">{item.body}</p>}
                  <span className="sub-title">
                    {item.created_at ? new Date(item.created_at).toLocaleString() : ""}
                  </span>
                </div>
              </div>
              <div className="notification-actions">
                {(item.link || !item.read) && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => handleOpen(item)}
                  >
                    <ExternalLink size={14} /> {item.link ? "Open" : "Mark read"}
                  </button>
                )}
                <button
                  type="button"
                  className="btn-icon"
                  aria-label={`Delete notification ${item.title}`}
                  onClick={() => handleDelete(item)}
                >
                  <Trash2 size={16} />
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
