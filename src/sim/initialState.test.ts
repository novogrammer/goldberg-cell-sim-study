import { expect, it } from "vitest";
import snapshot from "./initial-state.json";
import { createInitialState, encodeInitialCell } from "./initialState";
import { randomizeCellState, SEA_LEVEL } from "./goldberg";
import { soilFertility } from "./nutrients";
import { SOIL_RETENTION } from "./surfaceWater";

it("保存した初期状態を復元して再保存すると地表流の有無も含めて一致する", () => {
  const { cells, windAngle } = createInitialState(snapshot);
  expect(windAngle).toBe(snapshot.windAngle);
  expect(cells.map(encodeInitialCell)).toEqual(snapshot.cells);
});

it("起動時に地表流を復元し、Randomize 用のメッシュは生成直後の状態に保つ", () => {
  const { mesh, cells } = createInitialState(snapshot);
  expect(cells).toHaveLength(1002);
  expect(cells.filter(c => c.isPentagon)).toHaveLength(12);
  expect(cells.some(c => c.elevation >= SEA_LEVEL && c.surfaceOutflow !== null)).toBe(true);
  for (const c of cells) {
    if (c.surfaceOutflow) expect(c.neighbors).toContain(c.surfaceOutflow.targetId);
    expect(c.fertility).toBe(soilFertility(c.geology, c.vegetation));
    expect(c.moisture).toBe(Math.min(1, c.waterVolume / (c.area * SOIL_RETENTION)));
    expect([c.nextMoisture, c.nextVegetation, c.nextWaterVapor, c.nextCloudCover])
      .toEqual([c.moisture, c.vegetation, c.waterVapor, c.cloudCover]);
  }
  const reset = randomizeCellState(mesh.cells, 1);
  expect(reset.every(c => c.surfaceOutflow === null && c.rainfall === 0)).toBe(true);
  expect(reset.some(c => c.cloudCover !== cells[c.id].cloudCover)).toBe(true);
});
