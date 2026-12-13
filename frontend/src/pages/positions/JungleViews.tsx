// Jungle game grid: one mini map per game (our jungler vs theirs). The
// typical-routes view is on hold until its redesign (see docs/BACKLOG.md).
import type { JungleGame } from "../../api/positions";
import { MiniMap } from "../../components/RiftMap";
import { Champ } from "./common";
import { DIRECTION_COLOR, MONSTER_LABEL } from "./format";

const camps = (g: JungleGame, n = 3) => g.jungler.first_clear.slice(0, n).map((m) => MONSTER_LABEL[m] ?? m).join(" → ");
const vs = (g: JungleGame) => `${g.jungler.champion} vs ${g.jungler.enemy_champion ?? "?"} (${g.opponent.tag ?? g.opponent.name ?? "?"})`;

function Result({ win }: { win: boolean | null }) {
  return <span className={win == null ? "muted" : win ? "pos-win" : "pos-loss"}>{win == null ? "" : win ? "W" : "L"}</span>;
}

// ---------- Game grid ----------

export function GameGrid({ games, onOpen }: { games: JungleGame[]; onOpen: (id: number) => void }) {
  return (
    <div className="jv-grid">
      {games.map((g) => {
        const color = g.jungler.clear_end ? DIRECTION_COLOR[g.jungler.clear_end.side] : "#9ca3af";
        return (
          <button key={g.game_id} type="button" className="jv-cell" onClick={() => onOpen(g.game_id)}
                  aria-label={`Open ${vs(g)}, ${g.date}`}>
            <span className="jv-cell-meta">
              <Champ name={g.jungler.champion} size={22} />
              <span className="muted">vs</span>
              <Champ name={g.jungler.enemy_champion} size={22} />
              <span className="jv-cell-opp">{g.opponent.tag ?? g.opponent.name ?? "—"}</span>
              <span className={`pill ${g.side}`}>{g.side === "BLUE" ? "B" : "R"}</span>
              <Result win={g.win} />
            </span>
            <MiniMap size={200} ariaLabel={`First clear, ${vs(g)}, ${g.date}`}
                     paths={[{ id: g.game_id, points: g.jungler.path, color, width: 1.6 }]}
                     points={g.jungler.camps.slice(0, 6).map((c) => ({ x: c.x, y: c.y, color, radius: 4.5, label: String(c.order) }))} />
            <span className="muted pos-small jv-cell-sub">{camps(g, 4)}</span>
          </button>
        );
      })}
    </div>
  );
}
