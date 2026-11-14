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
from src.positions.scouting import (
    compact_path, relative_area, shape_jungle, shape_level_one, shape_proximity,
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
    assert set(summary["marks"]) == {"30", "60", "85"}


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
    assert "mid" in summary["lane_visits"]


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
    assert out["games"][0]["duo"]["together"][0]["kind"] == "lvl1"
