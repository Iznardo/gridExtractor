"""Position-based scouting: Level 1, Jungle pathing, Support openings and
Proximity, plus the cell map to draw them.

All team endpoints take the same filters as the Scouting window (team, dates,
patch) plus `game_types` (OFFICIAL, SCRIM; soloq has no positions) and `side`.
They read the packages precomputed per game (`game_packages`) and shape them
with `src.positions.scouting`. Games without position data simply don't
appear (backfill them with `python -m src.maintenance.backfill_captures`).
"""

from __future__ import annotations

import json
import threading
from collections import OrderedDict
from datetime import date
from functools import lru_cache
from typing import Callable, Iterable

import psycopg
from fastapi import APIRouter, Depends, HTTPException, Query

from src.api.deps import db_conn
from src.positions.detail import jungle_actions, jungle_detail, support_openings_by_exit
from src.positions.scouting import (
    game_meta, level_one_game, shape_jungle, shape_level_one, shape_proximity, shape_support,
)
from src.positions.store import decode_capture, load_capture
from src.positions.vision import game_vision, summarize_vision

router = APIRouter(tags=["positions"])

_GAME_TYPES = ("OFFICIAL", "SCRIM")

_SQL = """
SELECT g.id AS game_id, g.date, g.version, g.game_type, g.result,
       g.team1_id, t1.name AS team1_name, t1.tag AS team1_tag,
       g.team2_id, t2.name AS team2_name, t2.tag AS team2_tag,
       jsonb_object_agg(gp.package, CASE WHEN gp.package = ANY(%(with_data)s) THEN gp.data
                                         ELSE 'true'::jsonb END) AS packages,
       gc.created_at AS capture_at
FROM games g
JOIN game_packages gp ON gp.game_id = g.id AND gp.package = ANY(%(packages)s)
LEFT JOIN game_captures gc ON gc.game_id = g.id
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
GROUP BY g.id, t1.id, t2.id, gc.game_id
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
              patch, side, limit, with_data: Iterable[str] | None = None) -> list[dict]:
    """The team's games with the given packages, newest first, each with the
    team's side in that game. Games missing a `required` package are left out.
    `with_data`: the packages whose data the caller reads (default: all); the
    others only come back as present (`true`), which skips reading them."""
    with conn.cursor() as cur:
        cur.execute(_SQL, {
            "team_id": team_id, "packages": list(packages), "game_types": game_types,
            "with_data": list(packages if with_data is None else with_data),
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


# ---- per-game cache of what is computed from a capture ----
# Decoding a capture (~15 ms) and walking it is most of these endpoints' time,
# and the result for a game never changes until the game is re-processed. So
# each game's result is kept in memory, keyed by the capture's `created_at`:
# a re-processed game gets a new key and is computed again.
_GAME_CACHE: OrderedDict = OrderedDict()
_GAME_CACHE_MAX = 3000
_GAME_CACHE_LOCK = threading.Lock()


def per_game(conn, row: dict, kind: str, compute: Callable, *extra):
    """`compute(capture)` for this row's game, from the cache when possible.
    None when the game has no capture."""
    key = (kind, row["game_id"], row["side"], row.get("capture_at"), *extra)
    with _GAME_CACHE_LOCK:
        if key in _GAME_CACHE:
            _GAME_CACHE.move_to_end(key)
            return _GAME_CACHE[key]
    if row.get("capture_at") is None:
        return None
    capture = load_capture(conn, row["game_id"])
    value = None if capture is None else compute(capture)
    with _GAME_CACHE_LOCK:
        _GAME_CACHE[key] = value
        while len(_GAME_CACHE) > _GAME_CACHE_MAX:
            _GAME_CACHE.popitem(last=False)
    return value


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
def jungle_pathing(f: dict = Depends(_filters),
                   champion: str | None = Query(None, description="Only games with this jungler"),
                   conn: psycopg.Connection = Depends(db_conn)):
    rows = team_rows(conn, packages=["jungle_first_clear", "jungle_15"],
                     required=["jungle_first_clear"], **f)
    return shape_jungle(rows, champion=champion)


@router.get("/scouting/jungle-timelines")
def jungle_timelines(f: dict = Depends(_filters),
                     champion: str | None = Query(None, description="Only games with this jungler"),
                     conn: psycopg.Connection = Depends(db_conn)):
    """The team jungler's actions per game until 10:00, in order (camps,
    enemy camps, scuttles, objectives, ganks, recalls, deaths), with both comps.
    Built from the captures."""
    rows = team_rows(conn, packages=["jungle_15"], required=["jungle_15"], **f)
    out = []
    for row in rows:
        full = next((j for j in row["packages"]["jungle_15"].get("junglers", [])
                     if j.get("side") == row["side"]), None)
        if champion and (full or {}).get("champion", "").lower() != champion.lower():
            continue
        # Keyed by the package too: it can be recomputed while the capture stays.
        actions = per_game(conn, row, "jungle_actions", lambda c: jungle_actions(c, row["side"], full),
                           json.dumps(full, sort_keys=True, default=str))
        if actions:
            out.append({**game_meta(row, row["side"]), **actions})
    return {"games": out}


@router.get("/scouting/support-exits")
def support_exits(f: dict = Depends(_filters), conn: psycopg.Connection = Depends(db_conn)):
    """The team support's opening every time he leaves base: the first ward,
    sweep or lane he reaches. Built from the captures."""
    rows = team_rows(conn, packages=["support_openings"], required=["support_openings"],
                     with_data=[], **f)
    out = []
    for row in rows:
        data = per_game(conn, row, "support_exits", lambda c: support_openings_by_exit(c, row["side"]))
        if data:
            out.append({**game_meta(row, row["side"]), **data})
    return {"games": out}


@router.get("/scouting/vision")
def vision(f: dict = Depends(_filters), conn: psycopg.Connection = Depends(db_conn)):
    """Every ward the team places per game (with when it goes down), the
    enemy wards it clears, vision before objectives, and the conclusions.
    Built from the captures."""
    rows = team_rows(conn, packages=["level_one"], required=["level_one"], with_data=[], **f)
    games = []
    for row in rows:
        g = per_game(conn, row, "vision", lambda c: game_vision(c, row["side"]))
        if g is not None:
            games.append({**game_meta(row, row["side"]), **g})
    return summarize_vision(games)


@router.get("/games/{game_id}/level-one-detail")
def game_level_one_detail(
    game_id: int,
    team_id: int | None = Query(None, description="Scouted team, to mark its side"),
    conn: psycopg.Connection = Depends(db_conn),
):
    """One game's level 1 with both teams: players, paths, wards, invades."""
    with conn.cursor() as cur:
        cur.execute("""SELECT g.team1_id, g.team2_id, gp.data FROM games g
                       JOIN game_packages gp ON gp.game_id = g.id AND gp.package = 'level_one'
                       WHERE g.id = %s""", (game_id,))
        row = cur.fetchone()
    if row is None:
        raise HTTPException(404, "This game has no position data.")
    side = ("BLUE" if team_id == row["team1_id"] else
            "RED" if team_id == row["team2_id"] else None)
    return level_one_game(row["data"], side)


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


