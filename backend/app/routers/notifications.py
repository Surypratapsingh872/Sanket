from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, WebSocket, WebSocketDisconnect
from sqlalchemy import desc, func, select, update
from sqlalchemy.orm import Session

from ..auth import AuthenticatedUser, get_current_user, verify_ws_user
from ..db import SessionLocal, get_db
from ..models import Notification, utc_now
from ..services.notifications import notification_hub, serialize_notification

router = APIRouter(tags=["notifications"])


@router.get("/api/notifications")
def list_notifications(
    limit: int = 50,
    user: AuthenticatedUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    safe_limit = max(1, min(limit, 200))
    items = db.scalars(
        select(Notification)
        .where(Notification.recipient_id == user.user_id)
        .order_by(desc(Notification.created_at))
        .limit(safe_limit)
    ).all()
    unread_count = db.scalar(
        select(func.count(Notification.id)).where(
            Notification.recipient_id == user.user_id,
            Notification.is_read.is_(False),
        )
    ) or 0
    return {
        "unread_count": int(unread_count),
        "items": [serialize_notification(item) for item in items],
    }


@router.post("/api/notifications/{notification_id}/read")
def mark_notification_read(
    notification_id: str,
    user: AuthenticatedUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    item = db.get(Notification, notification_id)
    if item is None or item.recipient_id != user.user_id:
        raise HTTPException(status_code=404, detail="Notification not found.")
    if not item.is_read:
        item.is_read = True
        item.read_at = utc_now()
        db.commit()
        db.refresh(item)
    return serialize_notification(item)


@router.post("/api/notifications/read-all")
def mark_all_notifications_read(
    user: AuthenticatedUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, int]:
    now = utc_now()
    result = db.execute(
        update(Notification)
        .where(Notification.recipient_id == user.user_id, Notification.is_read.is_(False))
        .values(is_read=True, read_at=now)
    )
    db.commit()
    return {"marked_read": int(result.rowcount or 0)}


@router.websocket("/ws/notifications")
async def notifications_websocket(websocket: WebSocket) -> None:
    with SessionLocal() as db:
        try:
            user = verify_ws_user(websocket, db)
        except HTTPException:
            await websocket.close(code=1008)
            return

    await websocket.accept()
    await notification_hub.register(user.user_id, websocket)
    try:
        while True:
            # Keep connection alive and tolerate ping frames cleanly
            await websocket.receive_text()
    except WebSocketDisconnect:
        pass
    finally:
        await notification_hub.unregister(user.user_id, websocket)
