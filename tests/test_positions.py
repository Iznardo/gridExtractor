"""Position data: storage helpers and the shaping behind the Scouting tabs.

Uses a real capture (LES 2922522 G1, trimmed and anonymized, from grid-minion's
test fixture): positions every second for the first 5 minutes, then sparser.
No DB or network.
"""

from __future__ import annotations

import json
from datetime import date
from pathlib import Path

import pytest
from fastapi import HTTPException
from grid_minion import GameCapture

from src.api.routers.positions import parse_game_types
from src.positions.detail import jungle_actions, jungle_detail
from src.positions.scouting import (
    area_walk, compact_path, play_phase, play_row, plays_summary, relative_area, shape_jungle,
    level_one_game, shape_level_one, shape_proximity,
    shape_support,
)
from src.positions.store import (
    PACKAGES, capture_matches_game, compute_packages, current_versions,
    decode_capture, encode_capture, package_version,
)

FIXTURE = Path(__file__).parent / "fixtures" / "capture_2922522_g1.json.gz"


@pytest.fixture(scope="module")
def capture() -> GameCapture:
    return GameCapture.load(FIXTURE)


@pytest.fixture(scope="module")
def packages(capture) -> dict:
    # Through JSON, as they come back from the JSONB column.
    return json.loads(json.dumps(compute_packages(capture)))


def _row(packages: dict, side: str, game_id: int = 1) -> dict:
    """A row as `team_rows` returns it: team 10 is BLUE (team1) in game 1."""
    return {
        "game_id": game_id, "date": date(2026, 4, 30), "version": "16.8",
        "game_type": "OFFICIAL", "result": "BLUE",
        "team1_id": 10, "team1_name": "Blue Team", "team1_tag": "BLU",
        "team2_id": 20, "team2_name": "Red Team", "team2_tag": "RED",
        "packages": packages, "side": side,
    }


# ---------- storage ----------

def test_compute_packages_gives_every_package_with_its_version(packages):
    assert sorted(packages) == sorted(PACKAGES)
    versions = current_versions()
    for name, package in packages.items():
        assert package_version(package) == versions[name]
    # jungle_15 drops the per-second path to stay small.
    assert "path" not in packages["jungle_15"]["junglers"][0]
    assert "path" in packages["jungle_first_clear"]["junglers"][0]


def test_capture_round_trip(capture):
    again = decode_capture(encode_capture(capture))
    assert again.to_dict() == capture.to_dict()


def test_capture_matches_game_by_champion_alias(capture):
    picks = ["Rumble", "Zaahen", "Lissandra", "Ashe", "Karma",
             "Ambessa", "Nocturne", "Leblanc", "Kalista", "Renata"]
    assert capture_matches_game(capture, picks)
    assert not capture_matches_game(capture, picks[:9] + ["Teemo"])
    assert not capture_matches_game(capture, [])


# ---------- helpers ----------

def test_relative_area():
    assert relative_area("jungle_red_raptors", "BLUE") == "enemy_raptors"
    assert relative_area("jungle_red_raptors", "RED") == "own_raptors"
    assert relative_area("jungle_blue_red_buff", "BLUE") == "own_red_buff"
    assert relative_area("base_red", "BLUE") == "enemy_base"
    assert relative_area("lane_top_laning", "RED") == "lane_top_laning"
    assert relative_area("lane_top_red_back", "BLUE") == "lane_top_enemy_back"
    assert relative_area("lane_mid_blue_back", "BLUE") == "lane_mid_own_back"
    assert relative_area("lane_bot_blue_back", "RED") == "lane_bot_enemy_back"
    assert relative_area("dragon_pit", "BLUE") == "dragon_pit"
    assert relative_area(None, "BLUE") is None


def test_compact_path_drops_dead_samples():
    path = [{"t": 1.0, "x": 1, "y": 2, "alive": True},
            {"t": 2.0, "x": 3, "y": 4, "alive": False},
            {"t": 3.04, "x": 5, "y": 6}]
    assert compact_path(path) == [[1.0, 1, 2], [3.0, 5, 6]]


def test_parse_game_types():
    assert parse_game_types(None) == ["OFFICIAL", "SCRIM"]
    assert parse_game_types("scrim") == ["SCRIM"]
    with pytest.raises(HTTPException):
        parse_game_types("SOLOQ")


# ---------- tabs ----------

