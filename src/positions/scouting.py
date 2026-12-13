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

from src.positions.patterns import area_text, patterns

ROLES = ("TOP", "JUNGLE", "MID", "ADC", "SUPPORT")


# ---------- helpers ----------

def relative_area(area: str | None, side: str | None) -> str | None:
    """`jungle_red_raptors` -> `enemy_raptors` for BLUE, `own_raptors` for RED.
    Bases the same (`own_base`), and the lane stretches under each team's towers
    (`lane_top_red_back` -> `lane_top_enemy_back` for BLUE). The laning stretch,
    river and pits stay as they are."""
    if not area or side not in ("BLUE", "RED"):
        return area
    for owner in ("blue", "red"):
        if area.startswith("lane_") and area.endswith(f"_{owner}_back"):
            rel = "own" if owner.upper() == side else "enemy"
            return f"{area[:-len(owner) - 6]}_{rel}_back"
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


LEVEL_ONE_S = 90   # level 1 = before the first camps spawn (1:30)


def area_walk(path: Iterable[dict], side: str | None, t1: float = LEVEL_ONE_S,
              min_s: float = 2) -> dict:
    """Areas a player walks through until `t1`, relative to his team.

    `route`: the areas in order, `[{area, t_enter, t_exit}]`; stays shorter
    than `min_s` (flicker on an area's border) are dropped and the neighbours
    merged. `seconds`: time in each area."""
    seconds: Counter = Counter()
    segments: list[dict] = []
    prev_t = None
    for s in path or []:
        t = s["t"]
        if t > t1:
            break
        if s.get("alive") is False:
            prev_t = None
            continue
        area = relative_area(s.get("area") or _area_at(s["x"], s["y"]), side)
        dt = min(3.0, t - prev_t) if prev_t is not None else 0.0
        prev_t = t
        if area is None:
            continue
        seconds[area] += dt
        if segments and segments[-1]["area"] == area:
            segments[-1]["t_exit"] = t
        else:
            segments.append({"area": area, "t_enter": t, "t_exit": t})
    route: list[dict] = []
    for seg in segments:
        if seg["t_exit"] - seg["t_enter"] < min_s and seg is not segments[0]:
            continue
        if route and route[-1]["area"] == seg["area"]:
            route[-1]["t_exit"] = seg["t_exit"]
        else:
            route.append(dict(seg))
    return {
        "route": [{"area": r["area"], "t_enter": round(r["t_enter"], 1), "t_exit": round(r["t_exit"], 1)}
                  for r in route],
        "seconds": {a: round(v, 1) for a, v in seconds.items() if v >= min_s},
    }


def walk_summary(walks: list[dict]) -> list[dict]:
    """Over several games' `area_walk`s: for each area, in how many games the
    player walked through it and how long on average (when he did)."""
    games, total = Counter(), Counter()
    for w in walks:
        for area, s in w["seconds"].items():
            games[area] += 1
            total[area] += s
    n = len(walks)
    return [{"value": a, "count": c, "share": round(c / n, 3) if n else None,
             "avg_s": round(total[a] / c, 1)}
            for a, c in games.most_common()]


def _area_at(x: float, y: float) -> str | None:
    from grid_minion import RiftMap
    return RiftMap.default().area_at(x, y)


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

LEVEL_ONE_MARKS = (40,)   # moments (s) summarised per role, besides the package's own
# Ward types that are real wards; `unknown` are champion abilities (traps, seeds).
REAL_WARDS = ("control", "sight", "yellowTrinket", "blueTrinket")


def position_at(path: Iterable[dict], t: float, max_gap: float = 3) -> dict | None:
    """Last alive sample at or before `t` (at most `max_gap` s before), or `None`."""
    best = None
    for s in path or []:
        if s["t"] > t:
            break
        if s.get("alive") is not False:
            best = s
    return best if best is not None and t - best["t"] <= max_gap else None


