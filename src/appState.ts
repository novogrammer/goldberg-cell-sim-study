import type { ElevationBrush, Cell } from "./types";

export interface AppState {
  cells: Cell[];
  speed: number;
  isPlaying: boolean;
  isPaintMode: boolean;
  brush: ElevationBrush;
  selectedCellId: number | null;
}