@router.get("/games/{game_id}/jungle-detail")
def game_jungle_detail(
    game_id: int,
    team_id: int | None = Query(None, description="Scouted team, to mark its side"),
    clear: int = Query(1, ge=1, le=2, description="1 = first clear, 2 = up to the second reset"),
    laners: bool = Query(False, description="Include the laners' paths"),
    conn: psycopg.Connection = Depends(db_conn),
):
    """Both junglers' clears in one game with the comps, every ward and kill in
    that window and, optionally, the laners' movement. Built from the capture."""
    with conn.cursor() as cur:
        cur.execute("SELECT team1_id, team2_id FROM games WHERE id = %s", (game_id,))
        game = cur.fetchone()
    if game is None:
        raise HTTPException(404, "Game not found.")
    capture = load_capture(conn, game_id)
    if capture is None:
        raise HTTPException(404, "This game has no position data.")
    side = ("BLUE" if team_id == game["team1_id"] else
            "RED" if team_id == game["team2_id"] else None)
    with conn.cursor() as cur:
        cur.execute("SELECT data FROM game_packages WHERE game_id = %s AND package = 'jungle_15'", (game_id,))
        pkg = cur.fetchone()
    return jungle_detail(capture, side, clear=clear, laners=laners, jungle_15=pkg["data"] if pkg else None)


@router.get("/games/{game_id}/capture")
def game_capture(game_id: int, conn: psycopg.Connection = Depends(db_conn)):
    """One game's full capture (positions + events), for a replay-style view."""
    with conn.cursor() as cur:
        cur.execute("SELECT data FROM game_captures WHERE game_id = %s", (game_id,))
        row = cur.fetchone()
    if row is None:
        raise HTTPException(404, "This game has no position data.")
    return decode_capture(row["data"]).to_dict()
