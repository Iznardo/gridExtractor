"""Find games damaged by the Data Dragon "Jade" champion ids and reprocess them.

Background
----------
Data Dragon 16.15.1 added 60 `Jade_*` entries (LoL Classic reskins) that repeat
the base champion's display name with a different numeric key
(`Jade_Ezreal` -> name "Ezreal", key 60081 = 60000 + 81). grid-minion <= 0.4.4
indexed them by display name, so the variant overwrote the base and
`DraftObserver` emitted the 60xxx id. Two kinds of damage landed in the DB:

  jade      `drafts.ban*/pick*` hold 60xxx ids -> no champion name in the front,
            champion filters miss those games, and `picks.pick_order` was left
            NULL (the draft id never matched the pick id).
  mismatch  SCRIMS only: `draft_missing_reason_for` compared draft ids (60xxx)
            with played ids (base) and declared `draft_mismatch`, so the game
            was inserted with `draft_id = NULL` — the whole draft was dropped.

The `jade` damage is recoverable in place with SQL (see
`db/repair/2026-08-02_jade_champion_ids.sql`, much cheaper: no re-download).
The `mismatch` damage is not — the draft was never stored — so those games have
to be deleted and extracted again with grid-minion >= 0.4.5.

Usage
-----
    python -m src.maintenance.reprocess                     # dry-run, both kinds
    python -m src.maintenance.reprocess --only mismatch     # just the lost drafts
    python -m src.maintenance.reprocess --since 2026-07-01  # by extraction date
    python -m src.maintenance.reprocess --only mismatch --apply
    python -m src.maintenance.reprocess --series 2922522 --apply   # whole series

`--series` (repeatable) reprocesses every stored game of those series, e.g.
the shifted games `audit_game_numbers` reports.

Dry-run is the default: nothing is deleted until `--apply`. With `--apply` each
affected game is deleted (picks -> game -> draft) and its series is downloaded
and processed again; the other games of the series are untouched (idempotency
skips them).

Each series is one transaction: the deletes and the reinserts are committed
together, and only if every deleted game came back. If one did not (GRID no
longer has its files, no winner...) or the reprocess fails, the whole series
is rolled back and its games stay as they were. `--allow-loss` commits anyway
(to drop junk games on purpose). `--backup-dir DIR` also writes the rows of
each series' games, drafts and picks to DIR/<series>.json before deleting.

The series' downloads run inside that transaction: a maintenance run is rare
and short, and atomicity matters more here than a short transaction.
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import sys
from collections import defaultdict
from dataclasses import dataclass, field
from pathlib import Path

from dotenv import load_dotenv
from grid_minion import GridError, GridRestClient
from psycopg.rows import dict_row
from grid_minion.champions import normalize_champion

from src.common.champions import build_lookup, ensure_loaded, refresh_champions
from src.db.conn import get_conn
from src.discovery.run import build_client as build_graphql_client
from src.extraction._persistence import RoleCache
from src.extraction.official import process_series
from src.extraction.queries import SERIES_BY_ID
from src.extraction.scrims import process_scrim_series

REPO_ROOT = Path(__file__).resolve().parents[2]

log = logging.getLogger("maintenance")

# Mode reskins live in their own numeric range (base champions are all < 1000).
VARIANT_ID_OFFSET = 60000

_DRAFT_SLOTS = ", ".join(
    [f"d.ban{i}" for i in range(1, 11)] + [f"d.pick{i}" for i in range(1, 11)]
)

# Games whose stored draft carries variant ids. GREATEST ignores NULLs, so
# skipped bans and partial drafts do not hide a contaminated slot.
_SQL_JADE = f"""
SELECT g.id, g.grid_series_id, g.game_number, g.game_type, g.date, g.created_at
FROM games g
JOIN drafts d ON d.id = g.draft_id
WHERE GREATEST({_DRAFT_SLOTS}) >= %(offset)s
  AND (%(since)s::timestamptz IS NULL OR g.created_at >= %(since)s)
ORDER BY g.created_at, g.id
"""

# Scrims that lost their draft to the id mismatch.
_SQL_MISMATCH = """
SELECT g.id, g.grid_series_id, g.game_number, g.game_type, g.date, g.created_at
FROM games g
WHERE g.game_type = 'SCRIM'
  AND g.draft_id IS NULL
  AND g.stats->'meta'->>'draft_missing_reason' = 'draft_mismatch'
  AND (%(since)s::timestamptz IS NULL OR g.created_at >= %(since)s)
