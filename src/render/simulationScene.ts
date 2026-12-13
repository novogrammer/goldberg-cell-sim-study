import {
  AmbientLight,
  Color,
  DirectionalLight,
  Group,
  PerspectiveCamera,
  Raycaster,
  Scene,
  Vector2,
  WebGPURenderer
} from "three/webgpu";
import { Inspector } from "three/addons/inspector/Inspector.js";

import { GoldbergCameraControls } from "./GoldbergCameraControls";
import { PlanetSurface } from "./PlanetSurface";
import {
  createCellVegetationLayout,
  type CellVegetationLayout
} from "./cellVegetationAppearance";
import { SurfaceSelectionOverlay } from "./SurfaceSelectionOverlay";
import { VegetationInstances } from "./VegetationInstances";
import type { Cell, GoldbergMeshData } from "../types";

type AnimationLoopCallback = ((time: number, frame?: XRFrame) => void) | null;

export interface SimulationScene {
  readonly canvasElement: HTMLCanvasElement;
  render: () => void;
  setAnimationLoop: (callback: AnimationLoopCallback) => void;
  updateCells: (cells: Cell[]) => void;
  setAutoRotate: (enabled: boolean) => void;
  setControlsEnabled: (enabled: boolean) => void;
  getCameraPosition: () => [number, number, number];
  rotateCameraByPixels: (deltaX: number, deltaY: number) => void;
  setCameraDragging: (isDragging: boolean) => void;
  zoomCameraByDelta: (deltaY: number) => void;
  syncCameraImmediately: () => void;
  pickCellAtClientPoint: (clientX: number, clientY: number) => number | null;
  setHoveredCell: (cellId: number | null) => void;
  setSelectedCell: (cellId: number | null) => void;
  dispose: () => void;
}

class SimulationSceneController implements SimulationScene {
  readonly canvasElement: HTMLCanvasElement;

  private readonly camera: PerspectiveCamera;
  private readonly layouts: CellVegetationLayout[] = [];
  private readonly controls: GoldbergCameraControls;
  private readonly mount: HTMLElement;
  private readonly pointer = new Vector2();
  private readonly raycaster = new Raycaster();
  private readonly renderer: WebGPURenderer;
  private readonly resizeObserver: ResizeObserver;
  private readonly scene = new Scene();
  private readonly selectionOverlay: SurfaceSelectionOverlay;
  private readonly surface: PlanetSurface;
  private readonly vegetationInstances: VegetationInstances;
  private lastRenderTimestamp = performance.now();

  constructor(
    mount: HTMLElement,
    meshData: GoldbergMeshData,
    cells: Cell[]
  ) {
    this.mount = mount;
    this.scene.background = new Color("#06131f");

    this.camera = new PerspectiveCamera(45, 1, 0.1, 100);
    this.camera.position.set(0, 0, 4.4);

    this.renderer = new WebGPURenderer({
      antialias: true,
      forceWebGL: false,
    });
    if (!navigator.webdriver) {
      this.renderer.inspector = new Inspector();
    }
    this.canvasElement = this.renderer.domElement;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.canvasElement.style.touchAction = "none";
    mount.appendChild(this.canvasElement);
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(mount);
    this.controls = new GoldbergCameraControls(this.camera);

    const ambientLight = new AmbientLight("#e1ecff", 0.86);
    const directionalLight = new DirectionalLight("#fff1d5", 3.3);
    directionalLight.position.set(-4, 5, 2.5);
    this.scene.add(ambientLight, directionalLight);

    const group = new Group();
    this.scene.add(group);

    this.surface = new PlanetSurface(meshData);
    this.vegetationInstances = new VegetationInstances(meshData.geometry.faces.length);
    this.selectionOverlay = new SurfaceSelectionOverlay(this.surface);
    group.add(
      this.surface.landMesh,
      this.surface.waterMesh,
      this.vegetationInstances.treeMesh,
      this.vegetationInstances.weedMesh,
      this.selectionOverlay.hoverMesh,
      this.selectionOverlay.selectedMesh
    );
    for (const face of meshData.geometry.faces) {
      this.layouts.push(createCellVegetationLayout(face, cells[face.cellId]));
    }
    this.updateCells(cells);
    this.resize();
  }

  private resize() {
    const width = this.mount.clientWidth;
    const height = this.mount.clientHeight;
    if (width === 0 || height === 0) {
      return;
    }

    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  render() {
    const now = performance.now();
    const deltaSeconds = Math.min(0.05, (now - this.lastRenderTimestamp) / 1000);
    this.lastRenderTimestamp = now;
    this.controls.update(deltaSeconds);
    this.renderer.render(this.scene, this.camera);
  }

  setAnimationLoop(callback: AnimationLoopCallback) {
    this.renderer.setAnimationLoop(callback);
  }

  updateCells(cells: Cell[]) {
    if (this.surface.sync(cells)) {
      this.selectionOverlay.update();
    }
    this.vegetationInstances.sync(cells, id => this.layouts[id], this.surface);
  }

  setAutoRotate(enabled: boolean) {
    this.controls.setAutoRotate(enabled);
  }

  setControlsEnabled(enabled: boolean) {
    this.controls.setEnabled(enabled);
  }

  getCameraPosition() {
    return this.controls.getCameraPosition();
  }

  rotateCameraByPixels(deltaX: number, deltaY: number) {
    this.controls.rotateByPointerDelta(deltaX, deltaY);
  }

  setCameraDragging(isDragging: boolean) {
    this.controls.setDragging(isDragging);
  }

  zoomCameraByDelta(deltaY: number) {
    this.controls.zoomByWheelDelta(deltaY);
  }

  syncCameraImmediately() {
    this.controls.syncCameraImmediately();
  }

  pickCellAtClientPoint(clientX: number, clientY: number): number | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) {
      return null;
    }

    this.pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.camera.updateMatrixWorld();
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const [hit] = this.raycaster.intersectObjects(
      [this.surface.landMesh, this.surface.waterMesh], false
    );
    return hit?.faceIndex == null ? null : this.surface.triangleCells[hit.faceIndex];
  }

  setHoveredCell(cellId: number | null) {
    this.selectionOverlay.setHoveredCell(cellId);
  }

  setSelectedCell(cellId: number | null) {
    this.selectionOverlay.setSelectedCell(cellId);
  }

  dispose() {
    this.resizeObserver.disconnect();
    this.surface.dispose();
    this.selectionOverlay.dispose();
    this.vegetationInstances.dispose();
    this.renderer.dispose();
    this.mount.removeChild(this.canvasElement);
  }

}

export function createSimulationScene(
  mount: HTMLElement,
  meshData: GoldbergMeshData,
  cells: Cell[]
): SimulationScene {
  return new SimulationSceneController(mount, meshData, cells);
}
