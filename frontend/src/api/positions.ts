// Types and hooks for the position-based scouting tabs (Level 1, Jungle,
// Support, Proximity) and the cell map they draw on. See
// src/api/routers/positions.py.
import { useQuery } from "@tanstack/react-query";

import { buildQuery, getJSON } from "./client";

export type Side = "BLUE" | "RED";
/** `[t seconds, x, y]` — real map coordinates (no rotation). */
export type PathPoint = [number, number, number];
export type Counted<T = string> = { value: T; count: number };
/** Something the team does in most of its games (overall or on one side). */
export type Pattern = {
  text: string; side: Side | null; count: number; games: number; share: number; game_ids: number[];
};

export type PosFilters = {
  teamId: number;
  dateFrom?: string;
  dateTo?: string;
  side?: Side | "";
  gameTypes?: string; // CSV: OFFICIAL,SCRIM
  /** Jungle tab: only games with this jungler (alias). */
  champion?: string;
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

/** Areas walked through, in order (level 1 = 0:00–1:30). */
export type AreaRoute = { area: string; t_enter: number; t_exit: number }[];
export type AreaWalk = { route: AreaRoute; seconds: Record<string, number> };
/** Over several games: in how many (and what share) the area was walked, and for how long. */
export type AreaWalked = { value: string; count: number; share: number | null; avg_s: number };

// ---- Level 1 ----
export type LevelOnePlayer = { role: string; champion: string; marks: Record<string, Spot>; path: PathPoint[];
                               route: AreaRoute };
export type LevelOneWard = Spot & { t: number; side: Side; role: string | null; champion: string | null;
                                    type: string | null };
export type LevelOneGame = GameMeta & {
  players: LevelOnePlayer[];
  wards: LevelOneWard[];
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
    ward_roles: Counted[];
    areas_walked: Record<string, AreaWalked[]>;
    patterns: Pattern[];
  };
};
export type LevelOneDetail = {
  team_side: Side | null;
  teams: Record<Side, LevelOnePlayer[]>;
  wards: LevelOneWard[];
  invades: { by: "us" | "them"; side: Side; role: string; champion: string; t_enter: number; t_exit: number }[];
};

// ---- Jungle ----
export type VisitStage = "first_clear" | "second_clear" | "mid_game";
export type LaneVisit = {
  lane: string; lane_position: string | null; t_enter: number; t_exit: number;
  crossed: boolean; gank: boolean; result: string; enemies: string[];
  /** First clear, second clear, or 5:00–15:00 (`null`: between the second clear and 5:00). */
  stage?: VisitStage | null;
};
export type LaneVisitMatrix = Record<string, { visits: number; ganks: number; by_position: Record<string, number> }>;
export type JungleGame = GameMeta & {
  level_one: AreaWalk;
  jungler: {
    champion: string;
    /** The other team's jungler in that game. */
    enemy_champion: string | null;
    /** Where the first clear ends (just before the first recall or death); real map side. */
    clear_end: { t: number; x: number; y: number; side: "top" | "bot" } | null;
    start_camp: string | null;
    start_side: string | null;
    first_clear: string[];
    camps: { order: number; t: number; monster: string; x: number; y: number; area: string | null }[];
    path: PathPoint[];
    window: { t0: number; t1: number; reason: string };
    first_recall: { t_start: number | null; t_end: number; level: number } | null;
    /** When he walks back into base after the first reset; `null` if not before 15:00. */
    second_clear_end: number | null;
  };
  lane_visits: LaneVisit[];
  ganks: LaneVisit[];
  invades: { areas: string[]; t_enter: number; t_exit: number; camps_taken: string[]; result: string }[];
};
export type JungleData = {
  games: JungleGame[];
  /** Junglers the team played (before the champion filter). */
  champions: Counted[];
  summary: {
    games: number;
    clear_end_side: Counted<"top" | "bot">[];
    start_camp: Counted[];
    start_side: Counted[];
    clears: Counted[];
    first_recall: { avg_t: number | null; avg_level: number | null };
    first_gank: { lane: Counted[]; avg_t: number | null; games_without: number };
    lane_visits: Record<VisitStage, LaneVisitMatrix>;
    /** Average end of the first and second clears. */
    clear_ends: { first: number | null; second: number | null };
    ganks_per_game: number | null;
    gank_results: Counted[];
    invades_per_game: number | null;
    level_one_areas: AreaWalked[];
    patterns: Pattern[];
  };
};

