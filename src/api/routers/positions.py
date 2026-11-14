"""Position-based scouting: Level 1, Jungle pathing, Support openings and
Proximity, plus the cell map to draw them.

All team endpoints take the same filters as the Scouting window (team, dates,
patch) plus `game_types` (OFFICIAL, SCRIM; soloq has no positions) and `side`.
They read the packages precomputed per game (`game_packages`) and shape them
with `src.positions.scouting`. Games without position data simply don't
appear (backfill them with `python -m src.maintenance.backfill_captures`).
"""

from __future__ import annotations

from datetime import date
from functools import lru_cache

import psycopg
from fastapi import APIRouter, Depends, HTTPException, Query

from src.api.deps import db_conn
from src.positions.scouting import (
    shape_jungle, shape_level_one, shape_proximity, shape_support,
)
from src.positions.store import decode_capture

router = APIRouter(tags=["positions"])

_GAME_TYPES = ("OFFICIAL", "SCRIM")

_SQL = """
SELECT g.id AS game_id, g.date, g.version, g.game_type, g.result,
       g.team1_id, t1.name AS team1_name, t1.tag AS team1_tag,
       g.team2_id, t2.name AS team2_name, t2.tag AS team2_tag,
       jsonb_object_agg(gp.package, gp.data) AS packages
FROM games g
JOIN game_packages gp ON gp.game_id = g.id AND gp.package = ANY(%(packages)s)
LEFT JOIN teams t1 ON t1.id = g.team1_id
LEFT JOIN teams t2 ON t2.id = g.team2_id
WHERE (g.team1_id = %(team_id)s OR g.team2_id = %(team_id)s)
  AND g.game_type = ANY(%(game_types)s)
  AND (%(date_from)s::date IS NULL OR g.date >= %(date_from)s)
  AND (%(date_to)s::date   IS NULL OR g.date <= %(date_to)s)
  AND (%(patch)s::text     IS NULL OR g.version = %(patch)s)
  AND (%(side)s::text IS NULL
       OR (%(side)s = 'BLUE' AND g.team1_id = %(team_id)s)
       OR (%(side)s = 'RED'  AND g.team2_id = %(team_id)s))
GROUP BY g.id, t1.id, t2.id
ORDER BY g.date DESC, g.id DESC
LIMIT %(limit)s
"""


def parse_game_types(value: str | None) -> list[str]:
    """CSV of game types, limited to the ones with position data."""
    if not value:
        return list(_GAME_TYPES)
    types = [t.strip().upper() for t in value.split(",") if t.strip()]
    bad = [t for t in types if t not in _GAME_TYPES]
    if bad:
        raise HTTPException(422, f"game_types: only OFFICIAL and SCRIM have positions, got {bad}.")
    return types


def team_rows(conn, *, team_id, packages, required, game_types, date_from, date_to,
              patch, side, limit) -> list[dict]:
    """The team's games with the given packages, newest first, each with the
    team's side in that game. Games missing a `required` package are left out."""
    with conn.cursor() as cur:
        cur.execute(_SQL, {
            "team_id": team_id, "packages": list(packages), "game_types": game_types,
            "date_from": date_from, "date_to": date_to, "patch": patch,
            "side": side, "limit": limit,
        })
        rows = cur.fetchall()
    out = []
    for row in rows:
        if not all(name in row["packages"] for name in required):
            continue
        row = dict(row)
        row["side"] = "BLUE" if row["team1_id"] == team_id else "RED"
        out.append(row)
    return out


def _filters(
    team_id: int = Query(..., description="Team to scout (required)"),
    date_from: date | None = Query(None),
    date_to: date | None = Query(None),
    patch: str | None = Query(None, description="games.version, e.g. 16.8"),
    game_types: str | None = Query(None, description="CSV: OFFICIAL,SCRIM (default both)"),
    side: str | None = Query(None, pattern="^(BLUE|RED)$", description="Only games on this side"),
    limit: int = Query(40, ge=1, le=200, description="Most recent N games"),
):
    return {"team_id": team_id, "date_from": date_from, "date_to": date_to, "patch": patch,
            "game_types": parse_game_types(game_types), "side": side, "limit": limit}


@router.get("/scouting/level-one")
def level_one(f: dict = Depends(_filters), conn: psycopg.Connection = Depends(db_conn)):
    rows = team_rows(conn, packages=["level_one"], required=["level_one"], **f)
    return shape_level_one(rows)


@router.get("/scouting/jungle-pathing")
def jungle_pathing(f: dict = Depends(_filters), conn: psycopg.Connection = Depends(db_conn)):
    rows = team_rows(conn, packages=["jungle_first_clear", "jungle_15"],
                     required=["jungle_first_clear"], **f)
    return shape_jungle(rows)


@router.get("/scouting/support-openings")
def support_openings(f: dict = Depends(_filters), conn: psycopg.Connection = Depends(db_conn)):
    rows = team_rows(conn, packages=["support_openings"], required=["support_openings"], **f)
    return shape_support(rows)


@router.get("/scouting/proximity")
def proximity(f: dict = Depends(_filters), conn: psycopg.Connection = Depends(db_conn)):
    rows = team_rows(conn, packages=["proximity"], required=["proximity"], **f)
    return shape_proximity(rows)


@lru_cache(maxsize=1)
def _map_cells() -> dict:
    from grid_minion import RiftMap
    return RiftMap.default().to_dict()


@router.get("/map/cells")
def map_cells():
    """The cell map (grid of cell ids + each cell's tags), to draw the terrain,
    cells and areas. Same format as grid-minion's `data/rift_cells.json`."""
    return _map_cells()


@router.get("/games/{game_id}/capture")
def game_capture(game_id: int, conn: psycopg.Connection = Depends(db_conn)):
    """One game's full capture (positions + events), for a replay-style view."""
    with conn.cursor() as cur:
        cur.execute("SELECT data FROM game_captures WHERE game_id = %s", (game_id,))
        row = cur.fetchone()
    if row is None:
        raise HTTPException(404, "This game has no position data.")
    return decode_capture(row["data"]).to_dict()
