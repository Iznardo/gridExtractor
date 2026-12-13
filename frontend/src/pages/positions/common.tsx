// Shared bits of the position-based scouting tabs.
import { useQueryClient } from "@tanstack/react-query";
import { useMemo, type CSSProperties, type ReactNode } from "react";

import { errorText } from "../../api/client";

import type { AreaRoute, AreaWalked, Counted, GameMeta } from "../../api/positions";
import { ChampIcon } from "../../components/icons";
import { useChampMaps } from "../../lib/champs";
import { ROLE_SHORT, areaLabel, clock, pct, type TabFilterState } from "./format";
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

/** A failed load: what failed, why in plain words, and a Retry that refetches
 *  the position data on screen (not the whole page). */
export function ErrorState({ what, error }: { what: string; error: unknown }) {
  const queryClient = useQueryClient();
  return (
    <p className="pos-state" role="alert">
      Couldn't load {what}. {errorText(error)}{" "}
      <button type="button" className="pos-toggle"
              onClick={() => void queryClient.refetchQueries({ queryKey: ["positions"], type: "active" })}>
        Retry
      </button>
    </p>
  );
}

export function LoadState({ isLoading, error, games }: {
  isLoading: boolean; error: unknown; games: number | undefined;
}) {
  if (isLoading) return <p className="pos-state muted">Loading…</p>;
  if (error) return <ErrorState what="this tab" error={error} />;
  if (games === 0) {
    return (
      <p className="pos-state muted">
        No position data for this team with these filters. Try both sides and all game types.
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

export function Stat({ label, value, hint, help }: {
  label: string; value: ReactNode; hint?: ReactNode;
  /** Definition shown on hover/focus of an ⓘ next to the label. */
  help?: string;
}) {
  return (
    <div className="pos-stat">
      <span className="pos-stat-label">{label}{help && <Help text={help} />}</span>
      <span className="pos-stat-value">{value}</span>
      {hint != null && <span className="pos-stat-hint muted">{hint}</span>}
    </div>
  );
}

/** ⓘ with a definition, readable on hover and on keyboard focus. */
export function Help({ text }: { text: string }) {
  return <span className="pos-help" tabIndex={0} role="note" aria-label={text} title={text}>ⓘ</span>;
}

export function Bars<T>({ items, total, format, empty = "None", labelWidth, color }: {
  items: Counted<T>[]; total: number; format?: (v: T) => ReactNode; empty?: string;
  /** Width of the label column (CSS length), for long labels. */
  labelWidth?: string;
  /** Fill colour per value (default blue). */
  color?: (v: T) => string | undefined;
}) {
  if (!items.length) return <p className="muted pos-small">{empty}</p>;
  return (
    <ul className="pos-bars" style={labelWidth ? ({ "--label-w": labelWidth } as CSSProperties) : undefined}>
      {items.map((it, i) => {
        const label = format ? format(it.value) : String(it.value);
        return (
        <li key={i}>
          {/* Full text on hover when a long label is cut. */}
          <span className="pos-bar-label" title={typeof label === "string" ? label : undefined}>{label}</span>
          <span className="pos-bar-track" aria-hidden="true">
            <span className="pos-bar-fill" style={{ width: `${total ? (it.count / total) * 100 : 0}%`, background: color?.(it.value) }} />
          </span>
          <span className="pos-bar-count">{it.count}</span>
        </li>
        );
      })}
    </ul>
  );
}

/** The areas a player walked through, in order: own base → own raptors → … */
export function AreaRouteChips({ route, skipBase = true }: { route: AreaRoute; skipBase?: boolean }) {
  const steps = skipBase ? route.filter((r) => r.area !== "own_base") : route;
  if (!steps.length) return <span className="muted">—</span>;
  return (
    <span className="pos-route">
      {steps.map((r, i) => (
        <span key={i} className="pos-route-step" title={`${clock(r.t_enter)}–${clock(r.t_exit)}`}>
          {i > 0 && <span className="pos-route-arrow" aria-hidden="true">→</span>}
          {areaLabel(r.area)}
        </span>
      ))}
    </span>
  );
}

/** Areas walked at level 1 as a table: one row per area, one column per role,
 *  each cell the share of games the role walked through it (darker = more). */
export function AreaMatrix({ byRole, roles, top = 14 }: {
  byRole: Record<string, AreaWalked[]>; roles: string[]; top?: number;
}) {
  const shares = new Map<string, Record<string, AreaWalked>>();
  for (const role of roles) {
    for (const a of byRole[role] ?? []) {
      if (a.value === "own_base") continue;   // everyone starts there
      const row = shares.get(a.value) ?? {};
      row[role] = a;
      shares.set(a.value, row);
    }
  }
  const rows = [...shares.entries()]
    .map(([area, cells]) => ({ area, cells, best: Math.max(...Object.values(cells).map((c) => c.share ?? 0)) }))
    .sort((a, b) => b.best - a.best)
    .slice(0, top);
  if (!rows.length) return <p className="muted pos-small">No data</p>;
  return (
    <table className="pos-heat">
      <thead>
        <tr><th scope="col">Area</th>{roles.map((r) => <th key={r} scope="col">{ROLE_SHORT[r] ?? r}</th>)}</tr>
      </thead>
      <tbody>
        {rows.map(({ area, cells }) => (
          <tr key={area}>
            <th scope="row" className={area.startsWith("enemy_") || area.endsWith("_enemy_back") ? "enemy" : undefined}>{areaLabel(area)}</th>
            {roles.map((r) => {
              const c = cells[r];
              const v = c?.share ?? 0;
              return (
                <td key={r} title={c ? `${c.count} game(s), ${Math.round(c.avg_s)} s on average` : undefined}
                    style={{ background: v ? `color-mix(in srgb, var(--blue) ${Math.round(v * 60)}%, transparent)` : undefined }}>
                  {c ? pct(c.share) : "·"}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function Card({ title, children, className }: { title: string; children: ReactNode; className?: string }) {
  return (
    <section className={`pos-card ${className ?? ""}`}>
      <h2>{title}</h2>
      {children}
    </section>
  );
}
