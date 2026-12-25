import { expect, it } from "vitest";
import { SimulationClock } from "./simulationClock";
import type { Cell } from "../types";
import { createGoldbergMesh, initialWaterVolume, randomizeCellState } from "./goldberg";
import { DEFAULT_RULE_CONFIG, stepSimulation } from "./simulation";

const isolated = {
  ...DEFAULT_RULE_CONFIG,
  windSpeed: 0,
  moistureSpread: 0,
  vegetationMoistureConsumption: 0
};

function step(values: Partial<Cell>, config = isolated) {
  const cell = createGoldbergMesh().cells[0];
  const elevation = values.elevation ?? (values.terrainKind === "water" ? 0.2 : 0.5);
  const waterVolume = initialWaterVolume(cell.area, elevation, values.moisture ?? 0);
  return stepSimulation([{
    ...cell, elevation, waterVolume, id: 0, neighbors: [], neighborCount: 0, terrainKind: "land",
    cloudCover: 0, moisture: 0, waterVapor: 0, ...values
  }], config)[0];
}

it("蒸発は陸と湖の有限の水量から一度だけ差し引く", () => {
  const dry = step({ moisture: 0.2 });
  const wet = step({ moisture: 0.8 });
  expect(wet.waterVapor).toBeGreaterThan(dry.waterVapor);
  expect(wet.moisture + wet.waterVapor).toBeCloseTo(0.8, 12);
  const lake = step({ terrainKind: "water", moisture: 1 });
  expect(lake.waterVapor).toBeGreaterThan(0);
  expect(lake.moisture).toBe(1);
  expect(lake.waterVolume / lake.area + 0.01 * lake.waterVapor).toBeCloseTo(0.11, 12);
  const empty = step({ terrainKind: "water", moisture: 1, waterVolume: 0 });
  expect(empty.waterVapor).toBe(0);
  expect(empty.moisture).toBe(0);
});

it("蒸散は水蒸気の空き容量まで土壌の水を移す", () => {
  const next = step({ vegetation: 1, moisture: 0.8, waterVapor: 0.99, sunlight: 1 }, {
    ...isolated, vegetationMoistureConsumption: 0.09, moistureDecay: 0, condensationRate: 0
  });
  expect(next.waterVapor).toBeCloseTo(1, 12);
  expect(next.moisture).toBeCloseTo(0.79, 12);
});

it("蒸散は日照に追従し、夜は真昼の 10% で、適湿以上では吸水量が頭打ちになる", () => {
  const config = { ...isolated, moistureDecay: 0,
    vegetationMoistureConsumption: DEFAULT_RULE_CONFIG.vegetationMoistureConsumption };
  const vapor = (moisture: number, sunlight: number) =>
    step({ vegetation: 1, moisture, sunlight }, config).waterVapor;
  const noon = vapor(0.45, 1);
  expect(noon).toBeCloseTo(0.12, 12);
  expect(vapor(0.45, 0)).toBeCloseTo(noon * 0.1, 12);
  expect(vapor(0.45, 0.5)).toBeCloseTo(noon * 0.55, 12);
  expect(vapor(0.225, 1)).toBeCloseTo(noon / 2, 12);
  expect(vapor(0, 1)).toBe(0);
  expect(vapor(1, 1)).toBeCloseTo(noon, 12);
});

it("湿った空気で凝結し、乾いた空気で雲が再蒸発する", () => {
  const humid = step({ waterVapor: 1 });
  expect(humid.cloudCover).toBeGreaterThan(0);
  expect(humid.waterVapor + humid.cloudCover + humid.moisture).toBeCloseTo(1, 12);
  const dry = step({ cloudCover: 0.02 });
  expect(dry.waterVapor).toBeGreaterThan(0);
  expect(dry.waterVapor + dry.cloudCover).toBeCloseTo(0.02, 12);
});

it("降雨は雲から陸へ移り、土壌が飽和したら余剰分を地表に残す", () => {
  const rain = step({ waterVapor: 1, cloudCover: 1 });
  expect(rain.moisture).toBeGreaterThan(0);
  expect(rain.rainfall).toBeCloseTo(rain.moisture, 12);
  expect(rain.cloudCover + rain.moisture).toBeCloseTo(1, 12);
  const full = step({ waterVapor: 1, cloudCover: 1, moisture: 1 });
  expect(full.rainfall).toBe(rain.rainfall);
  expect(full.cloudCover + full.rainfall).toBeCloseTo(1, 12);
  expect(full.waterVolume / full.area).toBeCloseTo(0.01 * (1 + full.rainfall), 12);
  const later = stepSimulation([full], { ...isolated, rainRate: 0 })[0];
  expect(later.waterVolume).toBe(full.waterVolume);
  expect(full.moisture).toBe(1);
});

it("飽和した上流に降った雨は同じステップで下流の土壌へ入る", () => {
  const cells = createGoldbergMesh(2).cells.slice(0, 2).map((cell, id) => ({
    ...cell, neighbors: [1 - id], neighborCount: 1, elevation: id === 0 ? 0.6 : 0.4,
    waterVolume: id === 0 ? cell.area * 0.01 : 0, waterVapor: 1, cloudCover: id === 0 ? 1 : 0
  }));
  const [up, down] = stepSimulation(cells, { ...isolated, condensationRate: 0 });
  expect(up.surfaceOutflow?.targetId).toBe(down.id);
  expect(up.surfaceOutflow?.volume).toBeCloseTo(down.waterVolume, 14);
  expect(down.surfaceOutflow).toBeNull();
  expect(cells[0].surfaceOutflow).toBeNull();
  expect(randomizeCellState([up])[0].surfaceOutflow).toBeNull();
  const rainVolume = up.rainfall * up.area * 0.01;
  expect(down.rainfall).toBe(0);
  expect(down.waterVolume).toBeCloseTo(rainVolume / 2, 14);
  expect(down.moisture).toBeGreaterThan(0);
  expect(up.waterVolume - cells[0].waterVolume).toBeCloseTo(rainVolume / 2, 14);
});

