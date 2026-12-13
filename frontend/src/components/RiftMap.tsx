// Summoner's Rift with paths, points and area shading on top. The background
// is Riot's official minimap (Data Dragon `map11.png`); grid-minion's cell map
// (GET /map/cells) is only used for the hover readout and the area shading.
// Coordinates are real map units, y up. Hovering a marker or a path shows its
// `title`; clicking one selects its game (`onSelect`).
import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";

import { useMapCells, type PathPoint, type RiftCellsData } from "../api/positions";
import { useDdragon } from "../ddragon/useDdragon";
import "./riftmap.css";

export type MapPath = {
  id: string | number;
  points: PathPoint[];
  color: string;
  width?: number;
  opacity?: number;
  /** Draw an arrowhead at the end, pointing where the path was heading. */
  arrow?: boolean;
  /** A drawn line, not a player's movement: never break it at time gaps or jumps. */
  continuous?: boolean;
  /** Shown on hover. */
  title?: string;
  /** Game this path belongs to: clicking it calls `onSelect(gameId)`. */
  gameId?: number;
};
export type MapPoint = {
  x: number;
  y: number;
  color: string;
  radius?: number;
  /** `ward` / `control`: a ward icon in `color` (control wards always pink). */
  shape?: "circle" | "diamond" | "ward" | "control";
  label?: string;
  /** Shown on hover. */
  title?: string;
  /** Game this marker belongs to: clicking it calls `onSelect(gameId)`. */
  gameId?: number;
};

export const CONTROL_WARD_COLOR = "#f472b6";

type Props = {
  paths?: MapPath[];
  points?: MapPoint[];
  /** area name -> intensity 0..1, painted over the map. */
  areaShade?: Record<string, number>;
  /** Paths with this id are drawn on top, opaque and thicker. */
  highlightId?: string | number | null;
  /** Density layer (where the given points concentrate), drawn under paths. */
  heat?: [number, number][];
  /** Click on a marker or path with a `gameId` (or on nothing: `null`). */
  onSelect?: (gameId: number | null) => void;
  ariaLabel: string;
};

const SIZE = 720; // canvas resolution (CSS scales it)
// Map units covered by Riot's minimap image (Summoner's Rift, map 11).
const MAP = { x0: -120, y0: -120, x1: 14870, y1: 14980 };
const SHADE = [253, 186, 70]; // amber, for area shading

const toX = (x: number) => ((x - MAP.x0) / (MAP.x1 - MAP.x0)) * SIZE;
const toY = (y: number) => SIZE - ((y - MAP.y0) / (MAP.y1 - MAP.y0)) * SIZE;

const mapImageUrl = (version: string) =>
  `https://ddragon.leagueoflegends.com/cdn/${version}/img/map/map11.png`;

/** The official minimap, loaded once per Data Dragon version and toned down
 *  to the app's dark look: darker and less saturated, so paths stand out. */
function useMapImage(version: string): HTMLCanvasElement | null {
  const [img, setImg] = useState<{ src: string; el: HTMLCanvasElement } | null>(null);
  const src = mapImageUrl(version);
  useEffect(() => {
    let alive = true;
    const el = new Image();
    el.crossOrigin = "anonymous";   // Data Dragon sends CORS headers; keeps the canvas readable
    el.onload = () => { if (alive) setImg({ src, el: darken(el) }); };
    el.src = src;
    return () => { alive = false; };
  }, [src]);
  return img?.src === src ? img.el : null;
}

const MAP_TONE = { keepColor: 0.5, brightness: 0.36, floor: [12, 14, 19] };

