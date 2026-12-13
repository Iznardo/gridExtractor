// Jungle pathing: the team jungler's first clear in each game. The map shows
// where each clear heads (top or bot) at a glance; the list beside it locks a
// game on the map, opens it, or filters by champion. A second view lays out
// every game's first 10 minutes as a row of actions.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";

import { useQueryClient } from "@tanstack/react-query";

import { jungleDetailQuery, useJunglePathing, type JungleGame, type LaneVisitMatrix } from "../../api/positions";
import { RiftMap, type MapPath, type MapPoint } from "../../components/RiftMap";
import { useChampDisplayName } from "../../lib/champs";
import { Bars, Card, Champ, Help, LoadState, Stat, TabControls } from "./common";
import { JungleActions } from "./JungleActions";
import { Conclusions } from "./DeepDive";
import { JungleGameDetail } from "./JungleGameDetail";
import { GameGrid } from "./JungleViews";
import { glideTo, stickyOffset } from "./glide";
import {
  DEFINITIONS, DIRECTION_COLOR, MONSTER_LABEL, areaLabel, clock, pct, resultLabel, resultTone,
  RESULT_COLOR, useSubView, useTabFilters,
} from "./format";

type Props = { teamId: number | null; dateFrom?: string; dateTo?: string };
const JUNGLE_VIEWS = ["grid", "map", "actions", "stats"] as const;
type JungleView = (typeof JUNGLE_VIEWS)[number];
const VIEWS: { id: JungleView; label: string }[] = [
  { id: "grid", label: "Individual games" },
  { id: "map", label: "All routes" }, { id: "actions", label: "Actions by game" }, { id: "stats", label: "Stats" },
];

const LANE_LABEL: Record<string, string> = { top: "Top", mid: "Mid", bot: "Bot" };
const POSITION_LABEL: Record<string, string> = {
  defensive: "under own towers", laning: "laning zone", dive: "dive",
};

