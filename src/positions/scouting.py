"""Shape stored scouting packages into what the Scouting tabs show.

Pure functions (no DB): each takes the team's games, one row per game with
the game's metadata, the team's side in it and the packages that tab needs,
and returns per-game rows plus a summary.

Coordinates are real map coordinates (no rotation): the map's symmetry is a
180° rotation, which would draw a red-side team's top laner in bot lane. To
compare games played on both sides, summaries describe jungle areas relative to
the team: `own_raptors` / `enemy_raptors` instead of `jungle_red_raptors`.
"""

from __future__ import annotations

from collections import Counter, defaultdict
from statistics import mean
from typing import Any, Iterable

ROLES = ("TOP", "JUNGLE", "MID", "ADC", "SUPPORT")


# ---------- helpers ----------

def relative_area(area: str | None, side: str | None) -> str | None:
    """`jungle_red_raptors` -> `enemy_raptors` for BLUE, `own_raptors` for RED.
    Bases the same (`own_base`). Lanes, river and pits stay as they are."""
    if not area or side not in ("BLUE", "RED"):
        return area
    for kind in ("jungle", "base"):
        for owner in ("blue", "red"):
            prefix = f"{kind}_{owner}"
            if area == prefix or area.startswith(prefix + "_"):
                rel = "own" if owner.upper() == side else "enemy"
                rest = area[len(prefix):].lstrip("_")
                return f"{rel}_{rest}" if rest else f"{rel}_{kind}"
    return area


def compact_path(path: Iterable[dict], step: int = 1) -> list[list]:
    """`[{t, x, y, alive...}]` -> `[[t, x, y], ...]` (alive samples only)."""
    out = []
    for i, s in enumerate(path or []):
        if s.get("alive") is False or i % step:
            continue
        out.append([round(s["t"], 1), s["x"], s["y"]])
    return out


def _team(package: dict, side: str, key: str = "side") -> list[dict]:
    return [item for item in package.get("junglers", package.get("supports", []))
            if item.get(key) == side]


def _counts(values: Iterable[Any], top: int | None = None) -> list[dict]:
    counter = Counter(v for v in values if v is not None)
    return [{"value": v, "count": n} for v, n in counter.most_common(top)]


def _avg(values: Iterable[float | None]) -> float | None:
    vals = [v for v in values if v is not None]
    return round(mean(vals), 1) if vals else None


def game_meta(row: dict, side: str) -> dict:
    """Common per-game fields for every tab."""
    own_is_1 = side == "BLUE"
    opp = ({"id": row["team2_id"], "name": row["team2_name"], "tag": row["team2_tag"]} if own_is_1
           else {"id": row["team1_id"], "name": row["team1_name"], "tag": row["team1_tag"]})
    return {
        "game_id": row["game_id"], "date": str(row["date"]), "patch": row["version"],
        "game_type": row["game_type"], "side": side,
        "win": row["result"] == side if row["result"] in ("BLUE", "RED") else None,
        "opponent": opp,
    }


# ---------- Level 1 ----------

def shape_level_one(rows: list[dict]) -> dict:
    games, marks_by_role = [], defaultdict(lambda: defaultdict(Counter))
    ward_areas, invaded, been_invaded = Counter(), 0, 0
    for row in rows:
        side, pkg = row["side"], row["packages"]["level_one"]
        players = []
        for p in pkg["players"].values():
            if p["side"] != side:
                continue
            marks = {}
            for mark, pos in p["marks"].items():
                if pos is None:
                    continue
                area = relative_area(_area_of(pos), side)
                marks[mark] = {"x": pos["x"], "y": pos["y"], "area": area}
                marks_by_role[mark][p["role"]][area] += 1
            players.append({"role": p["role"], "champion": p["champion"],
                            "marks": marks, "path": compact_path(p["path"])})
        players.sort(key=lambda p: ROLES.index(p["role"]) if p["role"] in ROLES else 9)
        wards = [{"t": w["t"], "x": w["x"], "y": w["y"], "area": relative_area(w.get("area"), side)}
                 for w in pkg["wards"] if w.get("side") == side]
        ward_areas.update(w["area"] for w in wards)
        ours = [i for i in pkg["invades"] if i["side"] == side]
        theirs = [i for i in pkg["invades"] if i["side"] not in (None, side)]
        invaded += bool(ours)
        been_invaded += bool(theirs)
        games.append({
            **game_meta(row, side), "players": players, "wards": wards,
            "invades": [_invade_row(i, side, "us") for i in ours]
                       + [_invade_row(i, side, "them") for i in theirs],
        })
    n = len(games)
    return {
        "games": games,
        "summary": {
            "games": n,
            "invade_rate": round(invaded / n, 3) if n else None,
            "invaded_rate": round(been_invaded / n, 3) if n else None,
            "marks": {mark: {role: _counts(areas.elements()) for role, areas in by_role.items()}
                      for mark, by_role in sorted(marks_by_role.items(), key=lambda kv: int(kv[0]))},
            "ward_areas": _counts(ward_areas.elements(), top=10),
        },
    }


