"""Начальная схема: пользователи, справочники, заявки, журнал (только добавление), уведомления

Revision ID: 0001_initial
Revises:
Create Date: 2026-12-09
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql as pg

from alembic import op

revision: str = "0001_initial"
down_revision: str | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

UUID = pg.UUID(as_uuid=True)
TS = sa.DateTime(timezone=True)


def upgrade() -> None:
    op.create_table(
        "contractors",
        sa.Column("id", UUID, nullable=False),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("email", sa.String(254), nullable=True),
        sa.Column("phone", sa.String(32), nullable=True),
        sa.Column("is_active", sa.Boolean, nullable=False, server_default="true"),
        sa.PrimaryKeyConstraint("id", name="pk_contractors"),
        sa.UniqueConstraint("name", name="uq_contractors_name"),
    )

    op.create_table(
        "categories",
        sa.Column("id", UUID, nullable=False),
        sa.Column("code", sa.String(32), nullable=False),
        sa.Column("name", sa.String(100), nullable=False),
        sa.Column("short_name", sa.String(100), nullable=False),
        sa.Column("default_title", sa.String(200), nullable=False),
        sa.Column("sla_hours", sa.Integer, nullable=False),
        sa.Column("sort", sa.Integer, nullable=False, server_default="0"),
        sa.Column("is_active", sa.Boolean, nullable=False, server_default="true"),
        sa.PrimaryKeyConstraint("id", name="pk_categories"),
        sa.UniqueConstraint("code", name="uq_categories_code"),
    )

    op.create_table(
        "streets",
        sa.Column("id", UUID, nullable=False),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column(
            "aliases",
            pg.ARRAY(sa.String),
            nullable=False,
            server_default=sa.text("'{}'::varchar[]"),
        ),
        sa.Column("lat", sa.Float, nullable=False),
        sa.Column("lon", sa.Float, nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_streets"),
        sa.UniqueConstraint("name", name="uq_streets_name"),
    )

    op.create_table(
        "settings",
        sa.Column("key", sa.String(64), nullable=False),
        sa.Column("value", pg.JSONB, nullable=False),
        sa.PrimaryKeyConstraint("key", name="pk_settings"),
    )

    op.create_table(
        "users",
        sa.Column("id", UUID, nullable=False),
        sa.Column("email", sa.String(254), nullable=False),
        sa.Column("password_hash", sa.Text, nullable=False),
        sa.Column("full_name", sa.String(200), nullable=False),
        sa.Column("phone", sa.String(32), nullable=True),
        sa.Column("role", sa.String(16), nullable=False),
        sa.Column("contractor_id", UUID, nullable=True),
        sa.Column("is_active", sa.Boolean, nullable=False, server_default="true"),
        sa.Column("must_change_password", sa.Boolean, nullable=False, server_default="false"),
        sa.Column("notify_in_bot", sa.Boolean, nullable=False, server_default="true"),
        sa.Column("pd_consent_at", TS, nullable=True),
        sa.Column("pd_policy_version", sa.String(32), nullable=True),
        sa.Column("created_at", TS, nullable=False, server_default=sa.func.now()),
        sa.Column("last_login_at", TS, nullable=True),
        sa.PrimaryKeyConstraint("id", name="pk_users"),
        sa.ForeignKeyConstraint(
            ["contractor_id"], ["contractors.id"], name="fk_users_contractor_id_contractors"
        ),
        sa.CheckConstraint(
            "role IN ('resident', 'executor', 'manager', 'admin')", name="ck_users_role"
        ),
        sa.CheckConstraint(
            "role <> 'executor' OR contractor_id IS NOT NULL",
            name="ck_users_executor_has_contractor",
        ),
    )
    op.create_index("uq_users_email_lower", "users", [sa.text("lower(email)")], unique=True)

    op.create_table(
        "refresh_tokens",
        sa.Column("id", UUID, nullable=False),
        sa.Column("user_id", UUID, nullable=False),
        sa.Column("token_hash", sa.String(64), nullable=False),
        sa.Column("expires_at", TS, nullable=False),
        sa.Column("revoked_at", TS, nullable=True),
        sa.Column("created_at", TS, nullable=False, server_default=sa.func.now()),
        sa.PrimaryKeyConstraint("id", name="pk_refresh_tokens"),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], name="fk_refresh_tokens_user_id_users", ondelete="CASCADE"
        ),
        sa.UniqueConstraint("token_hash", name="uq_refresh_tokens_token_hash"),
    )
    op.create_index("ix_refresh_tokens_user_id", "refresh_tokens", ["user_id"])

    op.create_table(
        "street_assignments",
        sa.Column("id", UUID, nullable=False),
        sa.Column("street_id", UUID, nullable=False),
        sa.Column("category_id", UUID, nullable=True),
        sa.Column("contractor_id", UUID, nullable=False),
        sa.Column("auto_assign", sa.Boolean, nullable=False, server_default="false"),
        sa.PrimaryKeyConstraint("id", name="pk_street_assignments"),
        sa.ForeignKeyConstraint(
            ["street_id"], ["streets.id"], name="fk_street_assignments_street_id_streets"
        ),
        sa.ForeignKeyConstraint(
            ["category_id"], ["categories.id"], name="fk_street_assignments_category_id_categories"
        ),
        sa.ForeignKeyConstraint(
            ["contractor_id"],
            ["contractors.id"],
            name="fk_street_assignments_contractor_id_contractors",
        ),
        sa.UniqueConstraint(
            "street_id", "category_id", name="uq_street_assignments_street_category"
        ),
    )
    op.create_index(
        "uq_street_assignments_street_all",
        "street_assignments",
        ["street_id"],
        unique=True,
        postgresql_where=sa.text("category_id IS NULL"),
    )

    op.create_table(
        "request_counters",
        sa.Column("year", sa.Integer, autoincrement=False, nullable=False),
        sa.Column("last_value", sa.Integer, nullable=False),
        sa.PrimaryKeyConstraint("year", name="pk_request_counters"),
    )

    op.create_table(
        "requests",
        sa.Column("id", UUID, nullable=False),
        sa.Column("number", sa.String(16), nullable=False),
        sa.Column("author_id", UUID, nullable=False),
        sa.Column("category_id", UUID, nullable=False),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("comment", sa.Text, nullable=True),
        sa.Column("lat", sa.Float, nullable=False),
        sa.Column("lon", sa.Float, nullable=False),
        sa.Column("address", sa.String(300), nullable=False),
        sa.Column("address_note", sa.String(300), nullable=True),
        sa.Column("street_id", UUID, nullable=True),
        sa.Column("location_source", sa.String(16), nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("verified_at", TS, nullable=True),
        sa.Column("verified_by", UUID, nullable=True),
        sa.Column("suggested_contractor_id", UUID, nullable=True),
        sa.Column("contractor_id", UUID, nullable=True),
        sa.Column("assigned_at", TS, nullable=True),
        sa.Column("first_assigned_at", TS, nullable=True),
        sa.Column("executor_seen_at", TS, nullable=True),
        sa.Column("started_at", TS, nullable=True),
        sa.Column("done_at", TS, nullable=True),
        sa.Column("rejected_at", TS, nullable=True),
        sa.Column("reject_reason", sa.String(32), nullable=True),
        sa.Column("reject_comment", sa.Text, nullable=True),
        sa.Column("consent_at", TS, nullable=False),
        sa.Column("source", sa.String(16), nullable=False, server_default="bot"),
        sa.Column("created_at", TS, nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", TS, nullable=False, server_default=sa.func.now()),
        sa.PrimaryKeyConstraint("id", name="pk_requests"),
        sa.UniqueConstraint("number", name="uq_requests_number"),
        sa.ForeignKeyConstraint(["author_id"], ["users.id"], name="fk_requests_author_id_users"),
        sa.ForeignKeyConstraint(
            ["category_id"], ["categories.id"], name="fk_requests_category_id_categories"
        ),
        sa.ForeignKeyConstraint(["street_id"], ["streets.id"], name="fk_requests_street_id_streets"),
        sa.ForeignKeyConstraint(
            ["verified_by"], ["users.id"], name="fk_requests_verified_by_users"
        ),
        sa.ForeignKeyConstraint(
            ["suggested_contractor_id"],
            ["contractors.id"],
            name="fk_requests_suggested_contractor_id_contractors",
        ),
        sa.ForeignKeyConstraint(
            ["contractor_id"], ["contractors.id"], name="fk_requests_contractor_id_contractors"
        ),
        sa.CheckConstraint(
            "status IN ('NEW', 'ASSIGNED', 'IN_PROGRESS', 'DONE', 'REJECTED')",
            name="ck_requests_status",
        ),
        sa.CheckConstraint(
            "location_source IN ('gps', 'map', 'search')", name="ck_requests_location_source"
        ),
        sa.CheckConstraint(
            "reject_reason IS NULL OR reject_reason IN "
            "('duplicate', 'fake', 'out_of_city', 'not_road', 'other')",
            name="ck_requests_reject_reason",
        ),
    )
    op.create_index("ix_requests_status", "requests", ["status"])
    op.create_index("ix_requests_created_at", "requests", ["created_at"])
    op.create_index("ix_requests_contractor_id", "requests", ["contractor_id"])
    op.create_index("ix_requests_author_id", "requests", ["author_id"])
    op.create_index("ix_requests_lat_lon", "requests", ["lat", "lon"])

    op.create_table(
        "photos",
        sa.Column("id", UUID, nullable=False),
        sa.Column("request_id", UUID, nullable=False),
        sa.Column("kind", sa.String(8), nullable=False),
        sa.Column("uploaded_by", UUID, nullable=True),
        sa.Column("path", sa.String(300), nullable=False),
        sa.Column("thumb_path", sa.String(300), nullable=False),
        sa.Column("mime", sa.String(32), nullable=False),
        sa.Column("size", sa.Integer, nullable=False),
        sa.Column("width", sa.Integer, nullable=False),
        sa.Column("height", sa.Integer, nullable=False),
        sa.Column("created_at", TS, nullable=False, server_default=sa.func.now()),
        sa.PrimaryKeyConstraint("id", name="pk_photos"),
        sa.ForeignKeyConstraint(
            ["request_id"], ["requests.id"], name="fk_photos_request_id_requests"
        ),
        sa.ForeignKeyConstraint(["uploaded_by"], ["users.id"], name="fk_photos_uploaded_by_users"),
        sa.CheckConstraint("kind IN ('before', 'after')", name="ck_photos_kind"),
    )
    op.create_index("ix_photos_request_id", "photos", ["request_id"])

    op.create_table(
        "request_events",
        sa.Column("id", sa.BigInteger, autoincrement=True, nullable=False),
        sa.Column("request_id", UUID, nullable=False),
        sa.Column("at", TS, nullable=False, server_default=sa.func.now()),
        sa.Column("actor_id", UUID, nullable=True),
        sa.Column("actor_kind", sa.String(8), nullable=False),
        sa.Column("action", sa.String(32), nullable=False),
        sa.Column("from_status", sa.String(16), nullable=True),
        sa.Column("to_status", sa.String(16), nullable=True),
        sa.Column("data", pg.JSONB, nullable=False, server_default="{}"),
        sa.PrimaryKeyConstraint("id", name="pk_request_events"),
        sa.ForeignKeyConstraint(
            ["request_id"], ["requests.id"], name="fk_request_events_request_id_requests"
        ),
        sa.ForeignKeyConstraint(
            ["actor_id"], ["users.id"], name="fk_request_events_actor_id_users"
        ),
        sa.CheckConstraint("actor_kind IN ('user', 'system')", name="ck_request_events_actor_kind"),
    )
    op.create_index("ix_request_events_request_id", "request_events", ["request_id"])

    # Журнал неизменяем: любые UPDATE и DELETE отклоняются триггером (требование «изменения нельзя
    # удалить или отредактировать»). TRUNCATE тоже запрещён.
    op.execute(
        """
        CREATE FUNCTION request_events_immutable() RETURNS trigger AS $$
        BEGIN
            RAISE EXCEPTION 'Журнал событий заявок нельзя изменять или удалять (%)', TG_OP
                USING ERRCODE = 'insufficient_privilege';
        END;
        $$ LANGUAGE plpgsql;
        """
    )
    op.execute(
        """
        CREATE TRIGGER request_events_no_update_delete
        BEFORE UPDATE OR DELETE ON request_events
        FOR EACH ROW EXECUTE FUNCTION request_events_immutable();
        """
    )
    op.execute(
        """
        CREATE TRIGGER request_events_no_truncate
        BEFORE TRUNCATE ON request_events
        FOR EACH STATEMENT EXECUTE FUNCTION request_events_immutable();
        """
    )

    op.create_table(
        "notifications",
        sa.Column("id", UUID, nullable=False),
        sa.Column("user_id", UUID, nullable=False),
        sa.Column("request_id", UUID, nullable=True),
        sa.Column("kind", sa.String(32), nullable=False),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("body", sa.Text, nullable=False),
        sa.Column("link", sa.String(300), nullable=True),
        sa.Column("status", sa.String(16), nullable=True),
        sa.Column("created_at", TS, nullable=False, server_default=sa.func.now()),
        sa.Column("read_at", TS, nullable=True),
        sa.PrimaryKeyConstraint("id", name="pk_notifications"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], name="fk_notifications_user_id_users"),
        sa.ForeignKeyConstraint(
            ["request_id"], ["requests.id"], name="fk_notifications_request_id_requests"
        ),
        sa.CheckConstraint(
            "kind IN ('status_changed', 'request_assigned', 'executor_declined', 'new_request')",
            name="ck_notifications_kind",
        ),
    )
    op.create_index(
        "ix_notifications_user_created", "notifications", ["user_id", "created_at"]
    )


def downgrade() -> None:
    op.drop_table("notifications")
    op.execute("DROP TRIGGER IF EXISTS request_events_no_truncate ON request_events")
    op.execute("DROP TRIGGER IF EXISTS request_events_no_update_delete ON request_events")
    op.execute("DROP FUNCTION IF EXISTS request_events_immutable()")
    op.drop_table("request_events")
    op.drop_table("photos")
    op.drop_table("requests")
    op.drop_table("request_counters")
    op.drop_table("street_assignments")
    op.drop_table("refresh_tokens")
    op.drop_table("users")
    op.drop_table("settings")
    op.drop_table("streets")
    op.drop_table("categories")
    op.drop_table("contractors")
