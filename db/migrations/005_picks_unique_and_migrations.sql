-- 005: one pick per (game, player) + migration bookkeeping table.
-- Apply: python -m src.maintenance.migrate   (records it in schema_migrations)
-- Fresh installs already get both from db/schema.sql.
BEGIN;

-- Refuse to add the constraint over dirty data: list the offenders instead of
-- letting ALTER TABLE fail with a bare "could not create unique index".
DO $$
DECLARE
    dupes INTEGER;
BEGIN
    SELECT count(*) INTO dupes FROM (
        SELECT game_id, player_id FROM picks
        GROUP BY game_id, player_id HAVING count(*) > 1
    ) d;
    IF dupes > 0 THEN
        RAISE EXCEPTION '005: % (game_id, player_id) pairs have duplicate picks. '
            'Find them with: SELECT game_id, player_id, count(*) FROM picks '
            'GROUP BY 1, 2 HAVING count(*) > 1;', dupes;
    END IF;
END $$;

ALTER TABLE picks
    ADD CONSTRAINT picks_game_player_key UNIQUE (game_id, player_id);

CREATE TABLE IF NOT EXISTS schema_migrations (
    filename    VARCHAR(255) PRIMARY KEY,
    applied_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMIT;
