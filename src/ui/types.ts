import type { CameraFrame, ElevationBrush } from "../types";

export interface SelectedCellSummary {
  cellId: number;
  elevation: string;
  waterDepth: string;
  waterLevel: string;
  moisture: string;
  vegetation: string;
  waterAdjacency: string;
  fertility: string;
  cloudCover: string;
  waterVapor: string;
  geology: string;
}

export interface HudState {
  isPaintMode: boolean;
  cameraFrame: CameraFrame;
  isPlaying: boolean;
  speed: number;
  brush: ElevationBrush;
  selectedCellSummary: SelectedCellSummary | null;
}

export interface AppElements {
  appShell: HTMLElement;
  viewport: HTMLElement;
  toggleButton: HTMLButtonElement;
  viewModeButton: HTMLButtonElement;
  paintModeButton: HTMLButtonElement;
  stepButton: HTMLButtonElement;
  randomizeButton: HTMLButtonElement;
  cameraGroup: HTMLElement;
  planetButton: HTMLButtonElement;
  spaceButton: HTMLButtonElement;
  brushGroup: HTMLElement;
  raiseButton: HTMLButtonElement;
  lowerButton: HTMLButtonElement;
  deselectButton: HTMLButtonElement;
  speedStat: HTMLElement;
  speedSlider: HTMLInputElement;
  viewportSelectionCard: HTMLElement;
  selectedStat: HTMLElement;
  elevationStat: HTMLElement;
  waterDepthStat: HTMLElement;
  waterLevelStat: HTMLElement;
  moistureStat: HTMLElement;
  vegetationStat: HTMLElement;
  waterAdjStat: HTMLElement;
  fertilityStat: HTMLElement;
  cloudCoverStat: HTMLElement;
  waterVaporStat: HTMLElement;
  geologyStat: HTMLElement;
}

export interface AppEventHandlers {
  getIsPaintMode: () => boolean;
  onTogglePlay: () => void;
  onSetCameraFrame: (frame: CameraFrame) => void;
  onSetMode: (mode: "view" | "paint") => void;
  onStep: () => void;
  onRandomize: () => void;
  onSetBrush: (brush: ElevationBrush) => void;
  onSetSpeed: (speed: number) => void;
  onCanvasHover: (clientX: number, clientY: number) => void;
  onCanvasLeave: () => void;
  onCanvasPaintStart: (clientX: number, clientY: number) => void;
  onCanvasPaintMove: (clientX: number, clientY: number) => void;
  onCanvasPaintEnd: () => void;
  onDeselect: () => void;
  onCanvasSelect: (clientX: number, clientY: number) => void;
  onCanvasRotate: (deltaX: number, deltaY: number) => void;
  onCanvasZoom: (deltaY: number) => void;
}
