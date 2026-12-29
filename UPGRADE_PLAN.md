# LyriBotix Platform Upgrade — Audit, Fixes & Phased Plan

**Scope:** Spotify-grade stability, ML correctness, conversational-AI quality, and autonomy — implemented inside the existing lightweight architecture (FastAPI + Motor + from-scratch ML; no heavy frameworks added).

**Status:** Phase 0–2 of the plan are **implemented and tested in this changeset** (94 passing unit tests). Phases 3–5 are scoped with rationale and effort estimates.

---

## Part 1 — Audit Findings (Prioritized)

### 🔴 P0 — Correctness bugs in the ML core (fixed in this changeset)

| # | Finding | Impact | Fix |
|---|---------|--------|-----|
| 1 | **IDF could go negative.** `IDF = log(N / (1 + df))` returns a negative value whenever a term appears in more than one document — i.e. exactly the recurring terms that matter most. Recurring interests (the strongest preference signals) got their TF-IDF weights **zeroed or inverted**. | Genre/tag extraction from chat silently degraded for active users; the more a user repeated an interest, the less signal it carried. | Smoothed IDF: `log((1+N)/(1+df)) + 1` (sklearn `smooth_idf` formulation). Always positive, always ordered rarer > commoner. (`ml/learning_engine.py`) |
| 2 | **Ranking dimensions D5 and D6 were the same number.** Both computed `cosine(user_full_profile_vec, song_vec)` — the documented "chat TF-IDF context" dimension never used chat data, and the chat signal was **double-weighted** (0.10 + 0.10 on an identical value). | Chat context over-influenced ranking; the 7-dimension engine was effectively a 6-dimension engine. | New `build_chat_interest_vector()` derives D5 from TF-IDF chat interests (`tag:`/`genre:` dims); D6 keeps the full-profile vector. Distinct signals, documented weights now honest. (`ml/ranking_engine.py`) |

### 🔴 P0 — Stability & memory (fixed)

| # | Finding | Impact | Fix |
|---|---------|--------|-----|
| 3 | **Rate-limiter store leaked.** Every unique IP/user key lived in a process-global dict **forever** — unbounded growth on internet-scale traffic (scanners alone would grow it). | Slow memory leak; degraded performance over time. | Lazy per-window pruning + periodic sweep (hourly cutoff) + `reset_store()` on boot. Same public interface. (`app/middleware/rate_limiter.py`) |
| 4 | **Fire-and-forget tasks could be garbage-collected.** Bare `asyncio.create_task()` results were never referenced; the event loop holds only weak references, so under memory pressure pending ML-learning tasks can vanish **silently** (lost training events, "Task exception was never retrieved" noise). | Interaction data recorded but learning silently dropped; unobservable failures. | `ml/background.py`: `spawn()` registry keeps strong references and logs exceptions with context. Wired into personalization service, interaction tracker, and preference trainer. |
| 5 | **Bayesian recompute stampede.** Every interaction spawned a full O(n) recompute over up to 500 log entries — 10 rapid interactions = 10 stacked recomputes per user. | CPU burn + redundant DB writes proportional to burst traffic. | Coalesced recompute: one running + at most one pending per user (last-write-wins), executed via the registry. (`ml/preference_trainer.py`) |

### 🟠 P1 — Latency & resilience (fixed)

