from __future__ import annotations

import asyncio
import json
from collections import defaultdict
from typing import Any

from fastapi import WebSocket
from sqlalchemy.orm import Session

from ..models import Notification


class NotificationHub:
    """Thread-safe / async-safe per-user WebSocket fan-out for live notifications."""

    def __init__(self) -> None:
        self._connections: dict[str, set[WebSocket]] = defaultdict(set)
        self._lock = asyncio.Lock()

    async def register(self, user_id: str, websocket: WebSocket) -> None:
        async with self._lock:
            self._connections[user_id].add(websocket)

    async def unregister(self, user_id: str, websocket: WebSocket) -> None:
        async with self._lock:
            sockets = self._connections.get(user_id)
            if sockets:
                sockets.discard(websocket)
                if not sockets:
                    self._connections.pop(user_id, None)

    async def push(self, user_id: str, payload: dict[str, Any]) -> None:
        async with self._lock:
            sockets = list(self._connections.get(user_id, ()))
        if not sockets:
            return
        message = json.dumps(payload, separators=(",", ":"), default=str)
        dead: list[WebSocket] = []
        for ws in sockets:
            try:
                await ws.send_text(message)
            except Exception:
                dead.append(ws)
        if dead:
            async with self._lock:
                group = self._connections.get(user_id)
                if group:
                    for ws in dead:
                        group.discard(ws)


notification_hub = NotificationHub()


def serialize_notification(item: Notification) -> dict[str, Any]:
    return {
        "id": item.id,
        "recipient_id": item.recipient_id,
        "event_type": item.event_type,
        "title": item.title,
        "body": item.body,
        "related_resource_type": item.related_resource_type,
        "related_resource_id": item.related_resource_id,
        "is_read": item.is_read,
        "read_at": item.read_at.isoformat() if item.read_at else None,
        "created_at": item.created_at.isoformat(),
    }


def create_notification(
    db: Session,
    *,
    recipient_id: str,
    event_type: str,
    title: str,
    body: str,
    related_resource_type: str | None = None,
    related_resource_id: str | None = None,
) -> Notification:
    item = Notification(
        recipient_id=recipient_id,
        event_type=event_type,
        title=title,
        body=body,
        related_resource_type=related_resource_type,
        related_resource_id=related_resource_id,
    )
    db.add(item)
    return item


async def dispatch_notification(item: Notification) -> None:
    await notification_hub.push(
        item.recipient_id,
        {"type": "notification", "notification": serialize_notification(item)},
    )
