"""
LyriBotix - Privacy service: data export and account deletion.

Passwords, password hashes, 2FA secrets and tokens are never included in
exports and are removed when an account is deleted.
"""

from datetime import datetime, timezone
from typing import Dict, List

COLLECTIONS_BY_USER = [
    "user_interactions",
    "user_interactions_extended",
    "user_liked_songs",
    "user_sessions",
    "search_history",
    "user_taste_profile",
    "taste_profiles_v2",
    "taste_snapshots",
    "user_preference_matrix",
    "mood_music_correlations",
    "music_dna",
    "mood_history",
    "chat_history",
    "recommendation_logs",
    "artist_profiles",
    "user_default_playlists",
    "notifications",
    "reports",
]

SENSITIVE_FIELDS = {
    "hashed_password",
    "password",
    "two_factor_secret",
    "two_factor_pending_secret",
    "invite_token_hash",
    "reset_token_hash",
    "_id",
}


def _clean(value):
    if isinstance(value, dict):
        return {k: _clean(v) for k, v in value.items() if k not in SENSITIVE_FIELDS}
    if isinstance(value, list):
        return [_clean(v) for v in value]
    if isinstance(value, datetime):
        return value.astimezone(timezone.utc).isoformat() if value.tzinfo else value.isoformat()
    if isinstance(value, (str, int, float, bool)) or value is None:
        return value
    return str(value)


async def export_user_data(db, user: dict) -> dict:
    """Collect all personal data for a user. Never includes secrets."""
    user_id = str(user["_id"])
    safe_user = _clean(user)
    data: Dict[str, object] = {
        "exported_at": datetime.now(timezone.utc).isoformat(),
        "account": safe_user,
    }
    for name in COLLECTIONS_BY_USER:
        try:
            docs = await db[name].find({"user_id": user_id}).limit(5000).to_list(length=5000)
            data[name] = [_clean(d) for d in docs]
        except Exception:
            data[name] = []
    try:
        playlists = await db.playlists.find({"user_id": user_id}).limit(500).to_list(length=500)
        data["playlists"] = [_clean(p) for p in playlists]
    except Exception:
        data["playlists"] = []
    return data


async def delete_user_account(db, user_id: str) -> Dict[str, int]:
    """Delete the account and every collection row tied to the user."""
    deleted: Dict[str, int] = {}
    for name in COLLECTIONS_BY_USER + ["playlists"]:
        try:
            result = await db[name].delete_many({"user_id": user_id})
            deleted[name] = int(result.deleted_count)
        except Exception:
            deleted[name] = 0
    try:
        result = await db.users.delete_one({"_id": user_id})
        deleted["users"] = int(result.deleted_count)
    except Exception:
        deleted["users"] = 0
    return deleted
