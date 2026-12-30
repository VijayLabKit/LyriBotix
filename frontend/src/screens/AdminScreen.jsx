import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  ArrowLeft,
  Heart,
  ListMusic,
  MessageCircle,
  RefreshCw,
  Shield,
  UserPlus,
  Users,
} from "lucide-react";
import { getAdminOverview, getAdminUsers } from "../api";
import { useApp } from "../hooks/useApp";
import { ErrorState } from "../components/StateViews";
import UserAvatar from "../components/UserAvatar";

const METRICS = [
  { key: "total_users", label: "Total users", icon: Users },
  { key: "new_users_7d", label: "New users (7 days)", icon: UserPlus },
  { key: "admin_users", label: "Admins", icon: Shield },
  { key: "total_playlists", label: "Playlists", icon: ListMusic },
  { key: "total_liked_songs", label: "Liked songs", icon: Heart },
  { key: "total_chat_messages", label: "Chat messages", icon: MessageCircle },
  { key: "total_interactions", label: "Music interactions", icon: Activity },
  { key: "total_mood_sessions", label: "Mood sessions", icon: Activity },
  { key: "total_taste_profiles", label: "Learned tastes", icon: Activity },
];

function formatDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export default function AdminScreen() {
  const { navigate } = useApp();
  const [overview, setOverview] = useState(null);
  const [users, setUsers] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const [overviewRes, usersRes] = await Promise.allSettled([
      getAdminOverview(),
      getAdminUsers(50, 0),
    ]);
    if (overviewRes.status === "fulfilled") setOverview(overviewRes.value);
    if (usersRes.status === "fulfilled") {
      setUsers(Array.isArray(usersRes.value?.users) ? usersRes.value.users : []);
      setTotal(Number(usersRes.value?.total || 0));
    }
    if (overviewRes.status === "rejected" && usersRes.status === "rejected") {
      setError(overviewRes.reason?.message || "Could not load the admin panel.");
    } else {
      setError("");
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      await load();
      if (active) setLoading(false);
    })();
    return () => {
      active = false;
    };
  }, [load]);

  const handleRefresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  return (
    <div className="admin-page">
      <div className="screen-top">
        <button className="btn-icon" aria-label="Back" onClick={() => navigate("home")}>
          <ArrowLeft size={20} />
        </button>
        <h1 className="screen-heading">Admin Panel</h1>
        <button
          className="link-action admin-refresh"
          onClick={handleRefresh}
          disabled={refreshing || loading}
          aria-label="Refresh admin data"
        >
          <RefreshCw size={14} className="link-action-icon" />
          {refreshing ? "Refreshing..." : "Refresh"}
        </button>
      </div>

      {loading ? (
        <div aria-label="Loading admin panel" role="status">
          <div className="stat-grid">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="skeleton skeleton-stat" />
            ))}
          </div>
          <div className="skeleton skeleton-chart-lg" />
        </div>
      ) : error ? (
        <ErrorState message={error} onRetry={handleRefresh} />
      ) : (
        <>
          <div className="stat-grid">
            {METRICS.map(({ key, label, icon: Icon }) => (
              <div key={key} className="stat-card">
                <div className="sub-title admin-metric-label">
                  <Icon size={14} /> {label}
                </div>
                <div className="stat-value">{Number(overview?.[key] || 0)}</div>
              </div>
            ))}
          </div>

          <section className="panel admin-users-card" aria-label="Users">
            <div className="section-head tight">
              <h2 className="section-title">Users</h2>
              <span className="sub-title">{total} total</span>
            </div>

            {users.length === 0 ? (
              <p className="sub-title">No users found.</p>
            ) : (
              <div className="admin-table-wrap">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>User</th>
                      <th>Joined</th>
                      <th>Playlists</th>
                      <th>Liked</th>
                      <th>Chats</th>
                      <th>Role</th>
                    </tr>
                  </thead>
                  <tbody>
                    {users.map((user) => (
                      <tr key={user.id}>
                        <td data-label="User">
                          <div className="admin-user-cell">
                            <span className="avatar-btn sm" aria-hidden="true">
                              <UserAvatar user={user} />
                            </span>
                            <div className="admin-user-text">
                              <span className="admin-user-name">{user.name || "Listener"}</span>
                              <span className="admin-user-email">{user.email}</span>
                            </div>
                          </div>
                        </td>
                        <td data-label="Joined">{formatDate(user.created_at)}</td>
                        <td data-label="Playlists">{user.playlists_count ?? 0}</td>
                        <td data-label="Liked">{user.liked_songs_count ?? 0}</td>
                        <td data-label="Chats">{user.chat_messages_count ?? 0}</td>
                        <td data-label="Role">
                          {user.is_admin ? (
                            <span className="admin-badge">Admin</span>
                          ) : (
                            <span className="sub-title">User</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
