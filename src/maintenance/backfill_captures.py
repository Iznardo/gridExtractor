"""Download position data (grid-minion captures) for games already in the DB.

New games get their capture during extraction. This fills the ones extracted
before that existed. Each game's Riot LiveStats is read in streaming (~2 MB of
memory, ~7 s per game), turned into a capture and stored with its scouting
packages. Safe to stop and rerun: games that already have a capture are
skipped.

Usage
-----
    python -m src.maintenance.backfill_captures                  # every game missing one
    python -m src.maintenance.backfill_captures --since 2026-09-01
    python -m src.maintenance.backfill_captures --team 12 --limit 20
    python -m src.maintenance.backfill_captures --dry-run        # list what it would do

Only OFFICIAL and SCRIM games (soloq has no per-second positions). A capture
is stored only if its champions match the game's picks, so a game is never
paired with another game's livestats.
"""

from __future__ import annotations

import argparse
import logging
import os
import sys
from pathlib import Path

from dotenv import load_dotenv
from grid_minion import GridError, GridRestClient, build_capture, capture_game
from grid_minion.utils import group_riot_livestats_fragments
from psycopg.rows import dict_row

from src.db.conn import get_conn
from src.positions.store import (
    capture_matches_game, compute_packages, save_capture, save_packages,
)

REPO_ROOT = Path(__file__).resolve().parents[2]
log = logging.getLogger("backfill_captures")

_SQL_GAMES = """
SELECT g.id, g.grid_series_id, g.game_number, g.date, g.game_type,
       array_agg(c.alias) AS champions
FROM games g
JOIN picks pk     ON pk.game_id = g.id
JOIN champions c  ON c.id = pk.champ_id
WHERE g.game_type IN ('OFFICIAL', 'SCRIM')
  AND g.grid_series_id IS NOT NULL AND g.game_number IS NOT NULL
  AND (%(redo)s OR NOT EXISTS (SELECT 1 FROM game_captures gc WHERE gc.game_id = g.id))
  AND (%(since)s::date IS NULL OR g.date >= %(since)s)
  AND (%(team)s::int IS NULL OR g.team1_id = %(team)s OR g.team2_id = %(team)s)
GROUP BY g.id
ORDER BY g.date DESC, g.id DESC
LIMIT %(limit)s
"""


def fetch_capture(client: GridRestClient, series_id: str, game_number: int):
    """Capture of one game: the per-game livestats file in streaming, or the
    grouped fragments (LPL) when there is no per-game file."""
    capture = capture_game(client, series_id, game_number)
    if capture is not None:
        return capture
    fragments = client.get_riot_livestats_fragments(series_id)
    if not fragments:
        return None
    grouped = group_riot_livestats_fragments(fragments)
    games = grouped.get("games") or []
    if grouped.get("confidence") == "low" or game_number - 1 >= len(games):
        return None
    return build_capture(games[game_number - 1], series_id=series_id, game_number=game_number)


def main() -> int:
    logging.basicConfig(level=logging.INFO,
                        format="%(asctime)s [%(levelname)s] %(name)s: %(message)s")
    load_dotenv(dotenv_path=REPO_ROOT / ".env")

    parser = argparse.ArgumentParser(description="Backfill position data for stored games.")
    parser.add_argument("--since", metavar="YYYY-MM-DD", help="Only games played on/after this date.")
    parser.add_argument("--team", type=int, help="Only games of this team (local teams.id).")
    parser.add_argument("--limit", type=int, default=100000, help="At most N games.")
    parser.add_argument("--redo", action="store_true",
                        help="Download again even if the game already has a capture.")
    parser.add_argument("--dry-run", action="store_true", help="List the games and stop.")
    args = parser.parse_args()

    api_key = os.environ.get("GRID_API_KEY")
    if not api_key and not args.dry_run:
        log.error("GRID_API_KEY missing from the environment (.env).")
        return 1
    client = GridRestClient(api_key=api_key) if api_key else None

    stored = skipped = mismatched = errors = 0
    with get_conn() as conn:
        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute(_SQL_GAMES, {"since": args.since, "team": args.team,
                                     "limit": args.limit, "redo": args.redo})
            games = cur.fetchall()
        conn.commit()
        log.info("%d game(s) to capture.", len(games))
        if args.dry_run:
            for g in games:
                log.info("  game %s: series %s G%s (%s, %s)", g["id"], g["grid_series_id"],
                         g["game_number"], g["game_type"], g["date"])
            return 0

        for n, g in enumerate(games, start=1):
            label = f"[{n}/{len(games)}] game {g['id']} (series {g['grid_series_id']} G{g['game_number']})"
            try:
                capture = fetch_capture(client, str(g["grid_series_id"]), g["game_number"])
            except GridError as e:
                log.error("%s: GRID error: %s", label, e)
                errors += 1
                continue
            if capture is None or capture.positions is None or not len(capture.positions):
                log.warning("%s: no livestats on GRID, skipped.", label)
                skipped += 1
                continue
            if not capture_matches_game(capture, g["champions"]):
                log.warning("%s: livestats champions don't match the game's picks, "
                            "skipped (possible game-number mismatch).", label)
                mismatched += 1
                continue
            try:
                with conn.transaction():
                    save_capture(conn, g["id"], capture)
                    save_packages(conn, g["id"], compute_packages(capture))
                conn.commit()
                stored += 1
                log.info("%s: stored.", label)
            except Exception:
                conn.rollback()
                log.exception("%s: storing failed.", label)
                errors += 1

    log.info("Done. stored=%d skipped=%d mismatched=%d errors=%d",
             stored, skipped, mismatched, errors)
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
