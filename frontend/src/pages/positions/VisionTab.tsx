// Vision: where the team wards, who wards, how long the wards live, vision
// before objectives and the enemy wards it clears, with the team's habits as
// conclusions and every game openable with a time slider.
import { Fragment, useMemo, useState } from "react";

import { useVision, type Counted, type Side, type VisionGame, type VisionWard } from "../../api/positions";
import { RiftMap, type MapPath, type MapPoint } from "../../components/RiftMap";
import { Bars, Card, GameCells, Help, LoadState, Stat, TabControls } from "./common";
import { DeepLayout } from "./DeepDive";
import {
  MONSTER_LABEL, ROLE_SHORT, SIDE_COLOR, WARD_TYPE_LABEL, areaLabel, clock, pct, useTabFilters,
} from "./format";
import { ExpandRow } from "../../components/Expand";

type Props = { teamId: number | null; dateFrom?: string; dateTo?: string };
type Phase = "" | VisionWard["phase"];
const PHASES: { value: Phase; label: string }[] = [
  { value: "", label: "All" }, { value: "0-7", label: "0–7" }, { value: "7-15", label: "7–15" }, { value: "15+", label: "15+" },
];
const ROLES = ["TOP", "JUNGLE", "MID", "ADC", "SUPPORT"];
const TYPES: VisionWard["type"][] = ["control", "sight", "yellowTrinket", "blueTrinket"];
const HEAT_FROM = 150;
const SWEEP_COLOR = "#f8fafc";

function counts<T>(values: T[]): Counted<T>[] {
  const m = new Map<T, number>();
  for (const v of values) m.set(v, (m.get(v) ?? 0) + 1);
  return [...m.entries()].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count);
}

const life = (w: VisionWard) => w.t_end - w.t;
const perGame = <T,>(items: Counted<T>[], games: number): Counted<T>[] =>
  items.map((it) => ({ ...it, count: Math.round((it.count / games) * 10) / 10 }));

