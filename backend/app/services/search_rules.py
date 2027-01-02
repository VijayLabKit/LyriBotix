"""Admin search pins and blocks (tracks and labels), section 39."""
from __future__ import annotations

import re
from typing import Any, Dict, List, Optional

from app import database
from app.services.song_tags import ensure_song_tags

KINDS = {"pin", "block_track", "block_label"}


def _compact(value: Any) -> str:
    return "".join(re.findall(r"[a-z0-9]+", str(value or "").lower()))


def _song_bare_id(song: Dict[str, Any]) -> str:
    raw = str(song.get("id") or song.get("song_id") or "")
    if ":" in raw:
        return raw.split(":", 1)[1]
    return raw


def _track_matches(song: Dict[str, Any], rule: Dict[str, Any]) -> bool:
    rule_id = str(rule.get("song_id") or "").strip()
    if rule_id:
        bare_rule = rule_id.split(":", 1)[-1]
        if _song_bare_id(song) == bare_rule:
            return True
    title = _compact(rule.get("title"))
    if title:
        song_title = _compact(song.get("title"))
        if not song_title or (title not in song_title and song_title not in title):
            return False
        artist = _compact(rule.get("artist"))
        if artist:
            song_artist = _compact(song.get("artist"))
            if artist not in song_artist and song_artist not in artist:
                return False
        return True
    return False


def _label_matches(song: Dict[str, Any], rule: Dict[str, Any]) -> bool:
    wanted = _compact(rule.get("label"))
    if not wanted:
        return False
    label = _compact(song.get("label"))
    if label and (wanted in label or label in wanted):
        return True
    attribution = _compact(song.get("attribution"))
    return bool(attribution and wanted in attribution)


def _query_matches(rule: Dict[str, Any], query: str) -> bool:
    wanted = _compact(rule.get("query"))
    if not wanted:
        return True
    got = _compact(query)
    return bool(got and (wanted == got or wanted in got or got in wanted))


def serialize_rule(doc: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "id": str(doc.get("_id") or ""),
        "kind": doc.get("kind"),
        "query": doc.get("query") or "",
        "song_id": doc.get("song_id") or "",
        "title": doc.get("title") or "",
        "artist": doc.get("artist") or "",
        "label": doc.get("label") or "",
        "note": doc.get("note") or "",
        "created_at": doc.get("created_at"),
    }


async def list_rules(limit: int = 500) -> List[Dict[str, Any]]:
    db = database.db
    if db is None:
        return []
    try:
        docs = await db.search_rules.find({}).sort("created_at", -1).to_list(length=limit)
    except Exception:
        return []
    return [serialize_rule(doc) for doc in docs]


async def apply_search_rules(query: str, songs: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    db = database.db
    if db is None or not songs:
        return list(songs or [])
    try:
        rules = await db.search_rules.find({}).sort("created_at", 1).to_list(length=500)
    except Exception:
        return list(songs or [])
    if not rules:
        return list(songs or [])

    blocks = [rule for rule in rules if rule.get("kind") in {"block_track", "block_label"}]
    pins = [rule for rule in rules if rule.get("kind") == "pin" and _query_matches(rule, query)]
    visible: List[Dict[str, Any]] = []
    for song in songs:
        blocked = False
        for rule in blocks:
            if rule.get("kind") == "block_label":
                if _label_matches(song, rule):
                    blocked = True
                    break
            elif _track_matches(song, rule):
                blocked = True
                break
        if not blocked:
            visible.append(song)

    pinned: List[Dict[str, Any]] = []
    for rule in pins:
        match = next((song for song in visible if _track_matches(song, rule)), None)
        if match is None:
            match = next((song for song in pinned if _track_matches(song, rule)), None)
        if match is None and rule.get("song_id"):
            try:
                from app.services.music_service import get_track_by_id

                fetched = await get_track_by_id(str(rule.get("song_id")))
                if isinstance(fetched, dict):
                    match = ensure_song_tags(fetched)
            except Exception:
                match = None
        if match is not None:
            if match in visible:
                visible.remove(match)
            pinned.append(match)
    # Remove duplicates from pins.
    seen_ids = set()
    ordered_pins = []
    for song in pinned:
        sid = _song_bare_id(song)
        if sid and sid in seen_ids:
            continue
        if sid:
            seen_ids.add(sid)
        ordered_pins.append(song)
    pin_ids = {_song_bare_id(song) for song in ordered_pins}
    rest = [song for song in visible if _song_bare_id(song) not in pin_ids]
    return ordered_pins + rest


async def filter_blocked(songs: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Apply only block rules, for Home rows and lists."""
    return await apply_search_rules("", songs)
