import { expect, it } from "vitest";
import type { Cell } from "../types";
import { createGoldbergMesh, randomizeCellState } from "./goldberg";
import { DEFAULT_RULE_CONFIG, stepSimulation } from "./simulation";

const isolated = {
  ...DEFAULT_RULE_CONFIG,
  windSpeed: 0,
  waterSourceStrength: 0,
  moistureSpread: 0,
  vegetationMoistureConsumption: 0
};

function step(values: Partial<Cell>) {
  const cell = createGoldbergMesh().cells[0];
  return stepSimulation([{ ...cell, id: 0, neighbors: [], neighborCount: 0, terrainKind: "land",
    cloudCover: 0, moisture: 0, waterVapor: 0, ...values }], isolated)[0];
}

it("蒸発は陸の水分から一度だけ差し引き、湖は固定水源として扱う", () => {
  const dry = step({ moisture: 0.2 });
  const wet = step({ moisture: 0.8 });
  expect(wet.waterVapor).toBeGreaterThan(dry.waterVapor);
  expect(wet.moisture + wet.waterVapor).toBeCloseTo(0.8, 12);
  const lake = step({ terrainKind: "water", moisture: 1 });
  expect(lake.waterVapor).toBeGreaterThan(0);
  expect(lake.moisture).toBe(1);
});

it("湿った空気で凝結し、乾いた空気で雲が再蒸発する", () => {
  const humid = step({ waterVapor: 1 });
  expect(humid.cloudCover).toBeGreaterThan(0);
  expect(humid.waterVapor + humid.cloudCover + humid.moisture).toBeCloseTo(1, 12);
  const dry = step({ cloudCover: 0.02 });
  expect(dry.waterVapor).toBeGreaterThan(0);
  expect(dry.waterVapor + dry.cloudCover).toBeCloseTo(0.02, 12);
});

it("降雨は雲から陸へ移り、地表が満水なら余剰分を空に残す", () => {
  const rain = step({ waterVapor: 1, cloudCover: 1 });
  expect(rain.moisture).toBeGreaterThan(0);
  expect(rain.rainfall).toBeCloseTo(rain.moisture, 12);
  expect(rain.cloudCover + rain.moisture).toBeCloseTo(1, 12);
  const full = step({ waterVapor: 1, cloudCover: 1, moisture: 1 });
  expect(full.rainfall).toBe(0);
  expect(full.cloudCover).toBe(1);
  expect(full.moisture).toBe(1);
});

it("外部水源と植生消費を除けば風と水循環で面積加重した総水量を保存する", () => {
  let cells: Cell[] = randomizeCellState(createGoldbergMesh(10).cells).map(c => ({
    ...c, terrainKind: "land", waterVapor: (c.id % 11) / 10
  }));
  const total = () => cells.reduce((s, c) => s + c.area * (c.moisture + c.waterVapor + c.cloudCover), 0);
  const initial = total();
  for (let i = 0; i < 100; i++) {
    cells = stepSimulation(cells, { ...DEFAULT_RULE_CONFIG, vegetationMoistureConsumption: 0 });
    expect(cells.every(c => c.waterVapor === c.nextWaterVapor &&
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
  const next = stepSimulation(cells, { ...DEFAULT_RULE_CONFIG, moistureDecay: 0 });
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
    vegetation: 0, moisture: Number(lake.has(c.id)), waterVapor: 0, cloudCover: 0
  }));
  // 湖からの直接給水と地表の拡散を止め、陸への経路を降雨に限定する。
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
