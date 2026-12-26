import "./style.css";

import type { AppState } from "./appState";
import { PaintStroke } from "./editor/PaintStroke";
import { toggleSelectedCell } from "./editor/planetEditor";
import { createSimulationView } from "./render/createSimulationView";
import { createGoldbergMesh, randomizeCellState } from "./sim/goldberg";
import { DEFAULT_RULE_CONFIG, stepSimulation } from "./sim/simulation";
import { DEFAULT_STEPS_PER_SECOND, SimulationClock } from "./sim/simulationClock";
import type { ElevationBrush, GoldbergMeshData } from "./types";
import { bindAppEvents } from "./ui/bindAppEvents";
import { buildSelectedCellSummary } from "./ui/buildSelectedCellSummary";
import { createAppLayout } from "./ui/createAppLayout";
import type { HudState } from "./ui/types";
import { updateHud } from "./ui/updateHud";

declare global {
  interface Window {
    __goldbergTestState?: {
      getCameraPosition: () => [number, number, number];
      rotateCameraByPixels: (deltaX: number, deltaY: number) => void;
      zoomCameraByDelta: (deltaY: number) => void;
      getInteractiveCanvasPoint: () => { x: number; y: number; cellId: number } | null;
      setPaintMode: (enabled: boolean) => void;
      setBrush: (brush: ElevationBrush) => void;
      paintStroke: (points: Array<{ x: number; y: number }>) => void;
      getSelectedCellSummary: () => ReturnType<typeof buildSelectedCellSummary>;
    };
  }
}

class AppController {
  private readonly appState: AppState;
  private readonly cleanupEvents: () => void;
  private readonly elements: ReturnType<typeof createAppLayout>;
  private readonly meshData: GoldbergMeshData;
  private readonly view: ReturnType<typeof createSimulationView>;
  private readonly clock = new SimulationClock();
  private stroke: PaintStroke | null = null;
  private windAngle = 0;
  private isDisposed = false;

  constructor(root: HTMLElement) {
    this.meshData = createGoldbergMesh(10);
    this.appState = {
      cells: randomizeCellState(this.meshData, 0.5),
      speed: DEFAULT_STEPS_PER_SECOND,
      isPlaying: true,
      isPaintMode: false,
      cameraFrame: "planet",
      brush: "raise",
      selectedCellId: null
    };

    this.elements = createAppLayout(root, {
      cellCount: this.appState.cells.length,
      pentagonCount: this.meshData.pentagonCount,
      hexagonCount: this.meshData.hexagonCount,
      frequency: this.meshData.frequency
    }, this.buildHudState());

    this.view = createSimulationView(
      this.elements.viewport,
      this.meshData,
      this.appState.cells,
      this.windAngle
    );
    this.cleanupEvents = bindAppEvents(
      this.elements,
      this.view.canvasElement,
      this.buildEventHandlers()
    );
    this.installTestState();
    this.refreshHud();
    this.view.setAnimationLoop(this.animate.bind(this));
  }

  dispose() {
    if (this.isDisposed) {
      return;
    }

    this.isDisposed = true;
    this.view.setAnimationLoop(null);
    this.cleanupEvents();
    delete window.__goldbergTestState;
    this.view.dispose();
  }

  private buildHudState(): HudState {
    return {
      isPaintMode: this.appState.isPaintMode,
      cameraFrame: this.appState.cameraFrame,
      isPlaying: this.appState.isPlaying,
      speed: this.appState.speed,
      brush: this.appState.brush,
      selectedCellSummary: buildSelectedCellSummary(
        this.appState.cells,
        this.appState.selectedCellId
      )
    };
  }

  private refreshHud() {
    updateHud(this.elements, this.buildHudState());
  }

  private step(timing: "immediate" | "staged") {
    this.windAngle = (this.windAngle + DEFAULT_RULE_CONFIG.windSpeed) % (2 * Math.PI);
    const next = stepSimulation(this.appState.cells, DEFAULT_RULE_CONFIG, {
      faces: this.meshData.geometry.faces,
      rotationAngle: this.clock.stepRotationAngle,
      orbitAngle: this.clock.stepOrbitAngle
    });
    this.syncScene(next, timing);
  }

  private syncScene(nextCells: AppState["cells"], timing: "immediate" | "staged" = "immediate") {
    this.appState.cells = nextCells;
    this.view.syncCells(this.appState.cells, this.windAngle, timing);
    // セルの状態に応じて変わる HUD は選択中の詳細だけ。
    if (this.appState.selectedCellId !== null) this.refreshHud();
  }

  private setCameraFrame(frame: AppState["cameraFrame"]) {
    if (this.appState.cameraFrame === frame) return;
    this.appState.cameraFrame = frame;
    this.view.setCameraFrame(frame);
  }

  private setPaintMode(enabled: boolean) {
    if (enabled) this.setCameraFrame("planet");
    this.appState.isPaintMode = enabled;
    this.stroke = null;
    this.view.setControlsEnabled(!enabled);
    this.refreshHud();
  }