// ---- One game in detail (Jungle tab) ----
export type DetailPlayer = { pid: number; side: Side; role: string; champion: string };
export type JungleDetail = {
  team_side: Side | null;
  clear: 1 | 2;
  t_max: number;
  teams: Record<Side, (DetailPlayer & { name: string })[]>;
  junglers: {
    pid: number; side: Side; champion: string; name: string; t1: number;
    end: { t: number; kind: "recall" | "death"; x: number | null; y: number | null } | null;
    resets: { t: number; kind: "recall" | "death"; x: number | null; y: number | null }[];
    camps: { order: number; t: number; monster: string; x: number; y: number }[];
    path: PathPoint[];
    level_one: AreaWalk;
  }[];
  wards: (DetailPlayer & { t: number; t_end: number; x: number; y: number; type: string | null })[];
  /** Both junglers' actions until the end of the window (camps, ganks, recalls…). */
  actions: Record<Side, JungleAction[]>;
  kills: { t: number; x: number; y: number; killer: DetailPlayer; victim: DetailPlayer }[];
  laners?: (DetailPlayer & { path: PathPoint[] })[];
};

// ---- Jungle action table (first 10 minutes) ----
export type CompPlayer = { role: string; champion: string };
export type JungleAction = {
  t: number;
  /** `raptor`, `redCamp`, `krug_enemy`, `scuttleCrab_top`, `dragon`, `gank_mid`, `recall`, `death`… */
  action: string;
  kind: "camp" | "invade" | "scuttle" | "objective" | "gank" | "recall" | "death";
  monster?: string;
  result?: string;
};
export type JungleActionsGame = GameMeta & {
  champion: string;
  until: number;
  actions: JungleAction[];
  team: CompPlayer[];
  enemy: CompPlayer[];
};

// ---- Support ----
export type Roam = {
  type: "roam" | "river"; t_enter: number; t_exit: number; phase: "0-7" | "7-15" | "15+";
  target: string; target_kind: string | null; with_jungler_s: number; result: string;
  /** Leaves from base (after a recall or death) instead of from lane. */
  from_base: boolean;
  wards: number;
  /** First epic objective taken within 60 s after the roam. */
  next_objective: { t: number; monster: string; by: "us" | "them" | null } | null;
  path: PathPoint[];
};
export type SupportGame = GameMeta & {
  support: {
    champion: string;
    own_lane: string;
    level_one: Record<string, Spot & { cell: string }>;
    lane_arrival: { t: number; area: string } | null;
    /** First moment in his lane's laning stretch (between the outer towers). */
    laning_t: number | null;
    /** How he got to lane; `normal` = straight from base down his own lane. */
    opening: { route: AreaRoute; normal: boolean; leaves_t: number | null };
    /** First moment, after leaving base, that he's back in it (recall, death, walk). */
    back_in_base_t: number | null;
    roams: Roam[];
    wards: (Spot & { t: number; type?: string | null })[];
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
    normal_opening_rate: number | null;
    first_recall_avg_t: number | null;
    first_recall_items: Counted<number[]>[];
    patterns: Pattern[];
  };
};

