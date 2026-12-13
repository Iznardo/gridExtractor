// One game opened from the Jungle tab, in one block: blue picks | map | red
// picks; below, both junglers' actions through the second clear. A slider
// replays the window.
import { useMemo, useState } from "react";

import { useJungleDetail, type JungleDetail, type PathPoint } from "../../api/positions";
import { RiftMap, type MapPath, type MapPoint } from "../../components/RiftMap";
import { ActionColumns, DeepLayout } from "./DeepDive";
import { MONSTER_LABEL, ROLE_SHORT, SIDE_COLOR, WARD_TYPE_LABEL, clock } from "./format";
import { ErrorState } from "./common";

const ROLE_LETTER: Record<string, string> = { TOP: "T", JUNGLE: "J", MID: "M", ADC: "A", SUPPORT: "S" };

/** Position at `t`: the last sample at or before it, if recent (alive). */
function at(path: PathPoint[], t: number): PathPoint | null {
  let lo = 0, hi = path.length - 1, best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (path[mid][0] <= t) { best = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return best >= 0 && t - path[best][0] <= 4 ? path[best] : null;
}

export function JungleGameDetail({ gameId, teamId }: { gameId: number; teamId: number }) {
  const [clear, setClear] = useState<1 | 2>(2);
  const [laners, setLaners] = useState(false);
  const [wards, setWards] = useState(false);
  const [t, setT] = useState<number | null>(null);   // null = whole window
  const { data, isLoading, error } = useJungleDetail(gameId, teamId, clear, laners);

  if (error) return <ErrorState what="this game" error={error} />;
  return (
    <div className="pos-detail">
      <div className="pos-map-tools">
        <div className="pos-seg" role="group" aria-label="Window">
          <span className="pos-seg-label">Until</span>
          <button type="button" aria-pressed={clear === 1} onClick={() => { setClear(1); setT(null); }}>First recall</button>
          <button type="button" aria-pressed={clear === 2} onClick={() => { setClear(2); setT(null); }}>Second clear</button>
        </div>
        <div className="pos-seg" role="group" aria-label="Show on the map">
          <span className="pos-seg-label">Show</span>
          <button type="button" aria-pressed={laners} onClick={() => setLaners(!laners)}>Laners</button>
          <button type="button" aria-pressed={wards} onClick={() => setWards(!wards)}>Wards</button>
        </div>
        {isLoading && <span className="muted pos-small">Loading…</span>}
      </div>
      {data && <DetailBody data={data} t={t} setT={setT} wards={wards} />}
    </div>
  );
}

function DetailBody({ data, t, setT, wards }: {
  data: JungleDetail; t: number | null; setT: (t: number | null) => void; wards: boolean;
}) {
  const now = t ?? data.t_max;
  const [hoverPick, setHoverPick] = useState<string | null>(null);
  // "SIDE:ROLE" of the hovered pick -> the id of that player's path.
  const highlight = useMemo(() => {
    if (!hoverPick) return null;
    const [side, role] = hoverPick.split(":");
    const p = data.teams[side as "BLUE" | "RED"].find((x) => x.role === role);
    if (!p) return null;
    return role === "JUNGLE" ? `j${p.pid}` : `l${p.pid}`;
  }, [hoverPick, data]);

  const { paths, points } = useMemo(() => {
    const paths: MapPath[] = [];
    const points: MapPoint[] = [];
    for (const l of data.laners ?? []) {
      paths.push({ id: `l${l.pid}`, points: l.path.filter((p) => p[0] <= now), color: SIDE_COLOR[l.side],
                   width: 1.4, opacity: 0.4, title: `${l.champion} (${ROLE_SHORT[l.role] ?? l.role})` });
    }
    for (const j of data.junglers) {
      paths.push({ id: `j${j.pid}`, points: j.path.filter((p) => p[0] <= now), color: SIDE_COLOR[j.side],
                   width: 2.5, opacity: 0.9, title: `${j.champion} (Jungle)` });
    }
    for (const w of data.wards) {
      // A ward is drawn while it is up: from placed to killed or expired.
      if (!wards || w.t > now || now > w.t_end) continue;
      points.push({ x: w.x, y: w.y, color: SIDE_COLOR[w.side], shape: w.type === "control" ? "control" : "ward",
                    title: `${WARD_TYPE_LABEL[w.type ?? ""] ?? "Ward"} · ${w.champion} (${ROLE_SHORT[w.role] ?? w.role}) · ${clock(w.t)}–${clock(w.t_end)}` });
    }
    for (const j of data.junglers) {
      for (const c of j.camps) {
        if (c.t > now) continue;
        points.push({ x: c.x, y: c.y, color: SIDE_COLOR[j.side], radius: 8, label: String(c.order),
                      title: `${j.champion}: ${c.order}. ${MONSTER_LABEL[c.monster] ?? c.monster} at ${clock(c.t)}` });
      }
      for (const r of j.resets) {
        if (r.x == null || r.y == null || r.t > now) continue;
        points.push({ x: r.x, y: r.y, color: "#f8fafc", radius: 7, label: r.kind === "death" ? "✕" : "R",
                      title: `${j.champion} ${r.kind === "death" ? "dies" : "recalls"} at ${clock(r.t)}` });
      }
    }
    for (const k of data.kills) {
      if (k.t > now) continue;
      points.push({ x: k.x, y: k.y, color: SIDE_COLOR[k.killer.side] ?? "#999", radius: 6, label: "✕",
                    title: `${k.killer.champion} kills ${k.victim.champion} at ${clock(k.t)}` });
    }
    // With the slider moved: everyone's position at that moment.
    if (t != null) {
      const everyone = [...data.junglers.map((j) => ({ ...j, role: "JUNGLE" })), ...(data.laners ?? [])];
      for (const p of everyone) {
        const pos = at(p.path, t);
        if (pos) points.push({ x: pos[1], y: pos[2], color: SIDE_COLOR[p.side], radius: 8,
                               label: ROLE_LETTER[p.role] ?? "?", title: `${p.champion} at ${clock(t)}` });
      }
    }
    return { paths, points };
  }, [data, now, t, wards]);

  return (
    <>
      <DeepLayout teams={data.teams} teamSide={data.team_side} active={hoverPick} onHover={setHoverPick}>
        <RiftMap paths={paths} points={points} highlightId={highlight}
          ariaLabel={`Both junglers' ${data.clear === 1 ? "first clear" : "first two clears"} until ${clock(data.t_max)}`} />
        <div className="pos-slider">
          <span className="pos-num">{clock(now)}</span>
          <input type="range" min={0} max={data.t_max} step={1} value={now}
                 aria-label="Moment of the game shown on the map"
                 onChange={(e) => {
                   const v = Number(e.target.value);
                   setT(v >= data.t_max ? null : v);
                 }} />
          <button type="button" className="pos-toggle" onClick={() => setT(null)} disabled={t == null}>
            Back to {clock(data.t_max)}
          </button>
        </div>
        <div className="pos-legend">
          <span>Numbers: camps in order · R recall · ✕ death or kill</span>
        </div>
      </DeepLayout>
      <div className="deep-below">
        <ActionColumns actions={data.actions} />
      </div>
    </>
  );
}
