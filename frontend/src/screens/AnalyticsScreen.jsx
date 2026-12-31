import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Lightbulb, RefreshCw } from "lucide-react";
import {
  getDashboardStats,
  getMoodHistory,
  getMusicProfile,
  getUserInsights,
} from "../api";
import { CATEGORY_COLORS, CHART_COLORS, THEME } from "../theme";
import { EmptyState, ErrorState } from "../components/StateViews";
import { firstDefined, formatNumber, humanizeKey, toChartData } from "../utils/data";

const TOOLTIP_STYLE = {
  background: THEME.raised,
  border: `1px solid ${THEME.border}`,
  borderRadius: 8,
  color: THEME.textPrimary,
  fontSize: 12,
};

const AXIS_TICK = { fill: THEME.textSecondary, fontSize: 11 };
const ACTIVITY_DAYS = 14;
const MIN_CHART_EVENTS = 3;

const METRICS = [
  ["Songs Played", ["total_songs_played", "songs_played", "total_plays", "play_count", "plays"]],
  ["Listening Minutes", ["total_listening_minutes", "listening_minutes", "minutes_listened", "total_minutes", "listening_time"]],
  ["Liked Songs", ["liked_songs", "total_likes", "likes_count", "total_liked_songs"]],
  ["Playlists", ["total_playlists", "playlists_count", "playlist_count"]],
  ["Unique Artists", ["unique_artists", "artists_count", "artist_count"]],
  ["Unique Genres", ["unique_genres", "genres_count", "genre_count"]],
  ["Current Streak", ["streak_days", "listening_streak", "current_streak"]],
  ["Avg Session", ["avg_session_minutes", "average_session", "avg_session"]],
];

const IGNORED_NUMERIC_KEYS = new Set(["id", "user_id", "rank", "year", "days"]);

function normalizeInsights(raw) {
  const list = Array.isArray(raw)
    ? raw
    : Array.isArray(raw?.insights)
      ? raw.insights
      : Array.isArray(raw?.recommendations)
        ? raw.recommendations
        : Array.isArray(raw?.tips)
          ? raw.tips
          : typeof raw?.insight === "string"
            ? [raw.insight]
            : [];

  return list
    .map((item, i) => {
      if (typeof item === "string") return { id: i, text: item };
      if (item && typeof item === "object") {
        const text = firstDefined(item.text, item.message, item.description, item.insight, item.title);
        if (text) return { id: item.id ?? i, text: String(text) };
      }
      return null;
    })
    .filter(Boolean);
}