ORDER BY g.created_at, g.id
"""


@dataclass
class AffectedGame:
    id: int
    grid_series_id: int
    game_number: int
    game_type: str
    date: object
    created_at: object
    kind: str  # 'jade' | 'mismatch'


@dataclass
class RepairStats:
    games_found: int = 0
    games_deleted: int = 0
    games_reinserted: int = 0
    series_processed: int = 0
    series_rolled_back: int = 0
    errors: int = 0
    kinds: dict = field(default_factory=lambda: defaultdict(int))


class IncompleteReprocess(Exception):
    """Not every deleted game came back: roll the series back."""

    def __init__(self, missing: set[int]) -> None:
        super().__init__(f"game(s) {sorted(missing)} did not come back")
        self.missing = missing


# ---------------------------------------------------------------------------
# Detection
# ---------------------------------------------------------------------------

def find_affected(conn, *, kinds: set[str], since_iso: str | None) -> list[AffectedGame]:
    """Games damaged by the variant ids, oldest extraction first."""
    found: list[AffectedGame] = []
    # dict rows: get_conn hands out the default (tuple) row factory.
    with conn.cursor(row_factory=dict_row) as cur:
        if "jade" in kinds:
            cur.execute(_SQL_JADE, {"offset": VARIANT_ID_OFFSET, "since": since_iso})
            found += [AffectedGame(**r, kind="jade") for r in cur.fetchall()]
        if "mismatch" in kinds:
            cur.execute(_SQL_MISMATCH, {"since": since_iso})
            found += [AffectedGame(**r, kind="mismatch") for r in cur.fetchall()]
    found.sort(key=lambda g: (g.created_at, g.id))
    return found


_SQL_SERIES = """
SELECT g.id, g.grid_series_id, g.game_number, g.game_type, g.date, g.created_at
FROM games g
WHERE g.grid_series_id = ANY(%(series)s)
ORDER BY g.created_at, g.id
"""


def find_series_games(conn, series_ids: list[int]) -> list[AffectedGame]:
    """Every stored game of these series (kind 'series')."""
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(_SQL_SERIES, {"series": series_ids})
        return [AffectedGame(**r, kind="series") for r in cur.fetchall()]


def library_is_fixed() -> bool:
    """True when the installed grid-minion no longer returns variant ids.

    Checked instead of the version string because what matters is the behaviour
    of the resolver that is actually going to reprocess the games.
    """
    try:
        _, key = normalize_champion("Ezreal")
    except Exception as e:  # no network and no ddragon cache
        log.error("Could not query the champion resolver: %s", e)
        return False
    if key == 81:
        return True
    log.error(
        "The installed grid-minion still resolves 'Ezreal' to %r: reprocessing "
        "would write the same bad ids again. Install grid-minion >= 0.4.5.", key,
    )
    return False


# ---------------------------------------------------------------------------
# Deletion + reprocessing
# ---------------------------------------------------------------------------

def delete_game(conn, game_id: int) -> None:
    """Delete a game and everything hanging off it (picks, then the draft).

    No FK is ON DELETE CASCADE, so the order matters: picks, position data
    (game_packages, game_captures) -> games -> drafts (`games.draft_id`
    references `drafts`, so the draft row goes last).
    """
    with conn.cursor() as cur:
        cur.execute("SELECT draft_id FROM games WHERE id = %s", (game_id,))
        row = cur.fetchone()
        if row is None:
            return
        draft_id = row[0]
        cur.execute("DELETE FROM picks WHERE game_id = %s", (game_id,))
        cur.execute("DELETE FROM game_packages WHERE game_id = %s", (game_id,))
        cur.execute("DELETE FROM game_captures WHERE game_id = %s", (game_id,))
        cur.execute("DELETE FROM games WHERE id = %s", (game_id,))
        if draft_id is not None:
            cur.execute("DELETE FROM drafts WHERE id = %s", (draft_id,))


def backup_series(conn, backup_dir: Path, grid_series_id: int, game_ids: list[int]) -> Path:
    """Write the rows of these games (games, drafts, picks) to a JSON file."""
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute("SELECT * FROM games WHERE id = ANY(%s) ORDER BY id", (game_ids,))
        games = cur.fetchall()
        draft_ids = [g["draft_id"] for g in games if g["draft_id"] is not None]
        cur.execute("SELECT * FROM drafts WHERE id = ANY(%s) ORDER BY id", (draft_ids,))
        drafts = cur.fetchall()
        cur.execute("SELECT * FROM picks WHERE game_id = ANY(%s) ORDER BY id", (game_ids,))
        picks = cur.fetchall()
    backup_dir.mkdir(parents=True, exist_ok=True)
    path = backup_dir / f"{grid_series_id}.json"
    path.write_text(json.dumps({"games": games, "drafts": drafts, "picks": picks},
                               default=str, indent=1), encoding="utf-8")
    return path


def fetch_series_node(client_gql, grid_series_id: int) -> dict | None:
    """The series node in the same shape the extractors' paginated queries yield."""
    data = client_gql.query_central(SERIES_BY_ID, variables={"sid": str(grid_series_id)})
    return (data or {}).get("series")


