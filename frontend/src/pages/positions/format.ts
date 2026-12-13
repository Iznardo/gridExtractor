// Constants, formatters and the filter hook shared by the position tabs
// (kept apart from the components so React Fast Refresh keeps working).
import { useCallback, useMemo } from "react";
import { useSearchParams } from "react-router-dom";

import type { PosFilters, Side } from "../../api/positions";

// ---- One colour set for every position tab ----
// Each hue has one meaning across Level 1, Jungle, Support and Vision:
//   team sides: blue / red · roles (Level 1 only) · where a clear heads (top /
//   bot) · where a support goes (support states) · how a play ends (results).

export const ROLE_COLOR: Record<string, string> = {
  TOP: "#fbbf24",
  JUNGLE: "#34d399",
  MID: "#c084fc",
  ADC: "#f472b6",
  SUPPORT: "#60a5fa",
};
export const SIDE_COLOR: Record<Side, string> = { BLUE: "#3b82f6", RED: "#ef4444" };
/** Where a jungle clear heads (top side / bot side of the map). */
export const DIRECTION_COLOR: Record<"top" | "bot", string> = { top: "#e879f9", bot: "#2dd4bf" };
/** Where the support is: coloured the same on every support view. */
export type SupportState = "lane" | "lane_swap" | "river" | "deep_roam" | "base_return";
export const SUPPORT_STATE_COLOR: Record<SupportState, string> = {
  lane: "#4f6b3a", lane_swap: "#f97316", river: "#38bdf8", deep_roam: "#a78bfa", base_return: "#a8a29e",
};
export const SUPPORT_STATE_LABEL: Record<SupportState, string> = {
  lane: "Lane", lane_swap: "Lane swap", river: "Fog / river", deep_roam: "Deep roam", base_return: "Base + return",
};
/** How a play ends: good / bad / nothing. */
export const RESULT_COLOR = { good: "#4ade80", bad: "#f87171", neutral: "#64748b" };
export function resultTone(result: string | null | undefined): keyof typeof RESULT_COLOR {
  if (result === "kill" || result === "assist" || result === "trade" || result === "objective") return "good";
  if (result === "death") return "bad";
  return "neutral";
}
export const RESULT_LABEL: Record<string, string> = {
  kill: "Kill", assist: "Assist", death: "Death", trade: "Trade", objective: "Objective",
  ward: "Ward placed", vision: "Vision", none: "Nothing", summoner_burned: "Summoner burned",
};
export const resultLabel = (r: string | null | undefined) => (r ? RESULT_LABEL[r] ?? r : "—");

/** Short definitions shown on hover next to stat labels. */
export const DEFINITIONS = {
  near: "Near = in the same cell of the map or a touching one (about 1 000–1 500 units), both alive.",
  roam: "Roam = at least 8 s out of his own lane and out of his base, after reaching lane.",
  ownRiver: "Own river = the river or pit on his lane's side (vision or objective), not another lane.",
  normalOpening: "Normal opening = walks from base straight down his own lane at the start.",
  clearEnd: "Where the jungler is just before his first recall (or death): top or bot side of the map.",
  invade: "Level 1 invade = at least 3 s in the enemy jungle or base before 1:30.",
  beforeObjective: "An epic objective (dragon, grubs, herald, baron) is taken, by anyone, within 60 s after the roam.",
};

/** Ward lifetime in seconds by type (`null` = until destroyed). */
const WARD_LIFE: Record<string, number | null> = {
  yellowTrinket: 120, sight: 150, control: null, blueTrinket: null,
};
/** Whether a ward placed at `placed` is on the map at `t`. We don't know when
 *  wards are cleared, so a ward stays from its placement until its lifetime ends. */
export function wardUp(placed: number, type: string | null | undefined, t: number): boolean {
  if (placed > t) return false;
  const life = WARD_LIFE[type ?? ""] === undefined ? 90 : WARD_LIFE[type ?? ""];
  return life == null || t - placed <= life;
}

export const ROLE_SHORT: Record<string, string> = {
  TOP: "Top", JUNGLE: "Jungle", MID: "Mid", ADC: "ADC", SUPPORT: "Support",
};

