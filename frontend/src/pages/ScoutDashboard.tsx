import { Fragment, useMemo, useState } from "react";
import { ExternalLink } from "lucide-react";

import {
  useChampionPresence,
  useGames,
  usePlayerShares,
  useRolePicks,
  useScouting,
} from "../api/hooks";
import type { StatsFilters } from "../api/hooks";
import { useProximity, useSupportExits, useVision, type PosFilters } from "../api/positions";
import { RiftMap, type MapPoint } from "../components/RiftMap";
import { SIDE_COLOR, WARD_TYPE_LABEL, clock } from "./positions/format";
import { MediumBox, ScoutingSkeleton } from "../components/ChampionPool";
import { ROLE_LABELS, type Role } from "../lib/roles";
import { ChampIcon } from "../components/icons";
import { Radar } from "../components/Radar";
import { daysAgoISO, effectiveSince } from "../lib/date";
import { GameDetail } from "./GameDetail";
import { aggAsScoutPlayers, buildAggregate, seriesBlocks, type Series } from "./scouting/aggregate";
import "./scrims.css"; // reuses card/table/collapsible-block styles
import "./scouting.css";
import { ExpandRow } from "../components/Expand";
import "./positions/positions.css"; // segmented controls

/** Draft order filter for the draft sections: all games, or only the games
 *  where the team had first pick / second pick. */
type PickPhase = "" | "first" | "second";
type DashProps = { teamId: number; dateFrom?: string; dateTo?: string };

const RECENT_DAYS = 14;
const GAMES_LIMIT = 40; // enough to cover the 5 most recent series (Bo5 = 5 games)
const OFFICIAL = "OFFICIAL";
const ROLES: Role[] = ["TOP", "JUNGLE", "MID", "ADC", "SUPPORT"];
const ROLE_SHORT: Record<Role, string> = {
  TOP: "TOP", JUNGLE: "JNG", MID: "MID", ADC: "ADC", SUPPORT: "SUP",
};

// ---- #1 Latest picks (2 weeks, aggregate of all sources) ----

function RecentPicks({
  teamId, dateFrom, dateTo,
}: { teamId: number; dateFrom?: string; dateTo?: string }) {
  const effectiveFrom = effectiveSince(dateFrom, RECENT_DAYS);
  const filtered = effectiveFrom !== daysAgoISO(RECENT_DAYS) || dateTo != null;
  const { data: pool } = useScouting(teamId, { dateFrom: effectiveFrom, dateTo });
  const players = useMemo(
    () => (pool ? aggAsScoutPlayers(buildAggregate(pool)) : []),
    [pool],
  );
  if (!pool) return <ScoutingSkeleton />;
  if (players.length === 0)
    return (
      <p className="scr-empty muted">
        No games in {filtered ? "this range." : `the last ${RECENT_DAYS} days.`}
      </p>
    );
  return <MediumBox players={players} />;
}

// ---- #2 Latest series (official, collapsible) ----

function ChampRow({
  champs,
  size = 22,
}: {
  champs: { id: number; name: string | null }[];
  size?: number;
}) {
  return (
    <div className="scr-champ-row">
      {champs.map((c, i) => (
        <ChampIcon key={i} id={c.id} name={c.name ?? `#${c.id}`} size={size} />
      ))}
    </div>
  );
}

function SeriesTable({ s }: { s: Series }) {
  const [open, setOpen] = useState<Set<number>>(new Set());

  function toggle(gameId: number) {
    setOpen((prev) => {
      const n = new Set(prev);
      if (n.has(gameId)) n.delete(gameId); else n.add(gameId);
      return n;
    });
  }

  return (
    <table className="scr-table scr-block-table">
      <thead>
        <tr>
          <th aria-label="expand" />
          <th>G</th><th>Side</th><th>Res</th><th>Our comp</th><th>Rival</th>
        </tr>
      </thead>
      <tbody>
        {s.games.map((g) => {
          const isOpen = open.has(g.game.game_id);
          return (
            <Fragment key={g.game.game_id}>
              <tr
                className="scr-block-row"
                onClick={() => toggle(g.game.game_id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(g.game.game_id); }
                }}
                tabIndex={0}
                role="button"
                aria-expanded={isOpen}
              >
                <td className="scr-caret" aria-hidden="true">{isOpen ? "▾" : "▸"}</td>
                <td>{g.game.game_number ?? "—"}</td>
                <td><span className={"pill " + g.our_side}>{g.our_side}</span></td>
                <td><span className={g.won ? "scr-wr-pos" : "scr-wr-neg"}>{g.won ? "W" : "L"}</span></td>
                <td><ChampRow champs={g.our_champs} /></td>
                <td><ChampRow champs={g.rival_champs} size={20} /></td>
              </tr>
              <ExpandRow open={isOpen} className="scr-block-detail-row" colSpan={6}>
                <GameDetail
                  gameId={g.game.game_id}
                  team1={g.game.team1 ?? undefined}
                  team2={g.game.team2 ?? undefined}
                />
              </ExpandRow>
            </Fragment>
          );
        })}
      </tbody>
    </table>
  );
}

