// Proximity: how close the jungler and the support play to each teammate by
// phase, and where jungler and support connect.
import { useMemo } from "react";

import { useProximity, type PhaseShares } from "../../api/positions";
import { RiftMap } from "../../components/RiftMap";
import { Bars, Card, Champ, GameCells, LoadState, Stat, TabControls } from "./common";
import { ROLE_COLOR, ROLE_SHORT, areaLabel, pct, useTabFilters } from "./format";

type Props = { teamId: number | null; dateFrom?: string; dateTo?: string };
const PHASE_LABEL: Record<string, string> = { "0-7": "0–7 min", "7-15": "7–15 min", "15+": "15+ min" };
const MATE_ORDER = ["TOP", "JUNGLE", "MID", "ADC", "SUPPORT"];
const KIND_LABEL: Record<string, string> = {
  lvl1: "Level 1", objective: "Objective", invade: "Invade", gank: "Gank", vision: "Vision", other: "Other",
};

/** Background for a share cell: transparent at 0, solid blue at 100%. */
function heat(v: number | null | undefined) {
  if (v == null) return undefined;
  return { background: `rgba(59, 130, 246, ${0.12 + v * 0.75})` };
}

function HeatTable({ phases, focus }: { phases: PhaseShares[]; focus: string }) {
  const mates = MATE_ORDER.filter((m) => m !== focus && phases.some((p) => m in p.near));
  return (
    <table className="pos-heat">
      <thead>
        <tr><th scope="col">Near</th>{phases.map((p) => <th key={p.phase} scope="col">{PHASE_LABEL[p.phase] ?? p.phase}</th>)}</tr>
      </thead>
      <tbody>
        {mates.map((m) => (
          <tr key={m}>
            <th scope="row"><i className="pos-dot" style={{ background: ROLE_COLOR[m] }} /> {ROLE_SHORT[m]}</th>
            {phases.map((p) => <td key={p.phase} style={heat(p.near[m])}>{pct(p.near[m])}</td>)}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function MinuteChart({ minutes, focus }: { minutes: Record<string, (number | null)[]>; focus: string }) {
  const W = 420, H = 140, PAD = 24;
  const length = Math.max(0, ...Object.values(minutes).map((s) => s.length));
  const shown = Math.min(length, 25);
  if (shown < 2) return null;
  const x = (i: number) => PAD + (i / (shown - 1)) * (W - PAD - 6);
  const y = (v: number) => H - 16 - v * (H - 26);
  return (
    <svg className="pos-chart" viewBox={`0 0 ${W} ${H}`} role="img"
         aria-label={`Share of each minute the ${ROLE_SHORT[focus]} spends near each teammate, first 25 minutes`}>
      {[0, 0.5, 1].map((v) => (
        <g key={v}>
          <line x1={PAD} x2={W - 6} y1={y(v)} y2={y(v)} stroke="var(--border)" strokeWidth={1} />
          <text x={2} y={y(v) + 3}>{v * 100}%</text>
        </g>
      ))}
      {[0, 7, 15, 24].filter((m) => m < shown).map((m) => (
        <text key={m} x={x(m)} y={H - 2} textAnchor="middle">{m}′</text>
      ))}
      {MATE_ORDER.filter((m) => m in minutes).map((m) => {
        const pts = minutes[m].slice(0, shown)
          .map((v, i) => (v == null ? null : `${x(i).toFixed(1)},${y(v).toFixed(1)}`))
          .filter(Boolean).join(" ");
        return <polyline key={m} points={pts} fill="none" stroke={ROLE_COLOR[m]} strokeWidth={2} />;
      })}
    </svg>
  );
}

export function ProximityTab(props: Props) {
  const { state, setState, filters } = useTabFilters(props);
  const { data, isLoading, error } = useProximity(filters);

  const areaShade = useMemo(() => {
    const areas = data?.summary.duo.areas ?? [];
    const top = areas[0]?.seconds ?? 0;
    // Shade the areas on the real map: relative "own/enemy" names don't exist
    // there, so this view shades only shared areas (river, lanes, pits).
    const out: Record<string, number> = {};
    for (const a of areas) if (top) out[a.value] = a.seconds / top;
    return out;
  }, [data]);

  const s = data?.summary;
  return (
    <div className="pos-tab">
      <TabControls state={state} setState={setState} />
      <LoadState isLoading={isLoading} error={error} games={s?.games} />
      {data && s && s.games > 0 && (
        <>
          <div className="pos-cards two">
            {["JUNGLE", "SUPPORT"].map((role) => {
              const p = s.players[role];
              if (!p) return null;
              return (
                <Card key={role} title={`${ROLE_SHORT[role]} near each teammate`}>
                  <HeatTable phases={p.phases} focus={role} />
                  <MinuteChart minutes={p.minutes} focus={role} />
                  <div className="pos-legend">
                    {MATE_ORDER.filter((m) => m in p.minutes).map((m) => (
                      <span key={m}><i className="pos-dot" style={{ background: ROLE_COLOR[m] }} />{ROLE_SHORT[m]}</span>
                    ))}
                  </div>
                </Card>
              );
            })}
          </div>
          <div className="pos-layout">
            <div>
              <RiftMap areaShade={areaShade}
                ariaLabel="Areas where the team's jungler and support play together, shaded by time" />
              <div className="pos-legend"><span>Shaded: where jungler and support play together (river, lanes and pits).</span></div>
            </div>
            <div className="pos-cards">
              <Card title="Jungler + support" className="wide">
                <div className="pos-stats">
                  <Stat label="Games" value={s.games} />
                  {s.duo.phases.map((p) => (
                    <Stat key={p.phase} label={`Together ${PHASE_LABEL[p.phase] ?? p.phase}`} value={pct(p.share)} />
                  ))}
                </div>
              </Card>
              <Card title="What they do together">
                <Bars items={s.duo.kinds} total={s.duo.kinds.reduce((a, b) => a + b.count, 0)}
                      format={(k) => KIND_LABEL[k] ?? k} />
              </Card>
              <Card title="Where they connect">
                <Bars items={s.duo.areas.map((a) => ({ value: a.value, count: Math.round(a.seconds) }))}
                      total={s.duo.areas[0]?.seconds ?? 0} format={(a) => areaLabel(a)} />
                <p className="muted pos-small">Seconds together, all games.</p>
              </Card>
            </div>
          </div>
          <div className="pos-table-wrap">
            <table className="pos-table">
              <thead>
                <tr><th>Date</th><th>Opponent</th><th>Side</th><th>Result</th><th>Jungler</th>
                    <th>Jungler near (0–7)</th><th>Support</th><th>Together by phase</th></tr>
              </thead>
              <tbody>
                {data.games.map((g) => {
                  const jg = g.players.JUNGLE, sup = g.players.SUPPORT;
                  const early = jg?.phases.find((p) => p.phase === "0-7");
                  return (
                    <tr key={g.game_id}>
                      <GameCells g={g} />
                      <td><Champ name={jg?.champion} /></td>
                      <td className="wrap">
                        <div className="pos-chips">
                          {early && MATE_ORDER.filter((m) => m in early.near).map((m) => (
                            <span key={m} className="pos-chip">{ROLE_SHORT[m]} {pct(early.near[m])}</span>
                          ))}
                        </div>
                      </td>
                      <td><Champ name={sup?.champion} /></td>
                      <td className="pos-num">{g.duo?.phases.map((p) => pct(p.share)).join(" · ") ?? "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