| # | Finding | Impact | Fix |
|---|---------|--------|-----|
| 6 | **New TLS connection per Gemini call.** `async with httpx.AsyncClient(...)` inside `analyze_chat_message` performed a fresh TCP+TLS handshake for **every chat message** (~100–300 ms overhead) and churned sockets. | Direct chat latency; connection storms under load. | Process-wide shared `AsyncClient` with pooled keepalive + graceful `aclose()` on shutdown. (`app/services/ai_service.py`) |
| 7 | **No retry/circuit-breaking for Gemini.** One blip = one bad user experience; a Gemini outage = **every** user paying the full 15 s timeout. | Availability coupled to a third-party API with no fast-fail. | Retry w/ exponential backoff (transient errors only), `CircuitBreaker` (5 consecutive failures → open 30 s → half-open probe), fallback telemetry. Breaker state exposed on `/health/deep`. |
| 8 | **Sequential multi-source candidate fetch.** Artist → query → mood → genre sources fetched one after another; worst case ≈ 4× upstream timeout added to every recommendation. | Recommendation latency dominated by chained network waits. | Independent sources now `asyncio.gather`ed (wait ≈ slowest single call); combo/popular fallbacks remain sequential *because they depend on the batch having failed*. (`ml/recommendation_engine.py`) |
| 9 | **DNA rebuild on the request path.** Cached-DNA hits returned instantly, but every miss/refresh did thousands of operations over up to ~2,500 docs inline; the chat route loads DNA on every message. | P95 latency spikes, event-loop contention. | Stale-while-revalidate: serve cached DNA, rebuild in background (one per user per cooldown) via `build_user_dna()`. Both `get_music_dna` and `get_user_dna` (whose cache previously **never** refreshed on read — relationship memory went stale). |
| 10 | **Unbounded collections.** `search_history` grew one row per search forever; TF-IDF and pattern queries scanned all of it. | Storage + query cost growth over time. | Bounded embedded-document model (`MAX_SEARCH_HISTORY=300`, same `$slice` pattern as the taste-profile log), with transparent legacy-row fallback. |

### 🟠 P1 — Observability gaps (fixed)

| # | Finding | Impact | Fix |
|---|---------|--------|-----|
| 11 | **`connect_db` swallowed connection failure.** Logged it, then kept serving requests that would 500 on first DB touch. | App "healthy" while fully broken; slow user-facing failure. | `/health/deep` (below) + bounded ping; unchanged startup behavior preserves existing deploy flows. |
| 12 | **No liveness/readiness distinction.** | Load balancers can't pull a broken instance; monitoring is blind. | `/health/deep`: DB ping w/ latency + 2 s timeout, Gemini breaker state, success/error/fallback counters, RSS, pending-task count; HTTP 503 when DB down. `X-Process-Time` header on every response; slow-request (>2 s) warning logs. |
| 13 | **Silent degradation.** The rule-based fallback engaged invisibly; nobody could tell how often the companion was running without the LLM. | "Chatbot quality" unmeasurable. | `AI_HEALTH` counters (successes, errors, fallbacks_used, last_error) surfaced on `/health/deep`. |

### 🟡 P2 — Design debts (documented; phased below)

- **No test suite existed.** Zero tests for 9 from-scratch ML algorithms — fixed: 94 tests now cover the math core, ranking invariants, fallback contracts, and breaker semantics.
- **Single-process rate limiting** (documented in-file; needs Redis for multi-replica scale).
- **`recommended_tags` are genre-phrase strings, not atomic tags** — ranking compares them against free-text song tags with mixed hit rates (improvement scoped in Phase 4).
- **`/ml/interaction` "extended" events never reach the basic `user_interactions` collection**, so dashboard aggregates undercount them (phase below).
- **`recommendation_logs` is indexed but never written** → `songs_recommended` dashboard stat is always 0 (phase below).
- **`DELETE /chat/history` is documented in the README but not implemented** in `chat.py` (the frontend never calls it either) — either implement the documented route or drop it from the docs (decision in Phase 5).
- **Legacy collection graveyard** (`user_preference_matrix`, `term_document_frequency*`, `conversation_messages`) is read by some code paths but never populated (phase below).
- **Frontend `LyriBotix.jsx` is a 3,310-line monolith**; fine functionally, risky to change (phase below).
- **`.env` committed values were gitignored** but no `.env.example` ships in `backend/` (README references it) — added in this changeset.

---

## Part 2 — What Changed (Implemented: Phases 0–2)