export function JungleTab(props: Props) {
  const { state, setState, filters } = useTabFilters(props);
  const [champion, setChampion] = useState("");
  const [view, setView] = useSubView<JungleView>(JUNGLE_VIEWS, "grid");
  const champName = useChampDisplayName();
  const withChamp = useMemo(() => (filters ? { ...filters, champion } : null), [filters, champion]);
  const { data, isLoading, error } = useJunglePathing(withChamp);
  const [locked, setLocked] = useState<number | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const focus = locked ?? hover;
  const detailRef = useRef<HTMLElement>(null);

  // Opening a game glides down to its header while the analysis is fetched,
  // then the analysis unrolls under the header (drawing the map mid-glide
  // would stall a frame). Closing glides back to where you were, a little
  // faster, and only then removes the analysis, so the page never jumps.
  const queryClient = useQueryClient();
  const [arrived, setArrived] = useState<number | null>(null);
  useEffect(() => {
    if (open == null) return;
    const el = detailRef.current;
    if (!el) return;
    const id = open;
    return glideTo(() => el.getBoundingClientRect().top + window.scrollY - stickyOffset() - 12,
                   { onDone: () => setArrived(id) });
  }, [open]);
  const returnTo = useRef<number | null>(null);
  const showGame = (id: number) => {
    if (open == null) returnTo.current = window.scrollY;
    if (props.teamId != null) void queryClient.prefetchQuery(jungleDetailQuery(id, props.teamId, 2, false));
    setOpen(id);
    setLocked(id);
  };
  const closeGame = () => {
    const y = returnTo.current;
    returnTo.current = null;
    const remove = () => { setOpen(null); setArrived(null); };
    if (y == null) remove();
    else glideTo(y, { min: 300, max: 460, onDone: remove });
  };

  const { paths, points } = useMemo(() => {
    const paths: MapPath[] = [];
    const points: MapPoint[] = [];
    for (const g of data?.games ?? []) {
      const dir = g.jungler.clear_end?.side;
      const color = dir ? DIRECTION_COLOR[dir] : "#9ca3af";
      const label = `${g.jungler.champion} vs ${g.opponent.tag ?? g.opponent.name ?? "?"} · ${g.date} · ${g.side === "BLUE" ? "blue" : "red"} side`;
      paths.push({ id: g.game_id, gameId: g.game_id, points: g.jungler.path,
                   color, width: 2, opacity: focus == null ? 0.5 : 0.12, arrow: true,
                   title: `${label} · ends ${dir ?? "?"} side` });
      if (focus !== g.game_id) continue;
      for (const c of g.jungler.camps) {
        points.push({ x: c.x, y: c.y, color, radius: 9, label: String(c.order), gameId: g.game_id,
                      title: `${c.order}. ${MONSTER_LABEL[c.monster] ?? c.monster} at ${clock(c.t)}` });
      }
    }
    return { paths, points };
  }, [data, focus]);

  const directions = useMemo(
    () => Object.fromEntries((data?.games ?? []).map((g) => [g.game_id, g.jungler.clear_end?.side])),
    [data],
  );
  const s = data?.summary;
  const openGame = data?.games.find((g) => g.game_id === open) ?? null;
  const ends = Object.fromEntries((s?.clear_end_side ?? []).map((c) => [c.value, c.count]));
  return (
    <div className="pos-tab">
      <TabControls state={state} setState={setState}>
        <label className="pos-select">
          <span className="pos-seg-label">Jungler</span>
          <select value={champion} onChange={(e) => { setChampion(e.target.value); setLocked(null); setOpen(null); }}>
            <option value="">All</option>
            {(data?.champions ?? []).map((c) => (
              <option key={c.value} value={c.value}>{champName(c.value)} ({c.count})</option>
            ))}
          </select>
        </label>
        <div className="pos-seg" role="group" aria-label="View">
          <span className="pos-seg-label">View</span>
          {VIEWS.map((v) => (
            <button key={v.id} type="button" aria-pressed={view === v.id} onClick={() => setView(v.id)}>{v.label}</button>
          ))}
        </div>
      </TabControls>
      <LoadState isLoading={isLoading} error={error} games={s?.games} />
      {view === "actions" && withChamp && props.teamId != null && (
        <JungleActions filters={withChamp} teamId={props.teamId} directions={directions} />
      )}
      {view !== "actions" && data && s && s.games > 0 && (
        <>
          {view === "grid" && <GameGrid games={data.games} onOpen={showGame} />}
          {view === "map" && <div className="pos-split">
            <div>
              <RiftMap paths={paths} points={points} highlightId={focus}
                onSelect={(id) => setLocked(id === locked ? null : id)}
                ariaLabel="First clear of the team's jungler in each game, coloured by whether it ends top side or bot side" />
              <div className="pos-legend">
                <span><i className="pos-dot" style={{ background: DIRECTION_COLOR.top }} />Ends top side ({ends.top ?? 0})</span>
                <span><i className="pos-dot" style={{ background: DIRECTION_COLOR.bot }} />Ends bot side ({ends.bot ?? 0})<Help text={DEFINITIONS.clearEnd} /></span>
              </div>
            </div>
            <GameList games={data.games} locked={locked} hover={hover} open={open}
                      setLocked={setLocked} setHover={setHover}
                      setOpen={(id) => (id == null ? closeGame() : showGame(id))}
                      onChampion={(c) => { setChampion(champion === c ? "" : c); setLocked(null); setOpen(null); }}
                      champion={champion} />
          </div>}
          {openGame && props.teamId != null && (
            <section className="pos-card" ref={detailRef} aria-label="Game analysis">
              <div className="pos-locked-head">
                <h2>
                  {openGame.date} · {openGame.jungler.champion} vs {openGame.opponent.tag ?? openGame.opponent.name}
                </h2>
                <button type="button" className="pos-toggle" onClick={closeGame}>Close</button>
              </div>
              {arrived === openGame.game_id
                ? <div className="pos-arrive"><JungleGameDetail gameId={openGame.game_id} teamId={props.teamId} /></div>
                : <div className="pos-arrive-pending" aria-busy="true" />}
            </section>
          )}
          {view === "stats" && (
            <>
              <Card title="What they usually do" className="wide">
                <Conclusions patterns={s.patterns} />
              </Card>
              <Summary s={s} />
            </>
          )}
        </>
      )}
    </div>
  );
}

