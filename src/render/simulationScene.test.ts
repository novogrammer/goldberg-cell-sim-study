// @vitest-environment jsdom

import { expect, it, vi } from "vitest";
import { createGoldbergMesh } from "../sim/goldberg";
import { Clouds } from "./Clouds";
import { PlanetSurface } from "./PlanetSurface";
import { RiverPaths } from "./RiverPaths";
import { VegetationInstances } from "./VegetationInstances";
import { createSimulationScene } from "./simulationScene";

vi.mock("three/webgpu", async importOriginal => ({
  ...await importOriginal<typeof import("three/webgpu")>(),
  WebGPURenderer: class {
    domElement = document.createElement("canvas");
    shadowMap = {};
    setPixelRatio() {}
    getClearAlpha() { return 1; }
    getClearColor() {}
    setClearColor() {}
    getRenderTarget() { return null; }
    setRenderTarget() {}
    render() {}
    dispose() {}
  }
}));
vi.mock("three/addons/inspector/Inspector.js", () => ({ Inspector: class {} }));

it("自動更新を分散し、停止時は残りを完了、手動更新時は最新の状態を即時反映する", () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  const mesh = createGoldbergMesh(2);
  const scene = createSimulationScene(document.createElement("div"), mesh, mesh.cells);
  try {
    const surface = vi.spyOn(PlanetSurface.prototype, "sync");
    const rivers = vi.spyOn(RiverPaths.prototype, "sync");
    const vegetation = vi.spyOn(VegetationInstances.prototype, "sync");
    const clouds = vi.spyOn(Clouds.prototype, "sync");

    scene.updateCells(mesh.cells, 1, "staged");
    scene.render(0, 0);
    expect(surface).not.toHaveBeenCalled();
    scene.render(0, 0);
    expect(surface).toHaveBeenCalledOnce();
    expect(rivers).not.toHaveBeenCalled();
    scene.render(0, 0);
    expect(rivers).toHaveBeenCalledExactlyOnceWith(mesh.cells);
    expect(vegetation).not.toHaveBeenCalled();
    scene.render(0, 0);
    expect(vegetation).toHaveBeenCalledOnce();
    expect(clouds).not.toHaveBeenCalled();
    scene.render(0, 0);
    expect(clouds).toHaveBeenCalledWith(mesh.cells, 1);

    scene.updateCells(mesh.cells, 2, "staged");
    scene.render(0, 0);
    scene.render(0, 0);
    scene.flushCellUpdates();
    expect(surface).toHaveBeenCalledTimes(2);
    expect(rivers).toHaveBeenCalledTimes(2);
    expect(vegetation).toHaveBeenCalledTimes(2);
    expect(clouds).toHaveBeenLastCalledWith(mesh.cells, 2);

    scene.updateCells(mesh.cells, 3, "staged");
    scene.render(0, 0);
    scene.updateCells(mesh.cells, 4, "staged");
    expect(rivers).toHaveBeenCalledTimes(3);
    expect(clouds).toHaveBeenLastCalledWith(mesh.cells, 3);
    scene.updateCells(mesh.cells, 0);
    expect(rivers).toHaveBeenCalledTimes(4);
    expect(clouds).toHaveBeenLastCalledWith(mesh.cells, 0);
    scene.flushCellUpdates();
    expect(clouds).toHaveBeenCalledTimes(4);
  } finally {
    scene.dispose();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it("自転でカメラのワールド位置が変わっても視点と選択位置は惑星上で変わらない", () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  const mesh = createGoldbergMesh(2);
  const scene = createSimulationScene(document.createElement("div"), mesh, mesh.cells);
  try {
    vi.spyOn(scene.canvasElement, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 800, 800));
    const pass = vi.spyOn(Clouds.prototype, "renderHalfResolution");
    scene.render(0, 0);
    const camera = pass.mock.calls[0][1];
    const before = scene.getCameraPosition();
    const id = scene.pickCellAtClientPoint(450, 380);
    expect(id).not.toBeNull();
    scene.render(Math.PI / 2, 0);
    expect(camera.matrixWorld.elements[12]).toBeCloseTo(before[2]);
    expect(camera.matrixWorld.elements[14]).toBeCloseTo(0);
    expect(scene.getCameraPosition()).toEqual(before);
    expect(scene.pickCellAtClientPoint(450, 380)).toBe(id);
  } finally {
    scene.dispose();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
