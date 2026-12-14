import {
  AmbientLight,
  DirectionalLight,
  Group,
  PCFShadowMap,
  PerspectiveCamera,
  Raycaster,
  Scene,
  Vector2,
  WebGPURenderer
} from "three/webgpu";
import { Inspector } from "three/addons/inspector/Inspector.js";

import { SUN_POSITION } from "../sim/goldberg";
import { Atmosphere } from "./atmosphere";
import { Clouds } from "./Clouds";
import { GoldbergCameraControls } from "./GoldbergCameraControls";
import { createSurfaceNoise } from "./surfaceNoise";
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
  updateCells: (cells: Cell[], windAngle: number, timing?: "immediate" | "staged") => void;
  flushCellUpdates: () => void;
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
  private readonly atmosphere: Atmosphere;
  private readonly clouds: Clouds;
  private readonly mount: HTMLElement;
  private readonly pointer = new Vector2();
  private readonly raycaster = new Raycaster();
  private readonly renderer: WebGPURenderer;
  private readonly resizeObserver: ResizeObserver;
  private readonly scene = new Scene();
  private readonly sun = new DirectionalLight("#ffe6bd", 3.9);
  private readonly selectionOverlay: SurfaceSelectionOverlay;
  private readonly surfaceNoise = createSurfaceNoise();
  private readonly surface: PlanetSurface;
  private readonly vegetationInstances: VegetationInstances;
  private pending: {
    cells: Cell[];
    windAngle: number;
    phase: "simulation" | "surface" | "vegetation" | "clouds";
  } | null = null;
  private lastRenderTimestamp = performance.now();

  constructor(
    mount: HTMLElement,
    meshData: GoldbergMeshData,
    cells: Cell[]
  ) {
    this.mount = mount;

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

    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.sun.position.set(...SUN_POSITION);
    this.sun.castShadow = true;
    const shadow = this.sun.shadow;
    shadow.mapSize.set(2048, 2048);
    // 惑星全体を固定範囲に収め、カメラの回転やズームで影が揺れるのを防ぐ。
    const extent = 1.55;
    shadow.camera.left = shadow.camera.bottom = -extent;
    shadow.camera.right = shadow.camera.top = extent;
    shadow.camera.near = this.sun.position.length() - extent;
    shadow.camera.far = this.sun.position.length() + extent;
    shadow.camera.updateProjectionMatrix();
    shadow.normalBias = 0.0015;
    shadow.radius = 2.5;
    shadow.intensity = 0.82;

    const ambient = new AmbientLight("#ffffff", 0.35);
    this.scene.add(this.sun, ambient);
    this.atmosphere = new Atmosphere(this.scene, this.sun);
    this.clouds = new Clouds(this.scene, this.sun, meshData.geometry.faces);

    const group = new Group();
    this.scene.add(group);

    this.surface = new PlanetSurface(meshData, this.surfaceNoise);
    this.vegetationInstances = new VegetationInstances(meshData.geometry.faces.length, this.surfaceNoise);
    this.surface.landMesh.castShadow = true;
    this.surface.landMesh.receiveShadow = true;
    this.surface.waterMesh.receiveShadow = true;
    this.vegetationInstances.treeMesh.castShadow = true;
    this.vegetationInstances.treeMesh.receiveShadow = true;
    this.vegetationInstances.weedMesh.castShadow = true;
    this.vegetationInstances.weedMesh.receiveShadow = true;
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
      const cell = cells[face.cellId];
      const neighbors = cell.neighbors.map(id => meshData.geometry.faces[id]);
      this.layouts.push(createCellVegetationLayout(face, cell, neighbors));
    }
    this.updateCells(cells, 0);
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
    // 縦長では左右、低い画面では再生バーの余白を確保する。
    const availableHeight = Math.max(0.5, 1 - 132 / height);
    this.camera.zoom = Math.min(1, this.camera.aspect * 1.25, availableHeight / 0.75);
    this.camera.updateProjectionMatrix();
  }

  render() {
    const now = performance.now();
    const deltaSeconds = Math.min(0.05, (now - this.lastRenderTimestamp) / 1000);
    this.lastRenderTimestamp = now;
    this.controls.update(deltaSeconds);
    this.advanceCellUpdate();
    this.clouds.updateDistance(this.camera.position.length());
    this.atmosphere.update(this.renderer, this.camera.position);
    this.clouds.renderHalfResolution(this.renderer, this.camera);
    this.renderer.render(this.scene, this.camera);
  }

  setAnimationLoop(callback: AnimationLoopCallback) {
    this.renderer.setAnimationLoop(callback);
  }

  updateCells(cells: Cell[], windAngle: number, timing: "immediate" | "staged" = "immediate") {
    // 低 FPS で次の tick が先に来た場合は前回分を完了する。手動操作は最新状態で置き換える。
    if (timing === "staged") this.flushCellUpdates();
    this.pending = { cells, windAngle, phase: "simulation" };
    if (timing === "immediate") this.flushCellUpdates();
  }

  flushCellUpdates() {
    while (this.pending) this.advanceCellUpdate();
  }

  private advanceCellUpdate() {
    const update = this.pending;
    if (!update) return;
    switch (update.phase) {
      case "simulation":
        // 自動ステップを計算したフレームでは描画データを更新しない。
        update.phase = "surface";
        break;
      case "surface":
        if (this.surface.sync(update.cells)) this.selectionOverlay.update();
        update.phase = "vegetation";
        break;
      case "vegetation":
        this.vegetationInstances.sync(update.cells, id => this.layouts[id], this.surface);
        update.phase = "clouds";
        break;
      case "clouds":
        this.clouds.sync(update.cells, update.windAngle);
        this.pending = null;
        break;
    }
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
    return this.surface.pickCell(this.raycaster.ray);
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
    this.clouds.dispose();
    this.atmosphere.dispose();
    this.selectionOverlay.dispose();
    this.vegetationInstances.dispose();
    this.surfaceNoise.dispose();
    this.sun.dispose();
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
