"""
LyriBotix - Self-updating platform jobs.

Scheduled and event-driven jobs refresh Trending, Top 50, Mood Mixes,
recommendations, default playlists and analytics from real user activity.
Job runs and failures are stored for the admin panel. Admins can run any
job manually.
"""

import asyncio
import logging
import time
from datetime import datetime, timedelta, timezone
from typing import Any, Callable, Dict, List, Optional

from app import database
from app.services.audit_service import write_error_log
from app.utils.helpers import new_id

logger = logging.getLogger("lyribotix.jobs")

DEFAULT_INTERVAL_MINUTES = 15
_scheduler_task: Optional[asyncio.Task] = None
_running: Dict[str, str] = {}
_last_event_global: float = 0.0
_state_lock: Optional[asyncio.Lock] = None


def _lock() -> asyncio.Lock:
    global _state_lock
    if _state_lock is None:
        _state_lock = asyncio.Lock()
    return _state_lock


def _now() -> datetime:
    return datetime.now(timezone.utc)


# ── Cache helpers ─────────────────────────────────────────────────────────────

async def set_cache(db, key: str, data: Any) -> None:
    await db.platform_cache.update_one(
        {"_id": key},
        {"$set": {"data": data, "updated_at": _now()}},
        upsert=True,
    )


async def get_cache(db, key: str, max_age_seconds: Optional[float] = None) -> Any:
    if db is None:
        return None
    try:
        doc = await db.platform_cache.find_one({"_id": key})
    except Exception:
        return None
    if not doc:
        return None
    if max_age_seconds is not None:
        updated = doc.get("updated_at")
        if isinstance(updated, datetime):
            if updated.tzinfo is None:
                updated = updated.replace(tzinfo=timezone.utc)
            if (_now() - updated).total_seconds() > max_age_seconds:
                return None
    return doc.get("data")


# ── Job handlers ──────────────────────────────────────────────────────────────

async def _job_trending(db) -> dict:
    from app.routes.music import _fill_with_catalogue, _play_aggregate
    ordered = await _play_aggregate(half_life_days=7.0)
    songs = await _fill_with_catalogue(ordered, 24)
    await set_cache(db, "trending", songs)
    return {"trending": len(songs)}


async def _job_top50(db) -> dict:
    from app.routes.music import _fill_with_catalogue, _play_aggregate
    ordered = await _play_aggregate(half_life_days=None)
    songs = await _fill_with_catalogue(ordered, 50)
    await set_cache(db, "top50", songs)
    return {"top50": len(songs)}


async def _job_mood_mixes(db) -> dict:
    from app.routes.music import mood_mixes
    result = await mood_mixes()
    mixes = result.get("mixes", []) if isinstance(result, dict) else []
    await set_cache(db, "mood_mixes", {"mixes": mixes})
    return {"mixes": len(mixes)}


async def _job_recommendations(db) -> dict:
    from ml.taste_engine import get_taste_profile_v2, save_taste_snapshot
    users = await db.user_interactions_extended.find(
        {"timestamp": {"$gte": _now() - timedelta(days=30)}}
    ).sort("timestamp", -1).to_list(length=3000)
    user_ids = list(dict.fromkeys(str(u.get("user_id")) for u in users if u.get("user_id")))[:150]
    updated = 0
    for uid in user_ids:
        try:
            profile = await get_taste_profile_v2(uid)
            await save_taste_snapshot(uid, profile)
            updated += 1
        except Exception:
            logger.debug("Could not refresh taste snapshot for %s", uid, exc_info=True)
    return {"users_refreshed": updated}


async def _job_default_playlists(db) -> dict:
    from app.services.playlists_service import refresh_default_playlists
    users = await db.users.find({}, {"_id": 1}).to_list(length=2000)
    refreshed = 0
    for user in users:
        try:
            await refresh_default_playlists(db, str(user["_id"]))
            refreshed += 1
        except Exception:
            logger.debug("Default playlist refresh failed for %s", user.get("_id"), exc_info=True)
    return {"users_refreshed": refreshed}


