import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  ArrowLeft,
  BarChart3,
  Clock,
  Heart,
  ListMusic,
  LogIn,
  MessageCircle,
  RefreshCw,
  UserPlus,
  Users,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  getAdminLogins,
  getAdminMusicSources,
  getAdminOverview,
  getAdminUsers,
  setAdminMusicSource,
} from "../api";
import { useApp } from "../hooks/useApp";
import { THEME } from "../theme";
import { ErrorState } from "../components/StateViews";
import UserAvatar from "../components/UserAvatar";

const METRICS = [
  { key: "total_users", label: "Total users", icon: Users },
  { key: "active_users", label: "Active users (24h)", icon: Activity },
  { key: "new_users_7d", label: "New users (7 days)", icon: UserPlus },
  { key: "new_users_30d", label: "New users (30 days)", icon: UserPlus },
  { key: "logins_today", label: "Logins today", icon: LogIn },
  { key: "logins_7d", label: "Logins (7 days)", icon: LogIn },
  { key: "listening_hours", label: "Listening hours", icon: Clock },
  { key: "total_plays", label: "Total plays", icon: BarChart3 },
  { key: "total_interactions", label: "Platform actions", icon: Activity },
  { key: "total_chat_messages", label: "Chat messages", icon: MessageCircle },
  { key: "total_playlists", label: "Playlists", icon: ListMusic },
  { key: "total_liked_songs", label: "Liked songs", icon: Heart },
];

const TREND_DAYS = 30;
const TOOLTIP_STYLE = {
  background: THEME.raised,
  border: `1px solid ${THEME.border}`,
  borderRadius: 8,
  color: THEME.textPrimary,
  fontSize: 12,
};
const AXIS_TICK = { fill: THEME.textSecondary, fontSize: 11 };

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

