import { describe, expect, it } from "vitest";

import { buildSelectedCellSummary } from "./buildSelectedCellSummary";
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

describe("buildSelectedCellSummary", () => {
  it("選択セルの表示用サマリーを整形する", () => {
    const cells = [
      createCell({
        id: 0,
        neighbors: [1],
        neighborCount: 1,
        baseFertility: 0.5,
        moisture: 0.345,
        vegetation: 0.678,
        fertility: 0.912,
        cloudCover: 0.786,
        waterVapor: 0.428,
        geology: 0.234
      }),
      createCell({
        id: 1,
        neighbors: [0],
        neighborCount: 1,
        waterVolume: 0.010015,
        moisture: 1,
        vegetation: 0
      })
    ];

    expect(buildSelectedCellSummary(cells, 0)).toEqual({
      cellId: 0,
      elevation: "0.500000",
      waterDepth: "0.000000",
      waterLevel: "0.500000",
      moisture: "0.34",
      vegetation: "0.68",
      waterAdjacency: "1.00",
      fertility: "0.50 +0.41",
      cloudCover: "0.79",
      waterVapor: "0.43",
      geology: "0.23"
    });
  });

  it("標高と水深が違っても水位が等しいセルを同じ値で表示する", () => {
    const cells = [
      createCell({ elevation: 0.1, waterVolume: 0.06, moisture: 1 }),
      createCell({ id: 1, elevation: 0, waterVolume: 0.16, moisture: 1 })
    ];
    expect(buildSelectedCellSummary(cells, 0)?.waterLevel).toBe("0.150000");
    expect(buildSelectedCellSummary(cells, 1)?.waterLevel).toBe("0.150000");
  });

  it("標高を変えずに地表水が現れ、水が引くと水深と隣接率を更新する", () => {
    const cells = [
      createCell({ elevation: 0.1, neighbors: [1], neighborCount: 1 }),
      createCell({ id: 1, elevation: 0.8, area: 2, waterVolume: 0.02003, moisture: 1 })
    ];
    expect(buildSelectedCellSummary(cells, 0)?.waterAdjacency).toBe("1.00");
    expect(buildSelectedCellSummary(cells, 1)?.waterDepth).toBe("0.000015");
    cells[1].waterVolume = 0.0200001;
    expect(buildSelectedCellSummary(cells, 1)?.waterDepth).toBe("<0.000001");
    cells[1].waterVolume = 0.02;
    expect(buildSelectedCellSummary(cells, 1)?.waterDepth).toBe("0.000000");
    expect(buildSelectedCellSummary(cells, 0)?.waterAdjacency).toBe("0.00");
  });

  it("fertility の差分がほぼないときは base 値だけを表示する", () => {
    const cells = [
      createCell({
        id: 0,
        neighbors: [1],
        neighborCount: 1,
        baseFertility: 0.5,
        fertility: 0.503
      }),
      createCell({
        id: 1,
        neighbors: [0],
        neighborCount: 1,
        waterVolume: 0.010015,
        moisture: 1,
        vegetation: 0
      })
    ];

    expect(buildSelectedCellSummary(cells, 0)?.fertility).toBe("0.50");
  });
});
