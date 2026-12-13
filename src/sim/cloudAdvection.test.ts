import { expect, it } from "vitest";
import type { Cell } from "../types";
import { createGoldbergMesh } from "./goldberg";
import { DEFAULT_RULE_CONFIG, stepSimulation } from "./simulation";

// 相変化と降雨を止めて移流単体の保存性を確認する。
const windOnly = {
  ...DEFAULT_RULE_CONFIG, condensationRate: 0, cloudEvaporationRate: 0, rainRate: 0
};

function total(cells: Cell[]) {
  return cells.reduce((sum, c) => sum + c.area * c.cloudCover, 0);
}

it("赤道の雲が +Z から +X 側の隣接セルへ移動する", () => {
  const { cells, geometry } = createGoldbergMesh(10);
  const source = geometry.faces.find(f => f.normal[2] > 0.999)!;
  for (const c of cells) c.cloudCover = Number(c.id === source.cellId);
  const next = stepSimulation(cells, windOnly);
  const recipients = next.filter(c => c.id !== source.cellId && c.cloudCover > 0);
  expect(recipients.length).toBeGreaterThan(0);
  for (const c of recipients) {
    expect(c.neighbors).toContain(source.cellId);
    expect(geometry.faces[c.id].normal[0]).toBeGreaterThan(0);
  }
  expect(total(next)).toBeCloseTo(total(cells), 12);
  expect(cells[source.cellId].cloudCover).toBe(1);
});

it.each([1, 3, 10])("frequency=%i で五角形を含む球面全体の雲量を保存する", frequency => {
  let { cells } = createGoldbergMesh(frequency);
  expect(cells.reduce((sum, c) => sum + c.area, 0)).toBeCloseTo(4 * Math.PI, 10);
  for (const c of cells) c.cloudCover = Number(c.isPentagon && c.id % 2 === 0);
  const initial = total(cells);
  for (let i = 0; i < 100; i++) {
    cells = stepSimulation(cells, windOnly);
    expect(cells.every(c => c.cloudCover >= 0 && c.cloudCover <= 1 && c.nextCloudCover === c.cloudCover)).toBe(true);
  }
  expect(cells.some(c => c.cloudCover > 0 && c.cloudCover < 1)).toBe(true);
  expect(total(cells)).toBeCloseTo(initial, 11);
});

it("無風なら初期分布を維持し、一様な雲は強風でも変わらない", () => {
  const { cells } = createGoldbergMesh(10);
  const still = stepSimulation(cells, { ...windOnly, windSpeed: 0 });
  expect(still.map(c => c.cloudCover)).toEqual(cells.map(c => c.cloudCover));
  for (const c of cells) c.cloudCover = 0.6;
  const next = stepSimulation(cells, { ...windOnly, windSpeed: 0.3 });
  expect(next.every(c => Math.abs(c.cloudCover - 0.6) < 1e-12)).toBe(true);
});

it("強風の分割更新でも総量を保存し、地表の計算には影響しない", () => {
  const { cells } = createGoldbergMesh(10);
  const next = stepSimulation(cells, { ...windOnly, windSpeed: 0.3 });
  expect(total(next)).toBeCloseTo(total(cells), 12);
  expect(next.every(c => c.cloudCover >= 0 && c.cloudCover <= 1)).toBe(true);
  const still = stepSimulation(cells, { ...windOnly, windSpeed: 0 });
  const ground = (c: Cell) => [c.moisture, c.vegetation, c.fertility];
  expect(next.map(ground)).toEqual(still.map(ground));
});