function RecentSeries({
  teamId, dateFrom, dateTo,
}: { teamId: number; dateFrom?: string; dateTo?: string }) {
  const { data: games, isFetching } = useGames({
    team_id: teamId,
    game_type: "OFFICIAL",
    date_from: dateFrom,
    date_to: dateTo,
    limit: GAMES_LIMIT,
  });
  const all = useMemo(
    () => (games ? seriesBlocks(games, teamId).slice(0, 5) : []),
    [games, teamId],
  );
  const [open, setOpen] = useState<Set<string>>(new Set());

  // Series record (you win the series by winning the majority of its games).
  const wins = all.filter((s) => s.wins * 2 > s.total).length;
  const losses = all.length - wins;

  const header = (
    <div className="scout-series-head">
      <h2 className="scr-h3">Last 5 official series</h2>
      {all.length > 0 && (
        <strong className={"scout-series-rec " + (wins >= losses ? "scr-wr-pos" : "scr-wr-neg")}>
          {wins}W {losses}L
        </strong>
      )}
    </div>
  );

  function toggle(k: string) {
    setOpen((prev) => {
      const n = new Set(prev);
      if (n.has(k)) n.delete(k); else n.add(k);
      return n;
    });
  }

  if (isFetching && !games) return <>{header}<ScoutingSkeleton /></>;
  if (all.length === 0) return <>{header}<p className="scr-empty muted">No official games.</p></>;

  return (
    <>
      {header}
      <div className="scr-card">
      <table className="scr-table scr-blocks-table">
        <thead>
          <tr>
            <th aria-label="expand" />
            <th>Day</th><th>Patch</th><th>Rival</th><th>Result</th>
          </tr>
        </thead>
        <tbody>
          {all.map((s) => {
            const isOpen = open.has(s.key);
            const losses = s.total - s.wins;
            return (
              <Fragment key={s.key}>
                <tr
                  className="scr-block-row"
                  onClick={() => toggle(s.key)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(s.key); }
                  }}
                  tabIndex={0}
                  role="button"
                  aria-expanded={isOpen}
                >
                  <td className="scr-caret" aria-hidden="true">{isOpen ? "▾" : "▸"}</td>
                  <td>{s.date}</td>
                  <td>{s.version ?? "—"}</td>
                  <td className="scr-team-cell">{s.rival?.tag ?? s.rival?.name ?? "(?)"}</td>
                  <td>
                    <strong className={s.wins >= losses ? "scr-wr-pos" : "scr-wr-neg"}>
                      {s.wins}W {losses}L
                    </strong>
                  </td>
                </tr>
                <ExpandRow open={isOpen} className="scr-block-detail-row" colSpan={5}>
                  <SeriesTable s={s} />
                </ExpandRow>
              </Fragment>
            );
          })}
        </tbody>
      </table>
      </div>
    </>
  );
}

// ---- #4 Most-banned in phase 1, by the team and against it (official) ----

function PhaseOneBans({
  teamId, dateFrom, dateTo, pickPhase, by,
}: DashProps & { pickPhase: PickPhase; by: boolean }) {
  const filters: StatsFilters = {
    team_id: teamId, game_types: OFFICIAL, date_from: dateFrom, date_to: dateTo,
    pick_phase: pickPhase || undefined,
  };
  const { data } = useChampionPresence(filters);
  const top = useMemo(() => {
    const count = (r: { banned_by_p1: number; banned_vs_p1: number }) => (by ? r.banned_by_p1 : r.banned_vs_p1);
    return (data ?? [])
      .map((r) => ({ r, n: count(r) }))
      .filter((x) => x.n > 0)
      .sort((a, b) => b.n - a.n)
      .slice(0, 8);
  }, [data, by]);
  if (!data) return <ScoutingSkeleton />;
  if (top.length === 0) return <p className="scr-empty muted">No phase 1 bans in these games.</p>;
  return (
    <div className="scout-ban-list">
      {top.map(({ r, n }) => (
        <div key={r.champ_id} className="scout-ban"
             title={`${r.champ_name ?? r.champ_id}: banned ${n} times in phase 1 ${by ? "by them" : "against them"}`}>
          <ChampIcon id={r.champ_id} name={r.champ_name ?? `#${r.champ_id}`} size={40} />
          <span className="scout-ban-count">{n}</span>
        </div>
      ))}
    </div>
  );
}