def test_level_one(packages):
    out = shape_level_one([_row(packages, "BLUE")])
    game = out["games"][0]
    assert game["side"] == "BLUE" and game["win"] is True
    assert game["opponent"] == {"id": 20, "name": "Red Team", "tag": "RED"}
    assert [p["role"] for p in game["players"]] == ["TOP", "JUNGLE", "MID", "ADC", "SUPPORT"]
    jungler = game["players"][1]
    assert jungler["champion"] == "Zaahen"
    assert jungler["marks"]["60"]["area"].startswith("own_")
    assert len(jungler["path"]) > 80
    assert all(w["area"] for w in game["wards"])
    summary = out["summary"]
    assert summary["games"] == 1
    assert summary["invade_rate"] == 0.0
    assert set(summary["marks"]) == {"30", "40", "60", "85"}
    assert jungler["marks"]["40"]["area"]
    assert {w["role"] for w in game["wards"]} <= {"TOP", "JUNGLE", "MID", "ADC", "SUPPORT"}
    assert sum(r["count"] for r in summary["ward_roles"]) == len(game["wards"])


def test_level_one_game_has_both_teams(packages):
    game = level_one_game(packages["level_one"], "RED")
    assert game["team_side"] == "RED"
    assert [len(game["teams"][s]) for s in ("BLUE", "RED")] == [5, 5]
    assert {w["side"] for w in game["wards"]} == {"BLUE", "RED"}
    # Areas relative to each ward's own team.
    assert not any(w["area"].startswith("jungle_") for w in game["wards"] if w["area"])


def test_jungle_champion_filter_and_clear_end(packages):
    rows = [_row(packages, "BLUE", 1), _row(packages, "RED", 2)]
    out = shape_jungle(rows, champion="nocturne")
    assert [g["jungler"]["champion"] for g in out["games"]] == ["Nocturne"]
    assert {c["value"] for c in out["champions"]} == {"Zaahen", "Nocturne"}
    end = shape_jungle(rows)["games"][0]["jungler"]["clear_end"]
    assert end["side"] in ("top", "bot") and end["side"] == ("top" if end["y"] > end["x"] else "bot")


def test_jungle_actions(capture, packages):
    full = next(j for j in packages["jungle_15"]["junglers"] if j["side"] == "BLUE")
    out = jungle_actions(capture, "BLUE", full)
    assert out["champion"] == "Zaahen"
    assert [p["role"] for p in out["team"]] == ["TOP", "JUNGLE", "MID", "ADC", "SUPPORT"]
    assert out["enemy"][1]["champion"] == "Nocturne"
    times = [a["t"] for a in out["actions"]]
    assert times == sorted(times) and max(times) <= out["until"]
    names = [a["action"] for a in out["actions"]]
    assert names[:3] == ["redCamp", "krug", "raptor"]
    assert all(not n.startswith("scuttlecrab") for n in names)
    assert {a["kind"] for a in out["actions"]} <= {"camp", "invade", "scuttle", "objective", "gank", "recall", "death"}


def test_support_roams_whole_game(packages):
    out = shape_support([_row(packages, "BLUE", 1)])
    roams = out["games"][0]["support"]["roams"]
    assert roams and all(r["phase"] in ("0-7", "7-15", "15+") for r in roams)
    # The fixture is sparse after 5:00, so its roams are early; the package
    # still looks at the whole game.
    assert packages["support_openings"]["params"]["roams_until_s"] is None
    assert all(isinstance(r["path"], list) and r["path"] for r in roams)


def test_jungle_pathing_from_both_sides(packages):
    out = shape_jungle([_row(packages, "BLUE", 1), _row(packages, "RED", 2)])
    blue, red = out["games"]
    assert blue["jungler"]["champion"] == "Zaahen"
    assert red["jungler"]["champion"] == "Nocturne"
    assert blue["jungler"]["first_clear"][:3] == ["redcamp", "krug", "raptor"]
    assert red["jungler"]["first_clear"][:3] == ["raptor", "krug", "redcamp"]
    # Camps relative to the team: both junglers clear their own jungle.
    assert all(c["area"].startswith("own_") for c in blue["jungler"]["camps"][:6])
    assert all(c["area"].startswith("own_") for c in red["jungler"]["camps"][:6])
    assert blue["jungler"]["first_recall"]["level"] == 4
    assert any(v["crossed"] for v in blue["lane_visits"])
    summary = out["summary"]
    assert summary["games"] == 2
    assert {c["value"] for c in summary["start_camp"]} == {"redcamp", "raptor"}
    assert summary["first_recall"]["avg_level"] == 4
    assert set(summary["lane_visits"]) == {"first_clear", "second_clear", "mid_game"}
    stages = [v["stage"] for v in blue["lane_visits"]]
    assert "first_clear" in stages
    # Stages follow the clock: first clear, then second, then 5:00–15:00.
    order = {"first_clear": 0, "second_clear": 1, None: 2, "mid_game": 3}
    assert [order[s] for s in stages] == sorted(order[s] for s in stages)