def _area_of(pos: dict) -> str | None:
    """Area of a level_one mark (`zone` in older packages, `area` in newer)."""
    if pos.get("area"):
        return pos["area"]
    from grid_minion import RiftMap
    return RiftMap.default().area_at(pos["x"], pos["y"])


def _invade_row(invade: dict, side: str, by: str) -> dict:
    return {"by": by, "role": invade["role"], "champion": invade["champion"],
            "t_enter": invade["t_enter"], "t_exit": invade["t_exit"],
            "deepest": invade["deepest"]}


# ---------- Jungle pathing ----------

def shape_jungle(rows: list[dict]) -> dict:
    games = []
    for row in rows:
        side = row["side"]
        first = next(iter(_team(row["packages"]["jungle_first_clear"], side)), None)
        full = next(iter(_team(row["packages"].get("jungle_15", {}), side)), None)
        if first is None:
            continue
        visits = (full or {}).get("lane_visits", [])
        games.append({
            **game_meta(row, side),
            "jungler": {
                "champion": first["champion"],
                "start_camp": first["start_camp"], "start_side": first["start_side"],
                "first_clear": first["first_clear"],
                "camps": [{"order": c["order"], "t": c["t"], "monster": c["monster"],
                           "x": c["x"], "y": c["y"],
                           "area": relative_area(c.get("area"), side)} for c in first["camps"]],
                "path": compact_path(first["path"]),
                "window": first["window"],
                "first_recall": first["first_recall"],
            },
            "lane_visits": [_visit_row(v) for v in visits],
            "ganks": [_visit_row(v) for v in visits if v["gank"]],
            "invades": [{"areas": [relative_area(a, side) for a in i["areas"]],
                         "t_enter": i["t_enter"], "t_exit": i["t_exit"],
                         "camps_taken": i["camps_taken"], "result": i["result"]}
                        for i in (full or {}).get("invades", [])],
        })
    first_ganks = [g["ganks"][0] for g in games if g["ganks"]]
    return {
        "games": games,
        "summary": {
            "games": len(games),
            "start_camp": _counts(g["jungler"]["start_camp"] for g in games),
            "start_side": _counts(g["jungler"]["start_side"] for g in games),
            "clears": _counts((" > ".join(g["jungler"]["first_clear"][:4]) for g in games
                               if g["jungler"]["first_clear"]), top=6),
            "first_recall": {
                "avg_t": _avg((g["jungler"]["first_recall"] or {}).get("t_end") for g in games),
                "avg_level": _avg((g["jungler"]["first_recall"] or {}).get("level") for g in games),
            },
            "first_gank": {
                "lane": _counts(v["lane"] for v in first_ganks),
                "avg_t": _avg(v["t_enter"] for v in first_ganks),
                "games_without": len(games) - len(first_ganks),
            },
            "lane_visits": _visit_matrix(v for g in games for v in g["lane_visits"]),
            "ganks_per_game": round(sum(len(g["ganks"]) for g in games) / len(games), 2) if games else None,
            "gank_results": _counts(v["result"] for g in games for v in g["ganks"]),
            "invades_per_game": round(sum(len(g["invades"]) for g in games) / len(games), 2) if games else None,
        },
    }


def _visit_row(v: dict) -> dict:
    return {"lane": v["lane"], "lane_position": v["lane_position"],
            "t_enter": v["t_enter"], "t_exit": v["t_exit"], "crossed": v["crossed"],
            "gank": v["gank"], "result": v["result"],
            "enemies": [e["champion"] for e in v.get("enemies_present", [])]}


def _visit_matrix(visits: Iterable[dict]) -> dict:
    out: dict = defaultdict(lambda: {"visits": 0, "ganks": 0, "by_position": Counter()})
    for v in visits:
        cell = out[v["lane"]]
        cell["visits"] += 1
        cell["ganks"] += v["gank"]
        if v["gank"]:
            cell["by_position"][v["lane_position"]] += 1
    return {lane: {"visits": c["visits"], "ganks": c["ganks"], "by_position": dict(c["by_position"])}
            for lane, c in sorted(out.items())}


# ---------- Support openings ----------

