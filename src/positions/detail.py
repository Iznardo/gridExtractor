"""One game in detail for the Jungle tab: both junglers' clears with the full
comps, every ward placed in that time and, on request, where the laners were.

Built on demand from the game's stored capture (positions + events), so it can
show the whole game state of the window, not only what the packages keep.
"""

from __future__ import annotations

from grid_minion import GameCapture

from src.positions.scouting import REAL_WARDS, ROLES, area_walk, compact_path

# Window caps: a jungler who never resets still ends somewhere.
CLEAR_CAP_S = {1: 600, 2: 900}
LANER_STEP = 2          # laners' paths: one sample every 2 s


def _resets(capture: GameCapture, pid: int) -> list[dict]:
    """Times the jungler goes back to base: completed recalls and deaths."""
    out = []
    for e in capture.get_events("channel_end", pid=pid):
        d = e["detail"]
        if d.get("type") == "recall" and not d.get("interrupted"):
            pos = capture.position_at(pid, e["t"]) or {}
            out.append({"t": e["t"], "kind": "recall", "x": pos.get("x"), "y": pos.get("y")})
    for e in capture.get_events("kill"):
        if e["detail"].get("victim") == pid:
            out.append({"t": e["t"], "kind": "death", "x": e["x"], "y": e["y"]})
    return sorted(out, key=lambda r: r["t"])


def _jungler(capture: GameCapture, pid: int, clear: int) -> dict:
    meta = capture.players[pid]
    resets = _resets(capture, pid)
    cap = CLEAR_CAP_S[clear]
    duration = capture.game.get("duration_s") or cap
    end = resets[clear - 1] if len(resets) >= clear and resets[clear - 1]["t"] <= cap else None
    t1 = min(end["t"] if end else cap, duration)

    camps = []
    for e in capture.get_events("monster_kill", pid=pid, t1_s=t1):
        monster = e["detail"].get("monster")
        if not monster:
            continue
        camps.append({"order": len(camps) + 1, "t": e["t"], "monster": monster,
                      "x": e["x"], "y": e["y"]})
    path = capture.positions_between(pid, 0, t1)
    return {
        "pid": pid, "side": meta.get("side"), "champion": meta.get("champion"),
        "name": meta.get("name"),
        "t1": round(t1, 1),
        "end": end and {**end, "t": round(end["t"], 1)},
        "resets": [{**r, "t": round(r["t"], 1)} for r in resets if r["t"] <= t1],
        "camps": camps,
        "path": compact_path(path),
        "level_one": area_walk(path, meta.get("side")),
    }


