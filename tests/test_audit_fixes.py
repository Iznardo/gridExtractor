"""Audit fixes: game numbers from the end-state, discarded games, per-game
writes and atomic reprocessing.

The database tests need a disposable Postgres: set TEST_DATABASE_URL to a
database whose name ends in `_test` (it is wiped). Without it they skip.
"""

from __future__ import annotations

import os
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

from src.extraction import _persistence as P
from src.extraction import game_numbers as gn
from src.extraction.discards import Discard, is_due, series_complete

A = frozenset(range(1, 11))
B = frozenset(range(11, 21))
C = frozenset(range(21, 31))


def es(number, picks, finished=True, played=None):
    return gn.EndStateGame(number, finished, picks, played if played is not None else picks)


# ---------------------------------------------------------------- game numbers

def test_fingerprint_maps_each_block_to_its_real_number():
    out = gn.resolve_game_numbers([A, B, C], [es(1, A), es(2, B), es(3, C)], 3)
    assert [(r.number, r.source) for r in out] == [(1, "fingerprint"), (2, "fingerprint"),
                                                   (3, "fingerprint")]


def test_extra_remake_block_at_the_start_does_not_shift_the_rest():
    remake = frozenset({1, 2, 3})       # draft cut short
    out = gn.resolve_game_numbers([remake, A, B, C], [es(1, A), es(2, B), es(3, C)], 3)
    assert out[0] == gn.Resolved(None, gn.UNRESOLVED)
    assert [r.number for r in out[1:]] == [1, 2, 3]


def test_missing_block_keeps_the_numbers_of_the_others():
    out = gn.resolve_game_numbers([A, C], [es(1, A), es(2, B), es(3, C)], 3)
    assert [r.number for r in out] == [1, 3]


def test_fingerprint_also_matches_the_champions_played():
    out = gn.resolve_game_numbers([B], [es(1, A), es(2, C, played=B)], 2)
    assert out == [gn.Resolved(2, "fingerprint")]


def test_positional_when_counts_match_and_no_fingerprint():
    out = gn.resolve_game_numbers([frozenset(), frozenset()], [], 2)
    assert [(r.number, r.source) for r in out] == [(1, "positional"), (2, "positional")]


def test_positional_when_grid_cannot_say_how_many_finished():
    out = gn.resolve_game_numbers([frozenset()], [], None)
    assert out == [gn.Resolved(1, "positional")]


def test_unresolved_when_counts_differ_and_no_fingerprint():
    out = gn.resolve_game_numbers([frozenset(), frozenset(), frozenset()], [], 2)
    assert all(r == gn.Resolved(None, gn.UNRESOLVED) for r in out)


def test_position_taken_by_a_fingerprint_is_not_reused():
    # Block 1 has no picks; block 2 is really game 1.
    out = gn.resolve_game_numbers([frozenset(), A], [es(1, A), es(2, B)], 2)
    assert out == [gn.Resolved(None, gn.UNRESOLVED), gn.Resolved(1, "fingerprint")]


def test_two_blocks_with_the_same_number_keep_the_last():
    out = gn.resolve_game_numbers([A, A], [es(1, A)], None)
    assert out == [gn.Resolved(None, gn.DUPLICATE), gn.Resolved(1, "fingerprint")]


def test_end_state_games_reads_draft_and_characters():
    lookup = {"Ahri": 103, "Lee Sin": 64, "LeeSin": 64}
    state = {"seriesState": {"games": [{
        "sequenceNumber": 2, "finished": True,
        "draftActions": [{"type": "pick", "draftable": {"name": "Ahri"}},
                         {"type": "ban", "draftable": {"name": "LeeSin"}}],
        "teams": [{"players": [{"character": {"name": "Lee Sin"}}]}],
    }]}}
    (g,) = gn.end_state_games(state, lookup)
    assert (g.number, g.finished, g.drafted, g.played) == (2, True, {103}, {64})


