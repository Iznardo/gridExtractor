"""Compute, store and load position data for a game.

A game's **capture** (grid-minion `GameCapture`: positions once per second
plus an event log, ~100 KB gzipped) is kept in `game_captures`. The
**scouting packages** computed from it are kept in `game_packages`, so the API
reads them instead of recomputing on every request. When grid-minion changes a
package or the cell map, `src.maintenance.recompute_packages` rebuilds them
from the stored captures, without downloading anything from GRID.
"""

from __future__ import annotations

import gzip
import importlib
import json
import logging
from typing import Any, Callable, Iterable

import psycopg
from grid_minion import GameCapture, RiftMap, build_capture
from grid_minion.packages import (
    jungle_pathing, level_one, proximity, support_openings,
)

log = logging.getLogger("positions")

# Package name -> how it is computed from a capture.
#   jungle_first_clear: each jungler until his first recall (or death), with
#       the full path and timeline (for the map).
#   jungle_15: lane visits, ganks and invades up to minute 15, without the
#       per-second path (for the summary and game list).
PACKAGES: dict[str, Callable[[GameCapture], dict]] = {
    "level_one": lambda c: level_one(c),
    "jungle_first_clear": lambda c: jungle_pathing(c),
    "jungle_15": lambda c: _strip(jungle_pathing(c, until=900),
                                  ("path", "timeline", "route")),
    "support_openings": lambda c: support_openings(c),
    "proximity": lambda c: proximity(c),
}


def _strip(package: dict, keys: Iterable[str]) -> dict:
    for jungler in package.get("junglers", []):
        for key in keys:
            jungler.pop(key, None)
    return package


def package_version(package: dict) -> str:
    """Version stored next to each package: its schema plus the cell map
    version (a new map changes every area in it)."""
    return f"{package.get('schema')}|rift:{RiftMap.default().version}"


def current_versions() -> dict[str, str]:
    """Version each package would have if computed now (schema of each
    grid-minion package + cell map)."""
    # The package names in grid_minion.packages are the functions, so the
    # modules are imported by their full path.
    def schema(module: str) -> str:
        return importlib.import_module(f"grid_minion.packages.{module}").SCHEMA

    rift = RiftMap.default().version
    schemas = {
        "level_one": schema("level_one"),
        "jungle_first_clear": schema("jungle"),
        "jungle_15": schema("jungle"),
        "support_openings": schema("support"),
        "proximity": schema("proximity"),
    }
    return {name: f"{schema}|rift:{rift}" for name, schema in schemas.items()}


def compute_packages(capture: GameCapture) -> dict[str, dict]:
    """Every scouting package for one game. A package that fails is logged
    and left out; the others are still returned."""
    out: dict[str, dict] = {}
    for name, compute in PACKAGES.items():
        try:
            out[name] = compute(capture)
        except Exception:
            log.exception("Package %s failed for %s game %s", name,
                          capture.game.get("series_id"), capture.game.get("game_number"))
    return out


def capture_matches_game(capture: GameCapture, champion_names: Iterable[str]) -> bool:
    """Whether the capture belongs to the game whose picks are `champion_names`.

    Guards against pairing a game with another game's livestats (wrong game
    number). Champion names are compared case- and punctuation-insensitive
    (`Kai'Sa` / `Kaisa`).
    """
    def norm(name: str) -> str:
        return "".join(ch for ch in (name or "").lower() if ch.isalnum())

    expected = {norm(n) for n in champion_names if n}
    found = {norm(m.get("champion")) for m in capture.players.values() if m.get("champion")}
    return bool(expected) and expected <= found


# ---------- storage ----------

def encode_capture(capture: GameCapture) -> bytes:
    text = json.dumps(capture.to_dict(), separators=(",", ":"), ensure_ascii=False)
    return gzip.compress(text.encode("utf-8"), mtime=0)


def decode_capture(data: bytes) -> GameCapture:
    return GameCapture.from_dict(json.loads(gzip.decompress(bytes(data)).decode("utf-8")))


def save_capture(conn: psycopg.Connection, game_id: int, capture: GameCapture) -> None:
    with conn.cursor() as cur:
        cur.execute(
            """
            INSERT INTO game_captures (game_id, schema, data)
            VALUES (%s, %s, %s)
            ON CONFLICT (game_id) DO UPDATE
               SET schema = EXCLUDED.schema, data = EXCLUDED.data, created_at = now()
            """,
            (game_id, capture.to_dict()["schema"], encode_capture(capture)),
        )


def save_packages(conn: psycopg.Connection, game_id: int, packages: dict[str, dict]) -> None:
    with conn.cursor() as cur:
        for name, package in packages.items():
            cur.execute(
                """
                INSERT INTO game_packages (game_id, package, version, data)
                VALUES (%s, %s, %s, %s)
                ON CONFLICT (game_id, package) DO UPDATE
                   SET version = EXCLUDED.version, data = EXCLUDED.data, created_at = now()
                """,
                (game_id, name, package_version(package), json.dumps(package)),
            )


def load_capture(conn: psycopg.Connection, game_id: int) -> GameCapture | None:
    with conn.cursor() as cur:
        cur.execute("SELECT data FROM game_captures WHERE game_id = %s", (game_id,))
        row = cur.fetchone()
    if row is None:
        return None
    data = row["data"] if isinstance(row, dict) else row[0]
    return decode_capture(data)


PreparedPositions = tuple  # (GameCapture, {package: data})


def prepare_positions(riot_livestats: Any, series_id: str | None = None,
                      game_number: int | None = None) -> PreparedPositions | None:
    """Capture + packages from already-downloaded livestats, without touching
    the DB (the extractor computes them before opening its write transaction).
    None when there is nothing to capture. Errors are logged and swallowed:
    position data must never stop a game from being inserted."""
    if not riot_livestats:
        return None
    return _prepare_capture(
        lambda: build_capture(riot_livestats, series_id=series_id, game_number=game_number),
        series_id, game_number,
    )


def prepare_observed_positions(positions, events, series_id: str,
                               game_number: int) -> PreparedPositions | None:
    """Finish the capture from observers already fed the Riot timeline."""
    return _prepare_capture(
        lambda: GameCapture.from_observers(positions, events, series_id, game_number),
        series_id, game_number,
    )


def _prepare_capture(build: Callable[[], GameCapture], series_id: str | None,
                     game_number: int | None) -> PreparedPositions | None:
    try:
        capture = build()
        if capture.positions is None or not len(capture.positions):
            return None
        return capture, compute_packages(capture)
    except Exception:
        log.exception("Position data failed for series %s game %s; the game is "
                      "kept without it.", series_id, game_number)
        return None


def save_positions(conn: psycopg.Connection, game_id: int,
                   prepared: PreparedPositions | None) -> bool:
    """Store what `prepare_positions` computed. The writes run in their own
    savepoint, so a failed INSERT here does not abort the caller's
    transaction (and is logged, not raised)."""
    if prepared is None:
        return False
    capture, packages = prepared
    try:
        with conn.transaction():
            save_capture(conn, game_id, capture)
            save_packages(conn, game_id, packages)
        return True
    except Exception:
        log.exception("Storing position data failed for game %s; the game is "
                      "kept without it.", game_id)
        return False


def store_game_positions(conn: psycopg.Connection, game_id: int,
                         riot_livestats: Any, series_id: str | None = None,
                         game_number: int | None = None) -> bool:
    """`prepare_positions` + `save_positions` in one call (backfill scripts)."""
    return save_positions(conn, game_id,
                          prepare_positions(riot_livestats, series_id, game_number))
