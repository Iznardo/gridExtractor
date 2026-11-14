// Support openings: level 1, lane arrival, roams and first recall.
import { useMemo, useState } from "react";

import { useSupportOpenings, type SupportGame } from "../../api/positions";
import { ItemIcon } from "../../components/icons";
import { RiftMap, type MapPath, type MapPoint } from "../../components/RiftMap";
import { Bars, Card, Champ, GameCells, LoadState, Stat, TabControls } from "./common";
import { SIDE_COLOR, areaLabel, clock, pct, useTabFilters } from "./format";

type Props = { teamId: number | null; dateFrom?: string; dateTo?: string };

export function SupportTab(props: Props) {
  const { state, setState, filters } = useTabFilters(props);
  const { data, isLoading, error } = useSupportOpenings(filters);
  const [active, setActive] = useState<number | null>(null);

  const { paths, points } = useMemo(() => {
    const paths: MapPath[] = [];
    const points: MapPoint[] = [];
    for (const g of data?.games ?? []) {
      paths.push({ id: g.game_id, points: g.support.path, color: SIDE_COLOR[g.side], width: 2, opacity: 0.35 });
      if (active != null && active !== g.game_id) continue;
      for (const w of g.support.wards) {
        points.push({ x: w.x, y: w.y, color: "#e5e7eb", radius: 4, shape: "diamond",
                      title: `Ward at ${clock(w.t)}` });
      }
    }
    return { paths, points };
  }, [data, active]);

  const s = data?.summary;
  return (
    <div className="pos-tab">
      <TabControls state={state} setState={setState} />
      <LoadState isLoading={isLoading} error={error} games={s?.games} />
      {data && s && s.games > 0 && (
        <>
          <div className="pos-layout">
            <div>
              <RiftMap paths={paths} points={points} highlightId={active}
                ariaLabel="The team's support path for the first four minutes of each game, with wards" />
              <div className="pos-legend">
                <span><i className="pos-dot" style={{ background: SIDE_COLOR.BLUE }} />Blue-side games</span>
                <span><i className="pos-dot" style={{ background: SIDE_COLOR.RED }} />Red-side games</span>
                <span>Paths to 4:00. Hover a game below to highlight it.</span>
              </div>
            </div>
            <div className="pos-cards">
              <Card title="Roams to 4:00" className="wide">
                <div className="pos-stats">
                  <Stat label="Games" value={s.games} />
                  <Stat label="Games with a roam" value={pct(s.roam_rate)} />
                  <Stat label="First roam" value={clock(s.first_roam_avg_t)} hint="on average" />
                  <Stat label="Roams with jungler" value={pct(s.roams_with_jungler)} />
                  <Stat label="First recall" value={clock(s.first_recall_avg_t)} hint="on average" />
                </div>
              </Card>
              <Card title="Roam targets">
                <Bars items={s.roam_targets} total={s.roam_targets.reduce((a, b) => a + b.count, 0)}
                      format={(a) => areaLabel(a)} empty="No roams" />
              </Card>
              <Card title="Roam results">
                <Bars items={s.roam_results} total={s.roam_results.reduce((a, b) => a + b.count, 0)} empty="No roams" />
              </Card>
              <Card title="Level 1 at 1:00">
                <Bars items={s.lvl1_area.slice(0, 5)} total={s.games} format={(a) => areaLabel(a)} />
              </Card>
              <Card title="First recall items">
                <Bars items={s.first_recall_items} total={s.games}
                      format={(items) => <span className="pos-chips">{items.map((id, i) => <ItemIcon key={i} id={id} size={20} />)}</span>} />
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
  games: SupportGame[]; active: number | null; setActive: (id: number | null) => void;
}) {
  return (
    <div className="pos-table-wrap">
      <table className="pos-table">
        <thead>
          <tr><th>Date</th><th>Opponent</th><th>Side</th><th>Result</th><th>Support</th>
              <th>In lane</th><th>Roams to 4:00</th><th>First recall</th></tr>
        </thead>
        <tbody>
          {games.map((g) => {
            const sup = g.support;
            return (
              <tr key={g.game_id} data-active={active === g.game_id} tabIndex={0}
                  onMouseEnter={() => setActive(g.game_id)} onMouseLeave={() => setActive(null)}
                  onFocus={() => setActive(g.game_id)}>
                <GameCells g={g} />
                <td><Champ name={sup.champion} /></td>
                <td className="pos-num">{clock(sup.lane_arrival?.t)}</td>
                <td className="wrap">
                  <div className="pos-chips">
                    {sup.roams.length === 0 && <span className="muted">—</span>}
                    {sup.roams.map((r, i) => (
                      <span key={i} className={`pos-chip ${r.result === "kill" || r.result === "assist" ? "good" : r.result === "death" ? "bad" : ""}`}
                            title={r.with_jungler_s >= 3 ? `with the jungler ${r.with_jungler_s}s` : "without the jungler"}>
                        {r.type === "river" ? "River" : "Roam"} {areaLabel(r.target)} {clock(r.t_enter)} · {r.result}
                      </span>
                    ))}
                  </div>
                </td>
                <td>
                  {sup.first_recall ? (
                    <span className="pos-chips">
                      <span className="pos-num">{clock(sup.first_recall.t_end)}</span>
                      {sup.first_recall.items.map((id, i) => <ItemIcon key={i} id={id} size={20} />)}
                      <span className="muted pos-small">→ {areaLabel(sup.first_recall.destination)}{sup.first_recall.teleport ? " (TP)" : ""}</span>
                    </span>
                  ) : "—"}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
