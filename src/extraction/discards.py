"""Games of the GRID feed deliberately not inserted (`discarded_games`).

A discard gives the game a known fate, so its series can count as complete
and is not downloaded again on every run. Discards are retried on their own
after RETRY_AFTER_DAYS (GRID data sometimes arrives late), up to MAX_ATTEMPTS
times; `--retry-discarded` retries them all regardless.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

import psycopg

RETRY_AFTER_DAYS = 7
MAX_ATTEMPTS = 4


@dataclass(frozen=True)
class Discard:
    block_number: int
    game_number: int | None
    reason: str
    last_tried: datetime
    attempts: int


def is_due(d: Discard, *, retry_all: bool, now: datetime | None = None) -> bool:
    """Whether a discarded game should be tried again on this run."""
    if retry_all:
        return True
    if d.attempts >= MAX_ATTEMPTS:
        return False
    now = now or datetime.now(timezone.utc)
    return now - d.last_tried >= timedelta(days=RETRY_AFTER_DAYS)


def series_discards(conn: psycopg.Connection, grid_series_id: int) -> dict[int, Discard]:
    """The series' discards, by block number."""
    with conn.cursor() as cur:
        cur.execute(
            """SELECT block_number, game_number, reason, last_tried, attempts
               FROM discarded_games WHERE grid_series_id = %s""",
            (grid_series_id,),
        )
        return {r[0]: Discard(*r) for r in cur.fetchall()}


def record_discard(conn: psycopg.Connection, *, grid_series_id: int, block_number: int,
                   game_number: int | None, game_type: str, reason: str,
                   detail: str | None = None) -> None:
    """Note (or update) why a game of the feed was not inserted."""
    with conn.cursor() as cur:
        cur.execute(
            """
            INSERT INTO discarded_games
                (grid_series_id, block_number, game_number, game_type, reason, detail)
            VALUES (%s, %s, %s, %s, %s, %s)
            ON CONFLICT (grid_series_id, block_number) DO UPDATE
               SET game_number = EXCLUDED.game_number, game_type = EXCLUDED.game_type,
                   reason = EXCLUDED.reason, detail = EXCLUDED.detail,
                   last_tried = now(), attempts = discarded_games.attempts + 1
            """,
            (grid_series_id, block_number, game_number, game_type, reason, detail),
        )


def clear_discard(conn: psycopg.Connection, *, grid_series_id: int, block_number: int,
                  game_number: int) -> None:
    """The game is in `games` now: forget any earlier discard of it."""
    with conn.cursor() as cur:
        cur.execute(
            """DELETE FROM discarded_games
               WHERE grid_series_id = %s AND (block_number = %s OR game_number = %s)""",
            (grid_series_id, block_number, game_number),
        )


def series_complete(inserted: set[int], discards: dict[int, Discard], finished: int,
                    *, retry_all: bool, now: datetime | None = None) -> bool:
    """Every finished game of the series has a known fate.

    `inserted`: game numbers already in `games`. A discard counts when it is
    not due for a retry and is not of a game that is inserted anyway.
    """
    if finished <= 0:
        return False
    if any(is_due(d, retry_all=retry_all, now=now) for d in discards.values()):
        return False
    known = len(inserted) + sum(
        1 for d in discards.values() if d.game_number is None or d.game_number not in inserted)
    return known >= finished