function formatDateTime(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatListen(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  if (total < 60) return `${total}s`;
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

function localDateKey(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function buildTrend(points, days = TREND_DAYS, divideBy = 1, digits = 0) {
  const map = new Map();
  if (Array.isArray(points)) {
    points.forEach((item) => {
      if (!item || !item.date) return;
      const key = String(item.date).slice(0, 10);
      map.set(key, (map.get(key) || 0) + (Number(item.value) || 0));
    });
  }
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const out = [];
  for (let i = days - 1; i >= 0; i -= 1) {
    const day = new Date(today);
    day.setDate(today.getDate() - i);
    const key = localDateKey(day);
    const raw = (map.get(key) || 0) / divideBy;
    out.push({
      key,
      name: day.toLocaleDateString(undefined, { month: "short", day: "numeric" }),
      fullDate: key,
      value: Number(raw.toFixed(digits)),
    });
  }
  return out;
}

const EVENT_LABELS = {
  login: "Login",
  signup: "Sign up",
  invite: "Invite accepted",
};

function TrendChart({ title, data, color, unit = "" }) {
  const total = data.reduce((sum, item) => sum + item.value, 0);
  return (
    <div className="chart-card chart-wide">
      <h3>{title}</h3>
      {total > 0 ? (
        <div className="chart-box">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} margin={{ top: 4, right: 8, left: -20, bottom: 0 }}>
              <CartesianGrid stroke={THEME.border} vertical={false} />
              <XAxis
                dataKey="name"
                tick={AXIS_TICK}
                tickLine={false}
                axisLine={false}
                interval="preserveStartEnd"
                minTickGap={24}
                height={30}
              />
              <YAxis tick={AXIS_TICK} tickLine={false} axisLine={false} allowDecimals={false} />
              <Tooltip
                contentStyle={TOOLTIP_STYLE}
                cursor={{ fill: "rgba(255,255,255,0.04)" }}
                labelFormatter={(_, payload) => payload?.[0]?.payload?.fullDate || ""}
                formatter={(value) => [`${value}${unit}`, ""]}
              />
              <Bar dataKey="value" fill={color} radius={[4, 4, 0, 0]} maxBarSize={20} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <div className="chart-empty">No data yet</div>
      )}
    </div>
  );
}

export default function AdminScreen() {
  const { goBack } = useApp();
  const [overview, setOverview] = useState(null);
  const [users, setUsers] = useState([]);
  const [total, setTotal] = useState(0);
  const [logins, setLogins] = useState([]);
  const [sources, setSources] = useState([]);
  const [savingSource, setSavingSource] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const [overviewRes, usersRes, loginsRes, sourcesRes] = await Promise.allSettled([
      getAdminOverview(),
      getAdminUsers(50, 0),
      getAdminLogins(50, 0),
      getAdminMusicSources(),
    ]);
    if (sourcesRes.status === "fulfilled") {
      setSources(Array.isArray(sourcesRes.value?.sources) ? sourcesRes.value.sources : []);
    }
    if (overviewRes.status === "fulfilled") setOverview(overviewRes.value);
    if (usersRes.status === "fulfilled") {
      setUsers(Array.isArray(usersRes.value?.users) ? usersRes.value.users : []);
      setTotal(Number(usersRes.value?.total || 0));
    }
    if (loginsRes.status === "fulfilled") {
      setLogins(Array.isArray(loginsRes.value?.items) ? loginsRes.value.items : []);
    }
    if (
      overviewRes.status === "rejected" &&
      usersRes.status === "rejected" &&
      loginsRes.status === "rejected"
    ) {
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

  const handleToggleSource = async (name, enabled) => {
    setSavingSource(name);
    try {
      const res = await setAdminMusicSource(name, enabled);
      if (Array.isArray(res?.sources)) setSources(res.sources);
    } catch (err) {
      setError(err.message || "Could not update music source.");
    } finally {
      setSavingSource("");
    }
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  const signupTrend = buildTrend(overview?.signup_trend);
  const loginTrend = buildTrend(overview?.login_trend);
  const listeningTrend = buildTrend(overview?.listening_trend, TREND_DAYS, 60, 1);

  return (
    <div className="admin-page">
      <div className="screen-top">
        <button className="btn-icon" aria-label="Back" onClick={() => goBack("home")}>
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
                <div className="stat-value">
                  {key === "listening_hours"
                    ? `${Number(overview?.[key] || 0)}h`
                    : Number(overview?.[key] || 0)}
                </div>
              </div>
            ))}
          </div>

          <section className="panel admin-users-card" aria-label="Music sources">
            <div className="section-head tight">
              <h2 className="section-title">Music Sources</h2>
              <span className="sub-title">Enable or disable each source</span>
            </div>
            {sources.length === 0 ? (
              <p className="sub-title">No music sources found.</p>
            ) : (
              <div className="source-list">
                {sources.map((source) => (
                  <div key={source.name} className="source-row">
                    <div className="source-text">
                      <div className="row-title">{source.display_name || source.name}</div>
                      <div className="sub-title">
                        {source.enabled ? "Enabled" : "Disabled"}
                        {source.requires_key && !source.configured ? " · key not set" : ""}
                        {source.name === "youtube" && source.quota_remaining != null
                          ? ` · ${source.quota_remaining} searches left today`
                          : ""}
                      </div>
                      {source.terms?.license && (
                        <div className="sub-title source-terms">{source.terms.license}</div>
                      )}
                    </div>
                    <button
                      type="button"
                      className={`btn ${source.enabled ? "btn-secondary" : "btn-accent"}`}
                      disabled={savingSource === source.name}
                      onClick={() => handleToggleSource(source.name, !source.enabled)}
                    >
                      {savingSource === source.name
                        ? "Saving..."
                        : source.enabled
                          ? "Disable"
                          : "Enable"}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          <TrendChart title="User Sign-ups (last 30 days)" data={signupTrend} color={THEME.accent} />
          <TrendChart title="Listening Time (minutes, last 30 days)" data={listeningTrend} color="#7c6cff" unit=" min" />
          <TrendChart title="Logins (last 30 days)" data={loginTrend} color="#28c7a5" />

          <section className="panel admin-users-card" aria-label="Recent logins">
            <div className="section-head tight">
              <h2 className="section-title">Recent Logins</h2>
              <span className="sub-title">
                {Number(overview?.logins_today || 0)} today · {Number(overview?.logins_7d || 0)} this week
              </span>
            </div>
            {logins.length === 0 ? (
              <p className="sub-title">No logins recorded yet.</p>
            ) : (
              <div className="admin-table-wrap">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>User</th>
                      <th>Event</th>
                      <th>Time</th>
                      <th>IP</th>
                    </tr>
                  </thead>
                  <tbody>
                    {logins.map((login) => (
                      <tr key={login.id}>
                        <td data-label="User">
                          <div className="admin-user-cell">
                            <span className="avatar-btn sm" aria-hidden="true">
                              <UserAvatar user={login} />
                            </span>
                            <div className="admin-user-text">
                              <span className="admin-user-name">{login.name || "Listener"}</span>
                              <span className="admin-user-email">{login.email}</span>
                            </div>
                          </div>
                        </td>
                        <td data-label="Event">
                          <span className="admin-badge">{EVENT_LABELS[login.event] || login.event}</span>
                        </td>
                        <td data-label="Time">{formatDateTime(login.at)}</td>
                        <td data-label="IP">{login.ip || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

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
                      <th>Last login</th>
                      <th>Listening</th>
                      <th>Plays</th>
                      <th>Logins</th>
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
                        <td data-label="Last login">
                          {formatDateTime(user.last_login_at)}
                          {user.active && <span className="admin-badge admin-active-badge">Active</span>}
                        </td>
                        <td data-label="Listening">{formatListen(user.listening_seconds)}</td>
                        <td data-label="Plays">{user.play_count ?? 0}</td>
                        <td data-label="Logins">{user.login_count ?? 0}</td>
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
