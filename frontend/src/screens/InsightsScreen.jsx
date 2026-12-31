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
  getMusicDNA,
  getMusicProfile,
  getUserInsights,
} from "../api";
import { CATEGORY_COLORS, CHART_COLORS, THEME } from "../theme";
import { EmptyState, ErrorState } from "../components/StateViews";
import { firstDefined, formatNumber, toChartData } from "../utils/data";

const TOOLTIP_STYLE = {
  background: THEME.raised,
  border: `1px solid ${THEME.border}`,
  borderRadius: 8,
  color: THEME.textPrimary,
  fontSize: 12,
};

const AXIS_TICK = { fill: THEME.textSecondary, fontSize: 11 };
const ACTIVITY_DAYS = 14;

function normalizeTraits(raw) {
  const list = Array.isArray(raw) ? raw : [];
  return list
    .map((item) => {
      if (!item || typeof item !== "object") return null;
      const name = item.name || item.label || item.key;
      const value = Number(item.value ?? item.score ?? 0);
      if (!name || !Number.isFinite(value)) return null;
      return {
        name,
        value,
        hasData: item.has_data !== false,
      };
    })
    .filter(Boolean);
}

function localDateKey(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function buildActivity(raw, days = ACTIVITY_DAYS) {
  const list = Array.isArray(raw) ? raw : [];
  const totals = new Map();
  list.forEach((item) => {
    if (!item || typeof item !== "object") return;
    const key = String(item.date || item.day || "").slice(0, 10);
    if (!key) return;
    totals.set(key, (totals.get(key) || 0) + (Number(item.count || 0) || 0));
  });
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const out = [];
  for (let i = days - 1; i >= 0; i -= 1) {
    const day = new Date(today);
    day.setDate(today.getDate() - i);
    const key = localDateKey(day);
    out.push({
      key,
      name: day.toLocaleDateString(undefined, { month: "short", day: "numeric" }),
      fullDate: key,
      value: totals.get(key) || 0,
    });
  }
  return out;
}

function normalizeInsights(raw) {
  const list = Array.isArray(raw)
    ? raw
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

export default function InsightsScreen() {
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [dna, setDna] = useState(null);
  const [stats, setStats] = useState(null);
  const [insightsData, setInsightsData] = useState(null);
  const [moodHistory, setMoodHistory] = useState(null);
  const [profile, setProfile] = useState(null);

  const fetchAll = useCallback(async (refresh = false) => {
    const [dnaRes, statsRes, insightsRes, moodRes, profileRes] = await Promise.allSettled([
      getMusicDNA(refresh),
      getDashboardStats(),
      getUserInsights(),
      getMoodHistory(30),
      getMusicProfile(),
    ]);
    return { dnaRes, statsRes, insightsRes, moodRes, profileRes };
  }, []);

  const apply = useCallback((res) => {
    setDna(res.dnaRes.status === "fulfilled" ? res.dnaRes.value : null);
    setStats(res.statsRes.status === "fulfilled" ? res.statsRes.value : null);
    setInsightsData(res.insightsRes.status === "fulfilled" ? res.insightsRes.value : null);
    setMoodHistory(res.moodRes.status === "fulfilled" ? res.moodRes.value : null);
    setProfile(res.profileRes.status === "fulfilled" ? res.profileRes.value : null);
    const failed = [res.dnaRes, res.statsRes, res.insightsRes, res.moodRes, res.profileRes]
      .every((item) => item.status === "rejected");
    if (failed) {
      setError(res.dnaRes.reason?.message || "Could not load your insights.");
    } else {
      setError("");
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      const res = await fetchAll(false);
      if (!active) return;
      apply(res);
      setLoading(false);
    })();
    return () => {
      active = false;
    };
  }, [fetchAll, apply]);

  const handleRefresh = async () => {
    setRefreshing(true);
    const res = await fetchAll(true);
    apply(res);
    setRefreshing(false);
  };

  const dnaRoot = dna?.dna || dna?.music_dna || dna?.data || dna || {};
  const statsRootRaw = stats?.stats || stats?.data || stats || {};
  const profileRoot = profile?.profile || profile?.music_profile || profile?.data || profile || {};
  const insightsRoot = insightsData || {};
  const profileStats = profileRoot?.stats || {};

  const archetype = firstDefined(
    dnaRoot.archetype,
    dnaRoot.dominant_trait,
    insightsRoot.music_dna,
    dnaRoot.music_dna
  );
  const summary = firstDefined(
    dnaRoot.summary,
    dnaRoot.description,
    insightsRoot.insight,
    dnaRoot.insight
  );

  const traits = useMemo(
    () =>
      normalizeTraits(
        firstDefined(
          dnaRoot.dna_display,
          dnaRoot.traits,
          dnaRoot.personality,
          dnaRoot.dimensions
        )
      ).slice(0, 8),
    [dnaRoot]
  );

  const pickStat = (...keys) => {
    for (const key of keys) {
      const found = insightsRoot?.[key] ?? statsRootRaw?.[key] ?? profileStats?.[key];
      if (typeof found === "number" && Number.isFinite(found)) return found;
    }
    return null;
  };

  const metrics = [
    ["Songs Played", pickStat("total_songs_played", "total_plays", "songs_played")],
    ["Listening Minutes", pickStat("total_listening_minutes", "listening_minutes")],
    ["Liked Songs", pickStat("liked_songs", "total_likes", "total_liked_songs")],
    ["Playlists", pickStat("playlists_count", "total_playlists")],
    ["Unique Artists", pickStat("unique_artists", "artists_count")],
    ["Unique Genres", pickStat("unique_genres", "genres_count")],
    ["Current Streak", pickStat("streak_days", "current_streak")],
    ["Diversity", pickStat("diversity_score", "diversity")],
  ].filter(([, value]) => value !== null);

  const genres = useMemo(
    () =>
      toChartData(
        firstDefined(
          dnaRoot.genre_distribution,
          insightsRoot.top_genres,
          dnaRoot.top_genres,
          profileRoot.top_genres,
          profileStats.top_genres
        ),
        "Genre"
      )
        .filter((item) => item && item.name && item.name.toLowerCase() !== "popular")
        .slice(0, 8),
    [dnaRoot, insightsRoot, profileRoot, profileStats]
  );

  const moods = useMemo(
    () =>
      toChartData(
        firstDefined(
          dnaRoot.mood_distribution,
          insightsRoot.top_moods,
          dnaRoot.top_moods,
          profileRoot.top_moods,
          profileStats.top_moods
        ),
        "Mood"
      ).slice(0, 8),
    [dnaRoot, insightsRoot, profileRoot, profileStats]
  );

  const artists = useMemo(
    () =>
      toChartData(
        firstDefined(
          dnaRoot.artist_distribution,
          insightsRoot.top_artists,
          dnaRoot.top_artists,
          profileRoot.top_artists,
          profileStats.top_artists
        ),
        "Artist"
      ).slice(0, 6),
    [dnaRoot, insightsRoot, profileRoot, profileStats]
  );

  const activity = useMemo(() => buildActivity(moodHistory), [moodHistory]);
  const activityTotal = activity.reduce((sum, entry) => sum + entry.value, 0);
  const insightList = normalizeInsights(insightsData);

  const totalEvents = Number(dnaRoot.total_interactions ?? insightsRoot.total_positive_events ?? 0);
  const hasEnough = totalEvents >= 3;
  const traitMax = Math.max(1, ...traits.map((t) => (t.hasData ? t.value : 0)));
  const genreAxisWidth = Math.min(
    190,
    Math.max(110, Math.max(0, ...genres.map((g) => String(g.name).length)) * 6.6 + 18)
  );
  const genreChartHeight = Math.max(260, genres.length * 34 + 32);

  const hasContent =
    Boolean(archetype) ||
    Boolean(summary) ||
    metrics.length > 0 ||
    genres.length > 0 ||
    moods.length > 0 ||
    artists.length > 0 ||
    traits.length > 0 ||
    activityTotal > 0 ||
    insightList.length > 0;

  return (
    <div className="dashboard">
      <div className="section-head tight">
        <h1 className="section-title">Insights</h1>
        <button
          className="link-action"
          onClick={handleRefresh}
          disabled={refreshing || loading}
          aria-label="Refresh insights"
        >
          <RefreshCw size={14} className="link-action-icon" />
          {refreshing ? "Refreshing..." : "Refresh"}
        </button>
      </div>

      {loading ? (
        <div aria-label="Loading insights" role="status" className="dashboard">
          <div className="skeleton skeleton-hero" />
          <div className="stat-grid">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="skeleton skeleton-stat" />
            ))}
          </div>
          <div className="skeleton skeleton-chart-lg" />
        </div>
      ) : error && !hasContent ? (
        <ErrorState message={error} onRetry={handleRefresh} />
      ) : !hasContent ? (
        <EmptyState
          title="No insights yet"
          message="Play and like a few songs. Your listening trends and Music DNA will show up here."
        />
      ) : (
        <>
          {(archetype || summary) && (
            <div className="panel dna-hero">
              {archetype && <div className="sub-title on-accent-sub">Your listening persona</div>}
              {archetype && <div className="section-title">{String(archetype)}</div>}
              {summary && <p className="dna-summary">{String(summary)}</p>}
            </div>
          )}

          {metrics.length > 0 && (
            <div className="stat-grid">
              {metrics.map(([label, value]) => (
                <div key={label} className="stat-card">
                  <div className="sub-title">{label}</div>
                  <div className="stat-value">{formatNumber(value)}</div>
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

          {traits.length > 0 && (
            <div className="chart-card span-6">
              <h3>Taste Traits</h3>
              {traits.map((trait) => (
                <div key={trait.name} className="trait-row">
                  <div className="trait-row-head">
                    <span>{trait.name}</span>
                    {trait.hasData ? (
                      <span className="sub-title">{Math.round(trait.value)}</span>
                    ) : (
                      <span className="trait-unavailable">Not enough data yet</span>
                    )}
                  </div>
                  {trait.hasData ? (
                    <div className="trait-bar">
                      <div
                        className="trait-bar-fill"
                        style={{ width: `${Math.min(100, Math.max(4, (trait.value / traitMax) * 100))}%` }}
                      />
                    </div>
                  ) : (
                    <div className="trait-bar" aria-hidden="true" />
                  )}
                </div>
              ))}
            </div>
          )}

          <div className="chart-card span-6">
            <h3>Mood Distribution</h3>
            {hasEnough && moods.length > 0 ? (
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

          <div className="chart-card span-6">
            <h3>Top Genres</h3>
            {hasEnough && genres.length > 0 ? (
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

          {artists.length > 0 && (
            <div className="chart-card span-6">
              <h3>Top Artists</h3>
              <div className="track-list">
                {artists.map((artist, i) => (
                  <div key={artist.name} className="artist-row">
                    <span className="sub-title artist-rank">{i + 1}</span>
                    <span className="row-title artist-name">{artist.name}</span>
                    <span className="sub-title">{formatNumber(artist.value)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {insightList.length > 0 && (
            <div className="chart-card chart-wide">
              <h3>Insights</h3>
              <div className="insights-list">
                {insightList.map((insight) => (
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