def test_finished_games_prefers_end_state():
    assert gn.finished_games([es(1, A), es(2, B, finished=False)], None) == 1
    assert gn.finished_games([], {"games": [{"finished": True}] * 3}) == 3
    assert gn.finished_games([], None) is None


# ---------------------------------------------------------------- discards

NOW = datetime(2026, 12, 7, tzinfo=timezone.utc)


def disc(block, number, days_ago=1, attempts=1):
    return Discard(block, number, "no_winner", NOW - timedelta(days=days_ago), attempts)


def test_discard_due_after_a_week_until_max_attempts():
    assert not is_due(disc(1, 1, days_ago=2), retry_all=False, now=NOW)
    assert is_due(disc(1, 1, days_ago=8), retry_all=False, now=NOW)
    assert not is_due(disc(1, 1, days_ago=30, attempts=4), retry_all=False, now=NOW)
    assert is_due(disc(1, 1, days_ago=0, attempts=9), retry_all=True, now=NOW)


def test_series_complete_counts_discards():
    assert series_complete({1, 2}, {3: disc(3, 3)}, 3, retry_all=False, now=NOW)
    assert not series_complete({1, 2}, {}, 3, retry_all=False, now=NOW)
    # A discard of a game that is inserted anyway does not count twice.
    assert not series_complete({1}, {2: disc(2, 1)}, 2, retry_all=False, now=NOW)
    # An unresolved block counts as the fate of one game.
    assert series_complete({1}, {2: disc(2, None)}, 2, retry_all=False, now=NOW)
    # Due for a retry: not complete, so the series is downloaded again.
    assert not series_complete({1, 2}, {3: disc(3, 3, days_ago=8)}, 3, retry_all=False, now=NOW)
    assert not series_complete({1, 2}, {3: disc(3, 3)}, 3, retry_all=True, now=NOW)


# ---------------------------------------------------------------- database

DB_URL = os.environ.get("TEST_DATABASE_URL")
needs_db = pytest.mark.skipif(not DB_URL, reason="TEST_DATABASE_URL not set")
SCHEMA = Path(__file__).resolve().parents[1] / "db" / "schema.sql"


@pytest.fixture
def conn():
    import psycopg
    c = psycopg.connect(DB_URL, autocommit=True)
    assert c.info.dbname.endswith("_test"), "TEST_DATABASE_URL must point at a *_test database"
    c.execute("DROP SCHEMA public CASCADE")
    c.execute("CREATE SCHEMA public")
    c.execute(SCHEMA.read_text(encoding="utf-8"))
    c.close()
    c = psycopg.connect(DB_URL, autocommit=False)   # like get_conn()
    yield c
    c.close()


def add_game(cur, series, number):
    cur.execute("""INSERT INTO games (date, game_type, result, grid_series_id, game_number)
                   VALUES ('2026-12-01', 'OFFICIAL', 'BLUE', %s, %s) RETURNING id""",
                (series, number))
    return cur.fetchone()[0]


def numbers(conn, series):
    with conn.cursor() as cur:
        cur.execute("SELECT game_number FROM games WHERE grid_series_id = %s ORDER BY 1", (series,))
        out = [r[0] for r in cur.fetchall()]
    conn.rollback()
    return out


class FakeRest:
    def __init__(self, blocks):
        self.blocks = blocks

    def get_grid_events(self, series_id):
        return ["events"]

    def get_grid_endstate(self, series_id):
        return None

    def iter_riot_livestats(self, series_id, game_number):
        return iter([{"game": game_number}])

    def get_riot_livestats_fragments(self, series_id):
        return None


class FakeGQL:
    def __init__(self, finished):
        self.finished = finished

    def get_series_state(self, series_id):
        return {"games": [{"finished": True}] * self.finished}


CFG = P.GameProcessingConfig(game_type="OFFICIAL", tournament="T", label="Series",
                             reconcile=False, warn_on_new=False, require_participants=True,
                             discover_teams_from_draft=False, pass_tencent=False)


