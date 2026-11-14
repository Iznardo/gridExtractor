// Constants, formatters and the filter hook shared by the position tabs
// (kept apart from the components so React Fast Refresh keeps working).
import { useMemo, useState } from "react";

import type { PosFilters, Side } from "../../api/positions";

export const ROLE_COLOR: Record<string, string> = {
  TOP: "#fbbf24",
  JUNGLE: "#34d399",
  MID: "#c084fc",
  ADC: "#f472b6",
  SUPPORT: "#60a5fa",
};
export const SIDE_COLOR: Record<Side, string> = { BLUE: "#3b82f6", RED: "#ef4444" };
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
  const lane = area.match(/^lane_(top|mid|bot)_(blue_back|red_back|laning)$/);
  if (lane) {
    const seg = lane[2] === "laning" ? "laning" : lane[2] === "blue_back" ? "blue towers" : "red towers";
    return `${lane[1]} lane (${seg})`;
  }
  return area.replace("red_buff", "red buff").replace("blue_buff", "blue buff")
    .replace(/_pit$/, " pit").replaceAll("_", " ");
}

export const MONSTER_LABEL: Record<string, string> = {
  redcamp: "Red", bluecamp: "Blue", krug: "Krugs", raptor: "Raptors",
  wolf: "Wolves", gromp: "Gromp", scuttlecrab: "Scuttle",
};

export type TabFilterState = { side: Side | ""; gameTypes: string };

export function useTabFilters(base: { teamId: number | null; dateFrom?: string; dateTo?: string }) {
  const [state, setState] = useState<TabFilterState>({ side: "", gameTypes: "OFFICIAL,SCRIM" });
  const filters: PosFilters | null = useMemo(
    () => (base.teamId == null ? null : {
      teamId: base.teamId, dateFrom: base.dateFrom, dateTo: base.dateTo,
      side: state.side, gameTypes: state.gameTypes,
    }),
    [base.teamId, base.dateFrom, base.dateTo, state.side, state.gameTypes],
  );
  return { state, setState, filters };
}

