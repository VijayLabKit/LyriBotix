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
import { RefreshCw } from "lucide-react";
import { getMusicDNA, getMusicProfile } from "../api";
import { CHART_COLORS, THEME } from "../theme";
import { EmptyState, ErrorState } from "../components/StateViews";
import { firstDefined, toChartData, formatNumber } from "../utils/data";

const TOOLTIP_STYLE = {
  background: THEME.raised,
  border: `1px solid ${THEME.border}`,
  borderRadius: 8,
  color: THEME.textPrimary,
  fontSize: 12,
};

const AXIS_TICK = { fill: THEME.textSecondary, fontSize: 11 };

const STAT_SOURCES = [
  ["Songs Played", ["total_songs_played", "songs_played", "total_plays", "play_count", "plays", "total_songs"]],
  ["Listening Minutes", ["total_listening_minutes", "listening_minutes", "minutes_listened", "total_minutes"]],
  ["Unique Artists", ["unique_artists", "artists_count", "artist_count"]],
  ["Unique Genres", ["unique_genres", "genres_count", "genre_count"]],
  ["Liked Songs", ["liked_songs", "total_likes", "likes_count"]],
  ["Playlists", ["playlists_count", "total_playlists"]],
  ["Diversity", ["diversity_score", "diversity"]],
];

function findNumber(root, keys) {
  for (const key of keys) {
    const val = root?.[key];
    if (typeof val === "number" && Number.isFinite(val)) return val;
  }
  return null;
}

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
        sampleSize: Number(item.sample_size ?? 0),
        description: item.description || "",
      };
    })
    .filter(Boolean);
}

