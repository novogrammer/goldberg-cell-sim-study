import { expect, it } from "vitest";
import { createGoldbergMesh, randomizeCellState, SEA_LEVEL } from "./goldberg";
import { SOIL_RETENTION, SurfaceWater } from "./surfaceWater";

function basin() {
  const cells = createGoldbergMesh(2).cells;
  const center = cells.find(c => c.isPentagon)!;
  for (const cell of cells) {
    cell.elevation = 0.9;
    cell.waterVolume = 0;
  }
  center.elevation = 0.4;
  const rim = center.neighbors.map(id => cells[id]);
  for (const cell of rim) cell.elevation = 0.5;
  return { cells, center, rim };
}

it("初期海面と土壌水分を体積に変換し、飽和を超えた分だけ水深にする", () => {
  const cells = randomizeCellState(createGoldbergMesh(2).cells);
  const water = new SurfaceWater(cells);
  for (const c of cells) {
    expect(water.moisture(c.id)).toBeCloseTo(c.moisture, 12);
    expect(water.waterDepth(c.id)).toBeCloseTo(Math.max(0, SEA_LEVEL - c.elevation), 12);
    expect(water.waterLevel(c.id)).toBeCloseTo(Math.max(SEA_LEVEL, c.elevation), 12);
  }
});

it("六角形から五角形へ移り、乾いた土壌が先に水を吸収する", () => {
  const { cells, center, rim } = basin();
  const source = rim[0];
  const water = new SurfaceWater(cells);
  const excess = center.area * water.retention;
  water.waterVolume[source.id] = source.area * water.retention + excess;
  water.routeSurfaceWater();
  expect(water.waterVolume[center.id]).toBeCloseTo(excess / 2, 14);
  expect(water.moisture(center.id)).toBeCloseTo(0.5, 12);
  expect(water.waterDepth(center.id)).toBe(0);
  expect(water.waterDepth(source.id)).toBeCloseTo(excess / 2 / source.area, 12);
});

it("水位が同じなら標高が異なっても流れず、窪地の水は留まる", () => {
  const { cells, center, rim } = basin();
  const water = new SurfaceWater(cells);
  for (const c of [center, ...rim]) {
    water.waterVolume[c.id] = c.area * (water.retention + 0.6 - c.elevation);
  }
  const before = water.waterVolume.slice();
  water.routeSurfaceWater();
  expect(water.waterVolume).toEqual(before);
});

it("水位で下流を選び、同じステップで流入分をさらに下流へ送らない", () => {
  const { cells, center, rim } = basin();
  const water = new SurfaceWater(cells);
  const source = rim[0];
  const middle = rim.find(c => source.neighbors.includes(c.id))!;
  const end = middle.neighbors.map(id => cells[id]).find(c => !source.neighbors.includes(c.id) && c.elevation === 0.9)!;
  end.elevation = 0.35;
  middle.elevation = 0.45;
  water.waterVolume[center.id] = center.area * (water.retention + 0.2);
  water.waterVolume[source.id] = source.area * (water.retention + 0.04);
  const first = water.routeSurfaceWater();
  expect(first[source.id]?.targetId).toBe(middle.id);
  expect(first[center.id]?.targetId).toBe(middle.id);
  expect(first[source.id]!.volume + first[center.id]!.volume).toBeCloseTo(water.waterVolume[middle.id], 14);
  expect(first[middle.id]).toBeNull();
  expect(water.waterDepth(middle.id)).toBeGreaterThan(0);
  expect(water.waterVolume[end.id]).toBe(0);
  const second = water.routeSurfaceWater();
  expect(second[middle.id]?.targetId).toBe(end.id);
  expect(second[middle.id]?.volume).toBeCloseTo(water.waterVolume[end.id], 14);
  expect(first[middle.id]).toBeNull();
  expect(water.waterVolume[end.id]).toBeGreaterThan(0);
});

it("五方向から同時に合流しても水位が逆転せず平衡に近づく", () => {
  const { cells, center, rim } = basin();
  const water = new SurfaceWater(cells);
  for (const c of [center, ...rim]) water.waterVolume[c.id] = c.area * (water.retention + 0.2);
  const initial = water.waterLevel(center.id);
  for (let i = 0; i < 60; i++) {
    water.routeSurfaceWater();
    for (const c of rim) expect(water.waterLevel(c.id)).toBeGreaterThanOrEqual(water.waterLevel(center.id) - 1e-12);
  }
  expect(water.waterLevel(center.id)).toBeGreaterThan(initial);
  expect(water.waterLevel(center.id)).toBeCloseTo(water.waterLevel(rim[0].id), 12);
});

it("土壌水分の拡散は隣接する五角形と六角形で同じ体積を受け渡す", () => {
  const { cells, center, rim } = basin();
  center.waterVolume = center.area * SOIL_RETENTION * 0.8;
  const water = new SurfaceWater(cells);
  const before = water.waterVolume[center.id];
  water.diffuse(0.028);
  const received = rim.reduce((sum, c) => sum + water.waterVolume[c.id], 0);
  expect(received).toBeGreaterThan(0);
  expect(before - water.waterVolume[center.id]).toBeCloseTo(received, 14);
  expect(water.waterVolume.every((_, i) => water.waterDepth(i) === 0)).toBe(true);
});

it("実メッシュで海からの無限供給がなく、長期にわたって非負かつ総量一定", () => {
  const cells = randomizeCellState(createGoldbergMesh(10).cells);
  const water = new SurfaceWater(cells);
  const total = () => water.waterVolume.reduce((sum, v) => sum + v, 0);
  const initial = total();
  for (let i = 0; i < 500; i++) {
    water.diffuse(0.028);
    water.routeSurfaceWater();
    expect(water.waterVolume.every(v => v >= 0 && Number.isFinite(v))).toBe(true);
  }
  expect(total()).toBeCloseTo(initial, 12);
  expect(cells.some(c => c.terrainKind === "water" && water.waterLevel(c.id) < SEA_LEVEL - 1e-6)).toBe(true);
});

it("五角形の水を全量拡散しても丸め誤差で負にならない", () => {
  const { cells, center } = basin();
  for (const c of cells) c.area = c.isPentagon ? 1 : 1.25;
  center.waterVolume = center.area * SOIL_RETENTION * 0.7;
  const water = new SurfaceWater(cells);
  const initial = water.waterVolume[center.id];
  water.diffuse(1);
  expect(water.waterVolume[center.id]).toBeGreaterThanOrEqual(0);
  expect(water.waterVolume.reduce((sum, v) => sum + v, 0)).toBeCloseTo(initial, 14);
});
