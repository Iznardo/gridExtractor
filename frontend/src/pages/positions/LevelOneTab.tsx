// Level 1: what each team does that is not just walking to lane (enemy jungle,
// another lane, pits, invades), where they ward, and each game with both teams.
import { Fragment, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";

import { levelOneDetailQuery, useLevelOne, useLevelOneDetail, type LevelOneGame, type LevelOneWard, type PathPoint, type Side } from "../../api/positions";
import { RiftMap, type MapPath, type MapPoint } from "../../components/RiftMap";
import type { AreaWalked, Counted } from "../../api/positions";
import { DeepLayout } from "./DeepDive";
import { AreaMatrix, AreaRouteChips, Bars, Card, Champ, ErrorState, GameCells, LoadState, TabControls } from "./common";
import {
  ROLE_COLOR, ROLE_SHORT, SIDE_COLOR, areaLabel, clock, pct, useTabFilters, wardUp,
} from "./format";
import { Expand, ExpandRow } from "../../components/Expand";

type Props = { teamId: number | null; dateFrom?: string; dateTo?: string };
const ROLES = ["TOP", "JUNGLE", "MID", "ADC", "SUPPORT"];
const ROLE_LETTER: Record<string, string> = { TOP: "T", JUNGLE: "J", MID: "M", ADC: "A", SUPPORT: "S" };
const END = 90;          // level 1 = until 1:30
const DEFAULT_T = 40;    // the moment summarised per role

/** Position at `t`: the last sample at or before it, if recent. */
function at(path: PathPoint[], t: number): PathPoint | null {
  let best: PathPoint | null = null;
  for (const p of path) {
    if (p[0] > t) break;
    best = p;
  }
  return best && t - best[0] <= 4 ? best : null;
}

// Wards at 0:00 are feed artefacts (no one can place one before leaving base).
const realWard = (w: LevelOneWard) => w.t >= 2;

// ---- what is not the default ----
// A laner in their own lane (or at base) is the default and says nothing, and
// walking through an area on the way there is noise: only areas they stay in
// for a while count.
const OWN_LANE: Record<string, string> = { TOP: "top", MID: "mid", ADC: "bot", SUPPORT: "bot" };
const STAY_S = 5;          // in an area at least this long to count
type Off = "enemy" | "lane" | "pit" | "river" | "jungle";

function offKind(role: string, area: string): Off | null {
  if (area === "own_base") return null;
  if (area.startsWith("enemy_") || area.endsWith("_enemy_back")) return "enemy";
  const lane = area.match(/^lane_(top|mid|bot)_/);
  if (lane) return OWN_LANE[role] === lane[1] || role === "JUNGLE" ? null : "lane";
  if (area === "dragon_pit" || area === "baron_pit") return "pit";
  if (area.startsWith("river")) return "river";
  return "jungle";
}

/** Per role, the share of games it stays in each area outside its lane. */
function offLaneAreas(games: LevelOneGame[]): Record<string, AreaWalked[]> {
  const out: Record<string, AreaWalked[]> = {};
  for (const role of ROLES) {
    const seen = new Map<string, { games: number; secs: number }>();
    for (const g of games) {
      const p = g.players.find((pl) => pl.role === role);
      const stays = new Map<string, number>();
      for (const r of p?.route ?? []) {
        if (!offKind(role, r.area)) continue;
        stays.set(r.area, (stays.get(r.area) ?? 0) + (r.t_exit - r.t_enter));
      }
      for (const [area, secs] of stays) {
        if (secs < STAY_S) continue;
        const cur = seen.get(area) ?? { games: 0, secs: 0 };
        seen.set(area, { games: cur.games + 1, secs: cur.secs + secs });
      }
    }
    out[role] = [...seen].map(([value, v]) => ({
      value, count: v.games, share: games.length ? v.games / games.length : null, avg_s: v.secs / v.games,
    }));
  }
  return out;
}

type Unusual = { kind: "enemy" | "lane" | "pit" | "invaded"; text: string; t: number };

/** One game's level 1 moves that are not the default, in order. */
function unusual(g: LevelOneGame): Unusual[] {
  const out: Unusual[] = [];
  for (const p of g.players) {
    const done = new Set<string>();
    for (const r of p.route) {
      const kind = offKind(p.role, r.area);
      if (kind !== "enemy" && kind !== "lane" && kind !== "pit") continue;
      if (r.t_exit - r.t_enter < STAY_S || done.has(kind)) continue;
      done.add(kind);   // the first time per kind is enough to tell the play
      out.push({ kind, t: r.t_enter, text: `${ROLE_SHORT[p.role]} in ${areaLabel(r.area)} ${clock(r.t_enter)}` });
    }
  }
  for (const i of g.invades) {
    if (i.by === "them") out.push({ kind: "invaded", t: i.t_enter, text: `Invaded by their ${ROLE_SHORT[i.role] ?? i.role} ${clock(i.t_enter)}` });
  }
  return out.sort((a, b) => a.t - b.t);
}

function wardPoint(w: LevelOneWard, color: string, gameId?: number): MapPoint {
  return {
    x: w.x, y: w.y, color, shape: w.type === "control" ? "control" : "ward", gameId,
    title: `Ward · ${w.champion ?? "?"} (${ROLE_SHORT[w.role ?? ""] ?? w.role ?? "?"}) at ${clock(w.t)} · ${areaLabel(w.area)}`,
  };
}

function MomentSlider({ t, setT, resetTo }: { t: number; setT: (t: number) => void; resetTo: number }) {
  return (
    <div className="pos-slider">
      <span className="pos-num">{clock(t)}</span>
      <input type="range" min={0} max={END} step={1} value={t} aria-label="Moment shown on the map"
             onChange={(e) => setT(Number(e.target.value))} />
      <button type="button" className="pos-toggle" onClick={() => setT(resetTo)} disabled={t === resetTo}>
        Back to {clock(resetTo)}
      </button>
    </div>
  );
}

export function LevelOneTab(props: Props) {
  const { state, setState, filters } = useTabFilters(props);
  const { data, isLoading, error } = useLevelOne(filters);
  const [t, setT] = useState(DEFAULT_T);
  const [showPaths, setShowPaths] = useState(true);
  const [showWards, setShowWards] = useState(false);
  const [locked, setLocked] = useState<number | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const active = locked ?? hover;

  const { paths, points } = useMemo(() => {
    const paths: MapPath[] = [];
    const points: MapPoint[] = [];
    for (const g of data?.games ?? []) {
      if (active != null && active !== g.game_id) continue;
      const label = `vs ${g.opponent.tag ?? g.opponent.name ?? "?"} · ${g.date}`;
      if (showWards) {
        for (const w of g.wards) {
          if (realWard(w) && wardUp(w.t, w.type, t)) {
            const pt = wardPoint(w, SIDE_COLOR[g.side], g.game_id);
            points.push({ ...pt, title: `${pt.title} · ${label}` });
          }
        }
      }
      for (const p of g.players) {
        const path = p.path;
        if (showPaths) {
          paths.push({ id: `${g.game_id}-${p.role}`, gameId: g.game_id, points: path.filter((pt) => pt[0] <= t),
                       color: ROLE_COLOR[p.role] ?? "#999", width: 1.5, opacity: active != null ? 0.9 : 0.35,
                       title: `${p.champion} (${ROLE_SHORT[p.role]}) · ${label}` });
        }
        const pos = at(path, t);
        if (pos) points.push({ x: pos[1], y: pos[2], color: ROLE_COLOR[p.role] ?? "#999", radius: active != null ? 8 : 5,
                               label: active != null ? ROLE_LETTER[p.role] : undefined, gameId: g.game_id,
                               title: `${p.champion} (${ROLE_SHORT[p.role]}) at ${clock(t)} · ${label}` });
      }
    }
    return { paths, points };
  }, [data, t, showPaths, showWards, active]);

  const s = data?.summary;
  const offAreas = useMemo(() => offLaneAreas(data?.games ?? []), [data]);
  const atForty = useMemo(() => ROLES.filter((r) => r !== "JUNGLE").map((role) => {
    const where = new Map<string, number>();
    let off = 0;
    for (const g of data?.games ?? []) {
      const area = g.players.find((p) => p.role === role)?.marks["40"]?.area;
      if (!area || !offKind(role, area)) continue;
      off += 1;
      where.set(area, (where.get(area) ?? 0) + 1);
    }
    const top = [...where].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count).slice(0, 2);
    return { role, off, top };
  }), [data]);
  const wardAreas = useMemo<Counted[]>(() => {
    const n = new Map<string, number>();
    for (const g of data?.games ?? []) {
      for (const w of g.wards) {
        if (!realWard(w) || !w.area || w.area.startsWith("lane_") || w.area === "own_base") continue;
        n.set(w.area, (n.get(w.area) ?? 0) + 1);
      }
    }
    return [...n].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count);
  }, [data]);
  return (
    <div className="pos-tab">
      <TabControls state={state} setState={setState}>
        <div className="pos-seg" role="group" aria-label="Show on the map">
          <span className="pos-seg-label">Show</span>
          <button type="button" aria-pressed={showPaths} onClick={() => setShowPaths(!showPaths)}>Paths</button>
          <button type="button" aria-pressed={showWards} onClick={() => setShowWards(!showWards)}>Wards</button>
        </div>
      </TabControls>
      <LoadState isLoading={isLoading} error={error} games={s?.games} />
      {data && s && s.games > 0 && (
        <>
          <div className="pos-layout">
            <div>
              <RiftMap paths={paths} points={points}
                onSelect={(id) => setLocked(id === locked ? null : id)}
                ariaLabel={`The team's five players at ${clock(t)} of level 1 in each game, with their paths${showWards ? " and the wards up at that moment" : ""}`} />
              <MomentSlider t={t} setT={setT} resetTo={DEFAULT_T} />
              <div className="pos-legend">
                {ROLES.map((r) => (
                  <span key={r}><i className="pos-dot" style={{ background: ROLE_COLOR[r] }} />{ROLE_SHORT[r]}</span>
                ))}
                {showWards && <span>Wards up at {clock(t)} in team colour; control wards in pink.</span>}
              </div>
            </div>
            <div className="pos-cards">
              <Card title="Outside their lane (0:00–1:30) · share of games" className="wide">
                <AreaMatrix byRole={offAreas} roles={ROLES} top={8} />
              </Card>
              <div className="pos-cards three wide">
                <Card title="Off their lane at 0:40">
                  <ul className="pos-at-list">
                    {atForty.map(({ role, off, top }) => (
                      <li key={role}>
                        <span className="pos-at-role"><i className="pos-dot" style={{ background: ROLE_COLOR[role] }} />{ROLE_SHORT[role]}</span>
                        {off === 0 ? <span className="muted">In lane</span> : (
                          <span className="pos-at-areas">
                            <span><b className="pos-num">{pct(off / s.games)}</b> of games</span>
                            <span className="muted">{top.map((a) => `${areaLabel(a.value)} ${a.count}`).join(" · ")}</span>
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                </Card>
                <Card title="Where they ward (outside lanes)">
                  <Bars items={wardAreas.slice(0, 6)} total={s.games} format={(a) => areaLabel(a)} labelWidth="9rem" />
                </Card>
                <Card title="Who wards">
                  <Bars items={s.ward_roles} total={s.ward_roles.reduce((a, b) => a + b.count, 0)}
                        format={(r) => ROLE_SHORT[r] ?? r} labelWidth="4.2rem" />
                </Card>
              </div>
            </div>
          </div>
          <UnusualGames games={data.games} locked={locked} setLocked={setLocked} setHover={setHover} />
          <GameTable games={data.games} locked={locked} setLocked={setLocked} setHover={setHover} teamId={props.teamId} />
        </>
      )}
    </div>
  );
}

const UNUSUAL_CLASS: Record<Unusual["kind"], string> = { enemy: "bad", invaded: "bad", lane: "warn", pit: "warn" };

/** Only the games where something is not the default: a laner in another
 *  lane, anyone in the enemy jungle, someone in a pit, or an enemy invade.
 *  Collapsed to one line (the counts) until opened; click a game to see it
 *  alone on the map. */
function UnusualGames({ games, locked, setLocked, setHover }: {
  games: LevelOneGame[]; locked: number | null; setLocked: (id: number | null) => void;
  setHover: (id: number | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const rows = games.map((g) => ({ g, items: unusual(g) })).filter((r) => r.items.length > 0);
  const count = (k: Unusual["kind"]) => rows.filter((r) => r.items.some((i) => i.kind === k)).length;
  const totals = [
    { label: "In the enemy jungle", n: count("enemy") },
    { label: "Laner in another lane", n: count("lane") },
    { label: "In a pit", n: count("pit") },
    { label: "Invaded", n: count("invaded") },
  ];
  return (
    <section className="pos-card pos-unusual">
      <button type="button" className="pos-unusual-head" aria-expanded={open}
              disabled={rows.length === 0} onClick={() => setOpen((o) => !o)}>
        <h2>Unusual level 1s · {rows.length} of {games.length} games</h2>
        <span className="pos-unusual-totals">
          {rows.length === 0 ? "Every level 1 goes to lane" :
            totals.filter((t) => t.n > 0).map((t) => <span key={t.label}>{t.label} <b className="pos-num">{t.n}</b></span>)}
        </span>
        {rows.length > 0 && <span className="pos-unusual-caret" aria-hidden>{open ? "Hide" : "Show"}</span>}
      </button>
      <Expand open={open}>
        <ul className="pos-unusual-list">
          {rows.map(({ g, items }) => (
            <li key={g.game_id}>
              <button type="button" className="pos-unusual-game" aria-pressed={locked === g.game_id}
                      title="Show only this game on the map"
                      onClick={() => setLocked(locked === g.game_id ? null : g.game_id)}
                      onMouseEnter={() => setHover(g.game_id)} onMouseLeave={() => setHover(null)}>
                <span className="pos-num">{g.date}</span>
                <span>vs {g.opponent.tag ?? g.opponent.name ?? "?"}</span>
                <i className="pos-dot" style={{ background: SIDE_COLOR[g.side] }} aria-label={g.side === "BLUE" ? "Blue side" : "Red side"} />
              </button>
              <div className="pos-chips">
                {items.map((it, k) => <span key={k} className={`pos-chip ${UNUSUAL_CLASS[it.kind]}`}>{it.text}</span>)}
              </div>
            </li>
          ))}
        </ul>
      </Expand>
    </section>
  );
}

function GameTable({ games, locked, setLocked, setHover, teamId }: {
  games: LevelOneGame[]; locked: number | null; setLocked: (id: number | null) => void;
  setHover: (id: number | null) => void; teamId: number | null;
}) {
  const [open, setOpen] = useState<number | null>(null);
  // Fetch the game first, then unroll it once at its full size (not a
  // "Loading…" line that grows again a moment later).
  const queryClient = useQueryClient();
  const toggle = (id: number) => {
    if (open === id || teamId == null) { setOpen(null); return; }
    void queryClient.fetchQuery(levelOneDetailQuery(id, teamId)).catch(() => {}).finally(() => setOpen(id));
  };
  return (
    <div className="pos-table-wrap">
      <table className="pos-table">
        <thead>
          <tr><th><span className="sr-only">Open</span></th>
              <th>Date</th><th>Opponent</th><th>Side</th><th>Result</th><th>Players</th>
              <th>Jungler route</th><th>Wards</th><th>Invades</th></tr>
        </thead>
        <tbody>
          {games.map((g) => {
            const jungler = g.players.find((p) => p.role === "JUNGLE");
            return (
              <Fragment key={g.game_id}>
                <tr data-active={locked === g.game_id} tabIndex={0} className="pos-row-lock"
                    title="Click to lock this game on the map"
                    onClick={() => setLocked(locked === g.game_id ? null : g.game_id)}
                    onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setLocked(locked === g.game_id ? null : g.game_id); } }}
                    onMouseEnter={() => setHover(g.game_id)} onMouseLeave={() => setHover(null)}>
                  <td>
                    <button type="button" className="pos-open" aria-expanded={open === g.game_id}
                            aria-label={open === g.game_id ? "Close this game" : "Open this game"}
                            onClick={(e) => { e.stopPropagation(); toggle(g.game_id); }}>
                      {open === g.game_id ? "▾" : "▸"}
                    </button>
                  </td>
                  <GameCells g={g} />
                  <td><div className="pos-chips">{g.players.map((p) => <Champ key={p.role} name={p.champion} />)}</div></td>
                  <td className="wrap">{jungler ? <AreaRouteChips route={jungler.route} /> : "—"}</td>
                  <td className="pos-num">{g.wards.filter(realWard).length}</td>
                  <td className="wrap">
                    <div className="pos-chips">
                      {g.invades.length === 0 && <span className="muted">—</span>}
                      {g.invades.map((i, k) => (
                        <span key={k} className={`pos-chip ${i.by === "us" ? "good" : "bad"}`}>
                          {i.by === "us" ? "Invade" : "Invaded"} · {i.champion} {clock(i.t_enter)}
                        </span>
                      ))}
                    </div>
                  </td>
                </tr>
                {teamId != null && (
                  <ExpandRow open={open === g.game_id} className="pos-detail-row" colSpan={9}>
                    <LevelOneGameDetail gameId={g.game_id} teamId={teamId} />
                  </ExpandRow>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const SIDES: Side[] = ["BLUE", "RED"];

function LevelOneGameDetail({ gameId, teamId }: { gameId: number; teamId: number }) {
  const { data, isLoading, error } = useLevelOneDetail(gameId, teamId);
  const [t, setT] = useState(END);
  const [showWards, setShowWards] = useState(false);
  const [hoverPick, setHoverPick] = useState<string | null>(null);

  const { paths, points } = useMemo(() => {
    const paths: MapPath[] = [];
    const points: MapPoint[] = [];
    if (!data) return { paths, points };
    if (showWards) {
      for (const w of data.wards) if (realWard(w) && wardUp(w.t, w.type, t)) points.push(wardPoint(w, SIDE_COLOR[w.side]));
    }
    for (const side of SIDES) {
      for (const p of data.teams[side]) {
        paths.push({ id: `${side}:${p.role}`, points: p.path.filter((pt) => pt[0] <= t),
                     color: SIDE_COLOR[side], width: 1.8, opacity: 0.7, title: `${p.champion} (${ROLE_SHORT[p.role]})` });
        const pos = at(p.path, t);
        if (pos) points.push({ x: pos[1], y: pos[2], color: SIDE_COLOR[side], radius: 8, label: ROLE_LETTER[p.role],
                               title: `${p.champion} (${ROLE_SHORT[p.role]}) at ${clock(t)}` });
      }
    }
    return { paths, points };
  }, [data, t, showWards]);

  if (error) return <ErrorState what="this game" error={error} />;
  if (isLoading || !data) return <p className="muted pos-small">Loading…</p>;
  // Each side's level 1 in order: wards and invades.
  const events = (side: Side) => [
    ...data.wards.filter((w) => w.side === side && realWard(w)).map((w) => ({
      t: w.t, text: `${ROLE_SHORT[w.role ?? ""] ?? w.role} wards ${areaLabel(w.area)}`, kind: w.type === "control" ? "control" : "ward",
    })),
    ...data.invades.filter((i) => i.side === side).map((i) => ({
      t: i.t_enter, text: `${i.champion} invades until ${clock(i.t_exit)}`, kind: "invade",
    })),
  ].sort((a, b) => a.t - b.t);
  return (
    <div className="pos-detail">
      <div className="pos-map-tools">
        <div className="pos-seg" role="group" aria-label="Show on the map">
          <span className="pos-seg-label">Show</span>
          <button type="button" aria-pressed={showWards} onClick={() => setShowWards(!showWards)}>Wards</button>
        </div>
      </div>
      <DeepLayout teams={data.teams} teamSide={data.team_side} active={hoverPick} onHover={setHoverPick}>
        <RiftMap paths={paths} points={points} highlightId={hoverPick}
          ariaLabel={`Both teams' level 1 until ${clock(t)}${showWards ? ", with the wards up at that moment" : ""}`} />
        <MomentSlider t={t} setT={setT} resetTo={END} />
      </DeepLayout>
      <div className="deep-below">
        <div className="deep-actions">
          {SIDES.map((side) => (
            <section key={side} aria-label={`${side === "BLUE" ? "Blue" : "Red"} side level 1`}>
              <h3 className="deep-sub"><i className="pos-dot" style={{ background: SIDE_COLOR[side] }} /> {side === "BLUE" ? "Blue" : "Red"} side</h3>
              <ol className="deep-act-list">
                {events(side).map((e, i) => (
                  <li key={i}>
                    <span className="pos-num deep-act-t">{clock(e.t)}</span>
                    <span className={`act ${e.kind === "invade" ? "invade" : e.kind === "control" ? "epic" : "blue"}`}>
                      <span className="pos-act-name">{e.kind === "invade" ? "invade" : e.kind === "control" ? "control" : "ward"}</span>
                    </span>
                    <span className="pos-small">{e.text}</span>
                  </li>
                ))}
                {events(side).length === 0 && <li className="muted">No wards or invades</li>}
              </ol>
              <ul className="deep-routes">
                {data.teams[side].map((p) => (
                  <li key={p.role}>
                    <span className="deep-pick-role">{ROLE_SHORT[p.role]}</span>
                    <AreaRouteChips route={p.route} />
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
