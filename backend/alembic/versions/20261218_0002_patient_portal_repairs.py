"""Patient portal schema repairs: profile demographics, doctor verification,
consultation_mode, query medical_context/types, and medical_records.

Revision ID: 20261218_0002
Revises: 20261218_0001
Create Date: 2026-12-18 22:30:00.000000
"""
from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "20261218_0002"
down_revision = "20261218_0001"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("patient_profiles") as batch_op:
        batch_op.add_column(sa.Column("gender", sa.String(32), nullable=True))
        batch_op.add_column(sa.Column("blood_group", sa.String(8), nullable=True))
        batch_op.add_column(sa.Column("height_cm", sa.Float(), nullable=True))
        batch_op.add_column(sa.Column("weight_kg", sa.Float(), nullable=True))
        batch_op.add_column(sa.Column("avatar_storage_path", sa.String(500), nullable=True))

    with op.batch_alter_table("doctor_profiles") as batch_op:
        batch_op.add_column(
            sa.Column(
                "consultation_modes",
                sa.Text(),
                nullable=False,
                server_default='["video","isl_assisted_video","audio"]',
            )
        )
        batch_op.add_column(
            sa.Column("verification_status", sa.String(24), nullable=False, server_default="pending")
        )
        batch_op.add_column(sa.Column("verified_at", sa.DateTime(timezone=True), nullable=True))
        batch_op.add_column(sa.Column("verified_by", sa.String(120), nullable=True))

    with op.batch_alter_table("appointments") as batch_op:
        batch_op.add_column(
            sa.Column("consultation_mode", sa.String(32), nullable=False, server_default="video")
        )

    with op.batch_alter_table("patient_queries") as batch_op:
        batch_op.add_column(sa.Column("medical_context", sa.Text(), nullable=True))
        batch_op.drop_constraint("ck_patient_queries_type", type_="check")
        batch_op.create_check_constraint(
            "ck_patient_queries_type",
            "query_type IN ('audio','video_isl','text','document','image')",
        )

    op.create_table(
        "medical_records",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column(
            "patient_id",
            sa.String(64),
            sa.ForeignKey("profiles.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("title", sa.String(255), nullable=False),
        sa.Column("category", sa.String(64), nullable=False, server_default="Other Documents"),
        sa.Column("record_date", sa.Date(), nullable=True),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("file_storage_path", sa.String(500), nullable=False),
        sa.Column("original_filename", sa.String(255), nullable=False),
        sa.Column("mime_type", sa.String(120), nullable=False),
        sa.Column("file_size_bytes", sa.Integer(), nullable=False),
        sa.Column("checksum_sha256", sa.String(64), nullable=False),
        sa.Column("ocr_status", sa.String(32), nullable=False, server_default="not_configured"),
        sa.Column("ocr_text", sa.Text(), nullable=True),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "category IN ('Lab Reports','Prescriptions','Diagnosis','Medical History','Imaging Reports','Other Documents')",
            name="ck_medical_records_category",
        ),
    )
    op.create_index("ix_medical_records_patient_id", "medical_records", ["patient_id"])
    op.create_index("ix_medical_records_patient_date", "medical_records", ["patient_id", "record_date"])


def downgrade() -> None:
    op.drop_index("ix_medical_records_patient_date", table_name="medical_records")
    op.drop_index("ix_medical_records_patient_id", table_name="medical_records")
    op.drop_table("medical_records")

    with op.batch_alter_table("patient_queries") as batch_op:
        batch_op.drop_constraint("ck_patient_queries_type", type_="check")
        batch_op.create_check_constraint(
            "ck_patient_queries_type",
            "query_type IN ('audio','video_isl','text')",
        )
        batch_op.drop_column("medical_context")

    with op.batch_alter_table("appointments") as batch_op:
        batch_op.drop_column("consultation_mode")

    with op.batch_alter_table("doctor_profiles") as batch_op:
        batch_op.drop_column("verified_by")
        batch_op.drop_column("verified_at")
        batch_op.drop_column("verification_status")
        batch_op.drop_column("consultation_modes")

    with op.batch_alter_table("patient_profiles") as batch_op:
        batch_op.drop_column("avatar_storage_path")
        batch_op.drop_column("weight_kg")
        batch_op.drop_column("height_cm")
        batch_op.drop_column("blood_group")
        batch_op.drop_column("gender")