@pytest.fixture
def fake_flow(monkeypatch):
    """run_series with GRID and the per-game work faked: block k of the feed
    is game k; `outcomes[k]` says what preparing it does."""
    outcomes: dict = {}
    seen: list = []
    open_tx_during_download: list = []

    monkeypatch.setattr(P, "split_grid_series", lambda full: [[k] for k in range(1, len(outcomes) + 1)])
    monkeypatch.setattr(gn, "block_picks", lambda raw: frozenset())

    def prepare(client_rest, series_node, series_id, game_number, raw, *a, **kw):
        import psycopg
        from types import SimpleNamespace
        open_tx_during_download.append(
            prepare.conn.info.transaction_status != psycopg.pq.TransactionStatus.IDLE)
        assert list(kw["riot_livestats"]) == [{"game": game_number}]
        seen.append(game_number)
        o = outcomes[game_number]
        if isinstance(o, Exception):
            raise o
        return SimpleNamespace(game_number=game_number, number_source="positional")

    def write(conn, series_node, series_id, bundle, champ_lookup):
        with conn.cursor() as cur:
            return add_game(cur, int(series_id), bundle.game_number)

    monkeypatch.setattr(P, "prepare_game", prepare)
    monkeypatch.setattr(P, "write_game", write)
    return outcomes, seen, open_tx_during_download, prepare


def run(conn, series, finished, **kw):
    return P.run_series(FakeRest(None), FakeGQL(finished), conn,
                        {"id": str(series), "startTimeScheduled": "2026-12-01T00:00:00Z"},
                        None, {}, label="Series", cfg_for_game=lambda n: CFG, **kw)


@needs_db
def test_run_series_commits_each_game_and_records_discards(conn, fake_flow):
    outcomes, seen, open_tx, prepare = fake_flow
    prepare.conn = conn
    outcomes.update({1: None, 2: P.GameDiscarded("no_winner", "no winner"), 3: None})
    r = run(conn, 500, 3)
    assert (r.games_new, r.games_discarded, r.inserted_numbers) == (2, 1, {1, 3})
    # Committed: a new connection sees them.
    import psycopg
    with psycopg.connect(DB_URL) as other:
        assert [x[0] for x in other.execute(
            "SELECT game_number FROM games ORDER BY 1").fetchall()] == [1, 3]
        assert other.execute("SELECT block_number, reason FROM discarded_games").fetchall() \
            == [(2, "no_winner")]
    # No transaction open while "downloading".
    assert open_tx == [False, False, False]


@needs_db
def test_series_with_a_known_discard_is_not_downloaded_again(conn, fake_flow):
    outcomes, seen, _, prepare = fake_flow
    prepare.conn = conn
    outcomes.update({1: None, 2: P.GameDiscarded("no_winner", "no winner")})
    run(conn, 501, 2)
    seen.clear()
    r = run(conn, 501, 2)
    assert r.skipped and seen == []
    # --retry-discarded tries the discarded game again (and only that one).
    outcomes[2] = None
    r = run(conn, 501, 2, retry_discarded=True)
    assert seen == [2] and r.inserted_numbers == {2}
    assert numbers(conn, 501) == [1, 2]
    with conn.cursor() as cur:
        cur.execute("SELECT count(*) FROM discarded_games")
        assert cur.fetchone()[0] == 0    # cleared once inserted
    conn.rollback()


@needs_db
def test_atomic_mode_commits_nothing(conn, fake_flow):
    outcomes, _, _, prepare = fake_flow
    prepare.conn = conn
    outcomes.update({1: None, 2: None})
    with conn.transaction():
        run(conn, 502, 2, atomic=True)
        assert numbers_in_tx(conn, 502) == [1, 2]
        raise_rollback()


def numbers_in_tx(conn, series):
    with conn.cursor() as cur:
        cur.execute("SELECT game_number FROM games WHERE grid_series_id = %s ORDER BY 1", (series,))
        return [r[0] for r in cur.fetchall()]


def raise_rollback():
    import psycopg
    raise psycopg.Rollback()


# ---------------------------------------------------------------- reprocess

