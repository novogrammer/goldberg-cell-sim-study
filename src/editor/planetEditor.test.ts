import { describe, expect, it } from "vitest";

import { applyTerrainToCell, setCellTerrainKind, toggleSelectedCell } from "./planetEditor";
import type { Cell } from "../types";

function createCell(overrides: Partial<Cell>): Cell {
  return {
    id: 0,
    neighbors: [],
    neighborCount: 0,
    isPentagon: false,
    terrainKind: "land",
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
  it("塗り替えたセルを出入りする流れだけを消す", () => {
    const cells = [2, 0, 3, null].map((targetId, id) => createCell({
      id, surfaceOutflow: targetId === null ? null : { targetId, volume: 0.001 }
    }));
    const next = setCellTerrainKind(cells, 0, "water");
    expect(next[0].surfaceOutflow).toBeNull();
    expect(next[1].surfaceOutflow).toBeNull();
    expect(next[2]).toBe(cells[2]);
    expect(cells[1].surfaceOutflow?.targetId).toBe(0);
  });

  it.each(["land", "water"] as const)("同じ地形を含め %s に塗ると全栄養を土壌へ戻す", kind => {
    const cell = createCell({ fertility: 0.25, baseFertility: 0.3 });
    const painted = setCellTerrainKind([cell], 0, kind)[0];
    expect(painted.fertility).toBe(cell.geology);
    expect(painted.baseFertility).toBe(cell.baseFertility);
    expect(setCellTerrainKind([painted], 0, kind)[0].fertility).toBe(cell.geology);
  });

  it("地形を塗り替えても雲量を維持する", () => {
    const lake = setCellTerrainKind([createCell({ cloudCover: 0.7 })], 0, "water");
    expect(lake[0].cloudCover).toBe(0.7);
    expect(setCellTerrainKind(lake, 0, "land")[0].cloudCover).toBe(0.7);
  });

  it("同じ地形では標高を維持し、地形の変更時だけ水面をまたぐ", () => {
    const peak = [createCell({ elevation: 0.9 })];
    expect(setCellTerrainKind(peak, 0, "land")[0].elevation).toBe(0.9);
    const lake = setCellTerrainKind(peak, 0, "water");
    expect(lake[0].waterVolume).toBeCloseTo(0.11, 12);
    expect(lake[0].elevation).toBeLessThan(0.3);
    expect(setCellTerrainKind(lake, 0, "land")[0].elevation).toBeGreaterThan(0.3);
  });

  it("water に塗ると moisture を 1 にして vegetation を 0 にする", () => {
    const cells = [
      createCell({ id: 0, terrainKind: "land", moisture: 0.2, vegetation: 0.8 }),
      createCell({ id: 1, terrainKind: "land" })
    ];

    const nextCells = setCellTerrainKind(cells, 0, "water");
    expect(nextCells[0].terrainKind).toBe("water");
    expect(nextCells[0].moisture).toBe(1);
    expect(nextCells[0].vegetation).toBe(0);
  });

  it("land に塗ると moisture と vegetation を 0 にする", () => {
    const cells = [
      createCell({ id: 0, terrainKind: "water", moisture: 1, vegetation: 0.6 }),
      createCell({ id: 1, terrainKind: "land" })
    ];

    const nextCells = setCellTerrainKind(cells, 0, "land");
    expect(nextCells[0].terrainKind).toBe("land");
    expect(nextCells[0].waterVolume).toBe(0);
    expect(nextCells[0].moisture).toBe(0);
    expect(nextCells[0].vegetation).toBe(0);
  });

  it("同じセルを連続で塗ると vegetation を再計算しない", () => {
    const editorState = {
      cells: [createCell({ id: 0 })],
      selectedCellId: 0,
      lastPaintedCellId: 0
    };

    expect(applyTerrainToCell(editorState, 0, "water")).toBe(editorState);
  });

  it("同じセルを選ぶと選択解除する", () => {
    expect(toggleSelectedCell(3, 3)).toBeNull();
    expect(toggleSelectedCell(3, 4)).toBe(4);
  });
});