function GameList({ games, locked, hover, open, setLocked, setHover, setOpen, onChampion, champion }: {
  games: JungleGame[]; locked: number | null; hover: number | null; open: number | null;
  setLocked: (id: number | null) => void; setHover: (id: number | null) => void;
  setOpen: (id: number | null) => void;
  onChampion: (c: string) => void; champion: string;
}) {
  // Up/down arrows move the locked game through the list.
  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const i = games.findIndex((g) => g.game_id === locked);
    const next = games[Math.min(games.length - 1, Math.max(0, i + (e.key === "ArrowDown" ? 1 : -1)))];
    if (next) {
      setLocked(next.game_id);
      document.getElementById(`jg-${next.game_id}`)?.focus();
    }
  }
  return (
    <div className="pos-list" role="list" aria-label="Games: click to lock on the map, ▸ to open, arrows to move"
         onKeyDown={onKeyDown}>
      {games.map((g) => {
        const dir = g.jungler.clear_end?.side;
        const isLocked = locked === g.game_id;
        return (
          <div key={g.game_id} role="listitem"
               className={`pos-list-item${isLocked ? " locked" : ""}${hover === g.game_id ? " hover" : ""}`}
               onMouseEnter={() => setHover(g.game_id)} onMouseLeave={() => setHover(null)}>
            <button type="button" className="pos-list-champ" onClick={() => onChampion(g.jungler.champion)}
                    aria-pressed={champion === g.jungler.champion}
                    title={champion === g.jungler.champion ? "Show every jungler" : `Only ${g.jungler.champion} games`}>
              <Champ name={g.jungler.champion} size={30} />
            </button>
            <button type="button" className="pos-list-main" aria-pressed={isLocked} id={`jg-${g.game_id}`}
                    onClick={() => setLocked(isLocked ? null : g.game_id)}>
              <span className="pos-list-top">
                <span className={`pill ${g.side}`}>{g.side === "BLUE" ? "Blue" : "Red"}</span>
                <span>vs {g.opponent.tag ?? g.opponent.name ?? "—"}</span>
                <span className={g.win == null ? "muted" : g.win ? "pos-win" : "pos-loss"}>
                  {g.win == null ? "—" : g.win ? "W" : "L"}
                </span>
                <span className="muted pos-num">{g.date}</span>
              </span>
              <span className="pos-list-sub">
                {dir && <span style={{ color: DIRECTION_COLOR[dir] }}>→ {dir === "top" ? "Top" : "Bot"} side</span>}
                <span className="muted">
                  recall {g.jungler.first_recall ? clock(g.jungler.first_recall.t_end) : "—"}
                  {" · "}{g.ganks.length} gank{g.ganks.length === 1 ? "" : "s"} to 15:00
                </span>
              </span>
            </button>
            <button type="button" className="pos-open" aria-expanded={open === g.game_id}
                    aria-label={open === g.game_id ? "Close this game's analysis" : "Open this game's analysis"}
                    title="Open this game's analysis"
                    onClick={() => setOpen(open === g.game_id ? null : g.game_id)}>
              {open === g.game_id ? "▾" : "▸"}
            </button>
          </div>
        );
      })}
    </div>
  );
}

