"""Numbered migration 003: additive Phase 1 schema and lossless ledger upgrade."""
from sqlalchemy import inspect, text
from sqlalchemy.schema import CreateColumn
from .models import metadata


async def phase_eight_uncapped_sentinel(conn):
    """Migration 006: uncap engagement credits, add evidence geo/screenshot columns and policy_monitors."""
    if conn.dialect.name == "postgresql":
        for table_name, non_neg_check in [
            ("engagements", "credits_used >= 0"),
            ("credit_ledger", "credits_consumed >= 0"),
        ]:
            rows = (
                await conn.execute(
                    text(
                        """
                        SELECT c.conname, pg_get_constraintdef(c.oid) AS def
                        FROM pg_constraint c
                        JOIN pg_class t ON c.conrelid = t.oid
                        WHERE t.relname = :table_name AND c.contype = 'c'
                        """
                    ),
                    {"table_name": table_name},
                )
            ).mappings().all()
            existing_defs = [row["def"] for row in rows]
            for row in rows:
                if "25" in (row["def"] or ""):
                    conname = str(row["conname"]).replace('"', '""')
                    await conn.execute(text(f'ALTER TABLE "{table_name}" DROP CONSTRAINT IF EXISTS "{conname}"'))
            if not any(non_neg_check in (d or "") for d in existing_defs):
                await conn.execute(text(f'ALTER TABLE "{table_name}" ADD CHECK ({non_neg_check})'))

    evidence_columns = await conn.run_sync(lambda c: {x["name"] for x in inspect(c).get_columns("evidence_items")})
    if "jurisdiction" not in evidence_columns:
        await conn.execute(text("ALTER TABLE evidence_items ADD COLUMN jurisdiction VARCHAR(8) NOT NULL DEFAULT 'GLOBAL'"))
    if "screenshot_url" not in evidence_columns:
        await conn.execute(text("ALTER TABLE evidence_items ADD COLUMN screenshot_url TEXT"))

    await conn.run_sync(metadata.create_all)
    await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_policy_monitors_engagement ON policy_monitors (engagement_id)"))


async def phase_three_evals(conn):
    """Migration 005: additive portable eval_runs table."""
    await conn.run_sync(metadata.create_all)


async def phase_two(conn):
    for table_name, name, ddl in [
        ("engagements", "event_seq", "INTEGER NOT NULL DEFAULT 0"),
        ("engagements", "audit_head", "VARCHAR(64)"),
        ("agent_steps", "sequence", "INTEGER NOT NULL DEFAULT 0"),
    ]:
        existing = await conn.run_sync(lambda c: {x["name"] for x in inspect(c).get_columns(table_name)})
        if name not in existing:
            await conn.execute(text(f'ALTER TABLE {table_name} ADD COLUMN {name} {ddl}'))
    await conn.execute(text("""WITH numbered AS (
        SELECT id, ROW_NUMBER() OVER (PARTITION BY engagement_id ORDER BY created_at,id) AS n
        FROM agent_steps) UPDATE agent_steps SET sequence=(SELECT n FROM numbered WHERE numbered.id=agent_steps.id)"""))
    await conn.execute(text("UPDATE engagements SET event_seq=COALESCE((SELECT MAX(sequence) FROM agent_steps WHERE engagement_id=engagements.id),0)"))
    await conn.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS ix_step_sequence ON agent_steps (engagement_id,sequence)"))
    if conn.dialect.name == "postgresql":
        await conn.execute(text("ALTER TABLE engagements ALTER COLUMN status TYPE VARCHAR(32)"))


async def phase_one(conn):
    def columns(sync, table):
        return {column["name"] for column in inspect(sync).get_columns(table)}

    ledger_columns = await conn.run_sync(columns, "credit_ledger")
    legacy_ledger = "id" not in ledger_columns
    if legacy_ledger:
        await conn.execute(text("ALTER TABLE credit_ledger RENAME TO legacy_credit_balances"))
    cache_columns = await conn.run_sync(columns, "olostep_cache")
    if "key" in cache_columns:
        await conn.execute(text('ALTER TABLE olostep_cache RENAME COLUMN "key" TO cache_key_sha256'))

    # Existing columns and rows are never dropped or rewritten by create_all.
    await conn.run_sync(metadata.create_all)
    for table in metadata.sorted_tables:
        existing = await conn.run_sync(columns, table.name)
        for column in table.columns:
            if column.name not in existing:
                ddl = str(CreateColumn(column).compile(dialect=conn.dialect))
                await conn.execute(text(f'ALTER TABLE "{table.name}" ADD COLUMN {ddl}'))
    await conn.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS ix_engagement_code ON engagements (code)"))
    await conn.execute(text("UPDATE olostep_cache SET response_json=response, request_url=source_url, created_at=retrieved_at WHERE response_json IS NULL"))
    if legacy_ledger:
        await conn.execute(text("UPDATE engagements SET credits_used=COALESCE((SELECT credits FROM legacy_credit_balances WHERE engagement_id=engagements.id),0)"))
        await conn.execute(text("""INSERT INTO credit_ledger
            (id, engagement_id, endpoint, credits_consumed, cache_hit, mode, outcome, created_at)
            SELECT 'legacy-' || engagement_id, engagement_id, 'legacy', credits, false,
                   'legacy', 'migrated', '1970-01-01T00:00:00+00:00'
            FROM legacy_credit_balances"""))
