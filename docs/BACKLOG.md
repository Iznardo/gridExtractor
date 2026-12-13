# Backlog

Views taken out of the scouting UI until they are redesigned. The API and the
position packages still produce their data, so they can come back without
backend work.

## Support → Roams map (on hold)

**Why it was removed:** one line per roam on the map is unreadable and doesn't
answer a coach's question. Most roams are vision trips: for UCAM, 101 of 184
roams end in a ward and only 36 in a kill or assist.

**What we want instead (not decided yet):**

- **Flow map**: one arrow from the support's lane to each zone it roams to
  (mid, top, river, enemy jungle…). The arrow is as thick as the number of
  roams, and is labelled with the count, the usual minute and how many roams
  end in a kill or assist versus only a ward. Plays and vision trips go in
  separate views, with the 0–7 / 7–15 / 15+ phase filter.
- **Or a timeline by minute**: minute on x and destination on y, with plays
  marked apart from wards. It answers "when does the support leave lane".

**Data already there:** `GET /scouting/support-openings` → `games[].support.roams`
(`target`, `target_kind`, `t_enter`/`t_exit`, `phase`, `result`,
`with_jungler_s`, `next_objective`, `from_base`, `path`). The frontend hook
`useSupportOpenings` and the `Roam`/`SupportGame` types are kept in
`frontend/src/api/positions.ts`.

## Jungle → Typical routes (on hold)

**Why it was removed:** it grouped games by their first three camps and drew an
average route. With the data we have, it didn't help.

**Ideas for the redesign:**

- **Where is he at minute X**: a 1:30–4:00 time slider showing where the
  jungler usually is at that second across every game (heat), and what he is
  doing (farming, ganking, scuttle). It shows when and where the danger is.
- **Clear families**: a table of the 3–4 clear families (3 camps, full clear
  from red, full clear from blue…), with games per side, where and when each
  clear ends, and what comes next (gank which lane, scuttle, reset). Clicking a
  family shows it on the map.

**Data already there:** `GET /scouting/jungle-pathing` → `games[].jungler`
(`first_clear`, `camps`, `clear_end`, `path`).
