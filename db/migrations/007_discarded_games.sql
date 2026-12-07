-- 007: games of the GRID feed that were deliberately not inserted.
-- Apply: python -m src.maintenance.migrate
-- Fresh installs get the table from db/schema.sql.
--
-- Without it, a game discarded on purpose (empty draft, no winner, its real
-- number could not be worked out...) looked the same as one that is missing,
-- so its series never counted as complete and was downloaded again on every
-- run. With it, every game of the series has a known fate: inserted, or
-- discarded here with the reason. Discards are retried on their own after a
-- few days (GRID data sometimes arrives late) or with --retry-discarded.
BEGIN;

CREATE TABLE IF NOT EXISTS discarded_games (
    grid_series_id  BIGINT NOT NULL,
    block_number    SMALLINT NOT NULL,      -- position of the game in GRID's feed (1-based)
    game_number     SMALLINT,               -- real number, NULL when it could not be resolved
    game_type       VARCHAR(20) NOT NULL CHECK (game_type IN ('OFFICIAL','SCRIM')),
    reason          VARCHAR(40) NOT NULL,
    detail          TEXT,
    first_seen      TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_tried      TIMESTAMPTZ NOT NULL DEFAULT now(),
    attempts        INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (grid_series_id, block_number)
);

COMMIT;