async def _job_analytics(db) -> dict:
    from app.services.dashboard_service import get_dashboard_stats
    from ml.user_profile_builder import build_music_dna
    total_users = await db.users.count_documents({})
    total_plays = await db.user_interactions_extended.count_documents({
        "event_type": {"$in": ["song_played", "song_listened", "song_completed", "song_replayed"]}
    })
    total_events = await db.user_interactions_extended.count_documents({})
    total_likes = await db.user_liked_songs.count_documents({})
    user_ids = await db.user_interactions_extended.distinct("user_id")
    refreshed = 0
    for uid in user_ids[:50]:
        try:
            await build_music_dna(str(uid))
            refreshed += 1
        except Exception:
            logger.debug("DNA rebuild failed for %s", uid, exc_info=True)
    snapshot = {
        "total_users": total_users,
        "total_plays": total_plays,
        "total_events": total_events,
        "total_likes": total_likes,
        "active_profiles": len(user_ids),
        "updated_at": _now().isoformat(),
    }
    await set_cache(db, "analytics", snapshot)
    return {"users_dna_refreshed": refreshed, **{k: v for k, v in snapshot.items() if k != "updated_at"}}


async def _job_notifications(db) -> dict:
    from app.services.notifications_service import deliver_due_campaigns
    sent = await deliver_due_campaigns(db)
    return {"scheduled_campaigns_sent": sent}


JOBS: Dict[str, dict] = {
    "trending": {"label": "Trending feed", "interval_minutes": 15, "handler": _job_trending},
    "top50": {"label": "Top 50", "interval_minutes": 30, "handler": _job_top50},
    "mood_mixes": {"label": "Mood Mixes", "interval_minutes": 30, "handler": _job_mood_mixes},
    "recommendations": {"label": "Recommendations", "interval_minutes": 30, "handler": _job_recommendations},
    "default_playlists": {"label": "Default playlists", "interval_minutes": 30, "handler": _job_default_playlists},
    "analytics": {"label": "Analytics", "interval_minutes": 60, "handler": _job_analytics},
    "notifications": {"label": "Scheduled notifications", "interval_minutes": 1, "handler": _job_notifications},
}


async def run_job(name: str, trigger: str = "scheduled", actor: Optional[dict] = None) -> dict:
    """Run one job, recording status and failure details."""
    if name not in JOBS:
        raise ValueError(f"Unknown job: {name}")
    db = database.db
    if db is None:
        return {"job": name, "status": "failed", "error": "Database not connected."}

    async with _lock():
        if name in _running:
            return {"job": name, "status": "running", "error": None, "started_at": _running[name]}
        run_id = new_id()
        started_at = _now()
        _running[name] = started_at.isoformat()

    await db.job_runs.insert_one({
        "_id": run_id,
        "job": name,
        "trigger": trigger,
        "status": "running",
        "started_at": started_at,
        "finished_at": None,
        "duration_ms": None,
        "error": None,
        "summary": None,
        "actor_id": str(actor.get("_id")) if actor and actor.get("_id") is not None else None,
    })

    status = "success"
    error_text = None
    summary = None
    t0 = time.perf_counter()
    try:
        summary = await JOBS[name]["handler"](db)
    except Exception as exc:
        status = "failed"
        error_text = str(exc)[:1000]
        logger.warning("Job %s failed: %s", name, exc, exc_info=True)
        await write_error_log("job", f"Job {name} failed: {exc}", detail=repr(exc))
    duration_ms = round((time.perf_counter() - t0) * 1000, 1)
    finished_at = _now()

    await db.job_runs.update_one(
        {"_id": run_id},
        {"$set": {
            "status": status,
            "finished_at": finished_at,
            "duration_ms": duration_ms,
            "error": error_text,
            "summary": summary,
        }},
    )
    await db.platform_job_state.update_one(
        {"_id": name},
        {"$set": {
            "job": name,
            "label": JOBS[name]["label"],
            "interval_minutes": JOBS[name]["interval_minutes"],
            "last_status": status,
            "last_run_at": finished_at,
            "last_success_at": finished_at if status == "success" else None,
            "last_error": error_text,
            "last_duration_ms": duration_ms,
            "last_trigger": trigger,
            "last_summary": summary,
        }},
        upsert=True,
    )
    # Keep a bounded run history per job (last 100 runs).
    try:
        old = await db.job_runs.find({"job": name}).sort("started_at", -1).skip(100).to_list(length=500)
        if old:
            await db.job_runs.delete_many({"_id": {"$in": [o["_id"] for o in old]}})
    except Exception:
        pass
    async with _lock():
        _running.pop(name, None)
    return {
        "id": run_id,
        "job": name,
        "status": status,
        "started_at": started_at,
        "finished_at": finished_at,
        "duration_ms": duration_ms,
        "error": error_text,
        "summary": summary,
    }