def shape_support(rows: list[dict]) -> dict:
    games = []
    for row in rows:
        side = row["side"]
        sup = next(iter(_team(row["packages"]["support_openings"], side)), None)
        if sup is None:
            continue
        recall = sup.get("first_recall")
        games.append({
            **game_meta(row, side),
            "support": {
                "champion": sup["champion"], "own_lane": sup["own_lane"],
                "level_one": {m: {**pos, "area": relative_area(pos["area"], side)}
                              for m, pos in sup["level_one"].items()},
                "lane_arrival": sup["lane_arrival"],
                "roams": [{"type": r["type"], "t_enter": r["t_enter"], "t_exit": r["t_exit"],
                           "target": relative_area(r["target_area"], side),
                           "with_jungler_s": r["with_jungler_s"], "result": r["result"]}
                          for r in sup["roams"]],
                "wards": [{"t": w["t"], "x": w["x"], "y": w["y"],
                           "area": relative_area(w.get("area"), side)} for w in sup["wards"]],
                "path": compact_path(sup.get("path", [])),
                "first_recall": None if recall is None else {
                    "t_end": recall["t_end"], "items": recall["items_bought"],
                    "destination": relative_area((recall.get("destination") or {}).get("area"), side),
                    "teleport": bool(recall.get("teleport")),
                },
            },
        })
    roams = [r for g in games for r in g["support"]["roams"] if r["type"] == "roam"]
    first_roams = [next((r for r in g["support"]["roams"] if r["type"] == "roam"), None) for g in games]
    n = len(games)
    return {
        "games": games,
        "summary": {
            "games": n,
            "roam_rate": round(sum(r is not None for r in first_roams) / n, 3) if n else None,
            "first_roam_avg_t": _avg(r["t_enter"] for r in first_roams if r),
            "roam_targets": _counts((r["target"] for r in roams), top=8),
            "roams_with_jungler": round(sum(r["with_jungler_s"] >= 3 for r in roams) / len(roams), 3) if roams else None,
            "roam_results": _counts(r["result"] for r in roams),
            "lvl1_area": _counts(g["support"]["level_one"].get("60", {}).get("area") for g in games),
            "first_recall_avg_t": _avg((g["support"]["first_recall"] or {}).get("t_end") for g in games),
            "first_recall_items": _counts((tuple(g["support"]["first_recall"]["items"]) for g in games
                                           if g["support"]["first_recall"] and g["support"]["first_recall"]["items"]),
                                          top=5),
        },
    }


# ---------- Proximity ----------

def shape_proximity(rows: list[dict]) -> dict:
    games = []
    totals = defaultdict(lambda: defaultdict(lambda: [0.0, 0.0]))   # role -> (phase, mate) -> [near, both]
    minutes = defaultdict(lambda: defaultdict(list))                 # role -> mate -> [series...]
    duo_totals = defaultdict(lambda: [0.0, 0.0])
    duo_areas, duo_kinds = Counter(), Counter()
    for row in rows:
        side = row["side"]
        team = next((t for t in row["packages"]["proximity"]["teams"] if t["side"] == side), None)
        if team is None:
            continue
        players = {}
        for p in team["players"]:
            players[p["role"]] = {"champion": p["champion"], "phases": [
                {"phase": ph["phase"], "near": {mate: v["share"] for mate, v in ph["near"].items()}}
                for ph in p["phases"]]}
            for ph in p["phases"]:
                for mate, v in ph["near"].items():
                    acc = totals[p["role"]][(ph["phase"], mate)]
                    acc[0] += v["seconds"]
                    acc[1] += v["both_alive_s"]
            for mate, series in p["minutes"].items():
                minutes[p["role"]][mate].append(series)
        duo = team.get("duo")
        duo_row = None
        if duo:
            for ph in duo["phases"]:
                duo_totals[ph["phase"]][0] += ph["seconds"]
                duo_totals[ph["phase"]][1] += ph["both_alive_s"]
            for area, seconds in duo["areas"].items():
                duo_areas[relative_area(area, side)] += seconds
            duo_kinds.update(t["kind"] for t in duo["together"])
            duo_row = {
                "phases": [{"phase": ph["phase"], "share": ph["share"]} for ph in duo["phases"]],
                "together": [{"t_enter": t["t_enter"], "t_exit": t["t_exit"], "kind": t["kind"],
                              "areas": [relative_area(a, side) for a in t["areas"]],
                              "kills": len(t["kills"]), "wards": len(t["wards"])}
                             for t in duo["together"]],
            }
        games.append({**game_meta(row, side), "players": players, "duo": duo_row})

    def share(near_both):
        near, both = near_both
        return round(near / both, 3) if both else None

    summary_players = {}
    for role, acc in totals.items():
        phases = defaultdict(dict)
        for (phase, mate), nb in acc.items():
            phases[phase][mate] = share(nb)
        summary_players[role] = {
            "phases": [{"phase": ph, "near": near} for ph, near in phases.items()],
            "minutes": {mate: _mean_series(series) for mate, series in minutes[role].items()},
        }
    return {
        "games": games,
        "summary": {
            "games": len(games),
            "players": summary_players,
            "duo": {
                "phases": [{"phase": ph, "share": share(nb)} for ph, nb in duo_totals.items()],
                "areas": [{"value": a, "seconds": round(s, 1)} for a, s in duo_areas.most_common(10)],
                "kinds": _counts(duo_kinds.elements()),
            },
        },
    }


def _mean_series(series_list: list[list]) -> list:
    length = max((len(s) for s in series_list), default=0)
    out = []
    for i in range(length):
        vals = [s[i] for s in series_list if i < len(s) and s[i] is not None]
        out.append(round(mean(vals), 3) if vals else None)
    return out
