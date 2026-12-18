"""Vision tab: every ward a team places in a game, how long it lives, where it
goes by phase, whether it sets up an objective, and the enemy wards it clears.

Built from the game captures (`ward_placed` / `ward_killed` events). A ward's
end is its matching `ward_killed` (made by the other team, same type, within
200 units, after it was placed; the closest pairs match first) or else its
lifetime by type.
"""

from __future__ import annotations

from collections import Counter, defaultdict
from math import hypot
from statistics import mean

from grid_minion import GameCapture

from src.positions.patterns import area_text, patterns
from src.positions.scouting import ROLES, _area_at, game_meta, relative_area, roam_phase

OBJECTIVES = ("dragon", "voidgrub", "riftherald", "baron", "atakhan")
BEFORE_OBJECTIVE_S = 90
WARD_LIFE = {"yellowTrinket": 120, "sight": 150, "control": None, "blueTrinket": None}
_KILL_MATCH_D = 200
ROLE_TEXT = {"TOP": "Top", "JUNGLE": "Jungler", "MID": "Mid", "ADC": "ADC", "SUPPORT": "Support"}
TYPE_TEXT = {"control": "control ward", "sight": "stealth ward", "yellowTrinket": "trinket",
             "blueTrinket": "farsight", "unknown": "ward"}


def is_ward(event: dict) -> bool:
    """Real wards only: the feed also reports some champion abilities (Jhin
    traps, Yorick graves, Bard chimes...) as wards of type `unknown`."""
    return (event.get("detail") or {}).get("ward_type") in WARD_LIFE


def ward_ends(capture: GameCapture) -> dict[int, tuple[float, str]]:
    """For each `ward_placed` event (by index in the event list): when the ward
    goes down and why (`killed`, `expired`, `game_end`).

    The feed has no ward id, but a `ward_killed` almost always carries the exact
    position of the ward, so the closest pairs are matched first."""
    placed = [(i, e) for i, e in enumerate(capture.events) if e["kind"] == "ward_placed" and e["x"] is not None]
    kills = [e for e in capture.events if e["kind"] == "ward_killed" and e["x"] is not None]
    duration = capture.game.get("duration_s") or (capture.events[-1]["t"] if capture.events else 0)
    pairs = []
    for i, w in placed:
        wtype = w["detail"].get("ward_type")
        life = WARD_LIFE.get(wtype)
        for k_i, k in enumerate(kills):
            if k["side"] == w["side"] or k["t"] <= w["t"] or k["detail"].get("ward_type") != wtype:
                continue
            dx, dy = abs(k["x"] - w["x"]), abs(k["y"] - w["y"])
            if max(dx, dy) <= _KILL_MATCH_D and (life is None or k["t"] - w["t"] <= life + 5):
                pairs.append((hypot(dx, dy), -w["t"], i, k_i))  # on a tie, the most recent ward
    killed_at, used = {}, set()
    for _, _, i, k_i in sorted(pairs):
        if i not in killed_at and k_i not in used:
            killed_at[i] = kills[k_i]["t"]
            used.add(k_i)
    out = {}
    for i, w in placed:
        life = WARD_LIFE.get(w["detail"].get("ward_type"), 90)
        if i in killed_at:
            end, why = killed_at[i], "killed"
        elif life is not None:
            end, why = w["t"] + life, "expired"
        else:
            end, why = duration, "game_end"
        out[i] = (min(end, duration), why)
    return out


