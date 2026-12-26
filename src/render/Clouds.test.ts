import { DirectionalLight, LineSegments, Mesh, PerspectiveCamera, Group, type WebGPURenderer } from "three/webgpu";
import { expect, it, vi } from "vitest";
import { createGoldbergMesh } from "../sim/goldberg";
import { Clouds, createCloudSamples, fillCloudDensity, SIZE } from "./Clouds";

it("五角形と隣接セルの雲が重なる場所では両方の雲量が密度に反映される", () => {
  const { cells, geometry } = createGoldbergMesh(10);
  const points = createCloudSamples(geometry.faces);
  for (const cell of cells) cell.cloudCover = 0;
  const a = cells.find(cell => cell.isPentagon)!;
  const b = cells[a.neighbors[0]];
  const data = new Uint8Array(SIZE ** 3 * 2);
  a.cloudCover = 0.4;
  fillCloudDensity(data, points, cells);
  const first = data.slice();
  a.cloudCover = 0;
  b.cloudCover = 0.4;
  fillCloudDensity(data, points, cells);
  const shared = data.findIndex((value, i) => value > 10 && first[i] > 10);
  expect(shared).toBeGreaterThanOrEqual(0);
  const second = data[shared];
  a.cloudCover = 0.4;
  fillCloudDensity(data, points, cells);
  expect(data[shared]).toBeGreaterThan(Math.max(first[shared], second));

  a.cloudCover = b.cloudCover = 0;
  fillCloudDensity(data, points, cells);
  expect(data.findIndex(value => value > 0)).toBe(-1);
});

it("同じ雲量でも微雨は透過し、降雨が強いほど雨脚が濃くなる", () => {
  const { cells, geometry } = createGoldbergMesh(10);
  const points = createCloudSamples(geometry.faces);
  for (const cell of cells) cell.cloudCover = 0;
  const cell = cells[0];
  cell.cloudCover = 0.5;
  const data = new Uint8Array(SIZE ** 3 * 2);
  fillCloudDensity(data, points, cells);
  let center = 0;
  for (let i = 0; i < data.length; i += 2) {
    if (data[i] > data[center]) center = i;
  }
  const cloud = data[center];
  expect(cloud).toBeGreaterThan(0);
  const intensity = (rainfall: number) => {
    cell.rainfall = rainfall;
    fillCloudDensity(data, points, cells);
    expect(data[center]).toBe(cloud);
    return data[center + 1];
  };
  expect(intensity(0.003)).toBe(0);
  const medium = intensity(0.01);
  expect(medium).toBeGreaterThan(0);
  expect(intensity(0.017)).toBeGreaterThan(medium);
  expect(intensity(0)).toBe(0);
});

it("近景で雨脚があるときだけ雨粒を描画し、地表の深度を上書きしない", () => {
  const { cells, geometry } = createGoldbergMesh(2);
  const planet = new Group();
  const sun = new DirectionalLight();
  const clouds = new Clouds(planet, sun, geometry.faces);
  try {
    const layer = planet.children.find(object => object instanceof Mesh)!;
    const drops = planet.children.find(object => object instanceof LineSegments)!;
    clouds.sync(cells, 0);
    clouds.updateDistance(2.4);
    expect(drops.visible).toBe(false);
    cells[0].cloudCover = 0.5;
    cells[0].rainfall = 0.015;
    clouds.sync(cells, 0);
    clouds.updateDistance(2.4);
    expect(drops.visible).toBe(true);
    expect(layer.visible).toBe(false);
    clouds.updateDistance(3);
    expect(layer.visible).toBe(true);
    expect(drops.visible).toBe(true);
    expect(drops.material).toMatchObject({ depthTest: true, depthWrite: false });
    clouds.updateDistance(4.4);
    expect(drops.visible).toBe(false);
    cells[0].rainfall = 0;
    clouds.sync(cells, 0);
    clouds.updateDistance(2.4);
    expect(drops.visible).toBe(false);
  } finally {
    clouds.dispose();
    sun.dispose();
  }
});

it("雲と雨脚の表裏だけを描画バッファの半分に縮小し、最接近時は描画しない", () => {
  const { geometry } = createGoldbergMesh(2);
  const planet = new Group();
  const sun = new DirectionalLight();
  const clouds = new Clouds(planet, sun, geometry.faces);
  const camera = new PerspectiveCamera();
  const setRenderTarget = vi.fn();
  const render = vi.fn();
  const canvas = { width: 1600, height: 901 };
  const renderer = {
    domElement: canvas, setRenderTarget, render,
    getRenderTarget: () => null, getClearAlpha: () => 1,
    getClearColor: vi.fn(), setClearColor: vi.fn()
  } as unknown as WebGPURenderer;
  try {
    clouds.updateDistance(3);
    clouds.renderHalfResolution(renderer, camera);
    const [back, front, original] = setRenderTarget.mock.calls.map(call => call[0]);
    expect(back).not.toBe(front);
    expect(original).toBeNull();
    for (const target of [back, front]) {
      expect(target).toMatchObject({ width: 800, height: 451 });
    }
    expect(render).toHaveBeenCalledTimes(2);
    expect(canvas).toEqual({ width: 1600, height: 901 });

    canvas.width = 1024;
    clouds.renderHalfResolution(renderer, camera);
    expect(front.width).toBe(512);
    expect(back.width).toBe(512);
    clouds.updateDistance(2.4);
    clouds.renderHalfResolution(renderer, camera);
    expect(render).toHaveBeenCalledTimes(4);
  } finally {
    clouds.dispose();
    sun.dispose();
  }
});
