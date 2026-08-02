-- Repair: "Jade" champion ids (60xxx) stored in drafts
--
-- Data Dragon 16.15.1 added 60 `Jade_*` entries (LoL Classic reskins) that
-- repeat the base champion's display name with key = 60000 + base_key
-- (`Jade_Ezreal` -> name "Ezreal", key 60081). grid-minion <= 0.4.4 let those
-- entries overwrite the base champion in its display-name index, so
-- DraftObserver emitted the 60xxx id and `insert_draft` stored it verbatim.
--
-- `picks.champ_id` is NOT affected (it resolves through the `champions` table,
-- where refresh_champions already skips `Jade_*`). What is affected:
--   1. drafts.ban1..10 / pick1..10 hold 60xxx ids.
--   2. picks.pick_order is NULL for those champions (the draft id never
--      matched the pick id in pick_order_for).
--
-- This script fixes both in place, with no re-download. It does NOT cover the
-- scrims that lost their draft entirely (draft_id NULL,
-- stats->meta->>draft_missing_reason = 'draft_mismatch'): that data was never
-- stored and has to be re-extracted with
-- `python -m src.maintenance.reprocess --only mismatch --apply`.
--
-- Run once, against loldata, AFTER upgrading grid-minion to >= 0.4.5:
--   psql -U <user> -d loldata -f db/repair/2026-08-02_jade_champion_ids.sql

\set ON_ERROR_STOP on

-- ---------------------------------------------------------------------------
-- 1. Diagnosis (before touching anything)
-- ---------------------------------------------------------------------------

-- Contaminated drafts and the extraction window they came from. created_at,
-- not date: the damage tracks when the game was extracted, not when it was
-- played. GREATEST ignores NULLs, so skipped bans do not hide a bad slot.
SELECT count(*)            AS contaminated_drafts,
       min(g.created_at)   AS first_extraction,
       max(g.created_at)   AS last_extraction,
       min(g.date)         AS oldest_game_played
FROM drafts d
JOIN games g ON g.draft_id = d.id
WHERE GREATEST(d.ban1, d.ban2, d.ban3, d.ban4, d.ban5,
               d.ban6, d.ban7, d.ban8, d.ban9, d.ban10,
               d.pick1, d.pick2, d.pick3, d.pick4, d.pick5,
               d.pick6, d.pick7, d.pick8, d.pick9, d.pick10) >= 60000;

-- Every 60xxx id present, with the base champion it maps to. `name` must be
-- NOT NULL in every row before applying section 2.
SELECT v.cid, v.cid - 60000 AS base_id, c.name, count(*) AS slots
FROM drafts d
CROSS JOIN LATERAL (VALUES (d.ban1), (d.ban2), (d.ban3), (d.ban4), (d.ban5),
                           (d.ban6), (d.ban7), (d.ban8), (d.ban9), (d.ban10),
                           (d.pick1), (d.pick2), (d.pick3), (d.pick4), (d.pick5),
                           (d.pick6), (d.pick7), (d.pick8), (d.pick9), (d.pick10)
                   ) AS v(cid)
LEFT JOIN champions c ON c.id = v.cid - 60000
WHERE v.cid >= 60000
GROUP BY v.cid, c.name
ORDER BY v.cid;

-- Scrims that lost the draft (out of scope here — listed so the number is on
-- the table before deciding to re-extract them).
SELECT date_trunc('month', g.created_at) AS extraction_month, count(*) AS scrims
FROM games g
WHERE g.game_type = 'SCRIM'
  AND g.draft_id IS NULL
  AND g.stats->'meta'->>'draft_missing_reason' = 'draft_mismatch'
GROUP BY 1
ORDER BY 1;

-- ---------------------------------------------------------------------------
-- 2. Fix the ids in `drafts` (20 slots)
-- ---------------------------------------------------------------------------

BEGIN;

DO $$
DECLARE
    col text;
    n   bigint;
    total bigint := 0;
