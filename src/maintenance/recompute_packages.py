"""Recompute the scouting packages from the stored captures.

Run it after updating grid-minion (a package changed) or the cell map: it
rebuilds every package whose stored version differs from the current one,
from `game_captures`, without downloading anything from GRID.

Usage
-----
    python -m src.maintenance.recompute_packages            # only outdated ones
    python -m src.maintenance.recompute_packages --all      # every game
"""

from __future__ import annotations

import argparse
import logging
import sys
from pathlib import Path

from dotenv import load_dotenv
from psycopg.rows import dict_row

from src.db.conn import get_conn
from src.positions.store import (
    PACKAGES, compute_packages, current_versions, decode_capture, save_packages,
)

REPO_ROOT = Path(__file__).resolve().parents[2]
log = logging.getLogger("recompute_packages")


def outdated_games(conn, force: bool) -> list[int]:
    versions = current_versions()
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute("SELECT game_id FROM game_captures ORDER BY game_id")
        captured = [r["game_id"] for r in cur.fetchall()]
        if force:
            return captured
        cur.execute("SELECT game_id, package, version FROM game_packages")
        stored: dict[int, dict[str, str]] = {}
        for r in cur.fetchall():
            stored.setdefault(r["game_id"], {})[r["package"]] = r["version"]
    return [gid for gid in captured
            if any(stored.get(gid, {}).get(name) != versions[name] for name in PACKAGES)]


def main() -> int:
    logging.basicConfig(level=logging.INFO,
                        format="%(asctime)s [%(levelname)s] %(name)s: %(message)s")
    load_dotenv(dotenv_path=REPO_ROOT / ".env")
    parser = argparse.ArgumentParser(description="Recompute scouting packages from captures.")
    parser.add_argument("--all", action="store_true", help="Recompute every game.")
    args = parser.parse_args()

    done = errors = 0
    with get_conn() as conn:
        games = outdated_games(conn, args.all)
        conn.commit()
        log.info("%d game(s) to recompute.", len(games))
        for gid in games:
            try:
                with conn.cursor(row_factory=dict_row) as cur:
                    cur.execute("SELECT data FROM game_captures WHERE game_id = %s", (gid,))
                    capture = decode_capture(cur.fetchone()["data"])
                with conn.transaction():
                    save_packages(conn, gid, compute_packages(capture))
                conn.commit()
                done += 1
            except Exception:
                conn.rollback()
                log.exception("game %s: recompute failed.", gid)
                errors += 1
    log.info("Done. recomputed=%d errors=%d", done, errors)
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
