"""drop_shared_grid_ids: one GRID player on two participants of a game."""

from types import SimpleNamespace

from src.extraction._persistence import drop_shared_grid_ids


def _p(riot_id, grid_id, champ="X"):
    return SimpleNamespace(riot_id=riot_id, grid_player_id=grid_id, champion_name=champ)


def _team(**overrides):
    """Blue side, riot_id 1..5 = TOP JUNGLE MID ADC SUPPORT, grid ids 101..105."""
    ps = [_p(i, str(100 + i)) for i in range(1, 6)]
    for riot_id, grid_id in overrides.items():
        ps[int(riot_id[1:]) - 1].grid_player_id = grid_id
    return ps


def test_no_duplicates_changes_nothing():
    ps = _team()
    assert drop_shared_grid_ids(ps, lambda pid: None, "g") == []
    assert [p.grid_player_id for p in ps] == ["101", "102", "103", "104", "105"]


def test_keeps_the_seat_of_the_declared_role():
    # Like Fr0zen: a SUPPORT whose GRID id is also on the mid laner.
    ps = _team(r3="105")
    dropped = drop_shared_grid_ids(ps, {105: "SUPPORT"}.get, "g")
    assert dropped == [3]
    assert ps[2].grid_player_id is None
    assert ps[4].grid_player_id == "105"


def test_jungler_also_on_top():
    # Like climber: a JUNGLE whose GRID id is also on the top laner.
    ps = _team(r1="102")
    assert drop_shared_grid_ids(ps, {102: "JUNGLE"}.get, "g") == [1]
    assert ps[0].grid_player_id is None and ps[1].grid_player_id == "102"


def test_unknown_role_drops_every_copy():
    ps = _team(r3="105")
    assert sorted(drop_shared_grid_ids(ps, lambda pid: None, "g")) == [3, 5]
    assert ps[2].grid_player_id is None and ps[4].grid_player_id is None
    assert ps[0].grid_player_id == "101"


def test_declared_role_matching_neither_seat_drops_both():
    ps = _team(r3="105")
    assert sorted(drop_shared_grid_ids(ps, {105: "TOP"}.get, "g")) == [3, 5]
