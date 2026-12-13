// The team jungler's first 10 minutes in every game as a row of actions in
// order (camps, enemy camps, scuttles, objectives, ganks, recalls, deaths),
// with both comps. ▸ opens that game's full analysis below the row.
import { Fragment, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";

import { jungleDetailQuery, useJungleActions, type PosFilters } from "../../api/positions";
import { Champ, ErrorState } from "./common";
import { JungleGameDetail } from "./JungleGameDetail";
import { DIRECTION_COLOR, actClass, actionLabel, clock, resultLabel } from "./format";
import { ExpandRow } from "../../components/Expand";

const LEGEND: { cls: string; label: string }[] = [
  { cls: "act red", label: "Red buff" }, { cls: "act blue", label: "Blue buff" },
  { cls: "act", label: "Small camp" }, { cls: "act invade", label: "Enemy camp" },
  { cls: "act scuttle", label: "Scuttle" }, { cls: "act gank", label: "Gank" },
  { cls: "act dragon", label: "Dragon" }, { cls: "act epic", label: "Grubs / herald" },
  { cls: "act recall", label: "Recall" }, { cls: "act death", label: "Death" },
];

export function JungleActions({ filters, teamId, directions }: {
  filters: PosFilters; teamId: number;
  /** game id -> where the first clear ends (from the map view's data). */
  directions: Record<number, "top" | "bot" | undefined>;
}) {
  const { data, isLoading, error } = useJungleActions(filters, true);
  const [open, setOpen] = useState<number | null>(null);
  // Fetch the game first (same query as the analysis' default view), then
  // unroll it once at its full size.
  const queryClient = useQueryClient();
  const toggle = (id: number) => {
    if (open === id) { setOpen(null); return; }
    void queryClient.fetchQuery(jungleDetailQuery(id, teamId, 2, false)).catch(() => {}).finally(() => setOpen(id));
  };
  if (error) return <ErrorState what="the actions" error={error} />;
  if (isLoading || !data) return <p className="muted pos-state">Loading every game's first 10 minutes…</p>;
  if (!data.games.length) return <p className="muted pos-state">No games.</p>;
  const columns = Math.min(30, Math.max(...data.games.map((g) => g.actions.length)));

  return (
    <div className="pos-actions">
      <div className="pos-legend">
        {LEGEND.map((l) => (
          <span key={l.label}><i className={`pos-act-key ${l.cls}`} />{l.label}</span>
        ))}
        <span>First 10 minutes of the team's jungler.</span>
      </div>
      <div className="pos-table-wrap pos-actions-wrap">
        <table className="pos-table pos-actions-table">
          <thead>
            <tr>
              <th className="sticky c0"><span className="sr-only">Open</span></th>
              <th className="sticky c1">Team</th>
              <th>Enemy</th>
              <th>Side</th>
              <th>Clear ends</th>
              {Array.from({ length: columns }, (_, i) => <th key={i} className="pos-num">{i + 1}</th>)}
            </tr>
          </thead>
          <tbody>
            {data.games.map((g) => {
              const dir = directions[g.game_id];
              return (
                <Fragment key={g.game_id}>
                  <tr>
                    <td className="sticky c0">
                      <button type="button" className="pos-open" aria-expanded={open === g.game_id}
                              aria-label={open === g.game_id ? "Close this game" : `Open ${g.champion} vs ${g.opponent.tag ?? g.opponent.name}`}
                              onClick={() => toggle(g.game_id)}>
                        {open === g.game_id ? "▾" : "▸"}
                      </button>
                    </td>
                    <td className="sticky c1">
                      <span className="pos-comp-icons" title={g.team.map((p) => p.champion).join(", ")}>
                        {g.team.map((p) => <Champ key={p.role} name={p.champion} size={p.role === "JUNGLE" ? 24 : 18} />)}
                      </span>
                    </td>
                    <td>
                      <span className="pos-comp-icons" title={`${g.opponent.tag ?? g.opponent.name ?? ""}: ${g.enemy.map((p) => p.champion).join(", ")}`}>
                        {g.enemy.map((p) => <Champ key={p.role} name={p.champion} size={18} />)}
                      </span>
                    </td>
                    <td>
                      <span className={`pill ${g.side}`}>{g.side === "BLUE" ? "Blue" : "Red"}</span>{" "}
                      <span className={g.win == null ? "muted" : g.win ? "pos-win" : "pos-loss"}>{g.win == null ? "" : g.win ? "W" : "L"}</span>
                    </td>
                    <td>{dir ? <span style={{ color: DIRECTION_COLOR[dir] }}>→ {dir === "top" ? "Top" : "Bot"}</span> : "—"}</td>
                    {Array.from({ length: columns }, (_, i) => {
                      const a = g.actions[i];
                      return (
                        <td key={i} className="pos-act-cell">
                          {a && (
                            <span className={actClass(a)} title={a.result ? `${a.kind === "invade" ? "Enemy " : ""}${actionLabel(a)} · ${resultLabel(a.result)}` : `${a.kind === "invade" ? "Enemy " : ""}${actionLabel(a)}`}>
                              <span className="pos-act-name">{actionLabel(a)}</span>
                              <span className="pos-act-t">{clock(a.t)}</span>
                            </span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                  <ExpandRow open={open === g.game_id} className="pos-detail-row" colSpan={5 + columns}>
                    <JungleGameDetail gameId={g.game_id} teamId={teamId} />
                  </ExpandRow>
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
