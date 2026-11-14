// Ddragon context + hook. The provider (which loads the data) lives in
// DdragonProvider.tsx so this module exports no components (Fast Refresh).
import { createContext, useContext } from "react";

import { FALLBACK_VERSION, type RuneDef, type RuneStyle } from "./ddragon";

export type DdragonData = {
  version: string;
  perks: Map<number, RuneDef>; // all runes (not shards) by id
  styles: Map<number, RuneStyle>; // trees (Domination, etc.) by id
  spells: Map<number, { name: string; image: string }>; // summoner spells by id
  items: Map<number, string>; // id -> item name
};

export const EMPTY: DdragonData = {
  version: FALLBACK_VERSION,
  perks: new Map(),
  styles: new Map(),
  spells: new Map(),
  items: new Map(),
};

export const DdragonContext = createContext<DdragonData>(EMPTY);

export function useDdragon(): DdragonData {
  return useContext(DdragonContext);
}
