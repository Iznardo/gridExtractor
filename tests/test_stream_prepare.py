"""Streaming extraction must feed both scouting and the game record."""
from types import SimpleNamespace
import pytest
from grid_minion import build_capture
from src.extraction import _persistence as persistence
from src.positions import store


def prepare(timeline):
    client = SimpleNamespace(
        get_riot_summary=lambda *a, **k: {"teams": [{"teamId": 100, "win": True}]}
    )
    roles = SimpleNamespace(declared=lambda *a: None, role_for=lambda *a: None)
    cfg = persistence.GameProcessingConfig(
        "SCRIM",
        "test",
        "test",
        False,
        False,
        False,
        False,
        False,
        allow_missing_draft=True,
    )
    return persistence.prepare_game(
        client, {}, "12", 1, [], roles, {}, cfg=cfg, riot_livestats=timeline
    )


def test_one_shot_stream(monkeypatch):
    monkeypatch.setattr(store, "compute_packages", lambda _: {})
    events = [
        {
            "rfc461Schema": "stats_update",
            "gameTime": 420000,
            "participants": [
                {
                    "participantID": 1,
                    "totalGold": 1200,
                    "position": {"x": 2000, "z": 3500},
                }
            ],
        },
        {
            "rfc461Schema": "ward_placed",
            "placer": 1,
            "gameTime": 420003,
            "position": {"x": 2000, "z": 3200},
        },
    ]
    game = prepare(iter(events))
    assert game.midgame[1]["marks"][7]["gold"] == 1200
    assert len(game.wards) == 1
    assert (
        game.positions[0].to_dict()
        == build_capture(events, series_id="12", game_number=1).to_dict()
    )


def test_broken_stream_must_not_return_partial_game():
    def interrupted():
        yield {"rfc461Schema": "stats_update", "gameTime": 420000}
        raise OSError("interrupted")

    with pytest.raises(OSError, match="interrupted"):
        prepare(interrupted())


def test_no_timeline():
    assert prepare(None).positions is None