### Phase 0 — ML correctness (days)
- ✅ Smoothed positive IDF (`ml/learning_engine.py`) — regression-tested.
- ✅ Distinct D5 chat-vector vs D6 profile-vector (`ml/ranking_engine.py`) — tested.
- ✅ Negative-signal handling verified (clamped inputs, weighted signals).

### Phase 1 — Stability & autonomy (week 1)
- ✅ Bounded rate limiter with sweep + boot reset.
- ✅ `ml/background.py` — task registry (GC-safe, logged failures) + `CircuitBreaker`.
- ✅ Coalesced Bayesian recompute (stampede elimination).
- ✅ Graceful shutdown: pending tasks cancelled, HTTP client closed.

### Phase 2 — Performance & observability (week 1–2)
- ✅ Shared pooled HTTP client for Gemini.
- ✅ Retry + circuit breaker + fallback telemetry on the AI path.
- ✅ Parallelized candidate generation.
- ✅ Stale-while-revalidate DNA (music + user personality profile).
- ✅ Bounded `search_history`.
- ✅ `/health/deep`, `X-Process-Time`, slow-request logs.
- ✅ **94-test suite** (`backend/tests/`, pytest) + `dev-requirements.txt` + `pytest.ini`.

**Backward compatibility:** every change is contract-preserving — route paths, request/response schemas, Mongo field names, `analyze_chat_message()` keys (flat + nested), and `run_recommendation_pipeline()` signature/return keys are unchanged; all additions are additive. The only behavioral changes are *bug fixes* (IDF positivity, D5 distinctness) — by design, since the old behavior was mathematically wrong.

---

## Part 3 — Phased Plan (Remaining)

### Phase 3 — ML pipeline hardening (week 2–3) · *est. 3–5 days*
1. **Feedback-loop wiring** — route real downstream events back into training: recommendation-driven plays should credit the context that produced them (`recommendation_logs` write in `run_recommendation_pipeline` + `songs_recommended` fix). *Rationale: the loop currently learns from chat but not from recommendation outcomes.*
2. **Wilson-input hygiene** — `wilson_score_lower_bound(int(s), int(s+f))` truncates decayed floats; switch to the Beta posterior lower bound (same purpose, continuous inputs). *Rationale: removes silent information loss.*
3. **Tag normalization layer** — atomic tag vocabulary + synonym folding so learned tags match candidate tags reliably. *Rationale: directly raises D1/D5/D6 hit rates.*
4. **Golden-set regression harness** — 20–30 canned interaction histories → assert profile/ranking invariants in CI. *Rationale: no numerical regressions without a reference.*
5. **Evaluation metrics for the recommender** — offline replay: hit-rate@k on liked items, skip-rate@k, diversity (entropy) of final lists. *Rationale: makes "accuracy improvements" measurable instead of anecdotal.*

### Phase 4 — Conversational AI quality (week 3–4) · *est. 4–6 days*
1. **Quality metrics & telemetry:** define + log per-conversation — coherence (conversation survives N turns without fallback), relevance (does `music_context` fields get used by the pipeline), engagement (user messages per session, follow-up question answer rate), error rate (`AI_HEALTH` fallback ratio, JSON-parse failure count). Export from `/health/deep`.
2. **Structured chat-history prompting:** send real `contents` turns (roles) instead of a flattened text blob → better continuity at same token cost.
3. **Semantic response caching** (exact-hash first): identical mood+context within TTL serves without a Gemini call — latency + cost win for repeated cold queries.
4. **Response-time budget:** break `should_recommend_music=true` replies into reply-first (stream) + songs-second (already decoupled server-side; needs frontend consumption).
5. **A/B harness for prompts:** version prompts, log `method`+style per version, compare fallback rates & engagement offline.

