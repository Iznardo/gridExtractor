// Types and hooks for the position-based scouting tabs (Level 1, Jungle,
// Support, Proximity) and the cell map they draw on. See
// src/api/routers/positions.py.
import { useQuery } from "@tanstack/react-query";

import { buildQuery, getJSON } from "./client";

export type Side = "BLUE" | "RED";
/** `[t seconds, x, y]` — real map coordinates (no rotation). */
export type PathPoint = [number, number, number];
export type Counted<T = string> = { value: T; count: number };

export type PosFilters = {
  teamId: number;
  dateFrom?: string;
  dateTo?: string;
  side?: Side | "";
  gameTypes?: string; // CSV: OFFICIAL,SCRIM
};

export type GameMeta = {
  game_id: number;
  date: string;
  patch: string | null;
  game_type: string;
  side: Side;
  win: boolean | null;
  opponent: { id: number | null; name: string | null; tag: string | null };
};

type Spot = { x: number; y: number; area: string | null };

// ---- Level 1 ----
export type LevelOneGame = GameMeta & {
  players: { role: string; champion: string; marks: Record<string, Spot>; path: PathPoint[] }[];
  wards: (Spot & { t: number })[];
  invades: { by: "us" | "them"; role: string; champion: string; t_enter: number; t_exit: number;
             deepest: { x: number; y: number } }[];
};
export type LevelOneData = {
  games: LevelOneGame[];
  summary: {
    games: number;
    invade_rate: number | null;
    invaded_rate: number | null;
    marks: Record<string, Record<string, Counted[]>>;
    ward_areas: Counted[];
  };
};

// ---- Jungle ----
export type LaneVisit = {
  lane: string; lane_position: string | null; t_enter: number; t_exit: number;
  crossed: boolean; gank: boolean; result: string; enemies: string[];
};
export type JungleGame = GameMeta & {
  jungler: {
    champion: string;
    start_camp: string | null;
    start_side: string | null;
    first_clear: string[];
    camps: { order: number; t: number; monster: string; x: number; y: number; area: string | null }[];
    path: PathPoint[];
    window: { t0: number; t1: number; reason: string };
    first_recall: { t_start: number | null; t_end: number; level: number } | null;
  };
  lane_visits: LaneVisit[];
  ganks: LaneVisit[];
  invades: { areas: string[]; t_enter: number; t_exit: number; camps_taken: string[]; result: string }[];
};
export type JungleData = {
  games: JungleGame[];
  summary: {
    games: number;
    start_camp: Counted[];
    start_side: Counted[];
    clears: Counted[];
    first_recall: { avg_t: number | null; avg_level: number | null };
    first_gank: { lane: Counted[]; avg_t: number | null; games_without: number };
    lane_visits: Record<string, { visits: number; ganks: number; by_position: Record<string, number> }>;
    ganks_per_game: number | null;
    gank_results: Counted[];
    invades_per_game: number | null;
  };
};

// ---- Support ----
export type Roam = {
  type: "roam" | "river"; t_enter: number; t_exit: number; target: string;
  with_jungler_s: number; result: string;
};
export type SupportGame = GameMeta & {
  support: {
    champion: string;
    own_lane: string;
    level_one: Record<string, Spot & { cell: string }>;
    lane_arrival: { t: number; area: string } | null;
    roams: Roam[];
    wards: (Spot & { t: number })[];
    path: PathPoint[];
    first_recall: { t_end: number; items: number[]; destination: string | null; teleport: boolean } | null;
  };
};
export type SupportData = {
  games: SupportGame[];
  summary: {
    games: number;
    roam_rate: number | null;
    first_roam_avg_t: number | null;
    roam_targets: Counted[];
    roams_with_jungler: number | null;
    roam_results: Counted[];
    lvl1_area: Counted[];
    first_recall_avg_t: number | null;
    first_recall_items: Counted<number[]>[];
  };
};

// ---- Proximity ----
export type PhaseShares = { phase: string; near: Record<string, number | null> };
export type ProximityGame = GameMeta & {
  players: Record<string, { champion: string; phases: PhaseShares[] }>;
  duo: {
    phases: { phase: string; share: number | null }[];
    together: { t_enter: number; t_exit: number; kind: string; areas: string[]; kills: number; wards: number }[];
  } | null;
};
export type ProximityData = {
  games: ProximityGame[];
  summary: {
    games: number;
    players: Record<string, { phases: PhaseShares[]; minutes: Record<string, (number | null)[]> }>;
    duo: {
      phases: { phase: string; share: number | null }[];
      areas: { value: string; seconds: number }[];
      kinds: Counted[];
    };
  };
};

// ---- Cell map ----
export type RiftCell = {
  name: string; kind: string; owner: string | null; lane: string | null;
  segment: string | null; area: string; landmark: string | null; mirror: number;
};
export type RiftCellsData = {
  version: string;
  grid: { origin: [number, number]; pixel: number; width: number; height: number; labels: number[] };
  cells: Record<string, RiftCell>;
};

function query(f: PosFilters) {
  return buildQuery({
    team_id: f.teamId, date_from: f.dateFrom, date_to: f.dateTo,
    side: f.side || undefined, game_types: f.gameTypes,
  });
}

function usePositionData<T>(path: string, key: string, filters: PosFilters | null) {
  return useQuery({
    queryKey: ["positions", key, filters],
    queryFn: () => getJSON<T>(path + query(filters!)),
    enabled: filters != null,
  });
}

export const useLevelOne = (f: PosFilters | null) =>
  usePositionData<LevelOneData>("/scouting/level-one", "level-one", f);
export const useJunglePathing = (f: PosFilters | null) =>
  usePositionData<JungleData>("/scouting/jungle-pathing", "jungle", f);
export const useSupportOpenings = (f: PosFilters | null) =>
  usePositionData<SupportData>("/scouting/support-openings", "support", f);
export const useProximity = (f: PosFilters | null) =>
  usePositionData<ProximityData>("/scouting/proximity", "proximity", f);

export function useMapCells() {
  return useQuery({
    queryKey: ["map-cells"],
    queryFn: () => getJSON<RiftCellsData>("/map/cells"),
    staleTime: Infinity,
  });
}