it("地表流のないステップでは前回の流出記録を消す", () => {
  const dry = step({ surfaceOutflow: { targetId: 1, volume: 0.001 } });
  expect(dry.surfaceOutflow).toBeNull();
});

it("風・蒸発・蒸散・降雨・地表流を含めて全球の総水量を保存する", () => {
  const mesh = createGoldbergMesh(10);
  const clock = new SimulationClock();
  let cells: Cell[] = randomizeCellState(mesh.cells).map(c => ({
    ...c, waterVapor: (c.id % 11) / 10
  }));
  const total = () => cells.reduce((s, c) => s + c.waterVolume + c.area * 0.01 * (c.waterVapor + c.cloudCover), 0);
  const initial = total();
  for (let i = 0; i < 360; i++) {
    clock.step();
    cells = stepSimulation(cells, DEFAULT_RULE_CONFIG, {
      faces: mesh.geometry.faces, rotationAngle: clock.stepRotationAngle
    });
    expect(cells.every(c => c.waterVolume >= 0 && c.waterVapor === c.nextWaterVapor &&
      [c.waterVapor, c.moisture, c.cloudCover].every(v => v >= 0 && v <= 1))).toBe(true);
  }
  expect(total()).toBeCloseTo(initial, 10);
});

it("水蒸気は雲と同じ風で東へ移り、未飽和なら凝結しない", () => {
  const { cells, geometry } = createGoldbergMesh(10);
  const source = geometry.faces.find(face => face.normal[2] > 0.999)!;
  for (const c of cells) {
    c.waterVapor = c.id === source.cellId ? 0.5 : 0;
    c.cloudCover = 0;
  }
  const next = stepSimulation(cells, { ...DEFAULT_RULE_CONFIG, vegetationMoistureConsumption: 0, moistureDecay: 0 });
  expect(next.every(c => c.cloudCover === 0)).toBe(true);
  expect(next[source.cellId].waterVapor).toBeLessThan(0.5);
  expect(next.some(c => c.waterVapor > 0 && geometry.faces[c.id].normal[0] > 0)).toBe(true);
  expect(next.reduce((s, c) => s + c.area * c.waterVapor, 0)).toBeCloseTo(cells[source.cellId].area * 0.5, 12);
});

it.each([false, true])("乾いた大気で湖の広さに応じて風下に雨が届く（隣接セルを含む: %s）", wide => {
  const { cells, geometry } = createGoldbergMesh(10);
  const center = geometry.faces.find(face => face.normal[2] > 0.999)!.cellId;
  const lake = new Set([center, ...(wide ? cells[center].neighbors : [])]);
  let planet: Cell[] = cells.map(c => ({
    ...c, terrainKind: lake.has(c.id) ? "water" : "land",
    elevation: lake.has(c.id) ? 0.2 : 0.5, waterVolume: lake.has(c.id) ? c.area * 0.11 : 0,
    vegetation: 0, moisture: Number(lake.has(c.id)), waterVapor: 0, cloudCover: 0
  }));
  // 土壌水分の拡散を止め、陸への経路を降雨に限定する。
  for (let i = 0; i < 80; i++) {
    planet = stepSimulation(planet, { ...isolated, windSpeed: DEFAULT_RULE_CONFIG.windSpeed });
  }
  expect(planet[center].moisture).toBe(1);
  expect(planet.some(c => c.cloudCover > 0)).toBe(wide);
  expect(planet.some(c =>
    c.terrainKind === "land" && geometry.faces[c.id].normal[0] > 0 && c.moisture > 0
  )).toBe(wide);
});

it.each(["land", "water"] as const)("%s は同じ水分でも日照が強いほど蒸発する", terrainKind => {
  const vapor = (sunlight: number) => step({ terrainKind, sunlight, moisture: 1 }).waterVapor;
  expect(vapor(0)).toBeGreaterThan(0);
  expect(vapor(0.5)).toBeGreaterThan(vapor(0));
  expect(vapor(1)).toBeGreaterThan(vapor(0.5));
});

it("同じ水蒸気量でも高地では凝結して雨になり、水面では湖の深さに依存しない", () => {
  const air = { waterVapor: 0.76 };
  const coast = step({ ...air, elevation: 0.3 });
  const peak = step({ ...air, elevation: 1 });
  expect(coast.cloudCover).toBe(0);
  expect(peak.cloudCover).toBeGreaterThan(0);
  expect(peak.moisture).toBeGreaterThan(0);
  expect(peak.waterVapor + peak.cloudCover + peak.moisture).toBeCloseTo(0.76, 12);
  const lake = (elevation: number) => step({ terrainKind: "water", elevation, moisture: 1, waterVapor: 0.9 });
  expect(lake(0.05).cloudCover).toBeCloseTo(lake(0.29).cloudCover, 12);
});

it("降雨量は水場でも記録し、雨がやんだステップでゼロに戻す", () => {
  const lake = step({ terrainKind: "water", moisture: 1, waterVapor: 1, cloudCover: 1 });
  expect(lake.rainfall).toBeGreaterThan(0);
  expect(lake.moisture).toBe(1);
  expect(step({ rainfall: lake.rainfall }).rainfall).toBe(0);
});
