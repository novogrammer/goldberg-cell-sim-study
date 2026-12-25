import { Data3DTexture, Group, PerspectiveCamera, Vector2, Vector3 } from "three/webgpu";
import { expect, it } from "vitest";
import { createGoldbergMesh } from "../sim/goldberg";
import { GoldbergCameraControls } from "./GoldbergCameraControls";
import { PlanetSurface } from "./PlanetSurface";

it("惑星を回しても手動操作後の視点と選択セルが惑星上で変わらない", () => {
  const planet = new Group();
  const camera = new PerspectiveCamera(45, 1, 0.1, 100);
  const controls = new GoldbergCameraControls(camera, planet);
  const mesh = createGoldbergMesh(3);
  const noise = new Data3DTexture();
  const surface = new PlanetSurface(mesh, noise);
  try {
    surface.sync(mesh.cells);
    controls.rotateByPointerDelta(140, 60);
    controls.zoomByWheelDelta(-200);
    controls.syncCameraImmediately();
    const local = controls.getCameraPosition();
    const world = camera.getWorldPosition(new Vector3());
    expect(world.distanceTo(new Vector3(...local))).toBeLessThan(1e-10);
    expect(world.length()).toBeLessThan(4.4);
    const pointer = new Vector2(0.15, -0.12);
    const ray = controls.getPlanetRay(pointer).clone();
    const cell = surface.pickCell(ray);
    expect(cell).not.toBeNull();

    planet.rotation.y = Math.PI / 2;
    controls.update(1);
    const rotated = controls.getPlanetRay(pointer);
    expect(camera.getWorldPosition(new Vector3()).distanceTo(world)).toBeGreaterThan(1);
    expect(controls.getCameraPosition()).toEqual(local);
    expect(rotated.origin.distanceTo(ray.origin)).toBeLessThan(1e-10);
    expect(rotated.direction.distanceTo(ray.direction)).toBeLessThan(1e-10);
    expect(surface.pickCell(rotated)).toBe(cell);
  } finally {
    surface.dispose();
    noise.dispose();
  }
});