  private setBrush(brush: ElevationBrush) {
    this.stroke = null;
    this.appState.brush = brush;
    this.refreshHud();
  }

  private paintAtClientPoint(clientX: number, clientY: number) {
    if (!this.stroke) return;
    const { cells, id } = this.stroke.move(this.appState.cells, clientX, clientY, performance.now(),
      (x, y) => this.view.pickCellAtClientPoint(x, y));
    this.view.setHoveredCell(id, this.appState.brush);
    if (id !== null && id !== this.appState.selectedCellId) {
      this.appState.selectedCellId = id;
      this.view.setSelectedCell(id);
      if (cells === this.appState.cells) this.refreshHud();
    }
    if (cells !== this.appState.cells) this.syncScene(cells);
  }

  private updateHold() {
    if (!this.stroke) return;
    const cells = this.stroke.repeat(this.appState.cells, performance.now());
    if (cells !== this.appState.cells) this.syncScene(cells);
  }

  private paintStroke(points: Array<{ x: number; y: number }>) {
    this.stroke = new PaintStroke(this.appState.brush);
    for (const point of points) {
      this.paintAtClientPoint(point.x, point.y);
    }
    this.stroke = null;
  }

  private buildEventHandlers(): Parameters<typeof bindAppEvents>[2] {
    return {
      getIsPaintMode: () => this.appState.isPaintMode,
      onTogglePlay: () => {
        this.appState.isPlaying = !this.appState.isPlaying;
        if (!this.appState.isPlaying) {
          this.clock.pause();
          this.view.flushCellUpdates();
        }
        this.refreshHud();
      },
      onSetCameraFrame: frame => {
        if (this.appState.isPaintMode) return;
        this.setCameraFrame(frame);
        this.refreshHud();
      },
      onSetMode: (mode) => {
        this.setPaintMode(mode === "paint");
      },
      onStep: () => {
        this.clock.step();
        this.step("immediate");
      },
      onRandomize: () => {
        this.stroke = null;
        this.clock.reset();
        this.windAngle = 0;
        this.syncScene(randomizeCellState(this.meshData, Math.random() * 1000));
      },
      onSetBrush: (brush) => {
        this.setBrush(brush);
      },
      onSetSpeed: (nextSpeed) => {
        this.appState.speed = nextSpeed;
        this.refreshHud();
      },
      onCanvasHover: (clientX, clientY) => {
        this.view.hoverAtClientPoint(clientX, clientY, this.appState.isPaintMode ? this.appState.brush : null);
      },
      onCanvasLeave: () => {
        this.view.setHoveredCell(null, null);
      },
      onCanvasPaintStart: (clientX, clientY) => {
        this.stroke = new PaintStroke(this.appState.brush);
        this.paintAtClientPoint(clientX, clientY);
      },
      onCanvasPaintMove: (clientX, clientY) => {
        this.paintAtClientPoint(clientX, clientY);
      },
      onCanvasPaintEnd: () => {
        this.stroke = null;
      },
      onDeselect: () => {
        this.appState.selectedCellId = null;
        this.view.setSelectedCell(null);
        this.refreshHud();
      },
      onCanvasSelect: (clientX, clientY) => {
        const pickedCellId = this.view.pickCellAtClientPoint(clientX, clientY);
        this.appState.selectedCellId = toggleSelectedCell(
          this.appState.selectedCellId,
          pickedCellId
        );
        this.view.setSelectedCell(this.appState.selectedCellId);
        this.refreshHud();
      },
      onCanvasRotate: (deltaX, deltaY) => {
        this.view.rotateCameraByPixels(deltaX, deltaY);
      },
      onCanvasZoom: (deltaY) => {
        this.view.zoomCameraByDelta(deltaY);
      }
    };
  }

  private installTestState() {
    window.__goldbergTestState = {
      getCameraPosition: () => this.view.getCameraPosition(),
      rotateCameraByPixels: (deltaX, deltaY) => {
        this.view.rotateCameraByPixels(deltaX, deltaY);
        this.view.syncCameraImmediately();
      },
      zoomCameraByDelta: (deltaY) => {
        this.view.zoomCameraByDelta(deltaY);
        this.view.syncCameraImmediately();
      },
      getInteractiveCanvasPoint: () => this.view.getInteractiveCanvasPoint(),
      setPaintMode: (enabled) => this.setPaintMode(enabled),
      setBrush: (brush) => this.setBrush(brush),
      paintStroke: (points) => this.paintStroke(points),
      getSelectedCellSummary: () => buildSelectedCellSummary(
        this.appState.cells,
        this.appState.selectedCellId
      )
    };
  }

  private animate(timestamp: number) {
    if (this.isDisposed) {
      return;
    }

    if (this.appState.isPlaying && this.clock.advance(timestamp, this.appState.speed)) {
      this.step("staged");
    }

    if (this.stroke) this.updateHold();
    this.view.render(this.clock.rotationAngle, this.clock.orbitAngle);
  }
}

export function mountApp(root: HTMLElement): () => void {
  const controller = new AppController(root);

  return () => controller.dispose();
}
