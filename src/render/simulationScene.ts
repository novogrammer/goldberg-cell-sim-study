import {
  AmbientLight,
  DirectionalLight,
  Group,
  PCFShadowMap,
  PerspectiveCamera,
  Ray,
  Scene,
  Vector2,
  Vector3,
  WebGPURenderer
} from "three/webgpu";
import { Inspector } from "three/addons/inspector/Inspector.js";

import { setSunPosition } from "../sim/goldberg";
import { Atmosphere } from "./atmosphere";
import { Clouds } from "./Clouds";
import { GoldbergCameraControls } from "./GoldbergCameraControls";
import { createSurfaceNoise } from "./surfaceNoise";
import { RiverPaths } from "./RiverPaths";
import { PlanetSurface } from "./PlanetSurface";
import {
  createCellVegetationLayout,
  type CellVegetationLayout
} from "./cellVegetationAppearance";
import { SurfaceSelectionOverlay } from "./SurfaceSelectionOverlay";
import { VegetationInstances } from "./VegetationInstances";
import type { CameraFrame, Cell, ElevationBrush, GoldbergMeshData } from "../types";

type AnimationLoopCallback = ((time: number, frame?: XRFrame) => void) | null;

export interface SimulationScene {
  readonly canvasElement: HTMLCanvasElement;
  render: (rotationAngle: number, orbitAngle: number) => void;
  setAnimationLoop: (callback: AnimationLoopCallback) => void;
  updateCells: (cells: Cell[], windAngle: number, timing?: "immediate" | "staged") => void;
  flushCellUpdates: () => void;
  setCameraFrame: (frame: CameraFrame) => void;
  hoverAtClientPoint: (clientX: number, clientY: number, brush: ElevationBrush | null) => void;
  setControlsEnabled: (enabled: boolean) => void;
  getCameraPosition: () => [number, number, number];
  rotateCameraByPixels: (deltaX: number, deltaY: number) => void;
  zoomCameraByDelta: (deltaY: number) => void;
  syncCameraImmediately: () => void;
  pickCellAtClientPoint: (clientX: number, clientY: number) => number | null;
  setHoveredCell: (cellId: number | null, brush: ElevationBrush | null) => void;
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
  private readonly hoverPointer = new Vector2();
  private trackingHover = false;
  private readonly lastHoverRay = new Ray();
  private hoverDirty = false;
  private readonly cameraWorldPosition = new Vector3();
  private readonly planet = new Group();
  private readonly renderer: WebGPURenderer;
  private readonly resizeObserver: ResizeObserver;
  private readonly scene = new Scene();
  private readonly sun = new DirectionalLight("#ffe6bd", 3.9);
  private readonly selectionOverlay: SurfaceSelectionOverlay;
  private readonly surfaceNoise = createSurfaceNoise();
  private readonly surface: PlanetSurface;
  private readonly rivers: RiverPaths;
  private readonly vegetationInstances: VegetationInstances;
  private pending: {
    cells: Cell[];
    windAngle: number;
    phase: "simulation" | "surface" | "rivers" | "vegetation" | "clouds";
  } | null = null;
  private lastRenderTimestamp = performance.now();