def jungle_detail(capture: GameCapture, team_side: str | None, clear: int = 1,
                  laners: bool = False, jungle_15: dict | None = None) -> dict:
    """Both junglers' first (`clear=1`) or first two (`clear=2`) clears.

    The window of the whole picture (wards, kills, laners) runs to the later of
    the two junglers' ends. Sides are real (BLUE/RED); `team_side` says which
    one is the scouted team."""
    if clear not in CLEAR_CAP_S:
        raise ValueError("clear must be 1 or 2")
    junglers = [_jungler(capture, pid, clear) for pid in capture.players_by(role="JUNGLE")]
    t_max = max((j["t1"] for j in junglers), default=CLEAR_CAP_S[clear])

    def role_key(pid: int):
        role = capture.players[pid].get("role")
        return ROLES.index(role) if role in ROLES else 9

    teams = {}
    for side in ("BLUE", "RED"):
        teams[side] = [{"pid": pid, "role": capture.players[pid].get("role"),
                        "champion": capture.players[pid].get("champion"),
                        "name": capture.players[pid].get("name")}
                       for pid in sorted(capture.players_by(side=side), key=role_key)]

    def who(pid):
        meta = capture.players.get(pid) or {}
        return {"pid": pid, "side": meta.get("side"), "role": meta.get("role"),
                "champion": meta.get("champion")}

    from src.positions.vision import ward_ends
    ends = ward_ends(capture)
    wards = [{"t": e["t"], "t_end": round(ends.get(i, (e["t"], ""))[0], 1), "x": e["x"], "y": e["y"],
              "type": e["detail"].get("ward_type"), **who(e["pid"])}
             for i, e in enumerate(capture.events)
             if e["kind"] == "ward_placed" and e["t"] <= t_max and e["x"] is not None
             and e["pid"] in capture.players and e["detail"].get("ward_type") in REAL_WARDS]
    entries = {j.get("side"): j for j in (jungle_15 or {}).get("junglers", [])}
    actions = {}
    for s in ("BLUE", "RED"):
        acts = jungle_actions(capture, s, entries.get(s), until_s=t_max)
        actions[s] = acts["actions"] if acts else []
    kills = [{"t": e["t"], "x": e["x"], "y": e["y"], "killer": who(e["pid"]),
              "victim": who(e["detail"].get("victim"))}
             for e in capture.get_events("kill", t1_s=t_max) if e["x"] is not None]

    out = {
        "game": dict(capture.game),
        "team_side": team_side,
        "clear": clear,
        "t_max": round(t_max, 1),
        "teams": teams,
        "junglers": junglers,
        "wards": wards,
        "kills": kills,
        "actions": actions,
    }
    if laners:
        out["laners"] = [
            {**who(pid), "path": compact_path(capture.positions_between(pid, 0, t_max), step=LANER_STEP)}
            for side in ("BLUE", "RED") for pid in capture.players_by(side=side)
            if capture.players[pid].get("role") != "JUNGLE"
        ]
    return out


# ---------- comps ----------

def comps(capture: GameCapture, side: str) -> dict:
    """Champions of the `side` team and of the enemy, in role order."""
    def team(s):
        pids = capture.players_by(side=s)
        pids.sort(key=lambda p: ROLES.index(capture.players[p].get("role"))
                  if capture.players[p].get("role") in ROLES else 9)
        return [{"role": capture.players[p].get("role"), "champion": capture.players[p].get("champion")}
                for p in pids]
    enemy = "RED" if side == "BLUE" else "BLUE"
    return {"team": team(side), "enemy": team(enemy)}


# ---------- jungle action table ----------

ACTIONS_CAP_S = 600
_CAMP_ACTION = {"redcamp": "redCamp", "bluecamp": "blueCamp", "krug": "krug", "raptor": "raptor",
                "wolf": "wolf", "gromp": "gromp", "dragon": "dragon", "voidgrub": "voidGrub",
                "riftherald": "herald", "baron": "baron", "atakhan": "atakhan"}


def jungle_actions(capture: GameCapture, side: str, full: dict | None,
                   until_s: float = ACTIONS_CAP_S) -> dict | None:
    """The `side` jungler's actions in order until `until_s`: camps
    (`raptor`, `redCamp`, `krug_enemy` for camps in the enemy jungle,
    `scuttleCrab_top` / `_bot`), objectives, ganks (`gank_mid`, from the
    jungle_15 package entry `full`), recalls and deaths."""
    pids = capture.players_by(role="JUNGLE", side=side)
    if not pids:
        return None
    pid = pids[0]
    actions = []
    for e in capture.get_events("monster_kill", pid=pid, t1_s=until_s):
        monster = e["detail"].get("monster")
        if not monster:
            continue
        if monster == "scuttlecrab":
            where = "top" if e["y"] is not None and e["x"] is not None and e["y"] > e["x"] else "bot"
            name, kind = f"scuttleCrab_{where}", "scuttle"
        else:
            name = _CAMP_ACTION.get(monster, monster)
            kind = "objective" if monster in ("dragon", "voidgrub", "riftherald", "baron", "atakhan") else "camp"
            if kind == "camp" and e["detail"].get("in_enemy_jungle"):
                name, kind = f"{name}_enemy", "invade"
        actions.append({"t": round(e["t"], 1), "action": name, "kind": kind, "monster": monster})
    for v in (full or {}).get("lane_visits", []):
        if v["gank"] and v["t_enter"] <= until_s:
            actions.append({"t": round(v["t_enter"], 1), "action": f"gank_{v['lane']}", "kind": "gank",
                            "result": v.get("result")})
    for r in _resets(capture, pid):
        if r["t"] <= until_s:
            actions.append({"t": round(r["t"], 1), "action": r["kind"], "kind": r["kind"]})
    actions.sort(key=lambda a: a["t"])
    return {"champion": capture.players[pid].get("champion"), "until": until_s,
            "actions": actions, **comps(capture, side)}


