// Shared bits of the position-based scouting tabs.
import { useMemo, type CSSProperties, type ReactNode } from "react";

import type { Counted, GameMeta } from "../../api/positions";
import { ChampIcon } from "../../components/icons";
import { useChampMaps } from "../../lib/champs";
import type { TabFilterState } from "./format";
import "./positions.css";

// ---- per-tab filters (side and game type), on top of the page's team/date ----

function Segmented<T extends string>({ label, value, options, onChange }: {
  label: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void;
}) {
  return (
    <div className="pos-seg" role="group" aria-label={label}>
      <span className="pos-seg-label">{label}</span>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={value === o.value}
                onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function TabControls({ state, setState, children }: {
  state: TabFilterState; setState: (s: TabFilterState) => void; children?: ReactNode;
}) {
  return (
    <div className="pos-controls">
      <Segmented label="Side" value={state.side}
        options={[{ value: "", label: "Both" }, { value: "BLUE", label: "Blue" }, { value: "RED", label: "Red" }]}
        onChange={(side) => setState({ ...state, side })} />
      <Segmented label="Games" value={state.gameTypes}
        options={[{ value: "OFFICIAL,SCRIM", label: "All" }, { value: "OFFICIAL", label: "Official" },
                  { value: "SCRIM", label: "Scrims" }]}
        onChange={(gameTypes) => setState({ ...state, gameTypes })} />
      {children}
    </div>
  );
}

// ---- states ----

export function LoadState({ isLoading, error, games }: {
  isLoading: boolean; error: unknown; games: number | undefined;
}) {
  if (isLoading) return <p className="pos-state muted">Loading…</p>;
  if (error) return <p className="pos-state">Couldn't load: {(error as Error).message}</p>;
  if (games === 0) {
    return (
      <p className="pos-state muted">
        No position data for this team with these filters. Games extracted before position data
        existed need a backfill: <code>python -m src.maintenance.backfill_captures --team …</code>
      </p>
    );
  }
  return null;
}

// ---- small building blocks ----

export function Champ({ name, size = 22 }: { name: string | null | undefined; size?: number }) {
  const { list } = useChampMaps();
  const byAlias = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of list) {
      m.set(c.alias.toLowerCase(), c.id);
      m.set(c.name.toLowerCase(), c.id);
    }
    return m;
  }, [list]);
  const id = name ? byAlias.get(name.toLowerCase()) : undefined;
  if (id == null) return <span className="pos-champ-text">{name ?? "?"}</span>;
  return <ChampIcon id={id} name={name} size={size} />;
}

export function GameCells({ g }: { g: GameMeta }) {
  return (
    <>
      <td className="pos-num">{g.date}</td>
      <td>{g.opponent.tag ?? g.opponent.name ?? "—"}</td>
      <td><span className={`pill ${g.side}`}>{g.side === "BLUE" ? "Blue" : "Red"}</span></td>
      <td className={g.win == null ? "muted" : g.win ? "pos-win" : "pos-loss"}>
        {g.win == null ? "—" : g.win ? "W" : "L"}
      </td>
    </>
  );
}

export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: ReactNode }) {
  return (
    <div className="pos-stat">
      <span className="pos-stat-label">{label}</span>
      <span className="pos-stat-value">{value}</span>
      {hint != null && <span className="pos-stat-hint muted">{hint}</span>}
    </div>
  );
}

export function Bars<T>({ items, total, format, empty = "None", labelWidth }: {
  items: Counted<T>[]; total: number; format?: (v: T) => ReactNode; empty?: string;
  /** Width of the label column (CSS length), for long labels. */
  labelWidth?: string;
}) {
  if (!items.length) return <p className="muted pos-small">{empty}</p>;
  return (
    <ul className="pos-bars" style={labelWidth ? ({ "--label-w": labelWidth } as CSSProperties) : undefined}>
      {items.map((it, i) => (
        <li key={i}>
          <span className="pos-bar-label">{format ? format(it.value) : String(it.value)}</span>
          <span className="pos-bar-track" aria-hidden="true">
            <span className="pos-bar-fill" style={{ width: `${total ? (it.count / total) * 100 : 0}%` }} />
          </span>
          <span className="pos-bar-count">{it.count}</span>
        </li>
      ))}
    </ul>
  );
}

export function Card({ title, children, className }: { title: string; children: ReactNode; className?: string }) {
  return (
    <section className={`pos-card ${className ?? ""}`}>
      <h3>{title}</h3>
      {children}
    </section>
  );
}
