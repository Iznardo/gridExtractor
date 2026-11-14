// Summoner's Rift drawn from grid-minion's cell map (GET /map/cells): the real
// terrain (walls from where players never walk), with paths, points and area
// shading on top. Coordinates are real map units, y up.
import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";

import { useMapCells, type PathPoint, type RiftCellsData } from "../api/positions";
import "./riftmap.css";

export type MapPath = {
  id: string | number;
  points: PathPoint[];
  color: string;
  width?: number;
  opacity?: number;
};
export type MapPoint = {
  x: number;
  y: number;
  color: string;
  radius?: number;
  shape?: "circle" | "diamond";
  label?: string;
  title?: string;
};

type Props = {
  paths?: MapPath[];
  points?: MapPoint[];
  /** area name -> intensity 0..1, painted over the terrain. */
  areaShade?: Record<string, number>;
  /** Paths with this id are drawn on top, opaque and thicker. */
  highlightId?: string | number | null;
  ariaLabel: string;
};

const SIZE = 720; // canvas resolution (CSS scales it)

// Terrain palette (the app is dark-only, see index.css).
const WALL = [17, 19, 25];
const KIND_RGB: Record<string, number[]> = {
  lane: [58, 63, 76],
  river: [38, 66, 84],
  pit: [44, 74, 96],
  jungle: [42, 50, 48],
  base: [50, 52, 66],
};
const SHADE = [253, 186, 70]; // amber, for area shading

type Decoded = { data: RiftCellsData; labels: Int32Array };

function decode(data: RiftCellsData): Decoded {
  const { width, height, labels } = data.grid;
  const out = new Int32Array(width * height);
  let k = 0;
  for (let i = 0; i < labels.length; i += 2) {
    out.fill(labels[i], k, k + labels[i + 1]);
    k += labels[i + 1];
  }
  return { data, labels: out };
}

function terrain(dec: Decoded, areaShade?: Record<string, number>): ImageData {
  const { width: W, height: H } = dec.data.grid;
  const img = new ImageData(W, H);
  const d = img.data;
  const cells = dec.data.cells;
  for (let r = 0; r < H; r++) {
    for (let c = 0; c < W; c++) {
      const id = dec.labels[r * W + c];
      const o = ((H - 1 - r) * W + c) * 4;
      let rgb = WALL;
      if (id) {
        const cell = cells[id];
        rgb = KIND_RGB[cell?.kind ?? "lane"] ?? KIND_RGB.lane;
        const shade = cell && areaShade ? areaShade[cell.area] : undefined;
        if (shade) {
          const k = Math.min(1, Math.max(0, shade)) * 0.85;
          rgb = rgb.map((v, j) => v + (SHADE[j] - v) * k);
        }
        // Cell borders, faint.
        const right = c + 1 < W ? dec.labels[r * W + c + 1] : id;
        const up = r + 1 < H ? dec.labels[(r + 1) * W + c] : id;
        if ((right && right !== id) || (up && up !== id)) rgb = rgb.map((v) => v * 0.8);
      }
      d[o] = rgb[0]; d[o + 1] = rgb[1]; d[o + 2] = rgb[2]; d[o + 3] = 255;
    }
  }
  return img;
}

export function RiftMap({ paths = [], points = [], areaShade, highlightId, ariaLabel }: Props) {
  const { data, error } = useMapCells();
  const dec = useMemo(() => (data ? decode(data) : null), [data]);
  const ground = useMemo(() => (dec ? terrain(dec, areaShade) : null), [dec, areaShade]);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [hover, setHover] = useState<{ area: string; x: number; y: number } | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !dec || !ground) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const { origin, pixel, width: W, height: H } = dec.data.grid;
    const toX = (x: number) => ((x - origin[0]) / (pixel * W)) * SIZE;
    const toY = (y: number) => SIZE - ((y - origin[1]) / (pixel * H)) * SIZE;

    // Terrain, scaled up crisply.
    const off = document.createElement("canvas");
    off.width = W; off.height = H;
    off.getContext("2d")!.putImageData(ground, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, SIZE, SIZE);
    ctx.drawImage(off, 0, 0, SIZE, SIZE);

    const drawPath = (p: MapPath, emphasis: boolean) => {
      if (p.points.length < 2) return;
      ctx.beginPath();
      ctx.strokeStyle = p.color;
      ctx.globalAlpha = emphasis ? 1 : p.opacity ?? 0.45;
      ctx.lineWidth = emphasis ? (p.width ?? 2) + 1.5 : p.width ?? 2;
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      let prev: PathPoint | null = null;
      for (const pt of p.points) {
        // Don't join across a gap in time (death) or a jump no one can walk
        // in that time (recall, teleport, flash): ~1 200 units per second.
        const jump = prev
          ? Math.hypot(pt[1] - prev[1], pt[2] - prev[2]) > 1200 * Math.max(1, pt[0] - prev[0])
          : true;
        if (!prev || pt[0] - prev[0] > 4 || jump) ctx.moveTo(toX(pt[1]), toY(pt[2]));
        else ctx.lineTo(toX(pt[1]), toY(pt[2]));
        prev = pt;
      }
      ctx.stroke();
      ctx.globalAlpha = 1;
    };
    for (const p of paths) if (p.id !== highlightId) drawPath(p, false);
    for (const p of paths) if (p.id === highlightId) drawPath(p, true);

    for (const pt of points) {
      const x = toX(pt.x), y = toY(pt.y), r = pt.radius ?? 5;
      ctx.fillStyle = pt.color;
      ctx.strokeStyle = "rgba(10,12,16,0.9)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      if (pt.shape === "diamond") {
        ctx.moveTo(x, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y);
        ctx.closePath();
      } else {
        ctx.arc(x, y, r, 0, Math.PI * 2);
      }
      ctx.fill();
      ctx.stroke();
      if (pt.label) {
        ctx.fillStyle = "#0b0d12";
        ctx.font = `600 ${Math.round(r * 1.3)}px system-ui, sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(pt.label, x, y + 0.5);
      }
    }
  }, [dec, ground, paths, points, highlightId]);

  function onMove(e: PointerEvent<HTMLCanvasElement>) {
    if (!dec) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const { origin, pixel, width: W, height: H } = dec.data.grid;
    const c = Math.floor(((e.clientX - rect.left) / rect.width) * W);
    const r = H - 1 - Math.floor(((e.clientY - rect.top) / rect.height) * H);
    if (c < 0 || c >= W || r < 0 || r >= H) { setHover(null); return; }
    const id = dec.labels[r * W + c];
    setHover({
      area: id ? dec.data.cells[id]?.area ?? "" : "wall",
      x: Math.round(origin[0] + (c + 0.5) * pixel),
      y: Math.round(origin[1] + (r + 0.5) * pixel),
    });
  }

  if (error) return <p className="muted">Couldn't load the map: {(error as Error).message}</p>;
  return (
    <figure className="riftmap">
      <canvas
        ref={canvasRef}
        width={SIZE}
        height={SIZE}
        role="img"
        aria-label={ariaLabel}
        onPointerMove={onMove}
        onPointerLeave={() => setHover(null)}
      />
      <figcaption className="riftmap-readout muted">
        {!dec ? "Loading map…" : hover ? `${hover.area.replaceAll("_", " ")} · ${hover.x}, ${hover.y}` : " "}
      </figcaption>
    </figure>
  );
}