def test_support_openings(packages):
    out = shape_support([_row(packages, "BLUE")])
    support = out["games"][0]["support"]
    assert support["champion"] == "Karma"
    assert support["own_lane"] == "bot"
    assert 40 <= support["lane_arrival"]["t"] <= 80
    assert len(support["path"]) > 100
    assert support["first_recall"] is not None
    assert out["summary"]["games"] == 1


def test_proximity(packages):
    out = shape_proximity([_row(packages, "BLUE", 1), _row(packages, "RED", 2)])
    assert len(out["games"]) == 2
    support = out["summary"]["players"]["SUPPORT"]
    early = next(p for p in support["phases"] if p["phase"] == "0-7")
    # Supports play next to their ADC in the laning phase.
    assert early["near"]["ADC"] > 0.6
    assert set(out["summary"]["players"]) == {"JUNGLE", "SUPPORT"}
    assert [p["phase"] for p in out["summary"]["duo"]["phases"]] == ["0-7", "7-15", "15+"]
    plays = out["games"][0]["duo"]["plays"]
    assert plays[0]["kind"] == "lvl1" and plays[0]["phase"] == "0-7"
    assert all(p["result"] in ("trade", "kill", "death", "objective", "vision", "none") for p in plays)
    summary = out["summary"]["duo"]["plays"]
    assert [p["phase"] for p in summary] == ["0-7", "7-15", "15+"]
    early = summary[0]
    assert early["count"] == sum(1 for g in out["games"] for p in g["duo"]["plays"] if p["phase"] == "0-7")
    assert early["per_game"] == round(early["count"] / 2, 2)
    assert sum(k["count"] for k in early["kinds"]) == early["count"]


def test_play_row_and_phase():
    v2 = {"t_enter": 500, "t_exit": 520, "kind": "gank", "areas": ["lane_bot_red_back"],
          "kills": [{"t": 510}], "deaths": [{"t": 515}], "wards": [], "result": "trade",
          "objectives": [{"t": 518, "detail": {"monster": "dragon"}}]}
    row = play_row(v2, "BLUE")
    assert (row["phase"], row["result"], row["kills"], row["deaths"]) == ("7-15", "trade", 1, 1)
    assert row["areas"] == ["lane_bot_enemy_back"] and row["objectives"] == ["dragon"]
    # v1 packages (no `result`): kills or wards decide.
    v1 = {"t_enter": 950, "t_exit": 960, "kind": "vision", "areas": [], "kills": [], "wards": [{}]}
    assert play_row(v1, "RED")["result"] == "vision" and play_phase(950) == "15+"
    stats = plays_summary([row, play_row(v1, "RED")], games=2)
    assert stats[1]["kill_rate"] == 1.0 and stats[1]["death_rate"] == 1.0
    assert stats[0]["count"] == 0 and stats[0]["kinds"] == []


def test_area_walk_route_and_seconds():
    path = ([{"t": t, "x": 0, "y": 0, "alive": True, "area": "base_blue"} for t in range(0, 10)]
            + [{"t": 10, "x": 0, "y": 0, "alive": True, "area": "lane_mid_red_back"}]   # 1 s flicker
            + [{"t": t, "x": 0, "y": 0, "alive": True, "area": "jungle_blue_raptors"} for t in range(11, 30)]
            + [{"t": t, "x": 0, "y": 0, "alive": True, "area": "river_top"} for t in range(30, 100)])
    walk = area_walk(path, "BLUE")
    assert [r["area"] for r in walk["route"]] == ["own_base", "own_raptors", "river_top"]
    assert walk["route"][-1]["t_exit"] == 90          # level 1 ends at 1:30
    assert "lane_mid_enemy_back" not in walk["seconds"]
    assert walk["seconds"]["own_raptors"] == pytest.approx(19)


def test_level_one_and_jungle_include_level_one_areas(packages):
    rows = [_row(packages, "BLUE"), _row(packages, "RED")]
    lvl = shape_level_one(rows)
    assert set(lvl["summary"]["areas_walked"]) == {"TOP", "JUNGLE", "MID", "ADC", "SUPPORT"}
    jungle_areas = {a["value"]: a for a in lvl["summary"]["areas_walked"]["JUNGLE"]}
    assert jungle_areas["own_base"]["count"] == 2
    assert all(p["route"] for g in lvl["games"] for p in g["players"])
    jg = shape_jungle(rows)
    assert jg["summary"]["level_one_areas"][0]["value"] == "own_base"
    assert all(g["level_one"]["route"][0]["area"] == "own_base" for g in jg["games"])


