import { useCallback, useEffect, useState } from "react";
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

function normalizeMoodHistory(raw) {
  const list = Array.isArray(raw)
    ? raw
    : raw?.history || raw?.data || raw?.mood_history || raw?.items;

  if (Array.isArray(list) && list.length) {
    const hasDates = list.some((item) => item && typeof item === "object" && (item.date || item.day));
    if (!hasDates) return toChartData(list, "Mood");
    const grouped = new Map();
    list.forEach((item) => {
      if (!item || typeof item !== "object") return;
      const label = String(item.date || item.day).slice(5);
      const value = Number(
        firstDefined(item.count, item.value, item.score, item.plays, item.total, 1)
      );
      grouped.set(label, (grouped.get(label) || 0) + (Number.isFinite(value) ? value : 0));
    });
    return [...grouped.entries()].map(([name, value]) => ({ name, value }));
  }

  return toChartData(raw?.distribution || raw?.moods || raw, "Mood");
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
      if (
        statsRes.status === "rejected" &&
        insightsRes.status === "rejected" &&
        moodRes.status === "rejected"
      ) {
        setError(statsRes.reason?.message || "Could not load analytics.");
      }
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

  const activity = normalizeMoodHistory(moodHistory);
  const genres = toChartData(
    firstDefined(
      statsRoot.top_genres,
      statsRoot.genres,
      profileRoot.top_genres,
      profileRoot.genres,
      insightsData?.top_genres
    ),
    "Genre"
  ).slice(0, 8);
  const moods = toChartData(
    firstDefined(
      statsRoot.mood_distribution,
      statsRoot.top_moods,
      statsRoot.moods,
      profileRoot.top_moods,
      profileRoot.moods
    ),
    "Mood"
  ).slice(0, 8);
  const insights = normalizeInsights(insightsData);

  const hasContent =
    metrics.length > 0 ||
    activity.length > 0 ||
    genres.length > 0 ||
    moods.length > 0 ||
    insights.length > 0;

  return (
    <div className="dashboard">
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
        <div aria-label="Loading analytics" role="status">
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

          {activity.length > 0 && (
            <div className="chart-card chart-wide">
              <h3>Listening Activity</h3>
              <div className="chart-box">
                <ResponsiveContainer>
                  <BarChart data={activity} margin={{ top: 4, right: 8, left: -20, bottom: 0 }}>
                    <CartesianGrid stroke={THEME.border} vertical={false} />
                    <XAxis dataKey="name" tick={AXIS_TICK} tickLine={false} axisLine={false} interval="preserveStartEnd" />
                    <YAxis tick={AXIS_TICK} tickLine={false} axisLine={false} allowDecimals={false} />
                    <Tooltip contentStyle={TOOLTIP_STYLE} cursor={{ fill: "rgba(255,255,255,0.04)" }} />
                    <Bar dataKey="value" fill={THEME.accent} radius={[4, 4, 0, 0]} maxBarSize={28} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}

          {genres.length > 0 && (
            <div className="chart-card span-6">
              <h3>Top Genres</h3>
              <div className="chart-box-sm">
                <ResponsiveContainer>
                  <BarChart
                    data={genres}
                    layout="vertical"
                    margin={{ top: 4, right: 16, left: 8, bottom: 0 }}
                  >
                    <CartesianGrid stroke={THEME.border} horizontal={false} />
                    <XAxis type="number" tick={AXIS_TICK} tickLine={false} axisLine={false} allowDecimals={false} />
                    <YAxis type="category" dataKey="name" width={84} tick={AXIS_TICK} tickLine={false} axisLine={false} />
                    <Tooltip contentStyle={TOOLTIP_STYLE} cursor={{ fill: "rgba(255,255,255,0.04)" }} />
                    <Bar dataKey="value" radius={[0, 4, 4, 0]} maxBarSize={18}>
                      {genres.map((entry, i) => (
                        <Cell key={entry.name} fill={CATEGORY_COLORS[i % CATEGORY_COLORS.length]} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}

          {moods.length > 0 && (
            <div className="chart-card span-6">
              <h3>Mood Distribution</h3>
              <div className="mood-chart-layout">
                <div className="mood-chart">
                  <ResponsiveContainer>
                    <PieChart>
                      <Pie
                        data={moods}
                        dataKey="value"
                        nameKey="name"
                        innerRadius={46}
                        outerRadius={80}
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
                      <span className="sub-title">{formatNumber(mood.value)}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {insights.length > 0 && (
            <div className="chart-card chart-wide">
              <h3>Insights</h3>
              <div className="insights-list">
                {insights.map((insight) => (
                  <div key={insight.id} className="insight-row">
                    <Lightbulb size={16} color="var(--volume)" className="insight-icon" />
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