def reprocess_series(
    client_rest,
    client_gql,
    conn,
    series_node: dict,
    role_cache: RoleCache,
    champ_lookup: dict[str, int],
):
    """Run the right extraction flow for this series (official or scrim),
    without committing (the caller owns the series' transaction)."""
    if (series_node.get("type") or "").upper() == "SCRIM":
        return process_scrim_series(
            client_rest, client_gql, conn, series_node, role_cache, champ_lookup,
            atomic=True, retry_discarded=True,
        )
    return process_series(
        client_rest, client_gql, conn, series_node, role_cache, champ_lookup,
        atomic=True, retry_discarded=True,
    )


def repair(
    conn,
    client_rest,
    client_gql,
    affected: list[AffectedGame],
    *,
    role_cache: RoleCache,
    champ_lookup: dict[str, int],
    allow_loss: bool = False,
    backup_dir: Path | None = None,
) -> RepairStats:
    """Delete every affected game and re-extract its series, one atomic
    transaction per series (see the module docstring)."""
    stats = RepairStats(games_found=len(affected))
    for g in affected:
        stats.kinds[g.kind] += 1

    by_series: dict[int, list[AffectedGame]] = defaultdict(list)
    for g in affected:
        by_series[g.grid_series_id].append(g)

    for grid_series_id, games in by_series.items():
        # No transaction may be open here: then `conn.transaction()` below is
        # a real transaction (committed at its end), not a savepoint of an
        # ambient one that would be committed or lost elsewhere.
        conn.commit()
        try:
            series_node = fetch_series_node(client_gql, grid_series_id)
        except GridError as e:
            log.error("Series %s: GraphQL lookup failed (%s), skipping.",
                      grid_series_id, e)
            stats.errors += 1
            continue
        if not series_node:
            log.error("Series %s: not found in GRID, skipping (its %d game(s) "
                      "stay as they are).", grid_series_id, len(games))
            stats.errors += 1
            continue

        if backup_dir is not None:
            try:
                path = backup_series(conn, backup_dir, grid_series_id, [g.id for g in games])
                conn.commit()
                log.info("Series %s: backup in %s.", grid_series_id, path)
            except Exception:
                conn.rollback()
                log.exception("Series %s: backup failed, skipping (nothing "
                              "deleted).", grid_series_id)
                stats.errors += 1
                continue

        expected = {g.game_number for g in games}
        try:
            with conn.transaction():
                for g in games:
                    delete_game(conn, g.id)
                    log.info("Series %s game %d: deleted (games.id=%d, %s).",
                             grid_series_id, g.game_number, g.id, g.kind)
                result = reprocess_series(client_rest, client_gql, conn, series_node,
                                          role_cache, champ_lookup)
                missing = expected - result.inserted_numbers
                if missing and not allow_loss:
                    raise IncompleteReprocess(missing)
        except IncompleteReprocess as e:
            log.error("Series %s: %s (discarded=%d, errors=%d). Rolled back: its "
                      "games stay as they were. Use --allow-loss to commit anyway.",
                      grid_series_id, e, result.games_discarded, result.errors)
            stats.series_rolled_back += 1
            stats.errors += 1
            continue
        except Exception:
            log.exception("Series %s: reprocess failed. Rolled back: its games "
                          "stay as they were.", grid_series_id)
            if not conn.closed:
                conn.rollback()
            stats.series_rolled_back += 1
            stats.errors += 1
            continue

        stats.series_processed += 1
        stats.games_deleted += len(games)
        stats.games_reinserted += len(expected & result.inserted_numbers)
        if missing:
            log.warning("Series %s: committed with --allow-loss; game(s) %s are "
                        "gone.", grid_series_id, sorted(missing))

    return stats


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------