def test_jungle_detail(capture):
    first = jungle_detail(capture, "BLUE", clear=1)
    assert first["team_side"] == "BLUE"
    assert {j["side"] for j in first["junglers"]} == {"BLUE", "RED"}
    assert [len(first["teams"][s]) for s in ("BLUE", "RED")] == [5, 5]
    assert first["teams"]["BLUE"][1]["role"] == "JUNGLE"
    assert all(w["t"] <= first["t_max"] for w in first["wards"])
    assert "laners" not in first
    for j in first["junglers"]:
        assert j["camps"] and j["path"][-1][0] <= j["t1"]
    second = jungle_detail(capture, "BLUE", clear=2, laners=True)
    assert second["t_max"] > first["t_max"]
    assert len(second["laners"]) == 8 and all(l["role"] != "JUNGLE" for l in second["laners"])
    with pytest.raises(ValueError):
        jungle_detail(capture, None, clear=3)


def test_patterns_overall_and_by_side():
    from src.positions.patterns import patterns
    games = ([{"game_id": i, "side": "BLUE", "facts": ["Starts Red buff", "Both"]} for i in range(4)]
             + [{"game_id": 10 + i, "side": "RED", "facts": ["Both"] + (["Starts Blue buff"] if i < 3 else [])} for i in range(4)])
    out = {(p["text"], p["side"]): p for p in patterns(games)}
    assert out[("Both", None)]["count"] == 8                      # holds on both sides: reported once
    assert out[("Starts Red buff", "BLUE")]["count"] == 4         # only on blue side
    assert out[("Starts Blue buff", "RED")]["game_ids"] == [10, 11, 12]
    assert ("Starts Red buff", None) not in out                   # 4/8 overall is below 60%


def test_vision(capture):
    from src.positions.vision import game_vision, ward_ends
    ends = ward_ends(capture)
    assert ends and all(end >= capture.events[i]["t"] for i, (end, _) in ends.items())
    # A ward is never killed by its own team: the pairing in ward_ends must respect that.
    assert all(
        k["side"] != capture.events[i]["side"]
        for i, (end, why) in ends.items() if why == "killed"
        for k in capture.events if k["kind"] == "ward_killed" and k["t"] == end
    )
    v = game_vision(capture, "BLUE")
    assert v["wards"] and all(w["type"] in ("control", "sight", "yellowTrinket", "blueTrinket") for w in v["wards"])
    assert all(w["t_end"] >= w["t"] and w["end"] in ("killed", "expired", "game_end") for w in v["wards"])
    assert any(w["end"] == "killed" for w in v["wards"])
    assert all(w["phase"] in ("0-7", "7-15", "15+") for w in v["wards"])
    assert [p["role"] for p in v["team"]] == ["TOP", "JUNGLE", "MID", "ADC", "SUPPORT"]
    assert all(s["type"] != "unknown" for s in v["sweeps"])


def test_ward_ends_matches_the_closest_ward():
    from types import SimpleNamespace

    from src.positions.vision import ward_ends

    def event(kind, t, side, x):
        return {"kind": kind, "t": t, "side": side, "x": x, "y": 5000, "detail": {"ward_type": "control"}}

    # Two BLUE control wards 150 units apart: RED clears the second one, and
    # the first (older, also in range) stays up until the end of the game.
    capture = SimpleNamespace(game={"duration_s": 1800}, events=[
        event("ward_placed", 600, "BLUE", 5000),
        event("ward_placed", 700, "BLUE", 5150),
        event("ward_killed", 800, "RED", 5150),
    ])
    assert ward_ends(capture) == {0: (1800, "game_end"), 1: (800, "killed")}


def test_tabs_carry_conclusions(packages):
    rows = [_row(packages, "BLUE", i) for i in range(1, 4)]
    for shape in (shape_level_one, shape_jungle, shape_support):
        pats = shape(rows)["summary"]["patterns"]
        assert pats and all(p["count"] == 3 and p["game_ids"] == [1, 2, 3] for p in pats)


def test_support_openings_by_exit(capture):
    from src.positions.detail import support_openings_by_exit
    out = support_openings_by_exit(capture, "BLUE", until_s=600)
    ops = out["openings"]
    assert ops and ops[0]["n"] == 1 and ops[0]["t_exit"] < 60       # the walk out at game start
    assert all(o["kind"] in ("ward", "sweep", "lane") for o in ops)
    assert all(o["t_exit"] <= o["t"] for o in ops)
    assert [o["n"] for o in ops] == list(range(1, len(ops) + 1))
    assert all(o["path"] and o["path"][0][0] >= o["t_exit"] for o in ops)


def test_jungle_game_has_enemy_jungler(packages):
    game = shape_jungle([_row(packages, "BLUE", 1)])["games"][0]
    assert (game["jungler"]["champion"], game["jungler"]["enemy_champion"]) == ("Zaahen", "Nocturne")
