import type { CameraFrame, ElevationBrush, Cell } from "./types";

export interface AppState {
  cells: Cell[];
  speed: number;
  isPlaying: boolean;
  isPaintMode: boolean;
  cameraFrame: CameraFrame;
  brush: ElevationBrush;
  selectedCellId: number | null;
}