export default function MusicDnaScreen() {
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [dna, setDna] = useState(null);
  const [profile, setProfile] = useState(null);

  const load = useCallback(async (refresh = false) => {
    const [dnaRes, profileRes] = await Promise.allSettled([
      getMusicDNA(refresh),
      getMusicProfile(),
    ]);
    setDna(dnaRes.status === "fulfilled" ? dnaRes.value : null);
    setProfile(profileRes.status === "fulfilled" ? profileRes.value : null);
    if (dnaRes.status === "rejected" && profileRes.status === "rejected") {
      setError(dnaRes.reason?.message || "Could not load your Music DNA.");
    } else {
      setError("");
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      const [dnaRes, profileRes] = await Promise.allSettled([
        getMusicDNA(false),
        getMusicProfile(),
      ]);
      if (!active) return;
      setDna(dnaRes.status === "fulfilled" ? dnaRes.value : null);
      setProfile(profileRes.status === "fulfilled" ? profileRes.value : null);
      if (dnaRes.status === "rejected" && profileRes.status === "rejected") {
        setError(dnaRes.reason?.message || "Could not load your Music DNA.");
      }
      setLoading(false);
    })();
    return () => {
      active = false;
    };
  }, []);

  const handleRefresh = async () => {
    setRefreshing(true);
    await load(true);
    setRefreshing(false);
  };

  const dnaRoot = dna?.dna || dna?.music_dna || dna?.data || dna || {};
  const profileRoot = profile?.profile || profile?.music_profile || profile?.data || profile || {};
  const merged = { ...(profileRoot || {}), ...(dnaRoot || {}) };
  const statsRoot = firstDefined(merged.stats, merged.overview, merged.listening_stats) || merged;

  const summary = firstDefined(merged.summary, merged.description, merged.dna_summary, merged.overview_text, merged.bio);
  const archetype = firstDefined(merged.archetype, merged.persona, merged.dna_type, merged.music_persona, merged.type);

  const genres = toChartData(
    firstDefined(merged.genre_distribution, merged.top_genres, merged.genres, merged.favorite_genres, profileRoot?.top_genres),
    "Genre"
  ).slice(0, 8);

  const moods = toChartData(
    firstDefined(merged.mood_distribution, merged.top_moods, merged.moods, merged.mood_profile, profileRoot?.top_moods),
    "Mood"
  ).slice(0, 8);

  const artists = toChartData(
    firstDefined(merged.artist_distribution, merged.top_artists, merged.artists, merged.favorite_artists, profileRoot?.top_artists),
    "Artist"
  ).slice(0, 6);

  const traits = normalizeTraits(
    firstDefined(merged.dna_display, merged.traits, merged.personality, merged.dimensions, merged.characteristics, merged.attributes)
  ).slice(0, 8);

  const stats = STAT_SOURCES.map(([label, keys]) => ({
    label,
    value: typeof statsRoot === "object" ? findNumber(statsRoot, keys) : null,
  })).filter((s) => s.value !== null);

  const hasContent =
    Boolean(summary) || Boolean(archetype) || stats.length > 0 || genres.length > 0 ||
    moods.length > 0 || artists.length > 0 || traits.length > 0;

  const traitMax = Math.max(1, ...traits.map((t) => (t.hasData ? t.value : 0)));
  const totalEvents = Number(dnaRoot?.total_interactions ?? 0);
  const hasEnoughListening = totalEvents >= 3;
  const genreAxisWidth = Math.min(190, Math.max(110, Math.max(0, ...genres.map((g) => String(g.name).length)) * 6.6 + 18));
  const genreChartHeight = Math.max(260, genres.length * 34 + 32);

  return (
    <div className="dashboard">
      <div className="section-head tight">
        <h1 className="section-title">Music DNA</h1>
        <button
          className="link-action"
          onClick={handleRefresh}
          disabled={refreshing || loading}
          aria-label="Refresh Music DNA"
        >
          <RefreshCw size={14} className="link-action-icon" />
          {refreshing ? "Analyzing..." : "Refresh"}
        </button>
      </div>

      {loading ? (
        <div aria-label="Loading Music DNA" role="status" className="dashboard">
          <div className="skeleton skeleton-hero" />
          <div className="stat-grid">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="skeleton skeleton-stat" />
            ))}
          </div>
          <div className="skeleton skeleton-chart" />
        </div>
      ) : error && !hasContent ? (
        <ErrorState message={error} onRetry={handleRefresh} />
      ) : !hasContent ? (
        <EmptyState
          title="Your Music DNA is still forming"
          message="Listen to and like a few more tracks, then come back to see your taste profile."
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

          {stats.length > 0 && (
            <div className="stat-grid">
              {stats.map((stat) => (
                <div key={stat.label} className="stat-card">
                  <div className="sub-title">{stat.label}</div>
                  <div className="stat-value">{formatNumber(stat.value)}</div>
                </div>
              ))}
            </div>
          )}

          {(traits.length > 0 || moods.length > 0) && (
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

          {(traits.length > 0 || moods.length > 0) && (
            <div className="chart-card span-6">
              <h3>Mood Profile</h3>
              {hasEnoughListening && moods.length > 0 ? (
                <div className="mood-chart-layout">
                  <div className="mood-chart">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie data={moods} dataKey="value" nameKey="name" innerRadius="45%" outerRadius="80%" paddingAngle={2} stroke="none">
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
                        <span className="mood-swatch" style={{ background: CHART_COLORS[i % CHART_COLORS.length] }} />
                        <span className="mood-legend-name">{mood.name}</span>
                        <span className="sub-title">{formatNumber(mood.value)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="chart-empty">Not enough listening data yet</div>
              )}
            </div>
          )}

          {(genres.length > 0 || artists.length > 0) && (
            <div className="chart-card span-6">
              <h3>Top Genres</h3>
              {hasEnoughListening && genres.length > 0 ? (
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
                          <Cell key={entry.name} fill={CHART_COLORS[i % CHART_COLORS.length]} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <div className="chart-empty">Not enough listening data yet</div>
              )}
            </div>
          )}

          {(genres.length > 0 || artists.length > 0) && (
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
        </>
      )}
    </div>
  );
}
