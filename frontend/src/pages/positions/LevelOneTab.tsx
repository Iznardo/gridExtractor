// Level 1: where the five players stand before the first camps, wards and invades.
import { useMemo, useState } from "react";

import { useLevelOne, type LevelOneGame } from "../../api/positions";
import { RiftMap, type MapPath, type MapPoint } from "../../components/RiftMap";
import { Bars, Card, Champ, GameCells, LoadState, Stat, TabControls } from "./common";
import { ROLE_COLOR, ROLE_SHORT, areaLabel, clock, pct, useTabFilters } from "./format";

type Props = { teamId: number | null; dateFrom?: string; dateTo?: string };
const MARKS = [{ value: "30", label: "0:30" }, { value: "60", label: "1:00" }, { value: "85", label: "1:25" }];
const ROLES = ["TOP", "JUNGLE", "MID", "ADC", "SUPPORT"];

export function LevelOneTab(props: Props) {
  const { state, setState, filters } = useTabFilters(props);
  const { data, isLoading, error } = useLevelOne(filters);
  const [mark, setMark] = useState("60");
  const [showPaths, setShowPaths] = useState(false);
  const [active, setActive] = useState<number | null>(null);

  const { paths, points } = useMemo(() => {
    const paths: MapPath[] = [];
    const points: MapPoint[] = [];
    for (const g of data?.games ?? []) {
      if (active != null && active !== g.game_id) continue;
      for (const p of g.players) {
        if (showPaths) {
          paths.push({ id: `${g.game_id}-${p.role}`, points: p.path.filter((pt) => pt[0] <= Number(mark)),
                       color: ROLE_COLOR[p.role] ?? "#999", width: 1.5, opacity: 0.4 });
        }
        const m = p.marks[mark];
        if (m) points.push({ x: m.x, y: m.y, color: ROLE_COLOR[p.role] ?? "#999", radius: 5,
                             title: `${p.champion} (${p.role}) · ${areaLabel(m.area)}` });
      }
      for (const w of g.wards) {
        if (w.t <= Number(mark)) points.push({ x: w.x, y: w.y, color: "#e5e7eb", radius: 4, shape: "diamond" });
      }
    }
    return { paths, points };
  }, [data, mark, showPaths, active]);

  const s = data?.summary;
  return (
    <div className="pos-tab">
      <TabControls state={state} setState={setState}>
        <div className="pos-seg" role="group" aria-label="Moment">
          <span className="pos-seg-label">Moment</span>
          {MARKS.map((m) => (
            <button key={m.value} type="button" aria-pressed={mark === m.value} onClick={() => setMark(m.value)}>
              {m.label}
            </button>
          ))}
        </div>
        <label className="pos-small">
          <input type="checkbox" checked={showPaths} onChange={(e) => setShowPaths(e.target.checked)} /> Paths
        </label>
      </TabControls>
      <LoadState isLoading={isLoading} error={error} games={s?.games} />
      {data && s && s.games > 0 && (
        <>
          <div className="pos-layout">
            <div>
              <RiftMap paths={paths} points={points}
                ariaLabel={`Positions of the team's five players at ${MARKS.find((m) => m.value === mark)?.label} in each game`} />
              <div className="pos-legend">
                {ROLES.map((r) => (
                  <span key={r}><i className="pos-dot" style={{ background: ROLE_COLOR[r] }} />{ROLE_SHORT[r]}</span>
                ))}
                <span><i className="pos-dot" style={{ background: "#e5e7eb", borderRadius: 1, transform: "rotate(45deg)" }} />Wards</span>
              </div>
            </div>
            <div className="pos-cards">
              <Card title="Invades" className="wide">
                <div className="pos-stats">
                  <Stat label="Games" value={s.games} />
                  <Stat label="They invade" value={pct(s.invade_rate)} hint="games with a level 1 invade" />
                  <Stat label="Get invaded" value={pct(s.invaded_rate)} />
                </div>
              </Card>
              {ROLES.map((role) => (
                <Card key={role} title={`${ROLE_SHORT[role]} at ${MARKS.find((m) => m.value === mark)?.label}`}>
                  <Bars items={(s.marks[mark]?.[role] ?? []).slice(0, 4)} total={s.games} format={(a) => areaLabel(a)} />
                </Card>
              ))}
              <Card title="Level 1 ward spots">
                <Bars items={s.ward_areas.slice(0, 6)} total={s.games} format={(a) => areaLabel(a)} />
              </Card>
            </div>
          </div>
          <GameTable games={data.games} active={active} setActive={setActive} />
        </>
      )}
    </div>
  );
}

function GameTable({ games, active, setActive }: {
  games: LevelOneGame[]; active: number | null; setActive: (id: number | null) => void;
}) {
  return (
    <div className="pos-table-wrap">
      <table className="pos-table">
        <thead>
          <tr><th>Date</th><th>Opponent</th><th>Side</th><th>Result</th><th>Players</th><th>Wards</th><th>Invades</th></tr>
        </thead>
        <tbody>
          {games.map((g) => (
            <tr key={g.game_id} data-active={active === g.game_id} tabIndex={0}
                onMouseEnter={() => setActive(g.game_id)} onMouseLeave={() => setActive(null)}
                onFocus={() => setActive(g.game_id)}>
              <GameCells g={g} />
              <td><div className="pos-chips">{g.players.map((p) => <Champ key={p.role} name={p.champion} />)}</div></td>
              <td className="pos-num">{g.wards.length}</td>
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
          ))}
        </tbody>
      </table>
    </div>
  );
}