function VisitsCard({ title, visits, note }: { title: string; visits: LaneVisitMatrix; note?: string }) {
  const lanes = ["top", "mid", "bot"].filter((l) => visits[l]);
  return (
    <Card title={title}>
      {note && <p className="muted pos-small">{note}</p>}
      {lanes.length ? (
        <table className="pos-mini">
          <thead><tr><th>Lane</th><th>Visits</th><th>Ganks</th><th>Where (ganks)</th></tr></thead>
          <tbody>
            {lanes.map((lane) => {
              const v = visits[lane];
              return (
                <tr key={lane}>
                  <td>{LANE_LABEL[lane] ?? lane}</td>
                  <td className="pos-num">{v.visits}</td>
                  <td className="pos-num">{v.ganks}</td>
                  <td className="muted">
                    {Object.entries(v.by_position).sort((a, b) => b[1] - a[1]).map(([p, n]) => `${n} ${POSITION_LABEL[p] ?? p}`).join(", ") || "—"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : <p className="muted">No lane visits.</p>}
    </Card>
  );
}

function Summary({ s }: { s: NonNullable<ReturnType<typeof useJunglePathing>["data"]>["summary"] }) {
  return (
    <div className="pos-cards">
      <Card title="First clear" className="wide">
        <div className="pos-stats">
          <Stat label="Games" value={s.games} />
          <Stat label="First recall" value={clock(s.first_recall.avg_t)}
                hint={s.first_recall.avg_level != null ? `level ${s.first_recall.avg_level} on average` : undefined} />
          <Stat label="First gank" value={clock(s.first_gank.avg_t)}
                hint={s.first_gank.games_without === 0 ? "a gank in every game"
                  : `${s.first_gank.games_without} game${s.first_gank.games_without === 1 ? "" : "s"} without one`} />
          <Stat label="Ganks / game" value={s.ganks_per_game ?? "—"} />
          <Stat label="Invades / game" value={s.invades_per_game ?? "—"} />
        </div>
      </Card>
      <div className="pos-cards even3 wide">
      <Card title="Start camp">
        <Bars items={s.start_camp} total={s.games} format={(m) => MONSTER_LABEL[m] ?? m} />
      </Card>
      <Card title="Start side">
        <Bars items={s.start_side} total={s.games} format={(v) => (v === "top" ? "Top side" : "Bot side")} />
      </Card>
      <Card title="First gank lane">
        <Bars items={s.first_gank.lane} total={s.games} format={(l) => LANE_LABEL[l] ?? l} />
      </Card>
      </div>
      <Card title="Most common clears (first 4 camps)" className="wide">
        <Bars items={s.clears} total={s.games} labelWidth="20rem"
              format={(v) => v.split(" > ").map((m) => MONSTER_LABEL[m] ?? m).join(" → ")} />
      </Card>
      <div className="pos-cards even3 wide">
        <VisitsCard title="Lane visits · 1st clear" visits={s.lane_visits.first_clear}
                    note={s.clear_ends.first != null ? `Until the first recall or death, ${clock(s.clear_ends.first)} on average.` : undefined} />
        <VisitsCard title="Lane visits · 2nd clear" visits={s.lane_visits.second_clear}
                    note={s.clear_ends.second != null ? `Until he's back in base again, ${clock(s.clear_ends.second)} on average.` : undefined} />
        <VisitsCard title="Lane visits · 5:00–15:00" visits={s.lane_visits.mid_game}
                    note="From 5:00, or from the end of the 2nd clear if it's later." />
      </div>
      <div className="pos-cards two wide">
      <Card title="Gank results">
        <Bars items={s.gank_results} total={s.gank_results.reduce((a, b) => a + b.count, 0)}
              format={(r) => resultLabel(r)} color={(r) => RESULT_COLOR[resultTone(r)]} />
      </Card>
      <Card title="Level 1 areas (0:00–1:30)">
        <Bars items={s.level_one_areas.filter((a) => a.value !== "own_base").slice(0, 6)} total={s.games}
              labelWidth="12rem"
              format={(a) => {
                const row = s.level_one_areas.find((x) => x.value === a);
                return <span title={row ? `${pct(row.share)} of games` : undefined}>{areaLabel(a)}</span>;
              }} />
      </Card>
      </div>
    </div>
  );
}
