"""Conclusions for the Scouting tabs: things a team does in most of its games.

Each tab describes every game as a set of short facts ("Starts Red buff",
"Support wards river bot before 1:30"). A fact that holds in most games —
overall or on one side — becomes a pattern: "On red side: starts Red buff
(7/9)". Patterns keep the ids of the games they hold in, so a single game can
be checked against them.
"""

from __future__ import annotations

from collections import defaultdict
from typing import Iterable

MIN_SHARE = 0.6
MIN_GAMES = 3


def area_text(area: str | None) -> str:
    """`lane_bot_own_back` -> "bot lane (own towers)", `own_red_buff` -> "own red buff"
    (same wording as the frontend's areaLabel)."""
    if not area:
        return "?"
    for lane in ("top", "mid", "bot"):
        for seg, label in (("laning", "laning"), ("own_back", "own towers"), ("enemy_back", "enemy towers"),
                           ("blue_back", "blue towers"), ("red_back", "red towers")):
            if area == f"lane_{lane}_{seg}":
                return f"{lane} lane ({label})"
    return area.replace("red_buff", "red buff").replace("blue_buff", "blue buff").replace("_pit", " pit").replace("_", " ")


def patterns(games: Iterable[dict], min_share: float = MIN_SHARE, min_games: int = MIN_GAMES,
             top: int = 10) -> list[dict]:
    """`games`: `[{game_id, side, facts: [str]}]`. Returns the facts that hold in
    at least `min_share` of the games (and at least `min_games` games), overall
    or on one side:

        [{text, side: None | "BLUE" | "RED", count, games, share, game_ids}]

    A fact that holds on both sides is reported once, for all games."""
    games = list(games)
    by_side: dict = defaultdict(list)
    for g in games:
        by_side[g["side"]].append(g)

    def stat(pool, fact):
        ids = [g["game_id"] for g in pool if fact in g["facts"]]
        return ids, (len(ids) / len(pool) if pool else 0.0)

    facts = {f for g in games for f in g["facts"]}
    out = []
    for fact in facts:
        all_ids, all_share = stat(games, fact)
        side_hits = {}
        for side in ("BLUE", "RED"):
            pool = by_side.get(side, [])
            ids, share = stat(pool, fact)
            if len(ids) >= min_games and share >= min_share:
                side_hits[side] = (ids, share, len(pool))
        if len(all_ids) >= min_games and all_share >= min_share:
            out.append({"text": fact, "side": None, "count": len(all_ids), "games": len(games),
                        "share": round(all_share, 3), "game_ids": all_ids})
        elif side_hits:
            for side, (ids, share, n) in side_hits.items():
                out.append({"text": fact, "side": side, "count": len(ids), "games": n,
                            "share": round(share, 3), "game_ids": ids})
    out.sort(key=lambda p: (-p["share"], -p["count"], p["text"]))
    return out[:top]
