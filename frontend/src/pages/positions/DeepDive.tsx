// One game opened in depth: blue picks | map | red picks in one block, the
// actions of both sides below, and how the game compares with the team's
// conclusions list for each tab.
import type { ReactNode } from "react";

import type { CompPlayer, JungleAction, Pattern, Side } from "../../api/positions";
import { Champ } from "./common";
import { ROLE_SHORT, SIDE_COLOR, actClass, actionLabel, clock, patternScope, resultLabel } from "./format";

const SIDES: Side[] = ["BLUE", "RED"];

function PicksColumn({ side, players, scouted, active, onHover }: {
  side: Side; players: (CompPlayer & { name?: string })[]; scouted: boolean;
  active: string | null; onHover: (role: string | null) => void;
}) {
  return (
    <div className={`deep-picks ${side.toLowerCase()}`} aria-label={`${side === "BLUE" ? "Blue" : "Red"} side picks`}>
      <div className="deep-picks-head">
        <i className="pos-dot" style={{ background: SIDE_COLOR[side] }} aria-hidden="true" />
        <span>{side === "BLUE" ? "Blue" : "Red"}</span>
        {scouted && <span className="deep-scouted">scouted</span>}
      </div>
      {players.map((p) => (
        <button key={p.role} type="button" className="deep-pick" aria-pressed={active === `${side}:${p.role}`}
                onMouseEnter={() => onHover(`${side}:${p.role}`)} onMouseLeave={() => onHover(null)}
                onFocus={() => onHover(`${side}:${p.role}`)} onBlur={() => onHover(null)}>
          <Champ name={p.champion} size={38} />
          <span className="deep-pick-text">
            <span className="deep-pick-role">{ROLE_SHORT[p.role] ?? p.role}</span>
            <span className="deep-pick-champ">{p.champion}</span>
          </span>
        </button>
      ))}
    </div>
  );
}

/** Blue picks | the map | red picks. `active` is "SIDE:ROLE" of the hovered pick. */
export function DeepLayout({ teams, teamSide, active, onHover, children }: {
  teams: Record<Side, (CompPlayer & { name?: string })[]>; teamSide: Side | null;
  active: string | null; onHover: (key: string | null) => void; children: ReactNode;
}) {
  return (
    <div className="deep-layout">
      <PicksColumn side="BLUE" players={teams.BLUE} scouted={teamSide === "BLUE"} active={active} onHover={onHover} />
      <div className="deep-map">{children}</div>
      <PicksColumn side="RED" players={teams.RED} scouted={teamSide === "RED"} active={active} onHover={onHover} />
    </div>
  );
}

/** Both junglers' actions, one column per side, in order. */
export function ActionColumns({ actions, until }: { actions: Record<Side, JungleAction[]>; until?: number }) {
  return (
    <div className="deep-actions">
      {SIDES.map((side) => (
        <section key={side} aria-label={`${side === "BLUE" ? "Blue" : "Red"} jungler actions`}>
          <h3 className="deep-sub"><i className="pos-dot" style={{ background: SIDE_COLOR[side] }} /> {side === "BLUE" ? "Blue" : "Red"} jungler</h3>
          <ol className="deep-act-list">
            {actions[side].filter((a) => until == null || a.t <= until).map((a, i) => (
              <li key={i}>
                <span className="pos-num deep-act-t">{clock(a.t)}</span>
                <span className={actClass(a)}><span className="pos-act-name">{actionLabel(a)}</span></span>
                {a.result && <span className="muted pos-small">{resultLabel(a.result)}</span>}
              </li>
            ))}
            {actions[side].length === 0 && <li className="muted">No actions</li>}
          </ol>
        </section>
      ))}
    </div>
  );
}

/** The team's usual patterns: what repeats in most games, overall or on one side. */
export function Conclusions({ patterns, empty = "Nothing repeats in 60% of these games yet." }: {
  patterns: Pattern[]; empty?: string;
}) {
  if (!patterns.length) return <p className="muted pos-small">{empty}</p>;
  return (
    <ul className="deep-conclusions">
      {patterns.map((p, i) => (
        <li key={i}>
          <span className="deep-scope">{patternScope(p.side)}</span>
          <span className="deep-text">{p.text}</span>
          <span className="deep-count pos-num" title={`${Math.round(p.share * 100)}% of games`}>{p.count}/{p.games}</span>
        </li>
      ))}
    </ul>
  );
}