export function VisionTab(props: Props) {
  const { state, setState, filters } = useTabFilters(props);
  const { data, isLoading, error } = useVision(filters);
  const [phase, setPhase] = useState<Phase>("");
  const [role, setRole] = useState("");
  const [type, setType] = useState("");
  const [beforeObjective, setBeforeObjective] = useState(false);
  const [showSweeps, setShowSweeps] = useState(false);
  const [mode, setMode] = useState<"auto" | "wards" | "heat">("auto");
  const [locked, setLocked] = useState<number | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const focus = locked ?? hover;

  const keep = (w: VisionWard) => w.t >= 2 && (!phase || w.phase === phase) && (!role || w.role === role)
    && (!type || w.type === type) && (!beforeObjective || w.before_objective != null);
  const wards = useMemo(
    () => (data?.games ?? []).flatMap((g) => g.wards.filter(keep).map((w) => ({ g, w }))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, phase, role, type, beforeObjective],
  );
  const heatOn = mode === "heat" || (mode === "auto" && focus == null && wards.length > HEAT_FROM);

  const { points, heat } = useMemo(() => {
    const points: MapPoint[] = [];
    const heat: [number, number][] = [];
    for (const { g, w } of wards) {
      if (focus != null && focus !== g.game_id) continue;
      if (heatOn) { heat.push([w.x, w.y]); continue; }
      points.push({ x: w.x, y: w.y, color: SIDE_COLOR[g.side], shape: w.type === "control" ? "control" : "ward", gameId: g.game_id,
                    title: `${WARD_TYPE_LABEL[w.type] ?? "Ward"} · ${w.champion} (${ROLE_SHORT[w.role ?? ""] ?? w.role}) · ${clock(w.t)}–${clock(w.t_end)}${w.end === "killed" ? " (cleared)" : ""} · vs ${g.opponent.tag ?? g.opponent.name}` });
    }
    if (showSweeps) {
      for (const g of data?.games ?? []) {
        if (focus != null && focus !== g.game_id) continue;
        for (const s of g.sweeps) {
          if (phase && s.phase !== phase) continue;
          if (role && s.role !== role) continue;
          points.push({ x: s.x, y: s.y, color: SWEEP_COLOR, radius: 4, label: "", gameId: g.game_id,
                        title: `Clears an enemy ${(WARD_TYPE_LABEL[s.type] ?? "ward").toLowerCase()} · ${ROLE_SHORT[s.role ?? ""] ?? s.role} · ${clock(s.t)}` });
        }
      }
    }
    return { points, heat };
  }, [data, wards, focus, heatOn, showSweeps, phase, role]);

  const s = data?.summary;
  const n = s?.games ?? 0;
  const ws = wards.map(({ w }) => w);
  const sweepsShown = (data?.games ?? []).flatMap((g) => g.sweeps.filter((x) => (!phase || x.phase === phase) && (!role || x.role === role)));
  const withObj = ws.filter((w) => w.before_objective);
  const ended = ws.filter((w) => w.end !== "game_end");
  return (
    <div className="pos-tab">
      <TabControls state={state} setState={setState}>
      </TabControls>
      <div className="pos-controls">
        <div className="pos-seg" role="group" aria-label="Phase">
          <span className="pos-seg-label">Phase</span>
          {PHASES.map((p) => (
            <button key={p.label} type="button" aria-pressed={phase === p.value} onClick={() => setPhase(p.value)}>{p.label}</button>
          ))}
        </div>
        <div className="pos-seg" role="group" aria-label="Who places the ward">
          <span className="pos-seg-label">Who</span>
          <button type="button" aria-pressed={role === ""} onClick={() => setRole("")}>All</button>
          {ROLES.map((r) => (
            <button key={r} type="button" aria-pressed={role === r} onClick={() => setRole(r)}>{ROLE_SHORT[r]}</button>
          ))}
        </div>
        <div className="pos-seg" role="group" aria-label="Ward type">
          <span className="pos-seg-label">Type</span>
          <button type="button" aria-pressed={type === ""} onClick={() => setType("")}>All</button>
          {TYPES.map((t) => (
            <button key={t} type="button" aria-pressed={type === t} onClick={() => setType(t)}>{WARD_TYPE_LABEL[t]}</button>
          ))}
        </div>
        <button type="button" className="pos-toggle" aria-pressed={beforeObjective} onClick={() => setBeforeObjective(!beforeObjective)}
                title="Placed up to 90 s before a dragon, grubs, herald or baron is taken (by either team)">
          Only before objectives
        </button>
        <div className="pos-seg" role="group" aria-label="Show on the map">
          <span className="pos-seg-label">Show</span>
          <button type="button" aria-pressed={!heatOn} onClick={() => setMode("wards")}>Wards</button>
          <button type="button" aria-pressed={heatOn} onClick={() => setMode("heat")}>Heat</button>
          <button type="button" aria-pressed={showSweeps} onClick={() => setShowSweeps(!showSweeps)}>Sweeps</button>
        </div>
      </div>
      <LoadState isLoading={isLoading} error={error} games={s?.games} />
      {data && s && n > 0 && (
        <>
          <div className="pos-layout">
            <div>
              <RiftMap points={points} heat={heat} paths={[] as MapPath[]}
                onSelect={(id) => setLocked(id === locked ? null : id)}
                ariaLabel={`Where the team wards${phase ? ` in ${phase} minutes` : ""}${heatOn ? ", as a heat map" : ""}`} />
              <div className="pos-legend">
                {heatOn
                  ? <span><i className="pos-dot" style={{ background: "#fb923c" }} />Heat: where they ward most</span>
                  : <span>Wards in team colour, control wards pink.</span>}
                {showSweeps && <span><i className="pos-dot" style={{ background: SWEEP_COLOR }} />Enemy wards they clear</span>}
              </div>
            </div>
            <div className="pos-cards">
              <Card title="Per game" className="wide">
                <div className="pos-stats">
                  <Stat label="Games" value={n} />
                  <Stat label="Wards" value={(ws.length / n).toFixed(1)} />
                  <Stat label="Sweeps" value={(sweepsShown.length / n).toFixed(1)} hint="enemy wards cleared" />
                  <Stat label="Lifetime" value={clock(ended.length ? ended.reduce((a, w) => a + life(w), 0) / ended.length : null)}
                        hint={`${pct(ws.length ? ws.filter((w) => w.end === "killed").length / ws.length : null)} cleared by the enemy`} />
                  <Stat label="Before objectives" value={pct(ws.length ? withObj.length / ws.length : null)}
                        help="Placed up to 90 s before a dragon, grubs, herald or baron is taken (by either team)." />
                </div>
              </Card>
              <Card title="Who wards · per game">
                <Bars items={perGame(counts(ws.map((w) => w.role ?? "?")), n)} total={ws.length / n} format={(r) => ROLE_SHORT[r] ?? r} empty="No wards" />
              </Card>
              <Card title="Ward types · per game">
                <Bars items={perGame(counts(ws.map((w) => w.type)), n)} total={ws.length / n} format={(t) => WARD_TYPE_LABEL[t] ?? t} empty="No wards" />
              </Card>
              <Card title="Top spots · per game" className="wide">
                <SpotBars wards={ws} games={n} />
              </Card>
            </div>
          </div>
<GameTable games={data.games} keep={keep} locked={locked} setLocked={setLocked} setHover={setHover}
 />
        </>
      )}
    </div>
  );
}