@pytest.fixture
def stored(conn):
    """Series 600 and 601, three games each, committed."""
    with conn.cursor() as cur:
        ids = {(s, n): add_game(cur, s, n) for s in (600, 601) for n in (1, 2, 3)}
    conn.commit()
    return ids


def affected(ids, series, nums):
    from src.maintenance.reprocess import AffectedGame
    return [AffectedGame(ids[(series, n)], series, n, "OFFICIAL", None, None, "series")
            for n in nums]


def fake_reprocess(monkeypatch, plan):
    """plan[series] = numbers it reinserts, or an exception to raise."""
    from src.maintenance import reprocess as R

    def reprocess_series(client_rest, client_gql, conn, node, role_cache, champ_lookup):
        what = plan[int(node["id"])]
        if isinstance(what, Exception):
            raise what
        result = P.SeriesResult()
        with conn.cursor() as cur:
            for n in what:
                add_game(cur, int(node["id"]), n)
                result.inserted_numbers.add(n)
        return result

    monkeypatch.setattr(R, "reprocess_series", reprocess_series)
    monkeypatch.setattr(R, "fetch_series_node", lambda gql, sid: {"id": str(sid)})
    return R


@needs_db
def test_reprocess_commits_a_series_that_comes_back_whole(conn, stored, monkeypatch):
    R = fake_reprocess(monkeypatch, {600: [1, 2, 3]})
    stats = R.repair(conn, None, None, affected(stored, 600, [1, 2, 3]),
                     role_cache=None, champ_lookup={})
    assert (stats.series_processed, stats.games_reinserted, stats.errors) == (1, 3, 0)
    assert numbers(conn, 600) == [1, 2, 3]


@needs_db
def test_reprocess_rolls_back_a_partial_series(conn, stored, monkeypatch):
    R = fake_reprocess(monkeypatch, {600: [1, 3]})
    stats = R.repair(conn, None, None, affected(stored, 600, [1, 2, 3]),
                     role_cache=None, champ_lookup={})
    assert (stats.series_rolled_back, stats.games_deleted) == (1, 0)
    with conn.cursor() as cur:
        cur.execute("SELECT id FROM games WHERE grid_series_id = 600 ORDER BY game_number")
        assert [r[0] for r in cur.fetchall()] == [stored[(600, n)] for n in (1, 2, 3)]
    conn.rollback()


@needs_db
def test_reprocess_allow_loss_commits_anyway(conn, stored, monkeypatch):
    R = fake_reprocess(monkeypatch, {600: [1, 3]})
    stats = R.repair(conn, None, None, affected(stored, 600, [1, 2, 3]),
                     role_cache=None, champ_lookup={}, allow_loss=True)
    assert (stats.series_processed, stats.games_reinserted) == (1, 2)
    assert numbers(conn, 600) == [1, 3]


@needs_db
def test_reprocess_failure_in_the_second_series_keeps_the_first(conn, stored, monkeypatch):
    R = fake_reprocess(monkeypatch, {600: [1, 2, 3], 601: RuntimeError("GRID down")})
    stats = R.repair(conn, None, None,
                     affected(stored, 600, [1, 2, 3]) + affected(stored, 601, [1, 2, 3]),
                     role_cache=None, champ_lookup={})
    assert (stats.series_processed, stats.series_rolled_back) == (1, 1)
    assert numbers(conn, 600) == [1, 2, 3]
    with conn.cursor() as cur:
        cur.execute("SELECT id FROM games WHERE grid_series_id = 601 ORDER BY game_number")
        assert [r[0] for r in cur.fetchall()] == [stored[(601, n)] for n in (1, 2, 3)]
    conn.rollback()


@needs_db
def test_reprocess_backup_writes_the_rows(conn, stored, monkeypatch, tmp_path):
    R = fake_reprocess(monkeypatch, {600: [2]})
    R.repair(conn, None, None, affected(stored, 600, [2]), role_cache=None,
             champ_lookup={}, backup_dir=tmp_path)
    import json
    data = json.loads((tmp_path / "600.json").read_text(encoding="utf-8"))
    assert [g["id"] for g in data["games"]] == [stored[(600, 2)]]
