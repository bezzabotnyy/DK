"""Реестр уборочной техники с привязкой к организациям-исполнителям

В уже заполненную базу сразу добавляется демо-парк из 10 машин эмулятора ГЛОНАСС
(организации ищутся по названию). В пустую базу машины добавит seed вместе с организациями.

Revision ID: 0002_vehicles
Revises: 0001_initial
Create Date: 2026-12-18
"""

import uuid
from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql as pg

from alembic import op

revision: str = "0002_vehicles"
down_revision: str | None = "0001_initial"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

UUID = pg.UUID(as_uuid=True)

# Копия app.services.vehicles.DEMO_FLEET на момент миграции: миграции не импортируют код приложения.
DEMO_FLEET = (
    ("ЧГ-01", "Снегоуборочная машина", "EMU-01", "ООО «Чистый город»"),
    ("ЧГ-02", "Пескоразбрасыватель", "EMU-02", "ООО «Чистый город»"),
    ("СД-01", "Дорожная щётка", "EMU-03", "ООО «СеверДорСтрой»"),
    ("СД-02", "Трактор с отвалом", "EMU-04", "ООО «СеверДорСтрой»"),
    ("ДС-01", "Комбинированная машина", "EMU-05", "МУП «Дорсервис»"),
    ("ДС-02", "Снегоуборочная машина", "EMU-06", "МУП «Дорсервис»"),
    ("ДС-03", "Пескоразбрасыватель", "EMU-07", "МУП «Дорсервис»"),
    ("ДС-04", "Дорожная щётка", "EMU-08", "МУП «Дорсервис»"),
    ("ЧГ-03", "Трактор с отвалом", "EMU-09", "ООО «Чистый город»"),
    ("СД-03", "Комбинированная машина", "EMU-10", "ООО «СеверДорСтрой»"),
)


def upgrade() -> None:
    op.create_table(
        "vehicles",
        sa.Column("id", UUID, nullable=False),
        sa.Column("code", sa.String(20), nullable=False),
        sa.Column("kind", sa.String(100), nullable=False),
        sa.Column("tracker_id", sa.String(64), nullable=False),
        sa.Column("contractor_id", UUID, nullable=True),
        sa.Column("is_active", sa.Boolean, nullable=False, server_default="true"),
        sa.PrimaryKeyConstraint("id", name="pk_vehicles"),
        sa.UniqueConstraint("code", name="uq_vehicles_code"),
        sa.UniqueConstraint("tracker_id", name="uq_vehicles_tracker_id"),
        sa.ForeignKeyConstraint(
            ["contractor_id"], ["contractors.id"], name="fk_vehicles_contractor_id_contractors"
        ),
    )
    op.create_index("ix_vehicles_contractor_id", "vehicles", ["contractor_id"])

    conn = op.get_bind()
    contractors = dict(conn.execute(sa.text("SELECT name, id FROM contractors")).all())
    if not contractors:
        return
    vehicles = sa.table(
        "vehicles",
        sa.column("id", UUID),
        sa.column("code", sa.String),
        sa.column("kind", sa.String),
        sa.column("tracker_id", sa.String),
        sa.column("contractor_id", UUID),
    )
    op.bulk_insert(
        vehicles,
        [
            {
                "id": uuid.uuid4(),
                "code": code,
                "kind": kind,
                "tracker_id": tracker,
                "contractor_id": contractors.get(contractor),
            }
            for code, kind, tracker, contractor in DEMO_FLEET
        ],
    )


def downgrade() -> None:
    op.drop_index("ix_vehicles_contractor_id", table_name="vehicles")
    op.drop_table("vehicles")