  constructor(
    mount: HTMLElement,
    meshData: GoldbergMeshData,
    cells: Cell[],
    windAngle: number
  ) {
    this.mount = mount;

    this.camera = new PerspectiveCamera(45, 1, 0.1, 100);
    this.planet.name = "PlanetGroup";
    this.scene.add(this.planet);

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
    this.controls = new GoldbergCameraControls(this.camera, this.planet);

    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    setSunPosition(this.sun.position, 0);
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
    this.clouds = new Clouds(this.planet, this.sun, meshData.geometry.faces);

    this.surface = new PlanetSurface(meshData, this.surfaceNoise, this.sun.position);
    this.rivers = new RiverPaths(meshData.geometry.faces, this.surface, this.surfaceNoise);
    this.vegetationInstances = new VegetationInstances(meshData.geometry.faces.length, this.surfaceNoise);
    this.surface.landMesh.castShadow = true;
    this.surface.landMesh.receiveShadow = true;
    this.surface.waterMesh.receiveShadow = true;
    this.vegetationInstances.treeMesh.castShadow = true;
    this.vegetationInstances.treeMesh.receiveShadow = true;
    this.vegetationInstances.weedMesh.castShadow = true;
    this.vegetationInstances.weedMesh.receiveShadow = true;
    this.selectionOverlay = new SurfaceSelectionOverlay(this.surface);
    this.planet.add(
      this.surface.landMesh,
      this.surface.waterMesh,
      this.rivers.mesh,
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
    this.updateCells(cells, windAngle);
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

  render(rotationAngle: number, orbitAngle: number) {
    setSunPosition(this.sun.position, orbitAngle);
    this.planet.rotation.y = rotationAngle;
    // Space ではカメラ行列を更新しても雲の別パスに必要な惑星行列が更新されない。
    if (this.controls.inSpace) this.planet.updateWorldMatrix(true, false);
    const now = performance.now();
    const deltaSeconds = Math.min(0.05, (now - this.lastRenderTimestamp) / 1000);
    this.lastRenderTimestamp = now;
    this.controls.update(deltaSeconds);
    this.advanceCellUpdate();
    // Space ではポインターが静止していても自転で直下のセルが変わる。
    if (this.trackingHover) {
      const ray = this.controls.getPlanetRay(this.hoverPointer);
      if (this.hoverDirty || !this.lastHoverRay.equals(ray)) {
        this.lastHoverRay.copy(ray);
        this.hoverDirty = false;
        this.selectionOverlay.setHoveredCell(this.surface.pickCell(ray), null);
      }
    }
    // 雲の別パスでも親の回転を含む最新のカメラ行列を使う。
    this.camera.getWorldPosition(this.cameraWorldPosition);
    this.clouds.updateDistance(this.cameraWorldPosition.length());
    this.atmosphere.update(this.renderer, this.cameraWorldPosition);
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
        if (this.surface.sync(update.cells)) {
          this.selectionOverlay.update();
          this.hoverDirty = true;
        }
        update.phase = "rivers";
        break;
      case "rivers":
        this.rivers.sync(update.cells);
        update.phase = "vegetation";
        break;
      case "vegetation":
        this.vegetationInstances.sync(update.cells, id => this.layouts[id], this.surface, this.rivers);
        update.phase = "clouds";
        break;
      case "clouds":
        this.clouds.sync(update.cells, update.windAngle);
        this.pending = null;
        break;
    }
  }

  setCameraFrame(frame: CameraFrame) {
    this.controls.setCameraFrame(frame, this.scene);
    this.trackingHover = false;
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

  zoomCameraByDelta(deltaY: number) {
    this.controls.zoomByWheelDelta(deltaY);
  }

  syncCameraImmediately() {
    this.controls.syncCameraImmediately();
  }

  hoverAtClientPoint(clientX: number, clientY: number, brush: ElevationBrush | null) {
    if (this.controls.inSpace && this.readPointer(clientX, clientY, this.hoverPointer)) {
      if (!this.trackingHover) this.hoverDirty = true;
      this.trackingHover = true;
      return;
    }
    this.setHoveredCell(this.pickCellAtClientPoint(clientX, clientY), brush);
  }

  pickCellAtClientPoint(clientX: number, clientY: number): number | null {
    if (!this.readPointer(clientX, clientY, this.pointer)) return null;
    return this.surface.pickCell(this.controls.getPlanetRay(this.pointer));
  }

  private readPointer(clientX: number, clientY: number, pointer: Vector2) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) {
      return false;
    }

    pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    return true;
  }

  setHoveredCell(cellId: number | null, brush: ElevationBrush | null) {
    this.trackingHover = false;
    this.selectionOverlay.setHoveredCell(cellId, brush);
  }

  setSelectedCell(cellId: number | null) {
    this.selectionOverlay.setSelectedCell(cellId);
  }

  dispose() {
    this.resizeObserver.disconnect();
    this.rivers.dispose();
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
  cells: Cell[],
  windAngle = 0
): SimulationScene {
  return new SimulationSceneController(mount, meshData, cells, windAngle);
}