# ---------- support openings: first action after every exit from base ----------

OPENING_UNTIL_S = 1800
LANE_SETTLE_S = 6     # passing through a lane (crossing mid) is not arriving in it


def support_openings_by_exit(capture: GameCapture, side: str, until_s: float = OPENING_UNTIL_S) -> dict | None:
    """Every time the `side` support leaves his base (game start, after each
    recall or death), the opening: the first of placing a ward, clearing an
    enemy ward (sweep) or settling in the laning stretch of a lane (at least
    `LANE_SETTLE_S` seconds there), before he is back in base. With where it
    happens, when, and the path that led there."""
    from grid_minion import RiftMap

    from src.positions.scouting import relative_area, roam_phase
    pids = capture.players_by(role="SUPPORT", side=side)
    if not pids:
        return None
    pid = pids[0]
    rift = RiftMap.default()
    actions = sorted(
        [{"t": e["t"], "kind": "ward", "x": e["x"], "y": e["y"], "type": e["detail"].get("ward_type")}
         for e in capture.get_events("ward_placed", pid=pid, t1_s=until_s)
         if e["x"] is not None and e["detail"].get("ward_type") in REAL_WARDS]
        + [{"t": e["t"], "kind": "sweep", "x": e["x"], "y": e["y"], "type": e["detail"].get("ward_type")}
           for e in capture.get_events("ward_killed", pid=pid, t1_s=until_s)
           if e["x"] is not None and e["detail"].get("ward_type") in REAL_WARDS],
        key=lambda a: a["t"])

    samples = capture.positions_between(pid, 0, until_s)
    openings, exit_i, prev_in_base = [], None, True
    lane_since = None          # (index, lane) where he entered a laning stretch
    for i, s in enumerate(samples):
        cell = rift.cell_at(s["x"], s["y"]) if s.get("alive") is not False else None
        in_base = s.get("alive") is False or (cell is not None and cell["kind"] == "base" and cell["owner"] == side)
        if prev_in_base and not in_base:
            exit_i = i                       # just left base
        prev_in_base = in_base
        laning = cell is not None and cell["kind"] == "lane" and cell.get("segment") == "laning"
        if not laning:
            lane_since = None
        elif lane_since is None or lane_since[1] != cell["lane"]:
            lane_since = (i, cell["lane"])
        if exit_i is None:
            continue
        if in_base:                          # back in base before doing anything
            exit_i = None
            continue
        t_exit = samples[exit_i]["t"]
        act = next((a for a in actions if t_exit <= a["t"] <= s["t"]), None)
        settled = lane_since is not None and s["t"] - samples[lane_since[0]]["t"] >= LANE_SETTLE_S
        if not act and not settled:
            continue
        if act:
            x, y, t, kind, wtype = act["x"], act["y"], act["t"], act["kind"], act["type"]
        else:
            first = samples[lane_since[0]]
            x, y, t, kind, wtype = first["x"], first["y"], first["t"], "lane", None
        area = rift.area_at(x, y)
        path = [[round(p["t"], 1), p["x"], p["y"]] for p in samples[exit_i:i + 1:2]]
        openings.append({
            "n": len(openings) + 1, "t_exit": round(t_exit, 1), "t": round(t, 1), "kind": kind,
            "ward_type": wtype, "x": x, "y": y, "area": relative_area(area, side),
            "phase": roam_phase(t), "path": path,
        })
        exit_i = None
    return {"champion": capture.players[pid].get("champion"), "openings": openings}