def _report(affected: list[AffectedGame]) -> None:
    if not affected:
        log.info("No affected games found.")
        return
    by_kind: dict[str, int] = defaultdict(int)
    series: set[int] = set()
    for g in affected:
        by_kind[g.kind] += 1
        series.add(g.grid_series_id)
    log.info("Affected games: %d (%s) across %d series.",
             len(affected),
             ", ".join(f"{k}={v}" for k, v in sorted(by_kind.items())),
             len(series))
    log.info("Extraction window: %s -> %s",
             affected[0].created_at, affected[-1].created_at)
    for g in affected:
        log.info("  %-8s %-8s series=%s game=%d  games.id=%d  played=%s  extracted=%s",
                 g.kind, g.game_type, g.grid_series_id, g.game_number, g.id,
                 g.date, g.created_at)


def main() -> int:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
    )
    load_dotenv(dotenv_path=REPO_ROOT / ".env")

    parser = argparse.ArgumentParser(
        description="Find and reprocess games damaged by the Data Dragon "
                    "'Jade' champion ids (grid-minion <= 0.4.4).",
    )
    parser.add_argument(
        "--only",
        choices=["jade", "mismatch", "all"],
        default="all",
        help="jade: drafts holding 60xxx ids. mismatch: scrims that lost the "
             "draft (draft_id NULL, draft_missing_reason=draft_mismatch). "
             "Default: all.",
    )
    parser.add_argument(
        "--since",
        metavar="YYYY-MM-DD",
        default=None,
        help="Only games EXTRACTED (created_at) on/after this date. The damage "
             "tracks when the game was extracted, not when it was played.",
    )
    parser.add_argument(
        "--limit", type=int, default=None,
        help="Process at most N games (useful for a first controlled batch).",
    )
    parser.add_argument(
        "--series", type=int, action="append", default=None, metavar="ID",
        help="Reprocess every stored game of this GRID series (repeatable). "
             "Replaces the jade/mismatch search.",
    )
    parser.add_argument(
        "--apply", action="store_true",
        help="Delete and reprocess. Without it the script only reports.",
    )
    parser.add_argument(
        "--allow-loss", action="store_true",
        help="Commit a series even if some deleted game does not come back "
             "(default: roll the series back).",
    )
    parser.add_argument(
        "--backup-dir", type=Path, default=None, metavar="DIR",
        help="Before deleting, write each series' games/drafts/picks rows to "
             "DIR/<series>.json.",
    )
    args = parser.parse_args()

    kinds = {"jade", "mismatch"} if args.only == "all" else {args.only}
    since_iso = f"{args.since}T00:00:00Z" if args.since else None

    with get_conn() as conn:
        affected = (find_series_games(conn, args.series) if args.series
                    else find_affected(conn, kinds=kinds, since_iso=since_iso))
        if args.limit is not None:
            affected = affected[: args.limit]
        _report(affected)

        if not args.apply:
            log.info("Dry-run: nothing was modified. Re-run with --apply to "
                     "delete and reprocess.")
            return 0
        if not affected:
            return 0

        if not args.series and not library_is_fixed():
            return 1

        api_key = os.environ.get("GRID_API_KEY")
        if not api_key:
            log.error("GRID_API_KEY missing from the environment (.env).")
            return 1

        client_gql  = build_graphql_client()
        client_rest = GridRestClient(api_key=api_key)

        try:
            refresh_champions(conn)
        except Exception as e:
            conn.rollback()
            log.warning("Could not refresh champions from Data Dragon (%s); "
                        "using what is in the DB.", e)
            ensure_loaded(conn)
        champ_lookup = build_lookup(conn)
        role_cache   = RoleCache(client_gql)

        stats = repair(conn, client_rest, client_gql, affected,
                       role_cache=role_cache, champ_lookup=champ_lookup,
                       allow_loss=args.allow_loss, backup_dir=args.backup_dir)

    log.info("Done. found=%d deleted=%d reinserted=%d series=%d rolled_back=%d "
             "errors=%d", stats.games_found, stats.games_deleted,
             stats.games_reinserted, stats.series_processed,
             stats.series_rolled_back, stats.errors)
    return 1 if stats.errors else 0


if __name__ == "__main__":
    sys.exit(main())
