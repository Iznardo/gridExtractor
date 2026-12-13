// Support openings: every time the support leaves base after a recall or a
// death, the first thing he does — place a ward, clear one, or settle in a
// lane — and where. The game-start opening is on the Level 1 tab.
import { useMemo, useState } from "react";

import { useSupportExits, type Counted, type PosFilters, type SupportExitOpening } from "../../api/positions";
import { RiftMap, type MapPath, type MapPoint } from "../../components/RiftMap";
import { Bars, Card, ErrorState, LoadState, Stat } from "./common";
import { SIDE_COLOR, WARD_TYPE_LABEL, areaLabel, clock, pct } from "./format";

type Phase = "" | SupportExitOpening["phase"];
type Kind = SupportExitOpening["kind"];
const KIND_LABEL: Record<Kind, string> = { ward: "Ward", sweep: "Sweep", lane: "Lane" };
const KIND_COLOR: Record<Kind, string> = { ward: "#f8fafc", sweep: "#f87171", lane: "#94a3b8" };

function counts<T>(values: T[]): Counted<T>[] {
  const m = new Map<T, number>();
  for (const v of values) m.set(v, (m.get(v) ?? 0) + 1);
  return [...m.entries()].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count);
}

export function SupportOpenings({ filters }: { filters: PosFilters }) {
  const { data, isLoading, error } = useSupportExits(filters, true);
  const [phase, setPhase] = useState<Phase>("0-7");   // the first backs; all phases at once is a lot
  const [kinds, setKinds] = useState<Set<Kind>>(new Set(["ward", "sweep", "lane"]));

  const shown = useMemo(() => (data?.games ?? []).flatMap((g) => g.openings
    .filter((o) => o.n > 1 && (!phase || o.phase === phase) && kinds.has(o.kind))
    .map((o) => ({ g, o }))), [data, phase, kinds]);

  const { paths, points } = useMemo(() => {
    const paths: MapPath[] = [];
    const points: MapPoint[] = [];
    for (const { g, o } of shown) {
      const who = `vs ${g.opponent.tag ?? g.opponent.name ?? "?"} · ${g.date}`;
      paths.push({ id: `${g.game_id}-${o.n}`, gameId: g.game_id, points: o.path, color: SIDE_COLOR[g.side], width: 1.2, opacity: 0.16 });
      const title = `Back ${o.n - 1} · left base ${clock(o.t_exit)} · ${KIND_LABEL[o.kind]}${o.ward_type ? ` (${WARD_TYPE_LABEL[o.ward_type] ?? o.ward_type})` : ""} ${areaLabel(o.area)} ${clock(o.t)} · ${who}`;
      if (o.kind === "ward") {
        points.push({ x: o.x, y: o.y, color: SIDE_COLOR[g.side], shape: o.ward_type === "control" ? "control" : "ward", gameId: g.game_id, title });
      } else {
        points.push({ x: o.x, y: o.y, color: KIND_COLOR[o.kind], radius: o.kind === "sweep" ? 5 : 4, label: o.kind === "sweep" ? "✕" : undefined,
                      gameId: g.game_id, title });
      }
    }
    return { paths, points };
  }, [shown]);

  if (error) return <ErrorState what="the openings" error={error} />;
  if (isLoading || !data) return <p className="muted pos-state">Loading every exit from base…</p>;
  const n = data.games.length;
  if (n === 0) return <LoadState isLoading={false} error={null} games={0} />;
  const os = shown.map(({ o }) => o);
  return (
    <div className="lv-wrap">
      <div className="pos-controls">
        <div className="pos-seg" role="group" aria-label="Phase">
          <span className="pos-seg-label">Phase</span>
          {(["", "0-7", "7-15", "15+"] as Phase[]).map((p) => (
            <button key={p || "all"} type="button" aria-pressed={phase === p} onClick={() => setPhase(p)}>{p ? p.replace("-", "–") : "All"}</button>
          ))}
        </div>
        <div className="pos-seg" role="group" aria-label="First action">
          <span className="pos-seg-label">First</span>
          {(["ward", "sweep", "lane"] as Kind[]).map((k) => (
            <button key={k} type="button" aria-pressed={kinds.has(k)}
                    onClick={() => { const s = new Set(kinds); if (s.has(k)) s.delete(k); else s.add(k); setKinds(s); }}>
              {KIND_LABEL[k]}
            </button>
          ))}
        </div>
      </div>
      <div className="pos-layout">
        <div>
          <RiftMap paths={paths} points={points}
                   ariaLabel="Where the team support goes first after each back: the first ward, sweep or lane" />
          <div className="pos-legend">
            <span>Wards in team colour · <i className="pos-dot" style={{ background: KIND_COLOR.sweep }} />sweep · <i className="pos-dot" style={{ background: KIND_COLOR.lane }} />settles in a lane. Faint: the walk from base.</span>
          </div>
        </div>
        <div className="pos-cards">
          <Card title="After a back" className="wide">
            <div className="pos-stats">
              <Stat label="Games" value={n} />
              <Stat label="Per game" value={(os.length / Math.max(1, n)).toFixed(1)} />
              <Stat label="Ward first" value={pct(os.length ? os.filter((o) => o.kind === "ward").length / os.length : null)} />
              <Stat label="Time to act" value={clock(os.length ? os.reduce((a, o) => a + (o.t - o.t_exit), 0) / os.length : null)}
                    hint="from leaving base" />
            </div>
          </Card>
          <Card title="Where they go first" className="wide">
            <Bars items={counts(os.map((o) => o.area ?? "?")).slice(0, 8)} total={os.length} format={(a) => areaLabel(a)}
                  labelWidth="11rem" empty="No openings" />
          </Card>
          <Card title="What they do first">
            <Bars items={counts(os.map((o) => o.kind))} total={os.length} format={(k) => KIND_LABEL[k]} empty="No openings" />
          </Card>
        </div>
      </div>
    </div>
  );
}