def level_one_players(pkg: dict, side: str) -> list[dict]:
    """One team's five players at level 1: marks (0:40 and the package's),
    path and the areas walked, relative to that team."""
    players = []
    for p in pkg["players"].values():
        if p["side"] != side:
            continue
        marks = {}
        for mark in LEVEL_ONE_MARKS:
            pos = position_at(p["path"], mark)
            if pos is not None:
                marks[str(mark)] = {"x": pos["x"], "y": pos["y"],
                                    "area": relative_area(_area_of(pos), side)}
        for mark, pos in p["marks"].items():
            if pos is not None and mark not in marks:
                marks[mark] = {"x": pos["x"], "y": pos["y"],
                               "area": relative_area(_area_of(pos), side)}
        walk = area_walk(p["path"], side)
        players.append({"role": p["role"], "champion": p["champion"], "marks": marks,
                        "path": compact_path(p["path"]), "route": walk["route"], "walk": walk})
    players.sort(key=lambda p: ROLES.index(p["role"]) if p["role"] in ROLES else 9)
    return players


def level_one_wards(pkg: dict, side: str | None = None) -> list[dict]:
    """Wards of the level 1 window (of one team, or both), areas relative to
    the ward's own team."""
    roles = {int(pid): p.get("role") for pid, p in pkg["players"].items()}
    champs = {int(pid): p.get("champion") for pid, p in pkg["players"].items()}
    return [{"t": w["t"], "x": w["x"], "y": w["y"], "side": w.get("side"),
             "role": roles.get(w.get("pid")), "champion": champs.get(w.get("pid")),
             "type": (w.get("detail") or {}).get("ward_type"),
             "area": relative_area(w.get("area") or _area_at(w["x"], w["y"]), w.get("side"))}
            for w in pkg["wards"]
            if w.get("x") is not None and (side is None or w.get("side") == side)
            and (w.get("detail") or {}).get("ward_type") in REAL_WARDS]


def shape_level_one(rows: list[dict]) -> dict:
    games, marks_by_role = [], defaultdict(lambda: defaultdict(Counter))
    walks_by_role: dict = defaultdict(list)
    ward_areas, ward_roles, invaded, been_invaded = Counter(), Counter(), 0, 0
    for row in rows:
        side, pkg = row["side"], row["packages"]["level_one"]
        players = level_one_players(pkg, side)
        for p in players:
            for mark, pos in p["marks"].items():
                marks_by_role[mark][p["role"]][pos["area"]] += 1
            walks_by_role[p["role"]].append(p.pop("walk"))
        wards = level_one_wards(pkg, side)
        ward_areas.update(w["area"] for w in wards)
        ward_roles.update(w["role"] for w in wards)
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
            "patterns": patterns({"game_id": g["game_id"], "side": g["side"], "facts": level_one_facts(g)} for g in games),
            "games": n,
            "invade_rate": round(invaded / n, 3) if n else None,
            "invaded_rate": round(been_invaded / n, 3) if n else None,
            "marks": {mark: {role: _counts(areas.elements()) for role, areas in by_role.items()}
                      for mark, by_role in sorted(marks_by_role.items(), key=lambda kv: int(kv[0]))},
            "ward_areas": _counts(ward_areas.elements(), top=10),
            "ward_roles": _counts(ward_roles.elements()),
            "areas_walked": {role: walk_summary(w) for role, w in walks_by_role.items()},
        },
    }


