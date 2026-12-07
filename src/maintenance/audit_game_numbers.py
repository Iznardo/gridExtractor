"""Check the stored games' numbers against GRID's end-state. Read-only.

Before game numbers were resolved against the end-state (see
`src/extraction/game_numbers.py`), a game's number was its position in the
feed, and a remake or repeated draft shifted every later game. This script
looks for games stored under the wrong number: for each series it downloads
GRID's end-state and compares the stored draft's picks with the picks (or the
champions played) of the end-state game with that `sequenceNumber`.

Usage
-----
    python -m src.maintenance.audit_game_numbers                   # every series
    python -m src.maintenance.audit_game_numbers --since 2026-06-01 --type OFFICIAL
    python -m src.maintenance.audit_game_numbers --limit 50

Each game ends up as one of:
    ok          the stored picks are the end-state game's with that number
    shifted     they are another end-state game's (its number is reported)
    unknown     they match no end-state game, or several
    no_draft    nothing to compare (no stored draft, or fewer than 10 picks)
    no_state    GRID has no end-state for the series

Shifted series are fixed with
`python -m src.maintenance.reprocess --series <id> --apply`, which deletes and
re-extracts the whole series in one transaction.
"""

from __future__ import annotations

import argparse
import logging
import os
import sys
from collections import Counter, defaultdict
from pathlib import Path

from dotenv import load_dotenv
from grid_minion import GridError, GridRestClient

from src.common.champions import build_lookup, ensure_loaded
from src.db.conn import get_conn
from src.extraction.game_numbers import end_state_games

REPO_ROOT = Path(__file__).resolve().parents[2]
log = logging.getLogger("maintenance")

_PICKS = ", ".join(f"d.pick{i}" for i in range(1, 11))

_SQL = f"""
SELECT g.id, g.grid_series_id, g.game_number, g.game_type, g.date,
       ARRAY[{_PICKS}] AS picks
FROM games g
LEFT JOIN drafts d ON d.id = g.draft_id
WHERE g.grid_series_id IS NOT NULL
  AND g.game_type IN ('OFFICIAL', 'SCRIM')
  AND (%(type)s::text IS NULL OR g.game_type = %(type)s)
  AND (%(since)s::date IS NULL OR g.date >= %(since)s)
ORDER BY g.date, g.grid_series_id, g.game_number
"""


def classify(picks: frozenset[int], number: int, end_state) -> tuple[str, int | None]:
    """(status, number the picks belong to) for one stored game."""
    if len(picks) < 10:
        return "no_draft", None
    owners = {g.number for g in end_state if picks in (g.drafted, g.played)}
    if number in owners:
        return "ok", number
    if len(owners) == 1:
        return "shifted", owners.pop()
    return "unknown", None


def main() -> int:
    logging.basicConfig(level=logging.INFO,
                        format="%(asctime)s [%(levelname)s] %(name)s: %(message)s")
    load_dotenv(dotenv_path=REPO_ROOT / ".env")
    parser = argparse.ArgumentParser(description="Check stored game numbers against GRID.")
    parser.add_argument("--since", metavar="YYYY-MM-DD", default=None,
                        help="Only games played on/after this date.")
    parser.add_argument("--type", choices=["OFFICIAL", "SCRIM"], default=None)
    parser.add_argument("--limit", type=int, default=None, help="At most N series.")
    args = parser.parse_args()

    api_key = os.environ.get("GRID_API_KEY")
    if not api_key:
        log.error("GRID_API_KEY missing from the environment (.env).")
        return 1
    client = GridRestClient(api_key=api_key)

    with get_conn() as conn:
        ensure_loaded(conn)
        champ_lookup = build_lookup(conn)
        with conn.cursor() as cur:
            cur.execute(_SQL, {"type": args.type, "since": args.since})
            rows = cur.fetchall()
        conn.rollback()   # read-only: nothing to keep open

    by_series: dict[int, list] = defaultdict(list)
    for row in rows:
        by_series[row[1]].append(row)
    series_ids = list(by_series)[: args.limit] if args.limit else list(by_series)
    log.info("Series to check: %d (%d games).", len(series_ids),
             sum(len(by_series[s]) for s in series_ids))

    totals: Counter = Counter()
    to_fix: list[int] = []
    for sid in series_ids:
        try:
            state = client.get_grid_endstate(str(sid))
        except GridError as e:
            log.warning("Series %s: end-state failed (%s).", sid, e)
            state = None
        end_state = end_state_games(state, champ_lookup)
        shifted = False
        for game_id, _, number, game_type, played_on, picks in by_series[sid]:
            if not end_state:
                status, owner = "no_state", None
            else:
                status, owner = classify(frozenset(p for p in picks if p is not None),
                                         number, end_state)
            totals[status] += 1
            if status == "shifted":
                shifted = True
                log.warning("SHIFTED  %s series=%s game=%d is really game %d  "
                            "(games.id=%d, played %s)",
                            game_type, sid, number, owner, game_id, played_on)
            elif status == "unknown":
                log.warning("UNKNOWN  %s series=%s game=%d matches no single "
                            "end-state game (games.id=%d, played %s)",
                            game_type, sid, number, game_id, played_on)
        if shifted:
            to_fix.append(sid)

    log.info("Result: %s", ", ".join(f"{k}={v}" for k, v in sorted(totals.items())) or "nothing")
    if to_fix:
        log.info("Series with shifted games (%d). Fix with:", len(to_fix))
        log.info("  python -m src.maintenance.reprocess %s --apply",
                 " ".join(f"--series {s}" for s in to_fix))
    return 0


if __name__ == "__main__":
    sys.exit(main())
