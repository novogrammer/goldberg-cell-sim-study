import { expect, it } from "vitest";
import { createInitialState } from "./initialState";
import { randomizeCellState, SEA_LEVEL } from "./goldberg";
import { soilFertility } from "./nutrients";
import { SOIL_RETENTION } from "./surfaceWater";

it("起動時に地表流を復元し、Randomize 用のメッシュは生成直後の状態に保つ", () => {
  const { mesh, cells } = createInitialState();
  expect(cells).toHaveLength(1002);
  expect(cells.filter(c => c.isPentagon)).toHaveLength(12);
  expect(cells.some(c => c.elevation >= SEA_LEVEL && c.surfaceOutflow !== null)).toBe(true);
  for (const c of cells) {
    if (c.surfaceOutflow) expect(c.neighbors).toContain(c.surfaceOutflow.targetId);
    expect(c.fertility).toBeCloseTo(soilFertility(c.geology, c.vegetation), 12);
    expect(c.moisture).toBeCloseTo(Math.min(1, c.waterVolume / (c.area * SOIL_RETENTION)), 12);
    expect([c.nextMoisture, c.nextVegetation, c.nextWaterVapor, c.nextCloudCover])
      .toEqual([c.moisture, c.vegetation, c.waterVapor, c.cloudCover]);
  }
  const reset = randomizeCellState(mesh.cells, 1);
  expect(reset.every(c => c.surfaceOutflow === null && c.rainfall === 0)).toBe(true);
  expect(reset.some(c => c.cloudCover !== cells[c.id].cloudCover)).toBe(true);
});