def level_one_game(pkg: dict, team_side: str | None) -> dict:
    """One game's level 1, both teams: players, wards and invades."""
    return {
        "team_side": team_side,
        "teams": {side: level_one_players(pkg, side) for side in ("BLUE", "RED")},
        "wards": level_one_wards(pkg),
        "invades": [{**_invade_row(i, i["side"], "us" if i["side"] == team_side else "them"),
                     "side": i["side"]} for i in pkg["invades"]],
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

def clear_end(first: dict) -> dict | None:
    """Where the first clear ends: the jungler's position just before his
    first recall (or the end of the window), with its side of the map
    (`top` above the mid lane, `bot` below; real map, not relative)."""
    recall = first.get("first_recall") or {}
    t = min(recall.get("t_start") or recall.get("t_end") or first["window"]["t1"], first["window"]["t1"])
    pos = position_at(first["path"], t - 1, max_gap=60)
    if pos is None:
        return None
    return {"t": pos["t"], "x": pos["x"], "y": pos["y"], "side": "top" if pos["y"] > pos["x"] else "bot"}


def clear_bounds(first: dict, full: dict | None) -> tuple[float, float | None]:
    """When the first and second clears end. The first ends at the first
    recall or death (the end of the first-clear window); the second at the
    next time he walks back into base after that reset (recall or death),
    `None` when it doesn't happen before 15:00."""
    end1 = first["window"]["t1"]
    left = None
    for a in (full or {}).get("area_route", []):
        if a.get("kind") != "base" or a["t_exit"] < end1 - 15:
            continue
        if left is None:
            left = a["t_exit"]          # the reset itself: he leaves base here
        elif a["t_enter"] > left:
            return end1, a["t_enter"]
    return end1, None


# Stages of the jungler's lane visits: his first clear, his second clear, and
# from 5:00 (or the end of the second clear, if later) to 15:00.
VISIT_STAGES = ("first_clear", "second_clear", "mid_game")
MID_GAME_FROM_S = 300


def visit_stage(t: float, end1: float, end2: float | None) -> str | None:
    """The stage of a lane visit entered at `t`; `None` for a visit after the
    second clear but before 5:00, which no stage covers."""
    if t < end1:
        return "first_clear"
    if end2 is None or t < end2:
        return "second_clear"
    return "mid_game" if t >= MID_GAME_FROM_S else None


def shape_jungle(rows: list[dict], champion: str | None = None) -> dict:
    games, champions = [], Counter()
    for row in rows:
        side = row["side"]
        first = next(iter(_team(row["packages"]["jungle_first_clear"], side)), None)
        full = next(iter(_team(row["packages"].get("jungle_15", {}), side)), None)
        if first is None:
            continue
        champions[first["champion"]] += 1
        if champion and (first["champion"] or "").lower() != champion.lower():
            continue
        visits = (full or {}).get("lane_visits", [])
        end1, end2 = clear_bounds(first, full)
        walk = area_walk(first["path"], side)
        games.append({
            **game_meta(row, side),
            "level_one": walk,
            "jungler": {
                "champion": first["champion"],
                "enemy_champion": next((j["champion"] for j in row["packages"]["jungle_first_clear"].get("junglers", [])
                                        if j.get("side") not in (None, side)), None),
                "clear_end": clear_end(first),
                "start_camp": first["start_camp"], "start_side": first["start_side"],
                "first_clear": first["first_clear"],
                "camps": [{"order": c["order"], "t": c["t"], "monster": c["monster"],
                           "x": c["x"], "y": c["y"],
                           "area": relative_area(c.get("area"), side)} for c in first["camps"]],
                "path": compact_path(first["path"]),
                "window": first["window"],
                "first_recall": first["first_recall"],
                "second_clear_end": end2,
            },
            "lane_visits": [{**_visit_row(v), "stage": visit_stage(v["t_enter"], end1, end2)} for v in visits],
            "ganks": [_visit_row(v) for v in visits if v["gank"]],
            "invades": [{"areas": [relative_area(a, side) for a in i["areas"]],
                         "t_enter": i["t_enter"], "t_exit": i["t_exit"],
                         "camps_taken": i["camps_taken"], "result": i["result"]}
                        for i in (full or {}).get("invades", [])],
        })
    first_ganks = [g["ganks"][0] for g in games if g["ganks"]]
    return {
        "games": games,
        "champions": [{"value": c, "count": n} for c, n in champions.most_common()],
        "summary": {
            "patterns": patterns({"game_id": g["game_id"], "side": g["side"], "facts": jungle_facts(g)} for g in games),
            "games": len(games),
            "clear_end_side": _counts((g["jungler"]["clear_end"] or {}).get("side") for g in games),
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
            "lane_visits": {stage: _visit_matrix(v for g in games for v in g["lane_visits"] if v["stage"] == stage)
                            for stage in VISIT_STAGES},
            "clear_ends": {
                "first": _avg(g["jungler"]["window"]["t1"] for g in games),
                "second": _avg(g["jungler"]["second_clear_end"] for g in games),
            },
            "ganks_per_game": round(sum(len(g["ganks"]) for g in games) / len(games), 2) if games else None,
            "gank_results": _counts(v["result"] for g in games for v in g["ganks"]),
            "invades_per_game": round(sum(len(g["invades"]) for g in games) / len(games), 2) if games else None,
            "level_one_areas": walk_summary([g["level_one"] for g in games]),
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
        laning_t = _first_in(sup.get("path", []), f"lane_{sup['own_lane']}_laning") if sup.get("own_lane") else None
        opening = area_walk(sup.get("path", []), side, t1=laning_t if laning_t is not None else LEVEL_ONE_S)
        straight = {"own_base", f"lane_{sup.get('own_lane')}_own_back", f"lane_{sup.get('own_lane')}_laning"}
        games.append({
            **game_meta(row, side),
            "support": {
                "champion": sup["champion"], "own_lane": sup["own_lane"],
                "level_one": {m: {**pos, "area": relative_area(pos["area"], side)}
                              for m, pos in sup["level_one"].items()},
                "lane_arrival": sup["lane_arrival"],
                "laning_t": laning_t,
                # How he got to lane: `normal` = straight from base down his lane.
                "opening": {"route": opening["route"],
                            "normal": laning_t is not None
                                      and all(r["area"] in straight for r in opening["route"]),
                            # When he leaves the straight walk (base, own lane), if he does.
                            "leaves_t": next((r["t_enter"] for r in opening["route"]
                                              if r["area"] not in straight), None)},
                "back_in_base_t": _back_in_base(sup.get("path", []), side, _left_base(sup.get("path", []), side)),
                "roams": [roam_row(r, side) for r in sup["roams"]],
                "wards": [{"t": w["t"], "x": w["x"], "y": w["y"],
                           "type": (w.get("detail") or {}).get("ward_type"),
                           "area": relative_area(w.get("area"), side)} for w in sup["wards"]
                          if (w.get("detail") or {}).get("ward_type") in REAL_WARDS],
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
            "patterns": patterns({"game_id": g["game_id"], "side": g["side"], "facts": support_facts(g)} for g in games),
            "games": n,
            "roam_rate": round(sum(r is not None for r in first_roams) / n, 3) if n else None,
            "first_roam_avg_t": _avg(r["t_enter"] for r in first_roams if r),
            "roam_targets": _counts((r["target"] for r in roams), top=8),
            "roams_with_jungler": round(sum(r["with_jungler_s"] >= 3 for r in roams) / len(roams), 3) if roams else None,
            "roam_results": _counts(r["result"] for r in roams),
            "lvl1_area": _counts(g["support"]["level_one"].get("60", {}).get("area") for g in games),
            "normal_opening_rate": round(sum(g["support"]["opening"]["normal"] for g in games) / n, 3) if n else None,
            "first_recall_avg_t": _avg((g["support"]["first_recall"] or {}).get("t_end") for g in games),
            "first_recall_items": _counts((tuple(g["support"]["first_recall"]["items"]) for g in games
                                           if g["support"]["first_recall"] and g["support"]["first_recall"]["items"]),
                                          top=5),
        },
    }


ROAM_PHASES = (("0-7", 0, 420), ("7-15", 420, 900), ("15+", 900, None))   # same as Proximity


def roam_phase(t: float) -> str:
    for name, t0, t1 in ROAM_PHASES:
        if t >= t0 and (t1 is None or t < t1):
            return name
    return ROAM_PHASES[-1][0]


def roam_row(r: dict, side: str) -> dict:
    """A support roam as the tab shows it. `next_objective`, `from_base` and
    `path` exist from support_openings v2; older packages leave them empty."""
    obj = r.get("next_objective")
    return {
        "type": r["type"], "t_enter": r["t_enter"], "t_exit": r["t_exit"],
        "phase": roam_phase(r["t_enter"]),
        "target": relative_area(r["target_area"], side),
        "target_kind": r.get("target_kind"),
        "with_jungler_s": r["with_jungler_s"], "result": r["result"],
        "from_base": bool(r.get("from_base")),
        "wards": len(r.get("wards", [])),
        "next_objective": None if not obj else {
            "t": obj["t"], "monster": obj["monster"],
            "by": "us" if obj.get("side") == side else "them" if obj.get("side") else None,
        },
        "path": r.get("path", []),
    }


def _first_in(path: list[dict], area: str) -> float | None:
    """First moment the player is in `area` (real area name)."""
    for s in path or []:
        if s.get("alive") is not False and (s.get("area") or _area_at(s["x"], s["y"])) == area:
            return s["t"]
    return None


def _left_base(path: list[dict], side: str) -> float | None:
    """First moment the player is out of his own base."""
    for s in path or []:
        if s.get("alive") is not False and relative_area(
                s.get("area") or _area_at(s["x"], s["y"]), side) != "own_base":
            return s["t"]
    return None


def _back_in_base(path: list[dict], side: str, after: float | None) -> float | None:
    """First moment after `after` (leaving base) that the player is in his own
    base again (recall, death or walking back), or `None`."""
    if after is None:
        return None
    for s in path or []:
        if s["t"] <= after:
            continue
        if s.get("alive") is False:
            return s["t"]
        if relative_area(s.get("area") or _area_at(s["x"], s["y"]), side) == "own_base":
            return s["t"]
    return None


# ---------- Proximity ----------

def shape_proximity(rows: list[dict]) -> dict:
    games = []
    totals = defaultdict(lambda: defaultdict(lambda: [0.0, 0.0]))   # role -> (phase, mate) -> [near, both]
    minutes = defaultdict(lambda: defaultdict(list))                 # role -> mate -> [series...]
    duo_totals = defaultdict(lambda: [0.0, 0.0])
    all_plays: list[dict] = []
    duo_games = 0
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
            duo_games += 1
            for ph in duo["phases"]:
                duo_totals[ph["phase"]][0] += ph["seconds"]
                duo_totals[ph["phase"]][1] += ph["both_alive_s"]
            plays = [play_row(t, side) for t in duo["together"]]
            plays = [p for p in plays if p["kind"] != "other" or p["result"] != "none"]
            all_plays.extend(plays)
            duo_row = {
                "phases": [{"phase": ph["phase"], "share": ph["share"]} for ph in duo["phases"]],
                "plays": plays,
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
                "games": duo_games,
                "phases": [{"phase": ph, "share": share(nb)} for ph, nb in duo_totals.items()],
                "plays": plays_summary(all_plays, duo_games),
            },
        },
    }


# ---------- jungler + support plays ----------

PLAY_PHASES = (("0-7", 0, 420), ("7-15", 420, 900), ("15+", 900, None))
PLAY_KINDS = ("lvl1", "gank", "invade", "objective", "vision", "other")


def play_phase(t: float) -> str:
    for name, t0, t1 in PLAY_PHASES:
        if t >= t0 and (t1 is None or t < t1):
            return name
    return PLAY_PHASES[-1][0]


def play_row(t: dict, side: str) -> dict:
    """One time the jungler and support play together (proximity package
    `together`), with what came out of it. `result` is in v2 packages; older
    ones only know their shared kills."""
    kills, deaths = t.get("kills", []), t.get("deaths", [])
    result = t.get("result") or ("kill" if kills else "vision" if t.get("wards") else "none")
    return {
        "t_enter": t["t_enter"], "t_exit": t["t_exit"], "phase": play_phase(t["t_enter"]),
        "kind": t["kind"], "result": result,
        "areas": [relative_area(a, side) for a in t["areas"]],
        "kills": len(kills), "deaths": len(deaths),
        "objectives": [o.get("detail", {}).get("monster") or o.get("monster")
                       for o in t.get("objectives", [])],
        "wards": len(t.get("wards", [])),
    }


def plays_summary(plays: list[dict], games: int) -> list[dict]:
    """Per phase and kind of play: how often per game, how they end and when
    they start on average. `kill_rate` counts kills and trades; `death_rate`
    deaths and trades."""
    out = []
    for phase, _, _ in PLAY_PHASES:
        in_phase = [p for p in plays if p["phase"] == phase]
        kinds = []
        for kind in PLAY_KINDS:
            ps = [p for p in in_phase if p["kind"] == kind]
            if not ps:
                continue
            kinds.append(_play_stats(ps, games) | {"kind": kind})
        out.append(_play_stats(in_phase, games) | {"phase": phase, "kinds": kinds})
    return out


def _play_stats(ps: list[dict], games: int) -> dict:
    n = len(ps)
    return {
        "count": n,
        "per_game": round(n / games, 2) if games else None,
        "kill_rate": round(sum(p["result"] in ("kill", "trade") for p in ps) / n, 3) if n else None,
        "death_rate": round(sum(p["result"] in ("death", "trade") for p in ps) / n, 3) if n else None,
        "objective_rate": round(sum(bool(p["objectives"]) for p in ps) / n, 3) if n else None,
        "avg_t": _avg(p["t_enter"] for p in ps),
        "results": _counts(p["result"] for p in ps),
    }


def _mean_series(series_list: list[list]) -> list:
    length = max((len(s) for s in series_list), default=0)
    out = []
    for i in range(length):
        vals = [s[i] for s in series_list if i < len(s) and s[i] is not None]
        out.append(round(mean(vals), 3) if vals else None)
    return out


# ---------- facts for the conclusions (see src.positions.patterns) ----------

ROLE_TEXT = {"TOP": "Top", "JUNGLE": "Jungler", "MID": "Mid", "ADC": "ADC", "SUPPORT": "Support"}
CAMP_TEXT = {"redcamp": "Red buff", "bluecamp": "Blue buff", "krug": "Krugs", "raptor": "Raptors",
             "wolf": "Wolves", "gromp": "Gromp", "scuttlecrab": "Scuttle"}


def level_one_facts(g: dict) -> list[str]:
    facts = []
    for p in g["players"]:
        mark = p["marks"].get("40")
        if mark and mark.get("area") and mark["area"] != "own_base":
            facts.append(f"{ROLE_TEXT.get(p['role'], p['role'])} is at {area_text(mark['area'])} at 0:40")
    for w in g["wards"]:
        if w["t"] >= 2 and w.get("role") and w.get("area"):
            facts.append(f"{ROLE_TEXT.get(w['role'], w['role'])} wards {area_text(w['area'])} before 1:30")
    if any(i["by"] == "us" for i in g["invades"]):
        facts.append("Invades at level 1")
    return sorted(set(facts))


def jungle_facts(g: dict) -> list[str]:
    j = g["jungler"]
    facts = []
    if j["start_camp"]:
        facts.append(f"Starts {CAMP_TEXT.get(j['start_camp'], j['start_camp'])}")
    if len(j["first_clear"]) >= 3:
        facts.append("Opens " + " → ".join(CAMP_TEXT.get(c, c) for c in j["first_clear"][:3]))
    if j.get("clear_end"):
        facts.append(f"First clear ends {j['clear_end']['side']} side")
    if g["ganks"]:
        facts.append(f"First gank {g['ganks'][0]['lane']}")
    if j.get("first_recall") and j["first_recall"]["t_end"] < 210:
        facts.append("Recalls before 3:30")
    return facts


def support_facts(g: dict) -> list[str]:
    s = g["support"]
    facts = []
    if s["opening"]["normal"]:
        facts.append("Normal opening (straight down the lane)")
    else:
        off = next((r["area"] for r in s["opening"]["route"]
                    if r["area"] not in ("own_base",) and not r["area"].startswith(f"lane_{s['own_lane']}")), None)
        if off:
            facts.append(f"Opens through {area_text(off)}")
    first = next((r for r in s["roams"] if r["type"] == "roam"), None)
    if first:
        facts.append(f"First roam to {area_text(first['target'])}")
    if any(r["next_objective"] and r["next_objective"]["monster"] == "dragon" and r["t_enter"] < 900 for r in s["roams"]):
        facts.append("Roams before a dragon before 15:00")
    return facts
