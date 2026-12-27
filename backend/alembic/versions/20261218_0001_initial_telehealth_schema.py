"""Initial MED-04 ISL Telehealth schema across all 20 domain entities.

Revision ID: 20261218_0001
Revises:
Create Date: 2026-12-18 19:55:00.000000
"""
from __future__ import annotations

from alembic import op

from app import models  # noqa: F401
from app.db import Base

revision = "20261218_0001"
down_revision = None
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    Base.metadata.create_all(bind=bind)


def downgrade() -> None:
    bind = op.get_bind()
    Base.metadata.drop_all(bind=bind)
