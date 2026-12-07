"""Which real game of the series each block of the GRID feed is.

`split_grid_series` cuts the series' event feed into blocks, one per game it
detects. The block's position used to be its `game_number`, but a remake, a
repeated draft or a feed reconnection adds a block (or loses one), and then
every later game is shifted: its Riot summary and livestats are downloaded
for the wrong game and the data of two games gets mixed.

GRID's end-state (`seriesState.games[]`) has the real number of each game
(`sequenceNumber`) with its draft and the champions played, so each block is
matched against it, in this order:

1. `fingerprint`: the block's 10 picks are exactly the picks (or the
   champions played) of one game of the end-state -> that game's number.
2. `positional`: no fingerprint, but the series has as many blocks as
   finished games -> the position, as before. The extractor then checks the
   champions of the Riot data downloaded for that number against the block's
   draft (`positional_verified`), or marks it `positional_unverified` when
   there is nothing to compare.
3. Otherwise the block is not inserted: `game_number_unresolved`. And if two
   blocks end up with the same number (a remake split in two), the last one
   wins and the others are `duplicate_game_number`.
"""

from __future__ import annotations

from dataclasses import dataclass

from grid_minion.observers import DraftObserver, GameEventProcessor

FINGERPRINT = "fingerprint"
POSITIONAL = "positional"
POSITIONAL_VERIFIED = "positional_verified"
POSITIONAL_UNVERIFIED = "positional_unverified"

UNRESOLVED = "game_number_unresolved"
DUPLICATE = "duplicate_game_number"
MISMATCH = "game_number_mismatch"


@dataclass(frozen=True)
class EndStateGame:
    number: int
    finished: bool
    drafted: frozenset[int]   # champion ids picked in GRID's draftActions
    played: frozenset[int]    # champion ids of the players' characters


@dataclass(frozen=True)
class Resolved:
    number: int | None
    source: str               # FINGERPRINT | POSITIONAL, or a discard reason


def block_picks(raw_game: list) -> frozenset[int]:
    """Champion ids picked in a block of the feed (DraftObserver only, cheap)."""
    proc = GameEventProcessor()
    draft = DraftObserver()
    proc.attach(draft)
    proc.process_bundle(grid_livestats=raw_game)
    data = draft.get_draft()
    return frozenset(
        p["id"]
        for side in ("fp", "sp")
        for p in (data.get(side) or {}).get("picks") or []
        if p and p.get("id") is not None
    )


def _ids(names, champ_lookup: dict[str, int]) -> frozenset[int]:
    out = set()
    for name in names:
        cid = champ_lookup.get(name) if name else None
        if cid is not None:
            out.add(cid)
    return frozenset(out)


def end_state_games(grid_state: dict | None, champ_lookup: dict[str, int]) -> list[EndStateGame]:
    """The games of GRID's end-state, with their champions as ids."""
    if not grid_state:
        return []
    root = grid_state.get("seriesState", grid_state)
    out = []
    for game in root.get("games") or []:
        try:
            number = int(game.get("sequenceNumber"))
        except (TypeError, ValueError):
            continue
        drafted = _ids(((a.get("draftable") or {}).get("name")
                        for a in game.get("draftActions") or [] if a.get("type") == "pick"),
                       champ_lookup)
        played = _ids(((p.get("character") or {}).get("name")
                       for t in game.get("teams") or [] for p in t.get("players") or []),
                      champ_lookup)
        out.append(EndStateGame(number, bool(game.get("finished")), drafted, played))
    return out


def resolve_game_numbers(blocks: list[frozenset[int]], end_state: list[EndStateGame],
                         finished: int | None) -> list[Resolved]:
    """The real number of each block (see the module docstring).

    `blocks`: each block's picked champion ids. `finished`: how many games of
    the series are finished (None when GRID could not say).
    """
    out: list[Resolved] = []
    for i, picks in enumerate(blocks):
        match = None
        if len(picks) == 10:
            candidates = {g.number for g in end_state if picks in (g.drafted, g.played)}
            if len(candidates) == 1:
                match = Resolved(candidates.pop(), FINGERPRINT)
        out.append(match or Resolved(None, ""))

    taken = {r.number for r in out if r.source == FINGERPRINT}
    counts_match = finished is None or len(blocks) == finished
    for i, r in enumerate(out):
        if r.source:
            continue
        position = i + 1
        if counts_match and position not in taken:
            out[i] = Resolved(position, POSITIONAL)
        else:
            out[i] = Resolved(None, UNRESOLVED)

    # Two blocks with the same number: the last one wins.
    last = {}
    for i, r in enumerate(out):
        if r.number is not None:
            last[r.number] = i
    for i, r in enumerate(out):
        if r.number is not None and last[r.number] != i:
            out[i] = Resolved(None, DUPLICATE)
    return out


def finished_games(end_state: list[EndStateGame], series_state: dict | None) -> int | None:
    """How many games of the series are finished: from the end-state, else from
    the live series state; None when neither says."""
    if end_state:
        return sum(1 for g in end_state if g.finished)
    if series_state and series_state.get("games") is not None:
        return sum(1 for g in series_state["games"] if g.get("finished"))
    return None
