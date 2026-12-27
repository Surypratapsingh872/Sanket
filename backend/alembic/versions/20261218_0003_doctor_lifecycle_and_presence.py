"""Doctor onboarding lifecycle, verification audit/docs, and live presence columns.

Revision ID: 20261218_0003
Revises: 20261218_0002
Create Date: 2026-12-18 23:05:00.000000
"""
from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "20261218_0003"
down_revision = "20261218_0002"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("doctor_profiles") as batch_op:
        batch_op.add_column(sa.Column("phone", sa.String(40), nullable=True))
        batch_op.add_column(sa.Column("avatar_storage_path", sa.String(500), nullable=True))
        batch_op.add_column(
            sa.Column("account_status", sa.String(24), nullable=False, server_default="active")
        )
        batch_op.add_column(
            sa.Column("availability_status", sa.String(24), nullable=False, server_default="offline")
        )
        batch_op.add_column(sa.Column("last_seen_at", sa.DateTime(timezone=True), nullable=True))
        batch_op.add_column(sa.Column("rejection_reason", sa.Text(), nullable=True))
        batch_op.add_column(sa.Column("verification_notes", sa.Text(), nullable=True))

    op.create_table(
        "doctor_verification_documents",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column(
            "doctor_id",
            sa.String(64),
            sa.ForeignKey("profiles.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("document_type", sa.String(40), nullable=False, server_default="medical_license"),
        sa.Column("title", sa.String(255), nullable=False),
        sa.Column("file_storage_path", sa.String(500), nullable=False),
        sa.Column("original_filename", sa.String(255), nullable=False),
        sa.Column("mime_type", sa.String(120), nullable=False),
        sa.Column("file_size_bytes", sa.Integer(), nullable=False),
        sa.Column("checksum_sha256", sa.String(64), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "document_type IN ('medical_license','degree_certificate','government_id','other')",
            name="ck_doctor_verif_doc_type",
        ),
    )
    op.create_index(
        "ix_doctor_verification_documents_doctor_id",
        "doctor_verification_documents",
        ["doctor_id"],
    )

    op.create_table(
        "doctor_verification_audits",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column(
            "doctor_id",
            sa.String(64),
            sa.ForeignKey("profiles.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("previous_status", sa.String(32), nullable=True),
        sa.Column("new_status", sa.String(32), nullable=False),
        sa.Column("reviewer_id", sa.String(120), nullable=False),
        sa.Column("reason", sa.Text(), nullable=True),
        sa.Column("reviewed_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index(
        "ix_doctor_verification_audits_doctor_id",
        "doctor_verification_audits",
        ["doctor_id"],
    )


def downgrade() -> None:
    op.drop_index("ix_doctor_verification_audits_doctor_id", table_name="doctor_verification_audits")
    op.drop_table("doctor_verification_audits")

    op.drop_index(
        "ix_doctor_verification_documents_doctor_id",
        table_name="doctor_verification_documents",
    )
    op.drop_table("doctor_verification_documents")

    with op.batch_alter_table("doctor_profiles") as batch_op:
        batch_op.drop_column("verification_notes")
        batch_op.drop_column("rejection_reason")
        batch_op.drop_column("last_seen_at")
        batch_op.drop_column("availability_status")
        batch_op.drop_column("account_status")
        batch_op.drop_column("avatar_storage_path")
        batch_op.drop_column("phone")