// ---- Proximity ----
// No tab shows this any more (removed from Scouting); the endpoint, hook and
// types stay so the stat can be reused in another view.
export type PhaseShares = { phase: string; near: Record<string, number | null> };
/** One time the jungler and support play together, and how it ended. */
export type DuoPlay = {
  t_enter: number; t_exit: number; phase: string;
  kind: "lvl1" | "gank" | "invade" | "objective" | "vision" | "other";
  result: "trade" | "kill" | "death" | "objective" | "vision" | "none";
  areas: string[]; kills: number; deaths: number; objectives: string[]; wards: number;
};
export type PlayStats = {
  count: number; per_game: number | null;
  kill_rate: number | null; death_rate: number | null; objective_rate: number | null;
  avg_t: number | null; results: Counted[];
};
export type ProximityGame = GameMeta & {
  players: Record<string, { champion: string; phases: PhaseShares[] }>;
  duo: {
    phases: { phase: string; share: number | null }[];
    plays: DuoPlay[];
  } | null;
};
export type ProximityData = {
  games: ProximityGame[];
  summary: {
    games: number;
    players: Record<string, { phases: PhaseShares[]; minutes: Record<string, (number | null)[]> }>;
    duo: {
      games: number;
      phases: { phase: string; share: number | null }[];
      plays: (PlayStats & { phase: string; kinds: (PlayStats & { kind: DuoPlay["kind"] })[] })[];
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
    side: f.side || undefined, game_types: f.gameTypes, champion: f.champion || undefined,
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

export const useJungleActions = (f: PosFilters | null, enabled: boolean) =>
  useQuery({
    queryKey: ["positions", "jungle-actions", f],
    queryFn: () => getJSON<{ games: JungleActionsGame[] }>("/scouting/jungle-timelines" + query(f!)),
    enabled: f != null && enabled,
  });

/** The support's opening each time he leaves base: first ward, sweep or lane. */
export type SupportExitOpening = {
  n: number; t_exit: number; t: number; kind: "ward" | "sweep" | "lane"; ward_type: string | null;
  x: number; y: number; area: string | null; phase: "0-7" | "7-15" | "15+"; path: PathPoint[];
};
export type SupportExitsGame = GameMeta & { champion: string; openings: SupportExitOpening[] };
export const useSupportExits = (f: PosFilters | null, enabled: boolean) =>
  useQuery({
    queryKey: ["positions", "support-exits", f],
    queryFn: () => getJSON<{ games: SupportExitsGame[] }>("/scouting/support-exits" + query(f!)),
    enabled: f != null && enabled,
  });

/** Shared by the hook and by the open button (it fetches the game before unrolling it). */
export function levelOneDetailQuery(gameId: number, teamId: number) {
  return {
    queryKey: ["positions", "level-one-detail", gameId, teamId],
    queryFn: () => getJSON<LevelOneDetail>(`/games/${gameId}/level-one-detail` + buildQuery({ team_id: teamId })),
    staleTime: Infinity,
  };
}

export function useLevelOneDetail(gameId: number, teamId: number) {
  return useQuery(levelOneDetailQuery(gameId, teamId));
}

/** Shared by the hook and by prefetching (the Jungle tab fetches a game while it scrolls to it). */
export function jungleDetailQuery(gameId: number, teamId: number, clear: 1 | 2, laners: boolean) {
  return {
    queryKey: ["positions", "jungle-detail", gameId, teamId, clear, laners],
    queryFn: () => getJSON<JungleDetail>(`/games/${gameId}/jungle-detail`
      + buildQuery({ team_id: teamId, clear, laners: laners ? "true" : undefined })),
    staleTime: Infinity,
  };
}

export function useJungleDetail(gameId: number, teamId: number, clear: 1 | 2, laners: boolean) {
  return useQuery(jungleDetailQuery(gameId, teamId, clear, laners));
}

export type VisionWard = {
  t: number; t_end: number; end: "killed" | "expired" | "game_end"; x: number; y: number;
  type: "control" | "sight" | "yellowTrinket" | "blueTrinket"; role: string | null; champion: string | null;
  area: string | null; phase: "0-7" | "7-15" | "15+";
  before_objective: { t: number; monster: string; by: "us" | "them" } | null;
};
export type VisionGame = GameMeta & {
  team: CompPlayer[]; enemy: CompPlayer[];
  wards: VisionWard[];
  sweeps: { t: number; x: number; y: number; type: string; role: string | null; area: string | null; phase: string }[];
  objectives: { t: number; monster: string; side: Side | null; by: "us" | "them" }[];
  duration: number | null;
};
export type VisionData = {
  games: VisionGame[];
  summary: {
    games: number;
    wards_per_game: number | null;
    sweeps_per_game: number | null;
    by_role: { value: string; per_game: number | null }[];
    by_type: { value: string; per_game: number | null }[];
    killed_share: number | null;
    avg_life_s: number | null;
    before_objective_share: number | null;
    spots: Record<string, { value: string; count: number; per_game: number }[]>;
    patterns: Pattern[];
  };
};
export const useVision = (f: PosFilters | null) =>
  usePositionData<VisionData>("/scouting/vision", "vision", f);

export function useMapCells() {
  return useQuery({
    queryKey: ["map-cells"],
    queryFn: () => getJSON<RiftCellsData>("/map/cells"),
    staleTime: Infinity,
  });
}
