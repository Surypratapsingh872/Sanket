"""Consultation WebRTC call lifecycle columns and status states.

Revision ID: 20261218_0004
Revises: 20261218_0003
Create Date: 2026-12-18 23:35:00.000000
"""
from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "20261218_0004"
down_revision = "20261218_0003"
branch_labels = None
depends_on = None


_NEW_STATES = (
    "('scheduled','initiated','ringing','waiting','accepted','connected','active',"
    "'ended','rejected','missed','cancelled','failed')"
)
_OLD_STATES = "('scheduled','waiting','active','ended')"


def upgrade() -> None:
    with op.batch_alter_table("consultation_sessions") as batch_op:
        batch_op.add_column(sa.Column("accepted_at", sa.DateTime(timezone=True), nullable=True))
        batch_op.add_column(sa.Column("termination_reason", sa.Text(), nullable=True))
        batch_op.drop_constraint("ck_consultation_sessions_status", type_="check")
        batch_op.create_check_constraint(
            "ck_consultation_sessions_status",
            f"status IN {_NEW_STATES}",
        )


def downgrade() -> None:
    with op.batch_alter_table("consultation_sessions") as batch_op:
        batch_op.drop_constraint("ck_consultation_sessions_status", type_="check")
        batch_op.create_check_constraint(
            "ck_consultation_sessions_status",
            f"status IN {_OLD_STATES}",
        )
        batch_op.drop_column("termination_reason")
        batch_op.drop_column("accepted_at")