function darken(image: HTMLImageElement): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(image, 0, 0);
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const d = img.data;
  const { keepColor, brightness, floor } = MAP_TONE;
  for (let i = 0; i < d.length; i += 4) {
    const gray = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    for (let j = 0; j < 3; j++) {
      const v = (gray + (d[i + j] - gray) * keepColor) * brightness;
      d[i + j] = Math.max(floor[j], v);
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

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

/** Area shading as a small transparent image on the cell grid. */
function shadeLayer(dec: Decoded, areaShade: Record<string, number>): HTMLCanvasElement {
  const { width: W, height: H } = dec.data.grid;
  const canvas = document.createElement("canvas");
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext("2d")!;
  const img = ctx.createImageData(W, H);
  for (let r = 0; r < H; r++) {
    for (let c = 0; c < W; c++) {
      const id = dec.labels[r * W + c];
      const cell = id ? dec.data.cells[id] : undefined;
      const v = cell ? Math.min(1, Math.max(0, areaShade[cell.area] ?? 0)) : 0;
      if (!v) continue;
      const o = ((H - 1 - r) * W + c) * 4;   // grid rows go up, image rows down
      img.data[o] = SHADE[0]; img.data[o + 1] = SHADE[1]; img.data[o + 2] = SHADE[2];
      img.data[o + 3] = Math.round(v * 170);
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

const HEAT_N = 144;
const HEAT_RGB = [253, 224, 71];   // yellow → orange: density, not a category
const HEAT_HOT = [249, 115, 22];

/** Density of `pts` as a transparent image: counts on a coarse grid, blurred,
 *  alpha by share of the busiest spot. */
function heatLayer(pts: [number, number][]): HTMLCanvasElement {
  const grid = new Float32Array(HEAT_N * HEAT_N);
  for (const [x, y] of pts) {
    const c = Math.floor(((x - MAP.x0) / (MAP.x1 - MAP.x0)) * HEAT_N);
    const r = Math.floor(((MAP.y1 - y) / (MAP.y1 - MAP.y0)) * HEAT_N);
    if (c >= 0 && c < HEAT_N && r >= 0 && r < HEAT_N) grid[r * HEAT_N + c] += 1;
  }
  let a: Float32Array = grid, b: Float32Array = new Float32Array(grid.length);
  for (let pass = 0; pass < 2; pass++) {
    for (let horizontal = 0; horizontal < 2; horizontal++) {
      for (let i = 0; i < HEAT_N; i++) {
        for (let j = 0; j < HEAT_N; j++) {
          let acc = 0;
          for (let k = -2; k <= 2; k++) {
            const jj = Math.min(HEAT_N - 1, Math.max(0, j + k));
            acc += horizontal ? a[i * HEAT_N + jj] : a[jj * HEAT_N + i];
          }
          b[horizontal ? i * HEAT_N + j : j * HEAT_N + i] = acc / 5;
        }
      }
      [a, b] = [b, a];
    }
  }
  let max = 0;
  for (const v of a) if (v > max) max = v;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = HEAT_N;
  const ctx = canvas.getContext("2d")!;
  const img = ctx.createImageData(HEAT_N, HEAT_N);
  for (let i = 0; i < a.length; i++) {
    const v = max ? a[i] / max : 0;
    // Nothing below ~6% of the busiest spot; then yellow → orange as it gets busier.
    const k = Math.min(1, Math.max(0, (v - 0.06) / 0.6));
    const alpha = k * k * (3 - 2 * k);
    for (let j = 0; j < 3; j++) img.data[i * 4 + j] = Math.round(HEAT_RGB[j] + (HEAT_HOT[j] - HEAT_RGB[j]) * alpha);
    img.data[i * 4 + 3] = Math.round(alpha * 210);
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

/** A ward: an upright diamond with a white outline and a dark eye, so it reads
 *  as a ward at a glance on top of paths. */
function drawWard(ctx: CanvasRenderingContext2D, x: number, y: number, color: string, r: number) {
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(x, y - r * 1.25); ctx.lineTo(x + r * 0.8, y); ctx.lineTo(x, y + r * 1.25); ctx.lineTo(x - r * 0.8, y);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = "#f8fafc";
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x, y, r * 0.3, 0, Math.PI * 2);
  ctx.fillStyle = "#0b0d12";
  ctx.fill();
  ctx.restore();
}

type Tip = { text: string; left: number; top: number; gameId?: number };

/** Marker or path under canvas pixel (cx, cy), markers first. */
function hitTest(points: MapPoint[], paths: MapPath[], cx: number, cy: number): Tip | null {
  let best: Tip | null = null;
  let bestD = Infinity;
  for (const pt of points) {
    if (!pt.title) continue;
    const r = (pt.radius ?? (pt.shape === "ward" || pt.shape === "control" ? 8 : 5)) + 4;
    const d = Math.hypot(toX(pt.x) - cx, toY(pt.y) - cy);
    if (d <= r && d < bestD) { best = { text: pt.title, left: cx, top: cy, gameId: pt.gameId }; bestD = d; }
  }
  if (best) return best;
  for (const p of paths) {
    if (!p.title) continue;
    for (let i = 1; i < p.points.length; i++) {
      const [, x1, y1] = p.points[i - 1];
      const [, x2, y2] = p.points[i];
      const ax = toX(x1), ay = toY(y1), bx = toX(x2), by = toY(y2);
      const len = Math.hypot(bx - ax, by - ay);
      if (len > 60 && !p.continuous) continue;    // a jump (recall, teleport), not drawn
      const u = len ? Math.max(0, Math.min(1, ((cx - ax) * (bx - ax) + (cy - ay) * (by - ay)) / (len * len))) : 0;
      const d = Math.hypot(ax + u * (bx - ax) - cx, ay + u * (by - ay) - cy);
      if (d <= 5 && d < bestD) { best = { text: p.title, left: cx, top: cy, gameId: p.gameId }; bestD = d; }
    }
  }
  return best;
}

export function RiftMap({ paths = [], points = [], areaShade, highlightId, heat, onSelect, ariaLabel }: Props) {
  const { version } = useDdragon();
  const image = useMapImage(version);
  const { data } = useMapCells();
  const dec = useMemo(() => (data ? decode(data) : null), [data]);
  const shade = useMemo(() => (dec && areaShade ? shadeLayer(dec, areaShade) : null), [dec, areaShade]);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [hover, setHover] = useState<{ area: string; x: number; y: number } | null>(null);
  const [tip, setTip] = useState<Tip | null>(null);
  const heatImg = useMemo(() => (heat && heat.length ? heatLayer(heat) : null), [heat]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    ctx.clearRect(0, 0, SIZE, SIZE);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    if (image) ctx.drawImage(image, 0, 0, SIZE, SIZE);

    if (shade && dec) {
      const { origin, pixel, width: W, height: H } = dec.data.grid;
      const left = toX(origin[0]), right = toX(origin[0] + W * pixel);
      const top = toY(origin[1] + H * pixel), bottom = toY(origin[1]);
      ctx.drawImage(shade, left, top, right - left, bottom - top);
    }
    if (heatImg) ctx.drawImage(heatImg, 0, 0, SIZE, SIZE);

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
        if (!prev || (!p.continuous && (pt[0] - prev[0] > 4 || jump))) ctx.moveTo(toX(pt[1]), toY(pt[2]));
        else ctx.lineTo(toX(pt[1]), toY(pt[2]));
        prev = pt;
      }
      ctx.stroke();
      if (p.arrow) {
        // Direction: from a point ~600 units back along the path to its end.
        const end = p.points[p.points.length - 1];
        let from = p.points[0];
        for (let i = p.points.length - 2; i >= 0; i--) {
          from = p.points[i];
          if (Math.hypot(end[1] - from[1], end[2] - from[2]) > 600) break;
        }
        const ex = toX(end[1]), ey = toY(end[2]);
        const a = Math.atan2(ey - toY(from[2]), ex - toX(from[1]));
        const size = (emphasis ? 13 : 10);
        ctx.beginPath();
        ctx.moveTo(ex + Math.cos(a) * size * 0.6, ey + Math.sin(a) * size * 0.6);
        ctx.lineTo(ex + Math.cos(a + 2.5) * size, ey + Math.sin(a + 2.5) * size);
        ctx.lineTo(ex + Math.cos(a - 2.5) * size, ey + Math.sin(a - 2.5) * size);
        ctx.closePath();
        ctx.fillStyle = p.color;
        ctx.globalAlpha = emphasis ? 1 : Math.min(1, (p.opacity ?? 0.45) + 0.35);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    };
    for (const p of paths) if (p.id !== highlightId) drawPath(p, false);
    for (const p of paths) if (p.id === highlightId) drawPath(p, true);

    for (const pt of points) {
      if (pt.shape === "ward" || pt.shape === "control") {
        drawWard(ctx, toX(pt.x), toY(pt.y), pt.shape === "control" ? CONTROL_WARD_COLOR : pt.color,
                 pt.radius ?? 8);
        continue;
      }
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
  }, [image, dec, shade, heatImg, paths, points, highlightId]);

  function onMove(e: PointerEvent<HTMLCanvasElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = MAP.x0 + ((e.clientX - rect.left) / rect.width) * (MAP.x1 - MAP.x0);
    const y = MAP.y1 - ((e.clientY - rect.top) / rect.height) * (MAP.y1 - MAP.y0);
    let area = "";
    if (dec) {
      const { origin, pixel, width: W, height: H } = dec.data.grid;
      const c = Math.floor((x - origin[0]) / pixel), r = Math.floor((y - origin[1]) / pixel);
      const id = c >= 0 && c < W && r >= 0 && r < H ? dec.labels[r * W + c] : 0;
      area = id ? dec.data.cells[id]?.area ?? "" : "wall";
    }
    setHover({ area, x: Math.round(x), y: Math.round(y) });
    const cx = ((e.clientX - rect.left) / rect.width) * SIZE;
    const cy = ((e.clientY - rect.top) / rect.height) * SIZE;
    const hit = hitTest(points, paths, cx, cy);
    setTip(hit ? { ...hit, left: (cx / SIZE) * 100, top: (cy / SIZE) * 100 } : null);
  }

  function onClick() {
    if (onSelect) onSelect(tip?.gameId ?? null);
  }

  return (
    <figure className="riftmap">
      <canvas
        ref={canvasRef}
        width={SIZE}
        height={SIZE}
        role="img"
        aria-label={ariaLabel}
        onPointerMove={onMove}
        onPointerLeave={() => { setHover(null); setTip(null); }}
        onClick={onClick}
        style={{ cursor: tip?.gameId != null && onSelect ? "pointer" : undefined }}
      />
      {tip && (
        <div className="riftmap-tip" style={{ left: `${tip.left}%`, top: `${tip.top}%` }} role="tooltip">
          {tip.text}
          {tip.gameId != null && onSelect && <span className="riftmap-tip-hint">Click to lock this game</span>}
        </div>
      )}
      <figcaption className="riftmap-readout muted" aria-live="polite">
        {!image ? "Loading map…" : tip ? tip.text : hover ? `${hover.area.replaceAll("_", " ")} · ${hover.x}, ${hover.y}` : " "}
      </figcaption>
    </figure>
  );
}

/** A small, non-interactive map: the same toned-down minimap with paths and
 *  dots, for grids of games and side-by-side snapshots. */
export function MiniMap({ paths = [], points = [], size = 220, ariaLabel, selected = false }: {
  paths?: MapPath[]; points?: MapPoint[]; size?: number; ariaLabel: string; selected?: boolean;
}) {
  const { version } = useDdragon();
  const image = useMapImage(version);
  const ref = useRef<HTMLCanvasElement>(null);
  const px = size * 2;   // drawn at 2x for sharp lines
  useEffect(() => {
    const ctx = ref.current?.getContext("2d");
    if (!ctx) return;
    const sx = (x: number) => ((x - MAP.x0) / (MAP.x1 - MAP.x0)) * px;
    const sy = (y: number) => px - ((y - MAP.y0) / (MAP.y1 - MAP.y0)) * px;
    ctx.clearRect(0, 0, px, px);
    if (image) ctx.drawImage(image, 0, 0, px, px);
    ctx.lineJoin = "round"; ctx.lineCap = "round";
    for (const p of paths) {
      if (p.points.length < 2) continue;
      ctx.beginPath();
      ctx.strokeStyle = p.color;
      ctx.globalAlpha = p.opacity ?? 0.9;
      ctx.lineWidth = (p.width ?? 2) * 1.6;
      let prev: PathPoint | null = null;
      for (const pt of p.points) {
        const jump = !prev || pt[0] - prev[0] > 4 || Math.hypot(pt[1] - prev[1], pt[2] - prev[2]) > 1200 * Math.max(1, pt[0] - prev[0]);
        if (jump) ctx.moveTo(sx(pt[1]), sy(pt[2])); else ctx.lineTo(sx(pt[1]), sy(pt[2]));
        prev = pt;
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    for (const pt of points) {
      const r = (pt.radius ?? 4) * 1.6;
      ctx.beginPath();
      ctx.arc(sx(pt.x), sy(pt.y), r, 0, Math.PI * 2);
      ctx.fillStyle = pt.color;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = "rgba(10,12,16,0.9)";
      ctx.stroke();
      if (pt.label) {
        ctx.fillStyle = "#0b0d12";
        ctx.font = `600 ${Math.round(r * 1.2)}px system-ui, sans-serif`;
        ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.fillText(pt.label, sx(pt.x), sy(pt.y) + 1);
      }
    }
  }, [image, paths, points, px]);
  return (
    <canvas ref={ref} width={px} height={px} role="img" aria-label={ariaLabel}
            className={`minimap${selected ? " selected" : ""}`} style={{ width: "100%", maxWidth: size }} />
  );
}