function localDateKey(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function formatDayTick(date) {
  try {
    return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  } catch {
    return localDateKey(date);
  }
}

/** Build a continuous date range with zero-filled days and readable labels. */
function buildContinuousActivity(raw, days = ACTIVITY_DAYS) {
  const list = Array.isArray(raw)
    ? raw
    : raw?.history || raw?.data || raw?.mood_history || raw?.items || [];

  const totals = new Map();
  if (Array.isArray(list)) {
    list.forEach((item) => {
      if (!item || typeof item !== "object") return;
      const dateValue = item.date || item.day;
      if (!dateValue) return;
      const key = String(dateValue).slice(0, 10);
      const value = Number(firstDefined(item.count, item.value, item.score, item.plays, item.total, 0));
      if (!Number.isFinite(value) || value <= 0) return;
      totals.set(key, (totals.get(key) || 0) + value);
    });
  }

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const out = [];
  for (let i = days - 1; i >= 0; i -= 1) {
    const day = new Date(today);
    day.setDate(today.getDate() - i);
    const key = localDateKey(day);
    out.push({
      key,
      name: formatDayTick(day),
      fullDate: key,
      value: totals.get(key) || 0,
    });
  }
  return out;
}

function axisWidthFor(labels, fallback = 110) {
  const longest = labels.reduce((max, label) => Math.max(max, String(label || "").length), 0);
  return Math.min(190, Math.max(fallback, longest * 6.6 + 18));
}

export default function AnalyticsScreen() {
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [stats, setStats] = useState(null);
  const [insightsData, setInsightsData] = useState(null);
  const [moodHistory, setMoodHistory] = useState(null);
  const [profile, setProfile] = useState(null);

  const load = useCallback(async () => {
    const [statsRes, insightsRes, moodRes, profileRes] = await Promise.allSettled([
      getDashboardStats(),
      getUserInsights(),
      getMoodHistory(30),
      getMusicProfile(),
    ]);
    setStats(statsRes.status === "fulfilled" ? statsRes.value : null);
    setInsightsData(insightsRes.status === "fulfilled" ? insightsRes.value : null);
    setMoodHistory(moodRes.status === "fulfilled" ? moodRes.value : null);
    setProfile(profileRes.status === "fulfilled" ? profileRes.value : null);
    if (
      statsRes.status === "rejected" &&
      insightsRes.status === "rejected" &&
      moodRes.status === "rejected"
    ) {
      setError(statsRes.reason?.message || "Could not load analytics.");
    } else {
      setError("");
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      const [statsRes, insightsRes, moodRes, profileRes] = await Promise.allSettled([
        getDashboardStats(),
        getUserInsights(),
        getMoodHistory(30),
        getMusicProfile(),
      ]);
      if (!active) return;
      setStats(statsRes.status === "fulfilled" ? statsRes.value : null);
      setInsightsData(insightsRes.status === "fulfilled" ? insightsRes.value : null);
      setMoodHistory(moodRes.status === "fulfilled" ? moodRes.value : null);
      setProfile(profileRes.status === "fulfilled" ? profileRes.value : null);
      setLoading(false);
    })();
    return () => {
      active = false;
    };
  }, []);

  const handleRefresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  const statsRoot = stats?.stats || stats?.data || stats || {};
  const profileRoot = profile?.profile || profile?.music_profile || profile?.data || profile || {};

  let metrics = METRICS.map(([label, keys]) => {
    let value = null;
    for (const key of keys) {
      const found = statsRoot?.[key] ?? profileRoot?.[key];
      if (typeof found === "number" && Number.isFinite(found)) {
        value = found;
        break;
      }
    }
    return { label, value };
  }).filter((m) => m.value !== null);

  if (metrics.length === 0 && statsRoot && typeof statsRoot === "object") {
    metrics = Object.entries(statsRoot)
      .filter(
        ([key, val]) =>
          typeof val === "number" && Number.isFinite(val) && !IGNORED_NUMERIC_KEYS.has(key)
      )
      .slice(0, 6)
      .map(([key, value]) => ({ label: humanizeKey(key), value }));
  }

  // Charts and insights read the same counters from /dashboard/user-insights
  // so the two pages always agree.
  const genres = useMemo(
    () =>
      toChartData(
        firstDefined(insightsData?.top_genres, profileRoot.top_genres, statsRoot.top_genres, statsRoot.genres),
        "Genre"
      )
        .filter((item) => item && item.name && item.name.toLowerCase() !== "popular")
        .slice(0, 8),
    [insightsData, profileRoot, statsRoot]
  );

  const moods = useMemo(
    () =>
      toChartData(
        firstDefined(insightsData?.top_moods, profileRoot.top_moods, statsRoot.top_moods, statsRoot.moods),
        "Mood"
      ).slice(0, 8),
    [insightsData, profileRoot, statsRoot]
  );

  const activity = useMemo(() => buildContinuousActivity(moodHistory, ACTIVITY_DAYS), [moodHistory]);
  const activityTotal = activity.reduce((sum, entry) => sum + entry.value, 0);

  const rawInsights = normalizeInsights(insightsData);
  const insights = rawInsights.filter((item) => !/popular music/i.test(item.text));

  const totalPositive = Number(insightsData?.total_positive_events ?? 0);
  const chartsReady =
    insightsData?.total_positive_events == null
      ? genres.length > 0 || moods.length > 0
      : totalPositive >= MIN_CHART_EVENTS;

  const hasContent =
    metrics.length > 0 ||
    activityTotal > 0 ||
    genres.length > 0 ||
    moods.length > 0 ||
    insights.length > 0;

  const genreAxisWidth = axisWidthFor(genres.map((g) => g.name), 110);
  const genreChartHeight = Math.max(260, genres.length * 34 + 32);

  return (
    <div className="dashboard analytics-dashboard">
      <div className="section-head tight">
        <h1 className="section-title">Analytics</h1>
        <button
          className="link-action"
          onClick={handleRefresh}
          disabled={refreshing || loading}
          aria-label="Refresh analytics"
        >
          <RefreshCw size={14} className="link-action-icon" />
          {refreshing ? "Refreshing..." : "Refresh"}
        </button>
      </div>

      {loading ? (
        <div aria-label="Loading analytics" role="status" className="dashboard-loading">
          <div className="stat-grid">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="skeleton skeleton-stat" />
            ))}
          </div>
          <div className="skeleton skeleton-chart-lg" />
          <div className="skeleton skeleton-chart-sm" />
        </div>
      ) : error && !hasContent ? (
        <ErrorState message={error} onRetry={handleRefresh} />
      ) : !hasContent ? (
        <EmptyState
          title="No listening analytics yet"
          message="Play a few songs and your listening stats will show up here."
        />
      ) : (
        <>
          {metrics.length > 0 && (
            <div className="stat-grid">
              {metrics.map((metric) => (
                <div key={metric.label} className="stat-card">
                  <div className="sub-title">{metric.label}</div>
                  <div className="stat-value">{formatNumber(metric.value)}</div>
                </div>
              ))}
            </div>
          )}

          <div className="chart-card chart-wide">
            <h3>Listening Activity</h3>
            {activityTotal > 0 ? (
              <div className="chart-box">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={activity} margin={{ top: 4, right: 8, left: -20, bottom: 0 }}>
                    <CartesianGrid stroke={THEME.border} vertical={false} />
                    <XAxis
                      dataKey="name"
                      tick={AXIS_TICK}
                      tickLine={false}
                      axisLine={false}
                      interval={0}
                      angle={-35}
                      textAnchor="end"
                      height={48}
                    />
                    <YAxis tick={AXIS_TICK} tickLine={false} axisLine={false} allowDecimals={false} />
                    <Tooltip
                      contentStyle={TOOLTIP_STYLE}
                      cursor={{ fill: "rgba(255,255,255,0.04)" }}
                      labelFormatter={(_, payload) => payload?.[0]?.payload?.fullDate || ""}
                    />
                    <Bar dataKey="value" fill={THEME.accent} radius={[4, 4, 0, 0]} maxBarSize={24} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div className="chart-empty">Not enough listening data yet</div>
            )}
          </div>

          <div className="chart-card span-6">
            <h3>Top Genres</h3>
            {chartsReady && genres.length > 0 ? (
              <div className="chart-box" style={{ height: genreChartHeight }}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={genres}
                    layout="vertical"
                    margin={{ top: 4, right: 20, left: 4, bottom: 0 }}
                  >
                    <CartesianGrid stroke={THEME.border} horizontal={false} />
                    <XAxis type="number" tick={AXIS_TICK} tickLine={false} axisLine={false} allowDecimals={false} />
                    <YAxis
                      type="category"
                      dataKey="name"
                      width={genreAxisWidth}
                      tick={AXIS_TICK}
                      tickLine={false}
                      axisLine={false}
                      interval={0}
                    />
                    <Tooltip contentStyle={TOOLTIP_STYLE} cursor={{ fill: "rgba(255,255,255,0.04)" }} />
                    <Bar dataKey="value" radius={[0, 4, 4, 0]} maxBarSize={20}>
                      {genres.map((entry, i) => (
                        <Cell key={entry.name} fill={CATEGORY_COLORS[i % CATEGORY_COLORS.length]} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div className="chart-empty">Not enough listening data yet</div>
            )}
          </div>

          <div className="chart-card span-6">
            <h3>Mood Distribution</h3>
            {chartsReady && moods.length > 0 ? (
              <div className="mood-chart-layout">
                <div className="mood-chart">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={moods}
                        dataKey="value"
                        nameKey="name"
                        innerRadius="45%"
                        outerRadius="80%"
                        paddingAngle={2}
                        stroke="none"
                      >
                        {moods.map((entry, i) => (
                          <Cell key={entry.name} fill={CHART_COLORS[i % CHART_COLORS.length]} />
                        ))}
                      </Pie>
                      <Tooltip contentStyle={TOOLTIP_STYLE} />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <div className="mood-legend">
                  {moods.map((mood, i) => (
                    <div key={mood.name} className="mood-legend-row">
                      <span
                        className="mood-swatch"
                        style={{ background: CHART_COLORS[i % CHART_COLORS.length] }}
                      />
                      <span className="mood-legend-name">{mood.name}</span>
                      <span className="sub-title mood-legend-value">{formatNumber(mood.value)}</span>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="chart-empty">Not enough listening data yet</div>
            )}
          </div>

          {insights.length > 0 && (
            <div className="chart-card chart-wide">
              <h3>Insights</h3>
              <div className="insights-list">
                {insights.map((insight) => (
                  <div key={insight.id} className="insight-row">
                    <Lightbulb size={16} color="var(--accent-bright)" className="insight-icon" />
                    <span className="insight-text">{insight.text}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
