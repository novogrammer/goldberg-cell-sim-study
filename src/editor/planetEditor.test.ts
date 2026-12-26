import { describe, expect, it } from "vitest";

import { editElevation, toggleSelectedCell } from "./planetEditor";
import type { Cell } from "../types";

function createCell(overrides: Partial<Cell>): Cell {
  return {
    id: 0,
    neighbors: [],
    neighborCount: 0,
    isPentagon: false,
    elevation: 0.5,
    baseFertility: 0.5,
    fertility: 0.5,
    geology: 0.5,
    sunlight: 1,
    area: 1,
    windInflows: [],
    cloudCover: 0,
    nextCloudCover: 0,
    rainfall: 0,
    surfaceOutflow: null,
    waterVapor: 0,
    nextWaterVapor: 0,
    moisture: 0.5,
    waterVolume: 0.005,
    nextMoisture: 0.5,
    vegetation: 0.5,
    nextVegetation: 0.5,
    ...overrides
  };
}

describe("planetEditor", () => {
  it("標高を変更したセルを出入りする流れだけを消す", () => {
    const cells = [2, 0, 3, null].map((targetId, id) => createCell({
      id, surfaceOutflow: targetId === null ? null : { targetId, volume: 0.001 }
    }));
    const next = editElevation(cells, [0], "lower");
    expect(next[0].surfaceOutflow).toBeNull();
    expect(next[1].surfaceOutflow).toBeNull();
    expect(next[2]).toBe(cells[2]);
    expect(cells[1].surfaceOutflow?.targetId).toBe(0);
  });

  it("標高が海面をまたいでも水量・植生・栄養・大気を変更しない", () => {
    const cell = createCell({
      elevation: 0.32, fertility: 0.25, baseFertility: 0.3, cloudCover: 0.7, waterVapor: 0.8
    });
    const lowered = editElevation([cell], [0], "lower");
    expect(lowered[0]).toEqual({ ...cell, elevation: 0.27 });
    expect(editElevation(lowered, [0], "raise")[0]).toEqual(cell);
  });

  it("水底を隆起させても地表水を取り除かない", () => {
    const lake = createCell({
      elevation: 0.25, waterVolume: 0.06, moisture: 1, nextMoisture: 1
    });
    const raised = editElevation([lake], [0], "raise");
    expect(raised[0]).toEqual({ ...lake, elevation: 0.3 });
    expect(lake.elevation).toBe(0.25);
  });

  it.each([
    ["raise", 0.98, 1],
    ["lower", 0.02, 0]
  ] as const)("%s は限界で止まり、変化がなければ流出記録を保つ", (brush, elevation, limit) => {
    const next = editElevation([createCell({ elevation })], [0], brush);
    expect(next[0].elevation).toBe(limit);
    next[0].surfaceOutflow = { targetId: 1, volume: 0.001 };
    expect(editElevation(next, [0], brush)).toBe(next);
  });

  it("同じセルを選ぶと選択解除する", () => {
    expect(toggleSelectedCell(3, 3)).toBeNull();
    expect(toggleSelectedCell(3, 4)).toBe(4);
  });
});
