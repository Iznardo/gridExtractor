-- 006: position data per game (grid-minion captures) and precomputed
-- scouting packages.
-- Apply: python -m src.maintenance.migrate
-- Fresh installs get both tables from db/schema.sql.
BEGIN;

-- One capture per game: positions (1 per second) + event log, gzip JSON
-- (~100 KB). Source of truth for the scouting packages: they can be
-- recomputed from here without downloading anything from GRID.
CREATE TABLE IF NOT EXISTS game_captures (
    game_id     INTEGER PRIMARY KEY REFERENCES games(id),
    schema      VARCHAR(40) NOT NULL,
    data        BYTEA NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Scouting packages computed from the capture (level_one, jungle_pathing,
-- support_openings, proximity, ...). `version` = package schema + cell map
-- version: rows with an old version are recomputed by
-- `python -m src.maintenance.recompute_packages`.
CREATE TABLE IF NOT EXISTS game_packages (
    game_id     INTEGER NOT NULL REFERENCES games(id),
    package     VARCHAR(40) NOT NULL,
    version     VARCHAR(120) NOT NULL,
    data        JSONB NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (game_id, package)
);

COMMIT;
