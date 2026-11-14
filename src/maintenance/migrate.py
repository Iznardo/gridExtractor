"""Apply pending SQL migrations (db/migrations/*.sql) and record them.

Applied migrations are tracked in the `schema_migrations` table. A fresh DB
built from db/schema.sql already lists every migration it contains, so only
the ones added later run.

Usage
-----
    python -m src.maintenance.migrate                 # apply pending ones
    python -m src.maintenance.migrate --status        # list, change nothing
    python -m src.maintenance.migrate --baseline 004_picks_role.sql

`--baseline` is for DBs that predate this tool, where 001..004 were applied by
hand with psql: it records every migration up to and including the given file
as applied WITHOUT running it (001/002 are not idempotent). Then run the tool
normally to apply the rest. Without a baseline, on a DB that has tables but no
`schema_migrations`, the tool refuses to run instead of guessing.

Each migration file manages its own BEGIN/COMMIT; it is recorded only after
it succeeded. Exit code 1 on any failure.
"""

from __future__ import annotations

import argparse
import logging
import sys
from pathlib import Path

import psycopg
from dotenv import load_dotenv

from src.db.conn import db_kwargs

REPO_ROOT = Path(__file__).resolve().parents[2]
MIGRATIONS_DIR = REPO_ROOT / "db" / "migrations"

log = logging.getLogger("migrate")

_CREATE_TABLE = """
CREATE TABLE IF NOT EXISTS schema_migrations (
    filename    VARCHAR(255) PRIMARY KEY,
    applied_at  TIMESTAMPTZ NOT NULL DEFAULT now()
)
"""


def migration_files(directory: Path = MIGRATIONS_DIR) -> list[Path]:
    """Migration files in apply order (lexicographic: NNN_ prefix)."""
    return sorted(p for p in directory.glob("*.sql") if p.is_file())


def pending(files: list[Path], applied: set[str]) -> list[Path]:
    return [f for f in files if f.name not in applied]


def baseline_names(files: list[Path], upto: str) -> list[str]:
    """Names of every file up to and including `upto`. ValueError if absent."""
    names = [f.name for f in files]
    if upto not in names:
        raise ValueError(f"{upto!r} is not in {MIGRATIONS_DIR}")
    return names[: names.index(upto) + 1]


def _table_exists(conn: psycopg.Connection, name: str) -> bool:
    row = conn.execute("SELECT to_regclass(%s)", (f"public.{name}",)).fetchone()
    return row[0] is not None


def _applied(conn: psycopg.Connection) -> set[str]:
    return {r[0] for r in conn.execute("SELECT filename FROM schema_migrations")}


def main() -> int:
    logging.basicConfig(level=logging.INFO,
                        format="%(asctime)s [%(levelname)s] %(name)s: %(message)s")
    load_dotenv(dotenv_path=REPO_ROOT / ".env")

    parser = argparse.ArgumentParser(description="Apply pending DB migrations.")
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--status", action="store_true",
                       help="Show applied/pending migrations and exit.")
    group.add_argument("--baseline", metavar="FILE",
                       help="Record migrations up to FILE as applied without "
                            "running them (DBs migrated by hand before).")
    args = parser.parse_args()

    files = migration_files()

    # autocommit: each migration file brings its own BEGIN/COMMIT.
    with psycopg.connect(**db_kwargs(), autocommit=True) as conn:
        if not _table_exists(conn, "schema_migrations"):
            if _table_exists(conn, "games") and not args.baseline:
                log.error("This DB has tables but no schema_migrations: it was "
                          "migrated by hand. Run once with --baseline <last "
                          "migration already applied> (e.g. 004_picks_role.sql).")
                return 1
            conn.execute(_CREATE_TABLE)

        if args.baseline:
            try:
                names = baseline_names(files, args.baseline)
            except ValueError as e:
                log.error("%s", e)
                return 1
            for name in names:
                conn.execute("INSERT INTO schema_migrations (filename) VALUES (%s) "
                             "ON CONFLICT DO NOTHING", (name,))
            log.info("Baseline recorded: %s", ", ".join(names))
            return 0

        todo = pending(files, _applied(conn))
        if args.status:
            for f in files:
                log.info("  [%s] %s", "pending" if f in todo else "applied", f.name)
            return 0

        if not todo:
            log.info("Nothing to apply.")
            return 0

        for f in todo:
            log.info("Applying %s ...", f.name)
            try:
                conn.execute(f.read_text(encoding="utf-8"))
            except psycopg.Error as e:
                # The file's own BEGIN left a failed transaction open.
                conn.execute("ROLLBACK")
                log.error("%s failed, stopping (later migrations not run): %s",
                          f.name, e)
                return 1
            conn.execute("INSERT INTO schema_migrations (filename) VALUES (%s) "
                         "ON CONFLICT DO NOTHING", (f.name,))
            log.info("Applied %s.", f.name)
    return 0


if __name__ == "__main__":
    sys.exit(main())