// ---- #5 % counterpick per role (official) ----

function CounterRate({
  teamId, dateFrom, dateTo, pickPhase,
}: DashProps & { pickPhase: PickPhase }) {
  const filters: StatsFilters = {
    team_id: teamId, game_types: OFFICIAL, date_from: dateFrom, date_to: dateTo,
    pick_phase: pickPhase || undefined,
  };
  const { data: blind } = useRolePicks("blind", filters);
  const { data: counter } = useRolePicks("counter", filters);
  const rows = useMemo(() => {
    if (!blind || !counter) return null;
    const sum = (arr: { games: number }[] | undefined) => (arr ?? []).reduce((s, e) => s + e.games, 0);
    return ROLES.map((role) => {
      const c = sum(counter[role]);
      const total = sum(blind[role]) + c;
      return { role, counter: c, total, pct: total ? Math.round((100 * c) / total) : null };
    });
  }, [blind, counter]);

  if (!rows) return <ScoutingSkeleton />;
  if (rows.every((r) => r.total === 0))
    return <p className="scr-empty muted">No pick order data.</p>;

  return (
    <div className="scout-counter">
      {rows.map((r) => (
        <div key={r.role} className="scout-counter-row">
          <span className="scout-counter-role">{ROLE_LABELS[r.role]}</span>
          <div className="scout-counter-track" aria-hidden="true">
            <div className="scout-counter-fill" style={{ width: `${r.pct ?? 0}%` }} />
          </div>
          <span className="scout-counter-val">
            {r.pct == null ? "—" : `${r.pct}%`}
            <span className="muted scr-sub"> ({r.total})</span>
          </span>
        </div>
      ))}
    </div>
  );
}

// ---- #6 Gold% / damage% per player, and how close jungler and support play to each (official) ----

const PROX_PHASES = ["0-7", "7-15", "15+"] as const;
type ProxPhase = (typeof PROX_PHASES)[number];