async def get_jobs_overview(db) -> dict:
    states = await db.platform_job_state.find({}).to_list(length=100)
    state_map = {s.get("_id") or s.get("job"): s for s in states}
    jobs = []
    for name, meta in JOBS.items():
        state = state_map.get(name, {})
        last_run = state.get("last_run_at")
        next_run = None
        if isinstance(last_run, datetime):
            if last_run.tzinfo is None:
                last_run = last_run.replace(tzinfo=timezone.utc)
            next_run = last_run + timedelta(minutes=meta["interval_minutes"])
        jobs.append({
            "name": name,
            "label": meta["label"],
            "interval_minutes": meta["interval_minutes"],
            "running": name in _running,
            "last_status": state.get("last_status"),
            "last_run_at": state.get("last_run_at"),
            "last_success_at": state.get("last_success_at"),
            "last_error": state.get("last_error"),
            "last_duration_ms": state.get("last_duration_ms"),
            "last_trigger": state.get("last_trigger"),
            "last_summary": state.get("last_summary"),
            "next_run_at": next_run,
        })
    recent = await db.job_runs.find({}).sort("started_at", -1).limit(30).to_list(length=30)
    return {
        "jobs": jobs,
        "recent_runs": [
            {
                "id": str(r.get("_id")),
                "job": r.get("job"),
                "status": r.get("status"),
                "trigger": r.get("trigger"),
                "started_at": r.get("started_at"),
                "finished_at": r.get("finished_at"),
                "duration_ms": r.get("duration_ms"),
                "error": r.get("error"),
                "summary": r.get("summary"),
            }
            for r in recent
        ],
    }


def _is_due(state: dict, interval_minutes: int) -> bool:
    last = state.get("last_run_at")
    if not isinstance(last, datetime):
        return True
    if last.tzinfo is None:
        last = last.replace(tzinfo=timezone.utc)
    return _now() - last >= timedelta(minutes=interval_minutes)


async def _scheduler_loop() -> None:
    # Give the app a moment to finish startup, then run due jobs.
    await asyncio.sleep(5)
    while True:
        try:
            db = database.db
            if db is not None:
                states = await db.platform_job_state.find({}).to_list(length=100)
                state_map = {(s.get("_id") or s.get("job")): s for s in states}
                for name, meta in JOBS.items():
                    if name in _running:
                        continue
                    if _is_due(state_map.get(name, {}), meta["interval_minutes"]):
                        await run_job(name, trigger="scheduled")
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.warning("Job scheduler iteration failed", exc_info=True)
        await asyncio.sleep(30)


def start_scheduler() -> None:
    global _scheduler_task
    if _scheduler_task and not _scheduler_task.done():
        return
    try:
        loop = asyncio.get_running_loop()
    except RuntimeError:
        return
    _scheduler_task = loop.create_task(_scheduler_loop(), name="lyribotix_jobs_scheduler")
    logger.info("Self-updating job scheduler started")


def stop_scheduler() -> None:
    global _scheduler_task
    if _scheduler_task and not _scheduler_task.done():
        _scheduler_task.cancel()
    _scheduler_task = None


async def trigger_event_refresh(user_id: Optional[str] = None) -> None:
    """Event-driven refresh after real activity. Coalesced so bursts of
    events do not run global jobs on every play."""
    global _last_event_global
    db = database.db
    if db is None:
        return
    if user_id:
        try:
            from app.services.playlists_service import refresh_default_playlists
            await refresh_default_playlists(db, user_id)
        except Exception:
            logger.debug("Event playlist refresh failed", exc_info=True)
    now = time.monotonic()
    if now - _last_event_global < 120:
        return
    _last_event_global = now
    for name in ("trending", "top50", "recommendations", "analytics"):
        try:
            await run_job(name, trigger="event")
        except Exception:
            logger.debug("Event job %s failed", name, exc_info=True)


def schedule_event_refresh(user_id: Optional[str] = None) -> None:
    try:
        from ml.background import spawn
        spawn(trigger_event_refresh(user_id), name="event_refresh")
    except Exception:
        pass