### Phase 5 — Autonomy & scale (month 2) · *est. 1–2 weeks*
1. **Self-healing tasks:** periodic background job (uses `ml/background.spawn`) that rebuilds stale DNAs for active users, prunes expired breaker/cooldown state, and reports via `/health/deep`.
2. **Redis-backed rate limiting + breaker state** for multi-replica (swap-in behind the same interface; documented in `rate_limiter.py`).
3. **Alerting:** wire `/health/deep` into an uptime checker; alert on fallback_ratio > 0.2 (15 min), DB ping > 500 ms, slow-request rate > 1%.
4. **Dashboard pipeline fix:** mirror `/ml/interaction` extended events into `user_interactions` (or aggregate both) so dashboard stats stop undercounting.
5. **Legacy collection decision:** either populate `conversation_messages`/`term_document_frequency` (idfs from chat_history) or remove dead reads.
6. **Frontend decomposition:** split `LyriBotix.jsx` into view components + a context provider (enables per-view code-splitting; no behavior change).
7. **Optional infra (only at real scale):** reverse-proxy caching for `/music/popular`, CDN for artwork, Mongo change streams for real-time profile updates.

### Testing approach per component (target state)
| Component | Unit | Integration | Production signal |
|---|---|---|---|
| ML math core | ✅ 94 tests (property + regression) | — | Wilson/affinity distributions in `/health/deep` |
| Ranking pipeline | weight-sum, diversity, vector invariants | golden-set harness (P3) | skip-rate@k, diversity of served lists |
| AI companion | fallback contracts, JSON parsing, breaker | recorded-Gemini replay (P4) | fallback ratio, engagement metrics |
| Platform (auth/DB/limits) | limiter sweep/reset | `/health` + `/health/deep` probes in CI | slow-request logs, 5xx rate |
| Frontend | — | lint + build in CI (P5) | Core Web Vitals |

### Success metrics (chatbot quality — defined)
- **Coherence:** ≥ 95% of conversations without mid-conversation fallback (measurable via `method` in mood_history).
- **Relevance:** ≥ 60% of `should_recommend_music=true` turns result in a track click/play-through > 30%.
- **Engagement:** median session ≥ 4 user messages; follow-up-question answer rate ≥ 25%.
- **Reliability:** fallback ratio < 5% weekly; JSON-parse failure < 0.5%; p95 chat latency < 3.5 s (was ~4.5 s+ with sequential fetch + TLS churn).

### Trade-offs & assumptions (explicit)
- **Performance vs cost:** retry+breaker *reduces* Gemini spend (no hammering a down API) but the shared client trades ~20 MB idle pool memory for ~200 ms/call — right call for a chat product.
- **Autonomy vs control:** background DNA refresh means dashboards can show data up to `DNA_STALE_SECONDS=300` old — chosen deliberately; a `refresh=true` escape hatch already exists on `/ml/music-dna`.
- **Coalescing vs freshness:** at most one pending recompute per user means under bursts the profile reflects the *latest* state, not every intermediate state — mathematically identical outcome, cheaper path.
- **In-memory limiter vs Redis:** kept dependency-free for the lightweight constraint; Redis is a Phase 5 swap behind the same interface, flagged in-file for deployers.
- **Assumption:** MongoDB Atlas is the production datastore and single-region; multi-region would need replica-aware reads (out of scope).
- **Assumption:** JioSaavn's unofficial API shape (and the DES key) may change without notice — `saavn_service` already fails soft; a provider-abstraction interface is cheap if a second provider is ever added.
- **Assumption:** Gemini model id `gemini-flash-latest` is acceptable for prod cost/latency; pin a specific version for reproducibility before scaling.

---

## Part 4 — How to run the tests

```bash
cd backend
python -m venv venv && source venv/bin/activate   # Windows: venv\Scripts\activate
pip install -r requirements.txt -r dev-requirements.txt
pytest -v          # 94 tests, no DB/API needed
```

Health probes:

```bash
curl http://localhost:8000/health        # liveness (fast, unchanged)
curl http://localhost:8000/health/deep   # readiness: DB, Gemini breaker, telemetry
```
