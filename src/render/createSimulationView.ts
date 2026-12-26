import { findInteractiveCanvasPoint } from "../editor/findInteractiveCanvasPoint";
import type { CameraFrame, Cell, ElevationBrush, GoldbergMeshData } from "../types";
import { createSimulationScene, type SimulationScene } from "./simulationScene";

interface SimulationView {
  canvasElement: HTMLCanvasElement;
  render: SimulationScene["render"];
  setAnimationLoop: (callback: ((time: number, frame?: XRFrame) => void) | null) => void;
  dispose: () => void;
  syncCells: SimulationScene["updateCells"];
  flushCellUpdates: () => void;
  setCameraFrame: (frame: CameraFrame) => void;
  hoverAtClientPoint: (clientX: number, clientY: number, brush: ElevationBrush | null) => void;
  setControlsEnabled: (enabled: boolean) => void;
  setHoveredCell: SimulationScene["setHoveredCell"];
  setSelectedCell: (cellId: number | null) => void;
  pickCellAtClientPoint: (clientX: number, clientY: number) => number | null;
  getCameraPosition: () => [number, number, number];
  rotateCameraByPixels: (deltaX: number, deltaY: number) => void;
  zoomCameraByDelta: (deltaY: number) => void;
  syncCameraImmediately: () => void;
  getInteractiveCanvasPoint: () => { x: number; y: number; cellId: number } | null;
}

class SimulationViewAdapter implements SimulationView {
  readonly canvasElement: HTMLCanvasElement;

  constructor(private readonly scene: SimulationScene) {
    this.canvasElement = scene.canvasElement;
  }

  render(rotationAngle: number, orbitAngle: number) {
    this.scene.render(rotationAngle, orbitAngle);
  }

  setAnimationLoop(callback: ((time: number, frame?: XRFrame) => void) | null) {
    this.scene.setAnimationLoop(callback);
  }

  dispose() {
    this.scene.dispose();
  }

  syncCells(cells: Cell[], windAngle: number, timing?: "immediate" | "staged") {
    this.scene.updateCells(cells, windAngle, timing);
  }

  flushCellUpdates() {
    this.scene.flushCellUpdates();
  }

  setCameraFrame(frame: CameraFrame) {
    this.scene.setCameraFrame(frame);
  }

  hoverAtClientPoint(clientX: number, clientY: number, brush: ElevationBrush | null) {
    this.scene.hoverAtClientPoint(clientX, clientY, brush);
  }

  setControlsEnabled(enabled: boolean) {
    this.scene.setControlsEnabled(enabled);
  }

  setHoveredCell(cellId: number | null, brush: ElevationBrush | null) {
    this.scene.setHoveredCell(cellId, brush);
  }

  setSelectedCell(cellId: number | null) {
    this.scene.setSelectedCell(cellId);
  }

  pickCellAtClientPoint(clientX: number, clientY: number) {
    return this.scene.pickCellAtClientPoint(clientX, clientY);
  }

  getCameraPosition() {
    return this.scene.getCameraPosition();
  }

  rotateCameraByPixels(deltaX: number, deltaY: number) {
    this.scene.rotateCameraByPixels(deltaX, deltaY);
  }

  zoomCameraByDelta(deltaY: number) {
    this.scene.zoomCameraByDelta(deltaY);
  }

  syncCameraImmediately() {
    this.scene.syncCameraImmediately();
  }

  getInteractiveCanvasPoint() {
    return findInteractiveCanvasPoint(
      this.canvasElement,
      this.scene.pickCellAtClientPoint.bind(this.scene)
    );
  }
}

export function createSimulationView(
  mount: HTMLElement,
  meshData: GoldbergMeshData,
  cells: Cell[],
  windAngle: number
): SimulationView {
  return new SimulationViewAdapter(createSimulationScene(mount, meshData, cells, windAngle));
}