/** 83.4 -> "1:23" */
export function clock(t: number | null | undefined): string {
  if (t == null) return "—";
  const s = Math.max(0, Math.floor(t));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function pct(v: number | null | undefined, digits = 0): string {
  return v == null ? "—" : `${(v * 100).toFixed(digits)}%`;
}

/** `enemy_raptors` -> "enemy raptors", `lane_bot_laning` -> "bot lane (laning)". */
export function areaLabel(area: string | null | undefined): string {
  if (!area) return "—";
  const lane = area.match(/^lane_(top|mid|bot)_(blue_back|red_back|own_back|enemy_back|laning)$/);
  if (lane) {
    const seg = {
      laning: "laning", blue_back: "blue towers", red_back: "red towers",
      own_back: "own towers", enemy_back: "enemy towers",
    }[lane[2]];
    return `${lane[1]} lane (${seg})`;
  }
  return area.replace("red_buff", "red buff").replace("blue_buff", "blue buff")
    .replace(/_pit$/, " pit").replaceAll("_", " ");
}

export const MONSTER_LABEL: Record<string, string> = {
  redcamp: "Red buff", bluecamp: "Blue buff", krug: "Krugs", raptor: "Raptors",
  wolf: "Wolves", gromp: "Gromp", scuttlecrab: "Scuttle",
  dragon: "Dragon", voidgrub: "Grubs", riftherald: "Herald", baron: "Baron", atakhan: "Atakhan",
};

/** A tab's sub-view kept in the URL (`?sub=`), so a reload or a shared link
 *  opens the same view. Values the tab doesn't know fall back to `fallback`. */
export function useSubView<T extends string>(allowed: readonly T[], fallback: T): [T, (v: T) => void] {
  const [params, setParams] = useSearchParams();
  const raw = params.get("sub") as T | null;
  const value = raw && allowed.includes(raw) ? raw : fallback;
  const set = useCallback((v: T) => {
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      if (v === fallback) next.delete("sub"); else next.set("sub", v);
      return next;
    }, { replace: true });
  }, [setParams, fallback]);
  return [value, set];
}

export type TabFilterState = { side: Side | ""; gameTypes: string };

/** Side and game types, kept in the URL: shared by every
 *  tab and kept in a link. */
export function useTabFilters(base: { teamId: number | null; dateFrom?: string; dateTo?: string }) {
  const [params, setParams] = useSearchParams();
  const side = (params.get("side") ?? "") as Side | "";
  const gameTypes = params.get("games") ?? "OFFICIAL,SCRIM";
  const state: TabFilterState = useMemo(() => ({ side, gameTypes }), [side, gameTypes]);
  const setState = useCallback((s: TabFilterState) => {
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      if (s.side) next.set("side", s.side); else next.delete("side");
      if (s.gameTypes !== "OFFICIAL,SCRIM") next.set("games", s.gameTypes); else next.delete("games");
      return next;
    }, { replace: true });
  }, [setParams]);
  const filters: PosFilters | null = useMemo(
    () => (base.teamId == null ? null : {
      teamId: base.teamId, dateFrom: base.dateFrom, dateTo: base.dateTo, side, gameTypes,
    }),
    [base.teamId, base.dateFrom, base.dateTo, side, gameTypes],
  );
  return { state, setState, filters };
}

/** Ward type names as the feed reports them. */
export const WARD_TYPE_LABEL: Record<string, string> = {
  control: "Control ward", sight: "Stealth ward", yellowTrinket: "Trinket", blueTrinket: "Farsight",
};

/** "On red side" / "Overall" for a conclusion. */
export const patternScope = (side: Side | null) => (side === "BLUE" ? "Blue side" : side === "RED" ? "Red side" : "Both sides");

/** Readable name of a jungle action (`scuttleCrab_bot` -> "Scuttle bot",
 *  `gank_mid` -> "Gank mid", `raptor_enemy` -> "Raptors"; the cell's style
 *  already marks enemy camps). */
export function actionLabel(a: { kind: string; action: string; monster?: string }): string {
  if (a.kind === "death") return "Death";
  if (a.kind === "recall") return "Recall";
  const where = a.action.split("_")[1];
  if (a.kind === "gank") return `Gank ${where ?? ""}`.trim();
  if (a.kind === "scuttle") return `Scuttle ${where ?? ""}`.trim();
  const monster = (a.monster ?? a.action.split("_")[0]).toLowerCase();
  return MONSTER_LABEL[monster] ?? a.action;
}

/** CSS class of a jungle action cell (same look in the table and the game view). */
export function actClass(a: { kind: string; action: string; monster?: string }): string {
  if (a.kind === "death") return "act death";
  if (a.kind === "recall") return "act recall";
  if (a.kind === "gank") return "act gank";
  if (a.kind === "scuttle") return "act scuttle";
  if (a.kind === "invade") return "act invade";
  if (a.kind === "objective") return a.monster === "dragon" ? "act dragon" : "act epic";
  if (a.action === "redCamp") return "act red";
  if (a.action === "blueCamp") return "act blue";
  return "act";
}