def game_vision(capture: GameCapture, side: str) -> dict:
    """One game's vision for the `side` team."""
    roles = {pid: m.get("role") for pid, m in capture.players.items()}
    champs = {pid: m.get("champion") for pid, m in capture.players.items()}
    ends = ward_ends(capture)
    objectives = [{"t": e["t"], "monster": e["detail"].get("monster"), "side": e.get("side")}
                  for e in capture.get_events("monster_kill") if e["detail"].get("monster") in OBJECTIVES]

    def before_objective(t):
        nxt = next((o for o in objectives if 0 <= o["t"] - t <= BEFORE_OBJECTIVE_S), None)
        return None if nxt is None else {"t": nxt["t"], "monster": nxt["monster"],
                                         "by": "us" if nxt["side"] == side else "them"}

    wards = []
    for i, e in enumerate(capture.events):
        if e["kind"] != "ward_placed" or e["x"] is None or e.get("side") != side or not is_ward(e):
            continue
        end, why = ends.get(i, (e["t"], "expired"))
        wtype = e["detail"].get("ward_type") or "unknown"
        wards.append({
            "t": round(e["t"], 1), "t_end": round(end, 1), "end": why,
            "x": e["x"], "y": e["y"], "type": wtype,
            "role": roles.get(e["pid"]), "champion": champs.get(e["pid"]),
            "area": relative_area(_area_at(e["x"], e["y"]), side),
            "phase": roam_phase(e["t"]),
            "before_objective": before_objective(e["t"]),
        })
    sweeps = [{"t": round(e["t"], 1), "x": e["x"], "y": e["y"], "type": e["detail"].get("ward_type") or "unknown",
               "role": roles.get(e["pid"]), "area": relative_area(_area_at(e["x"], e["y"]), side),
               "phase": roam_phase(e["t"])}
              for e in capture.get_events("ward_killed") if e.get("side") == side and e["x"] is not None and is_ward(e)]
    from src.positions.detail import comps
    return {**comps(capture, side), "wards": wards, "sweeps": sweeps,
            "objectives": [{**o, "by": "us" if o["side"] == side else "them"} for o in objectives],
            "duration": capture.game.get("duration_s")}


OBJECTIVE_TEXT = {"dragon": "dragon", "voidgrub": "grubs", "riftherald": "herald", "baron": "baron", "atakhan": "atakhan"}


def vision_facts(g: dict) -> list[str]:
    """Specific, early habits (a laner warding his own lane is not news)."""
    facts = set()
    for w in g["wards"]:
        if w["t"] < 2 or not w["role"]:
            continue
        who = ROLE_TEXT.get(w["role"], w["role"])
        own_lane = {"TOP": "lane_top", "MID": "lane_mid", "ADC": "lane_bot", "SUPPORT": "lane_bot"}.get(w["role"])
        if own_lane and w["area"].startswith(own_lane):
            continue
        if w["t"] < 300:
            facts.add(f"{who} wards {area_text(w['area'])} before 5:00")
        if w["type"] == "control" and w["t"] < 600:
            facts.add(f"Control ward in {area_text(w['area'])} before 10:00")
        obj = w["before_objective"]
        if obj and obj["t"] < 1200:
            facts.add(f"Wards {area_text(w['area'])} before {OBJECTIVE_TEXT.get(obj['monster'], obj['monster'])}")
    for s in g["sweeps"]:
        if s["t"] < 600:
            facts.add(f"Clears a ward in {area_text(s['area'])} before 10:00")
    return sorted(facts)


def shape_vision(rows: list[dict], captures: dict[int, GameCapture]) -> dict:
    games = []
    for row in rows:
        capture = captures.get(row["game_id"])
        if capture is None:
            continue
        games.append({**game_meta(row, row["side"]), **game_vision(capture, row["side"])})
    return summarize_vision(games)


def summarize_vision(games: list[dict]) -> dict:
    """The vision response from each game's `game_meta` + `game_vision`."""
    n = len(games)
    wards = [w for g in games for w in g["wards"] if w["t"] >= 2]
    sweeps = [s for g in games for s in g["sweeps"]]
    per_role = Counter(w["role"] for w in wards)
    per_type = Counter(w["type"] for w in wards)
    lifetimes = [w["t_end"] - w["t"] for w in wards if w["end"] in ("killed", "expired")]
    spots = defaultdict(Counter)
    for w in wards:
        spots[w["phase"]][w["area"]] += 1
    return {
        "games": games,
        "summary": {
            "games": n,
            "wards_per_game": round(len(wards) / n, 1) if n else None,
            "sweeps_per_game": round(len(sweeps) / n, 1) if n else None,
            "by_role": [{"value": r, "per_game": round(per_role.get(r, 0) / n, 1) if n else None}
                        for r in ROLES],
            "by_type": [{"value": t, "per_game": round(c / n, 1) if n else None} for t, c in per_type.most_common()],
            "killed_share": round(sum(w["end"] == "killed" for w in wards) / len(wards), 3) if wards else None,
            "avg_life_s": round(mean(lifetimes), 1) if lifetimes else None,
            "before_objective_share": round(sum(bool(w["before_objective"]) for w in wards) / len(wards), 3) if wards else None,
            "spots": {phase: [{"value": a, "count": c, "per_game": round(c / n, 2)} for a, c in counts.most_common(8)]
                      for phase, counts in spots.items()},
            "patterns": patterns({"game_id": g["game_id"], "side": g["side"], "facts": vision_facts(g)} for g in games),
        },
    }
