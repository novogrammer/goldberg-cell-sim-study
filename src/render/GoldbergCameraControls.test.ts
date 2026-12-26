import { Data3DTexture, Group, Scene, PerspectiveCamera, Vector2, Vector3 } from "three/webgpu";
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

it("基準を往復してもカメラの姿勢と操作中の目標を維持し、Space だけ自転から独立する", () => {
  const scene = new Scene();
  const planet = new Group();
  scene.add(planet);
  planet.rotation.y = 5.7;
  const camera = new PerspectiveCamera();
  const controls = new GoldbergCameraControls(camera, planet);
  const pose = () => {
    camera.updateWorldMatrix(true, false);
    return camera.matrixWorld.elements.slice();
  };
  const expectPose = (expected: number[]) => {
    pose().forEach((v, i) => expect(v).toBeCloseTo(expected[i], 10));
  };
  controls.rotateByPointerDelta(140, 65);
  controls.zoomByWheelDelta(-120);
  controls.update(0.05);
  const moving = pose();
  controls.setCameraFrame("space", scene);
  expectPose(moving);
  controls.syncCameraImmediately();
  const fixed = pose();
  expect(fixed).not.toEqual(moving);
  planet.rotation.y = 0.3;
  controls.update(1);
  expectPose(fixed);
  controls.setCameraFrame("planet", scene);
  expectPose(fixed);
  controls.syncCameraImmediately();
  expectPose(fixed);
  planet.rotation.y = 5.7;
  expect(pose()).not.toEqual(fixed);
});