function SpotBars({ wards, games }: { wards: VisionWard[]; games: number }) {
  const items = counts(wards.map((w) => w.area ?? "?")).slice(0, 8);
  if (!items.length) return <p className="muted pos-small">No wards</p>;
  const top = items[0].count;
  return (
    <ul className="pos-bars" style={{ "--label-w": "11rem" } as React.CSSProperties}>
      {items.map((it) => (
        <li key={it.value}>
          <span className="pos-bar-label">{areaLabel(it.value)}</span>
          <span className="pos-bar-track" aria-hidden="true">
            <span className="pos-bar-fill" style={{ width: `${(it.count / top) * 100}%` }} />
          </span>
          <span className="pos-bar-count">{(it.count / games).toFixed(1)}</span>
        </li>
      ))}
    </ul>
  );
}

function GameTable({ games, keep, locked, setLocked, setHover }: {
  games: VisionGame[]; keep: (w: VisionWard) => boolean; locked: number | null;
  setLocked: (id: number | null) => void; setHover: (id: number | null) => void;
}) {
  const [open, setOpen] = useState<number | null>(null);
  return (
    <div className="pos-table-wrap">
      <table className="pos-table">
        <thead>
          <tr><th><span className="sr-only">Open</span></th>
              <th>Date</th><th>Opponent</th><th>Side</th><th>Result</th>
              <th>Wards</th><th>Control</th><th>Sweeps</th><th>Cleared by enemy<Help text="Share of their wards the enemy cleared before they expired." /></th></tr>
        </thead>
        <tbody>
          {games.map((g) => {
            const ws = g.wards.filter(keep);
            return (
              <Fragment key={g.game_id}>
                <tr data-active={locked === g.game_id} tabIndex={0} className="pos-row-lock" title="Click to lock this game on the map"
                    onClick={() => setLocked(locked === g.game_id ? null : g.game_id)}
                    onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setLocked(locked === g.game_id ? null : g.game_id); } }}
                    onMouseEnter={() => setHover(g.game_id)} onMouseLeave={() => setHover(null)}>
                  <td>
                    <button type="button" className="pos-open" aria-expanded={open === g.game_id}
                            aria-label={open === g.game_id ? "Close this game" : "Open this game"}
                            onClick={(e) => { e.stopPropagation(); setOpen(open === g.game_id ? null : g.game_id); }}>
                      {open === g.game_id ? "▾" : "▸"}
                    </button>
                  </td>
                  <GameCells g={g} />
                  <td className="pos-num">{ws.length}</td>
                  <td className="pos-num">{ws.filter((w) => w.type === "control").length}</td>
                  <td className="pos-num">{g.sweeps.length}</td>
                  <td className="pos-num">{pct(ws.length ? ws.filter((w) => w.end === "killed").length / ws.length : null)}</td>
                </tr>
                <ExpandRow open={open === g.game_id} className="pos-detail-row" colSpan={9}>
                  <VisionGameDetail g={g} keep={keep} />
                </ExpandRow>
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function VisionGameDetail({ g, keep }: { g: VisionGame; keep: (w: VisionWard) => boolean }) {
  const end = Math.max(60, Math.min(g.duration ?? 1800, 2400));
  const [t, setT] = useState(Math.min(600, end));
  const [hoverPick, setHoverPick] = useState<string | null>(null);
  const enemySide: Side = g.side === "BLUE" ? "RED" : "BLUE";
  const teams = { [g.side]: g.team, [enemySide]: g.enemy } as Record<Side, VisionGame["team"]>;
  const ws = g.wards.filter(keep);
  const hoverRole = hoverPick && hoverPick.startsWith(g.side) ? hoverPick.split(":")[1] : null;

  const points = useMemo(() => {
    const pts: MapPoint[] = [];
    for (const w of ws) {
      if (w.t > t || t > w.t_end) continue;
      const faded = hoverRole != null && w.role !== hoverRole;
      pts.push({ x: w.x, y: w.y, color: faded ? "#475569" : SIDE_COLOR[g.side], shape: w.type === "control" && !faded ? "control" : "ward",
                 title: `${WARD_TYPE_LABEL[w.type] ?? "Ward"} · ${w.champion} (${ROLE_SHORT[w.role ?? ""] ?? w.role}) · ${clock(w.t)}–${clock(w.t_end)}${w.end === "killed" ? " (cleared)" : ""}` });
    }
    for (const s of g.sweeps) {
      if (s.t > t || t - s.t > 30) continue;
      pts.push({ x: s.x, y: s.y, color: SWEEP_COLOR, radius: 4, title: `Clears an enemy ward · ${clock(s.t)}` });
    }
    for (const o of g.objectives) {
      if (o.t > t || t - o.t > 45) continue;
      const pos = o.monster === "dragon" ? [9866, 4414] : ["baron", "riftherald", "voidgrub", "atakhan"].includes(o.monster) ? [5007, 10471] : null;
      if (pos) pts.push({ x: pos[0], y: pos[1], color: o.by === "us" ? SIDE_COLOR[g.side] : SIDE_COLOR[enemySide], radius: 9,
                          label: (MONSTER_LABEL[o.monster] ?? o.monster)[0], title: `${MONSTER_LABEL[o.monster] ?? o.monster} taken by ${o.by === "us" ? "the scouted team" : "the opponent"} at ${clock(o.t)}` });
    }
    return pts;
  }, [ws, g, t, hoverRole, enemySide]);

  return (
    <div className="pos-detail">
      <DeepLayout teams={teams} teamSide={g.side} active={hoverPick} onHover={setHoverPick}>
        <RiftMap points={points} ariaLabel={`The team's wards up at ${clock(t)}`} />
        <div className="pos-slider">
          <span className="pos-num">{clock(t)}</span>
          <input type="range" min={0} max={end} step={5} value={t} aria-label="Moment of the game shown on the map"
                 onChange={(e) => setT(Number(e.target.value))} />
        </div>
        <div className="vis-objectives" aria-label="Objectives">
          {g.objectives.map((o, i) => (
            <button key={i} type="button" className={`vis-obj ${o.by}`} style={{ left: `${(o.t / end) * 100}%` }}
                    title={`${MONSTER_LABEL[o.monster] ?? o.monster} ${clock(o.t)} · ${o.by === "us" ? "scouted team" : "opponent"} · jump 60 s before`}
                    onClick={() => setT(Math.max(0, Math.round(o.t - 60)))}>
              {(MONSTER_LABEL[o.monster] ?? o.monster)[0]}
            </button>
          ))}
        </div>
        <div className="pos-legend">
          <span>Wards up at that moment (team colour, control wards pink); white dots: enemy wards cleared in the last 30 s.</span>
        </div>
      </DeepLayout>
      <div className="deep-below">
        <section aria-label="Wards of this game">
          <h3 className="deep-sub">Wards ({ws.length})</h3>
          <ol className="deep-act-list vis-list">
            {ws.map((w, i) => (
              <li key={i}>
                <span className="pos-num deep-act-t">{clock(w.t)}</span>
                <span className={`act ${w.type === "control" ? "epic" : "blue"}`}><span className="pos-act-name">{WARD_TYPE_LABEL[w.type] ?? "ward"}</span></span>
                <span className="pos-small">
                  {ROLE_SHORT[w.role ?? ""] ?? w.role} · {areaLabel(w.area)}
                  <span className="muted"> · {w.end === "killed" ? `cleared after ${clock(life(w))}` : w.end === "expired" ? `lasted ${clock(life(w))}` : "up at the end"}</span>
                  {w.before_objective && <span className="muted"> · before {MONSTER_LABEL[w.before_objective.monster] ?? w.before_objective.monster}</span>}
                </span>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </div>
  );
}