BEGIN
    FOREACH col IN ARRAY ARRAY['ban1', 'ban2', 'ban3', 'ban4', 'ban5',
                               'ban6', 'ban7', 'ban8', 'ban9', 'ban10',
                               'pick1', 'pick2', 'pick3', 'pick4', 'pick5',
                               'pick6', 'pick7', 'pick8', 'pick9', 'pick10']
    LOOP
        -- The EXISTS is the safety net: only ids that land on a real champion
        -- are converted. Anything else stays put and shows up in section 4.
        EXECUTE format(
            'UPDATE drafts SET %1$I = %1$I - 60000 '
            ' WHERE %1$I >= 60000 '
            '   AND EXISTS (SELECT 1 FROM champions c WHERE c.id = %1$I - 60000)',
            col);
        GET DIAGNOSTICS n = ROW_COUNT;
        total := total + n;
    END LOOP;
    RAISE NOTICE 'Slots fixed: %', total;
END $$;

-- ---------------------------------------------------------------------------
-- 3. Backfill picks.pick_order
-- ---------------------------------------------------------------------------
-- With the ids fixed, the global order is derivable from the draft position
-- plus the first-pick team. Same maps as FP_PICK_ORDER / SP_PICK_ORDER in
-- src/extraction/_persistence.py: FP -> 1,4,5,8,9 and SP -> 2,3,6,7,10.
-- A champion cannot be picked twice in the same game, so matching by champ_id
-- is unambiguous; the `grp` condition is belt and braces.

UPDATE picks pk
   SET pick_order = s.slot
  FROM games g
  JOIN drafts d ON d.id = g.draft_id
  CROSS JOIN LATERAL (VALUES
        (1,  d.pick1,  'FP'), (4,  d.pick2,  'FP'), (5,  d.pick3,  'FP'),
        (8,  d.pick4,  'FP'), (9,  d.pick5,  'FP'),
        (2,  d.pick6,  'SP'), (3,  d.pick7,  'SP'), (6,  d.pick8,  'SP'),
        (7,  d.pick9,  'SP'), (10, d.pick10, 'SP')
       ) AS s(slot, champ_id, grp)
 WHERE pk.game_id = g.id
   AND pk.pick_order IS NULL
   AND d.first_pick_team_id IS NOT NULL
   AND s.champ_id = pk.champ_id
   AND s.grp = CASE
                 WHEN (CASE WHEN pk.side = 'BLUE' THEN g.team1_id ELSE g.team2_id END)
                      = d.first_pick_team_id THEN 'FP'
                 ELSE 'SP'
               END;

COMMIT;

-- ---------------------------------------------------------------------------
-- 4. Verification (both must come back empty / zero)
-- ---------------------------------------------------------------------------

SELECT count(*) AS drafts_still_contaminated
FROM drafts d
WHERE GREATEST(d.ban1, d.ban2, d.ban3, d.ban4, d.ban5,
               d.ban6, d.ban7, d.ban8, d.ban9, d.ban10,
               d.pick1, d.pick2, d.pick3, d.pick4, d.pick5,
               d.pick6, d.pick7, d.pick8, d.pick9, d.pick10) >= 60000;

-- Draft slots pointing at a champion that is not in the catalog.
SELECT count(*) AS unknown_champion_slots
FROM drafts d
CROSS JOIN LATERAL (VALUES (d.ban1), (d.ban2), (d.ban3), (d.ban4), (d.ban5),
                           (d.ban6), (d.ban7), (d.ban8), (d.ban9), (d.ban10),
                           (d.pick1), (d.pick2), (d.pick3), (d.pick4), (d.pick5),
                           (d.pick6), (d.pick7), (d.pick8), (d.pick9), (d.pick10)
                   ) AS v(cid)
WHERE v.cid IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM champions c WHERE c.id = v.cid);

-- Remaining picks without order (expected: games with no draft or without a
-- known first-pick team).
SELECT count(*) AS picks_without_order
FROM picks pk
JOIN games g ON g.id = pk.game_id
WHERE pk.pick_order IS NULL
  AND g.game_type IN ('OFFICIAL', 'SCRIM');
