import type { Cell } from "./types";

export interface AppState {
  cells: Cell[];
  speed: number;
  pausedByUser: boolean;
  pausedByPaint: boolean;
  isPaintMode: boolean;
  brushTerrainKind: Cell["terrainKind"];
  lastPaintedCellId: number | null;
  selectedCellId: number | null;
}
