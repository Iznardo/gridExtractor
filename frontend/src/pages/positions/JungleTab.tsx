// Jungle pathing: how the team's jungler starts, clears and where he shows up.
import { useMemo, useState } from "react";

import { useJunglePathing, type JungleGame } from "../../api/positions";
import { RiftMap, type MapPath, type MapPoint } from "../../components/RiftMap";
import { Bars, Card, Champ, GameCells, LoadState, Stat, TabControls } from "./common";
import { MONSTER_LABEL, SIDE_COLOR, clock, useTabFilters } from "./format";

type Props = { teamId: number | null; dateFrom?: string; dateTo?: string };

const LANE_LABEL: Record<string, string> = { top: "Top", mid: "Mid", bot: "Bot" };
const POSITION_LABEL: Record<string, string> = {
  defensive: "under own towers", laning: "laning zone", dive: "dive",
};

export function JungleTab(props: Props) {
  const { state, setState, filters } = useTabFilters(props);
  const { data, isLoading, error } = useJunglePathing(filters);
  const [active, setActive] = useState<number | null>(null);

  const { paths, points } = useMemo(() => {
    const paths: MapPath[] = [];
    const points: MapPoint[] = [];
    for (const g of data?.games ?? []) {
      paths.push({ id: g.game_id, points: g.jungler.path, color: SIDE_COLOR[g.side], width: 2, opacity: 0.35 });
      const show = active == null || active === g.game_id;
      if (!show) continue;
      for (const c of g.jungler.camps) {
        points.push({
          x: c.x, y: c.y, color: SIDE_COLOR[g.side], radius: active === g.game_id ? 9 : 4,
          label: active === g.game_id ? String(c.order) : undefined,
          title: `${MONSTER_LABEL[c.monster] ?? c.monster} at ${clock(c.t)}`,
        });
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
                ariaLabel="First clear of the team's jungler in each game, until his first recall" />
              <div className="pos-legend">
                <span><i className="pos-dot" style={{ background: SIDE_COLOR.BLUE }} />Blue-side games</span>
                <span><i className="pos-dot" style={{ background: SIDE_COLOR.RED }} />Red-side games</span>
                <span>Paths until the first recall. Hover a game below to number its camps.</span>
              </div>
            </div>
            <div className="pos-cards">
              <Card title="Start" className="wide">
                <div className="pos-stats">
                  <Stat label="Games" value={s.games} />
                  <Stat label="First recall" value={clock(s.first_recall.avg_t)}
                        hint={s.first_recall.avg_level != null ? `level ${s.first_recall.avg_level} on average` : undefined} />
                  <Stat label="First gank" value={clock(s.first_gank.avg_t)}
                        hint={`${s.first_gank.games_without} game(s) without one`} />
                  <Stat label="Ganks / game" value={s.ganks_per_game ?? "—"} />
                  <Stat label="Invades / game" value={s.invades_per_game ?? "—"} />
                </div>
              </Card>
              <Card title="Start camp">
                <Bars items={s.start_camp} total={s.games} format={(m) => MONSTER_LABEL[m] ?? m} />
              </Card>
              <Card title="Start side">
                <Bars items={s.start_side} total={s.games} format={(v) => (v === "top" ? "Top side" : "Bot side")} />
              </Card>
              <Card title="Most common clears (first 4 camps)" className="wide">
                <Bars items={s.clears} total={s.games} labelWidth="20rem"
                      format={(v) => v.split(" > ").map((m) => MONSTER_LABEL[m] ?? m).join(" → ")} />
              </Card>
              <Card title="First gank lane">
                <Bars items={s.first_gank.lane} total={s.games} format={(l) => LANE_LABEL[l] ?? l} />
              </Card>
              <Card title="Lane visits to 15:00" className="wide">
                <table className="pos-mini">
                  <thead><tr><th>Lane</th><th>Visits</th><th>Ganks</th><th>Where</th></tr></thead>
                  <tbody>
                    {Object.entries(s.lane_visits).map(([lane, v]) => (
                      <tr key={lane}>
                        <td>{LANE_LABEL[lane] ?? lane}</td>
                        <td>{v.visits}</td>
                        <td>{v.ganks}</td>
                        <td className="muted">
                          {Object.entries(v.by_position).map(([p, n]) => `${n} ${POSITION_LABEL[p] ?? p}`).join(", ") || "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>
              <Card title="Gank results">
                <Bars items={s.gank_results} total={s.gank_results.reduce((a, b) => a + b.count, 0)} />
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
  games: JungleGame[]; active: number | null; setActive: (id: number | null) => void;
}) {
  return (
    <div className="pos-table-wrap">
      <table className="pos-table">
        <thead>
          <tr>
            <th>Date</th><th>Opponent</th><th>Side</th><th>Result</th><th>Jungler</th>
            <th>First clear</th><th>First recall</th><th>Ganks to 15:00</th><th>Invades</th>
          </tr>
        </thead>
        <tbody>
          {games.map((g) => (
            <tr key={g.game_id} data-active={active === g.game_id}
                onMouseEnter={() => setActive(g.game_id)} onMouseLeave={() => setActive(null)}
                onFocus={() => setActive(g.game_id)} tabIndex={0}>
              <GameCells g={g} />
              <td><Champ name={g.jungler.champion} /></td>
              <td className="wrap">
                {g.jungler.first_clear.map((m) => MONSTER_LABEL[m] ?? m).join(" → ") || "—"}
              </td>
              <td className="pos-num">
                {g.jungler.first_recall ? `${clock(g.jungler.first_recall.t_end)} (lvl ${g.jungler.first_recall.level})` : "—"}
              </td>
              <td className="wrap">
                <div className="pos-chips">
                  {g.ganks.length === 0 && <span className="muted">—</span>}
                  {g.ganks.map((v, i) => (
                    <span key={i} className={`pos-chip ${v.result === "kill" || v.result === "assist" ? "good" : v.result === "death" ? "bad" : ""}`}
                          title={`${POSITION_LABEL[v.lane_position ?? ""] ?? ""} · vs ${v.enemies.join(", ")}`}>
                      {LANE_LABEL[v.lane] ?? v.lane} {clock(v.t_enter)} · {v.result}
                    </span>
                  ))}
                </div>
              </td>
              <td className="pos-num">{g.invades.length || "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
