from __future__ import annotations

import json
from typing import Any

from sqlalchemy.orm import Session

from ..models import AuditLog


def record_audit_event(
    db: Session,
    *,
    action: str,
    resource_type: str,
    resource_id: str | None = None,
    actor_id: str | None = None,
    actor_role: str | None = None,
    patient_id: str | None = None,
    outcome: str = "allowed",
    details: dict[str, Any] | None = None,
    ip_address: str | None = None,
) -> AuditLog:
    """Persist a security/privacy audit entry without logging PHI or secrets."""
    entry = AuditLog(
        actor_id=actor_id,
        actor_role=actor_role,
        action=action,
        resource_type=resource_type,
        resource_id=resource_id,
        patient_id=patient_id,
        outcome=outcome,
        details_json=json.dumps(details or {}, separators=(",", ":")),
        ip_address=ip_address,
    )
    db.add(entry)
    return entry
