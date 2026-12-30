"""
LyriBotix - User notification routes.

GET    /notifications
GET    /notifications/unread-count
GET    /notifications/stream       (SSE, token query param)
POST   /notifications/{id}/read
POST   /notifications/read-all
DELETE /notifications/{id}
GET    /notifications/preferences
PUT    /notifications/preferences
"""

import asyncio
import json
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import StreamingResponse
from jose import JWTError

from app.database import get_db
from app.dependencies import get_current_user
from app.schemas.schemas import NotificationPreferencesRequest
from app.services.auth_service import decode_access_token
from app.services.notifications_service import (
    list_notifications,
    subscribe,
    unsubscribe,
    unread_count,
)

router = APIRouter()


@router.get("")
async def get_notifications(
    limit: int = Query(50, ge=1, le=100),
    offset: int = Query(0, ge=0),
    db=Depends(get_db),
    current_user=Depends(get_current_user),
):
    return await list_notifications(db, str(current_user["_id"]), limit=limit, offset=offset)


@router.get("/unread-count")
async def get_unread_count(db=Depends(get_db), current_user=Depends(get_current_user)):
    return {"unread_count": await unread_count(db, str(current_user["_id"]))}


@router.get("/stream")
async def notification_stream(request: Request, token: str = Query("")):
    """Server-sent events for real-time notification delivery."""
    try:
        payload = decode_access_token(token)
        user_id = payload.get("sub")
    except JWTError:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token.")
    from app import database
    if database.db is None or not user_id:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token.")
    queue = subscribe(str(user_id))

    async def event_generator():
        try:
            yield f"event: ready\ndata: {json.dumps({'ok': True})}\n\n"
            while True:
                if await request.is_disconnected():
                    break
                try:
                    item = await asyncio.wait_for(queue.get(), timeout=20)
                    yield f"event: {item.get('event', 'notification')}\ndata: {json.dumps(item, default=str)}\n\n"
                except asyncio.TimeoutError:
                    yield ": keepalive\n\n"
        finally:
            unsubscribe(str(user_id), queue)

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.post("/{notification_id}/read")
async def mark_read(
    notification_id: str,
    db=Depends(get_db),
    current_user=Depends(get_current_user),
):
    user_id = str(current_user["_id"])
    doc = await db.notifications.find_one({"_id": notification_id, "user_id": user_id})
    if not doc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Notification not found.")
    if not doc.get("read_at"):
        await db.notifications.update_one(
            {"_id": notification_id, "user_id": user_id},
            {"$set": {"read_at": datetime.now(timezone.utc)}},
        )
    return {"status": "read", "unread_count": await unread_count(db, user_id)}


@router.post("/read-all")
async def mark_all_read(db=Depends(get_db), current_user=Depends(get_current_user)):
    user_id = str(current_user["_id"])
    result = await db.notifications.update_many(
        {"user_id": user_id, "read_at": None},
        {"$set": {"read_at": datetime.now(timezone.utc)}},
    )
    return {"status": "read_all", "updated": int(result.modified_count), "unread_count": 0}


@router.delete("/{notification_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_notification(
    notification_id: str,
    db=Depends(get_db),
    current_user=Depends(get_current_user),
):
    user_id = str(current_user["_id"])
    result = await db.notifications.delete_one({"_id": notification_id, "user_id": user_id})
    if result.deleted_count == 0:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Notification not found.")
    return None


@router.get("/preferences")
async def get_preferences(current_user=Depends(get_current_user)):
    return {"promo_opt_out": bool(current_user.get("promo_opt_out", False))}


@router.put("/preferences")
async def update_preferences(
    payload: NotificationPreferencesRequest,
    db=Depends(get_db),
    current_user=Depends(get_current_user),
):
    await db.users.update_one(
        {"_id": current_user["_id"]},
        {"$set": {"promo_opt_out": bool(payload.promo_opt_out)}},
    )
    return {"promo_opt_out": bool(payload.promo_opt_out)}