function SharesRadar({ teamId, dateFrom, dateTo }: DashProps) {
  const { data } = usePlayerShares(teamId, { gameTypes: OFFICIAL, dateFrom, dateTo });
  const { data: prox } = useProximity({ teamId, dateFrom, dateTo, gameTypes: OFFICIAL });
  const [phase, setPhase] = useState<ProxPhase>("0-7");
  if (!data) return <ScoutingSkeleton />;
  if (data.length === 0) return <p className="scr-empty muted">No gold/damage data.</p>;

  // Share of the phase that the jungler (or the support) spends near each player.
  const near = (who: "JUNGLE" | "SUPPORT", role: string): string => {
    if (role === who) return "";
    const v = prox?.summary.players[who]?.phases.find((p) => p.phase === phase)?.near[role];
    return v == null ? "—" : `${Math.round(v * 100)}%`;
  };

  const axes = data.map((d) => ROLE_SHORT[d.role as Role] ?? d.role);
  return (
    <div className="scout-radar-wrap">
      <Radar
        axes={axes}
        series={[
          { label: "Gold %", color: "var(--amber)", values: data.map((d) => d.gold_pct ?? 0) },
          { label: "Damage %", color: "var(--blue)", values: data.map((d) => d.dmg_pct ?? 0) },
        ]}
      />
      <div className="scout-shares">
        <div className="pos-seg" role="group" aria-label="Proximity phase">
          <span className="pos-seg-label">Proximity</span>
          {PROX_PHASES.map((p) => (
            <button key={p} type="button" aria-pressed={phase === p} onClick={() => setPhase(p)}>
              {p.replace("-", "–")}
            </button>
          ))}
        </div>
        <table className="scr-table scout-radar-table">
          <thead>
            <tr>
              <th>Role</th><th>Player</th>
              <th className="scr-num">Gold%</th><th className="scr-num">Damage%</th>
              <th className="scr-num" title="Share of the phase the jungler spends near this player">Near jungler</th>
              <th className="scr-num" title="Share of the phase the support spends near this player">Near support</th>
            </tr>
          </thead>
          <tbody>
            {data.map((d) => (
              <tr key={d.role}>
                <td>{ROLE_LABELS[d.role as Role] ?? d.role}</td>
                <td className="scr-team-cell">{d.player ?? "—"}</td>
                <td className="scr-num">{d.gold_pct?.toFixed(1) ?? "—"}</td>
                <td className="scr-num">{d.dmg_pct?.toFixed(1) ?? "—"}</td>
                <td className="scr-num">{prox ? near("JUNGLE", d.role) : "…"}</td>
                <td className="scr-num">{prox ? near("SUPPORT", d.role) : "…"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <EarlyWards teamId={teamId} dateFrom={dateFrom} dateTo={dateTo} />
    </div>
  );
}

// ---- #7 Where they ward early (official) ----

type WardSet = "lvl1" | "early" | "support";
const WARD_SETS: { id: WardSet; label: string; legend: string }[] = [
  { id: "lvl1", label: "Level 1", legend: "Until 1:30." },
  { id: "early", label: "Until 5:00", legend: "Every ward until 5:00." },
  { id: "support", label: "Support", legend: "From min 7 to 15: the support's wards in the first 90 s after leaving base." },
];
const SUPPORT_WINDOW_S = 90;
// Exits between 7:00 and 15:00 only: later the support leaves base every
// couple of minutes and wards straight away, so the set becomes every ward.
const SUPPORT_EXITS_FROM = 420;
const SUPPORT_EXITS_TO = 900;

function EarlyWards({ teamId, dateFrom, dateTo }: DashProps) {
  const filters: PosFilters = { teamId, dateFrom, dateTo, gameTypes: OFFICIAL };
  const [set, setSet] = useState<WardSet>("lvl1");
  const [side, setSide] = useState<"" | "BLUE" | "RED">("");
  const [showWards, setShowWards] = useState(false);   // support set: heat map unless asked
  const { data: vision } = useVision(filters);
  const { data: exits } = useSupportExits(filters, set === "support");

  const picked = useMemo(() => {
    if (!vision) return null;
    if (set === "support" && !exits) return null;
    const exitsByGame = new Map((exits?.games ?? []).map((g) => [
      g.game_id, g.openings.map((o) => o.t_exit).filter((t) => t >= SUPPORT_EXITS_FROM && t < SUPPORT_EXITS_TO),
    ]));
    const games = vision.games.filter((g) => !side || g.side === side);
    const points: MapPoint[] = [];
    for (const g of games) {
      const leaves = exitsByGame.get(g.game_id) ?? [];
      for (const w of g.wards) {
        const keep = set === "lvl1" ? w.t <= 90
          : set === "early" ? w.t <= 300
          : w.role === "SUPPORT" && leaves.some((t) => w.t >= t && w.t <= t + SUPPORT_WINDOW_S);
        if (!keep) continue;
        points.push({
          x: w.x, y: w.y, color: SIDE_COLOR[g.side], shape: w.type === "control" ? "control" : "ward", gameId: g.game_id,
          title: `${WARD_TYPE_LABEL[w.type] ?? w.type} · ${w.champion ?? w.role ?? "?"} ${clock(w.t)} · vs ${g.opponent.tag ?? g.opponent.name ?? "?"} · ${g.date}`,
        });
      }
    }
    return { points, games: games.length };
  }, [vision, exits, set, side]);

  const asHeat = set === "support" && !showWards;
  const heat = useMemo<[number, number][]>(
    () => (asHeat && picked ? picked.points.map((p) => [p.x, p.y]) : []),
    [asHeat, picked],
  );
  const current = WARD_SETS.find((s) => s.id === set)!;
  return (
    <div className="scout-wards">
      <div className="scout-wards-map">
        {/* The empty map while loading, so switching sets never resizes the block. */}
        {picked == null ? <RiftMap points={[]} ariaLabel="Loading wards" /> : (
          <RiftMap points={asHeat ? [] : picked.points} heat={heat}
                   ariaLabel={`${current.label}: ${current.legend} ${picked.points.length} wards in ${picked.games} games${asHeat ? ", as a heat map" : ""}`} />
        )}
      </div>
      <div className="scout-wards-side">
        <div className="pos-seg scout-wards-sets" role="group" aria-label="Which wards">
          <span className="pos-seg-label">Wards</span>
          {WARD_SETS.map((s) => (
            <button key={s.id} type="button" aria-pressed={set === s.id} onClick={() => setSet(s.id)}>{s.label}</button>
          ))}
        </div>
        <div className="pos-seg" role="group" aria-label="Side">
          <span className="pos-seg-label">Side</span>
          {([["", "Both"], ["BLUE", "Blue"], ["RED", "Red"]] as ["" | "BLUE" | "RED", string][]).map(([v, label]) => (
            <button key={v || "both"} type="button" aria-pressed={side === v} onClick={() => setSide(v)}>{label}</button>
          ))}
        </div>
        {set === "support" && (
          <button type="button" className="pos-toggle" aria-pressed={showWards} onClick={() => setShowWards(!showWards)}>
            Show wards
          </button>
        )}
        <p className="muted scout-wards-legend">{current.legend}</p>
        {/* Always rendered, so the column keeps its height while a set loads. */}
        <p className="muted scout-wards-legend">
          {picked == null ? "Loading…" : <>
            {picked.points.length} wards in {picked.games} games ({picked.games ? (picked.points.length / picked.games).toFixed(1) : "0"} per game)
          </>}
        </p>
        {picked != null && !asHeat && (
          <p className="muted scout-wards-key">
            <span><i className="pos-dot" style={{ background: SIDE_COLOR.BLUE }} />Blue side</span>
            <span><i className="pos-dot" style={{ background: SIDE_COLOR.RED }} />Red side</span>
          </p>
        )}
      </div>
    </div>
  );
}

// ---- Dashboard ----

export function ScoutDashboard({ teamId, dateFrom, dateTo }: DashProps) {
  const [pickPhase, setPickPhase] = useState<PickPhase>("");
  // RecentPicks keeps its own 14-day window (narrowed further by dateFrom if
  // more restrictive); the other sections just respect whatever range is
  // applied — "all time" when neither filter is set, same as before.
  const picksTitle = dateFrom || dateTo
    ? "Latest picks per player"
    : `Latest picks, last ${RECENT_DAYS} days`;

  return (
    <div className="scr-dashboard">
      <section className="scr-section">
        <div className="scout-dash-head">
          <h2 className="scr-h3">{picksTitle}</h2>
          <a
            className="btn-ghost btn-ghost-sm scout-dash-link"
            href={`/drafts?team=${teamId}`}
            target="_blank"
            rel="noopener"
          >
            <ExternalLink size={14} aria-hidden="true" /> Open drafts
          </a>
        </div>
        <RecentPicks teamId={teamId} dateFrom={dateFrom} dateTo={dateTo} />
      </section>

      <section className="scr-section">
        <RecentSeries teamId={teamId} dateFrom={dateFrom} dateTo={dateTo} />
      </section>

      <section className="scr-section">
        <div className="scout-dash-head">
          <h2 className="scr-h3">Draft</h2>
          <div className="pos-seg" role="group" aria-label="Draft order">
            <span className="pos-seg-label">Games</span>
            {([["", "All"], ["first", "1st pick"], ["second", "2nd pick"]] as [PickPhase, string][]).map(([v, label]) => (
              <button key={v || "all"} type="button" aria-pressed={pickPhase === v} onClick={() => setPickPhase(v)}>
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className="scout-dash-grid">
          <div>
            <h3 className="scout-sub">Phase 1 bans by them</h3>
            <PhaseOneBans teamId={teamId} dateFrom={dateFrom} dateTo={dateTo} pickPhase={pickPhase} by />
          </div>
          <div>
            <h3 className="scout-sub">Phase 1 bans against them</h3>
            <PhaseOneBans teamId={teamId} dateFrom={dateFrom} dateTo={dateTo} pickPhase={pickPhase} by={false} />
          </div>
          <div>
            <h3 className="scout-sub">Counterpick rate per role</h3>
            <CounterRate teamId={teamId} dateFrom={dateFrom} dateTo={dateTo} pickPhase={pickPhase} />
          </div>
        </div>
      </section>

      <section className="scr-section">
        <h2 className="scr-h3">Players and early vision</h2>
        <SharesRadar teamId={teamId} dateFrom={dateFrom} dateTo={dateTo} />
      </section>
    </div>
  );
}
