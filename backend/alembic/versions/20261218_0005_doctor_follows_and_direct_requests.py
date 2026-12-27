"""Doctor follow relationships and direct consultation request columns.

Revision ID: 20261218_0005
Revises: 20261218_0004
Create Date: 2026-12-18 23:55:00.000000
"""
from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "20261218_0005"
down_revision = "20261218_0004"
branch_labels = None
depends_on = None

_V5_STATES = (
    "('scheduled','initiated','requested','ringing','waiting','accepted','connecting',"
    "'connected','active','ended','rejected','missed','cancelled','failed')"
)
_V4_STATES = (
    "('scheduled','initiated','ringing','waiting','accepted','connected','active',"
    "'ended','rejected','missed','cancelled','failed')"
)


def upgrade() -> None:
    op.create_table(
        "doctor_follows",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("patient_id", sa.String(64), sa.ForeignKey("profiles.id", ondelete="CASCADE"), nullable=False),
        sa.Column("doctor_id", sa.String(64), sa.ForeignKey("profiles.id", ondelete="CASCADE"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("patient_id", "doctor_id", name="uq_doctor_follows_pair"),
    )
    op.create_index("ix_doctor_follows_patient_id", "doctor_follows", ["patient_id"])
    op.create_index("ix_doctor_follows_doctor_id", "doctor_follows", ["doctor_id"])

    with op.batch_alter_table("consultation_sessions") as batch_op:
        batch_op.add_column(
            sa.Column("consultation_mode", sa.String(32), nullable=False, server_default="isl_assisted_video")
        )
        batch_op.add_column(sa.Column("request_note", sa.Text(), nullable=True))
        batch_op.add_column(sa.Column("requested_at", sa.DateTime(timezone=True), nullable=True))
        batch_op.drop_constraint("ck_consultation_sessions_status", type_="check")
        batch_op.create_check_constraint("ck_consultation_sessions_status", f"status IN {_V5_STATES}")


def downgrade() -> None:
    with op.batch_alter_table("consultation_sessions") as batch_op:
        batch_op.drop_constraint("ck_consultation_sessions_status", type_="check")
        batch_op.create_check_constraint("ck_consultation_sessions_status", f"status IN {_V4_STATES}")
        batch_op.drop_column("requested_at")
        batch_op.drop_column("request_note")
        batch_op.drop_column("consultation_mode")

    op.drop_index("ix_doctor_follows_doctor_id", table_name="doctor_follows")
    op.drop_index("ix_doctor_follows_patient_id", table_name="doctor_follows")
    op.drop_table("doctor_follows")
