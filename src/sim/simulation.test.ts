import { describe, expect, it } from "vitest";

import {
  getAdjacentWaterInfluence,
  getNeighborMoistureAverage,
  getNeighborVegetationInfluence,
  stepSimulation,
  updateVegetation,
  updateFertility,
  DEFAULT_RULE_CONFIG
} from "./simulation";
import { initialWaterVolume } from "./goldberg";
import type { Cell } from "../types";

function createCell(
  id: number,
  neighbors: number[],
  vegetation: number,
  isPentagon = false,
  terrainKind: "water" | "land" = "land",
  fertility = 0.5,
  geology = 0.5,
  moisture = terrainKind === "water" ? 1 : 0.25
): Cell {
  const elevation = terrainKind === "water" ? 0.2 : 0.5;
  return {
    id,
    neighbors,
    neighborCount: neighbors.length,
    isPentagon,
    terrainKind,
    elevation,
    waterVolume: initialWaterVolume(1, elevation, moisture),
    baseFertility: fertility,
    fertility,
    geology,
    sunlight: 1,
    area: 1,
    windInflows: [],
    cloudCover: 0,
    nextCloudCover: 0,
    rainfall: 0,
    waterVapor: 0,
    nextWaterVapor: 0,
    moisture,
    nextMoisture: moisture,
    vegetation,
    nextVegetation: vegetation
  };
}

describe("simulation", () => {
  it("局所近傍から隣接 water の影響を計算する", () => {
    const cells = [
      createCell(0, [1, 2, 3, 4, 5], 0.3, true),
      createCell(1, [0], 0, false, "water"),
      createCell(2, [0], 0.8),
      createCell(3, [0], 0.4),
      createCell(4, [0], 0, false, "water"),
      createCell(5, [0], 0.2)
    ];

    expect(getAdjacentWaterInfluence(cells[0], cells)).toBeCloseTo(2 / 5);
  });

  it("乾燥セルより water 近傍の方が vegetation が速く成長する", () => {
    const cells = [
      createCell(0, [1, 2], 0.12, false, "land", 0.55, 0.55, 0.4),
      createCell(1, [0], 0, false, "water"),
      createCell(2, [0], 0.35, false, "land", 0.55, 0.55, 0.4),
      createCell(3, [4, 5], 0.12, false, "land", 0.55, 0.55, 0.08),
      createCell(4, [3], 0.1, false, "land", 0.55, 0.55, 0.08),
      createCell(5, [3], 0.08, false, "land", 0.55, 0.55, 0.08)
    ];

    const next = stepSimulation(cells);
    expect(next[0].vegetation).toBeGreaterThan(next[3].vegetation);
  });

  it("適湿の裸地は近傍からの種子供給でのみ植生が戻る", () => {
    const bare = createCell(0, [1], 0, false, "land", 0, 0, 0.45);
    const after = (neighbor: number) => updateVegetation(
      bare, [bare, createCell(1, [0], neighbor)], { config: DEFAULT_RULE_CONFIG }
    );
    expect(after(0)).toBe(0);
    expect(after(0.8)).toBeCloseTo(0.6 * 0.05 * 0.8 / 360, 12);
  });

  it("適湿で土壌補助と種子供給がない場合は植生量 0.9 で成長と枯死が釣り合う", () => {
    const after = (vegetation: number) => {
      const cell = createCell(0, [], vegetation, false, "land", 0, 0, 0.45);
      return updateVegetation(cell, [cell], { config: DEFAULT_RULE_CONFIG });
    };
    expect(after(0.5)).toBeCloseTo(0.5 + (0.6 * 0.5 * 0.5 - 0.06 * 0.5) / 360, 12);
    expect(after(0.9)).toBeCloseTo(0.9, 12);
    expect(after(1)).toBeCloseTo(1 - 0.06 / 360, 12);
  });

  it("水没中は近傍に植生があっても新たに成長しない", () => {
    const next = updateVegetation(
      createCell(0, [1, 2, 3, 4, 5], 0, true, "water"),
      [
        createCell(0, [1, 2, 3, 4, 5], 0, true, "water"),
        createCell(1, [0], 1),
        createCell(2, [0], 0.8),
        createCell(3, [0], 0.4),
        createCell(4, [0], 0.2),
        createCell(5, [0], 0.3)
      ],
      { config: DEFAULT_RULE_CONFIG }
    );

    expect(next).toBe(0);
  });

  it("移流・相変化・降雨を止めると陸と水場の雲量を維持する", () => {
    const cells = [
      { ...createCell(0, [1], 0.2), cloudCover: 0.35 },
      { ...createCell(1, [0], 0, false, "water"), cloudCover: 1 }
    ];
    const next = stepSimulation(cells, { ...DEFAULT_RULE_CONFIG, windSpeed: 0, condensationRate: 0, cloudEvaporationRate: 0, rainRate: 0 });
    expect(next.map(cell => cell.cloudCover)).toEqual([0.35, 1]);
  });

  it("各ステップで nextVegetation を vegetation に反映する", () => {
    const cells = [
      createCell(0, [1], 0.2, false, "land", 0.6, 0.6),
      createCell(1, [0], 0, false, "water")
    ];

    const next = stepSimulation(cells, DEFAULT_RULE_CONFIG);

    const withoutDiffusion = stepSimulation(cells, { ...DEFAULT_RULE_CONFIG, moistureSpread: 0 });
    expect(next[0].moisture).toBeGreaterThan(withoutDiffusion[0].moisture);
    expect(next[0].moisture).toBe(next[0].nextMoisture);
    expect(next[1].vegetation).toBe(0);
    expect(next[0].nextVegetation).toBeCloseTo(next[0].vegetation);
  });

  it("近傍 vegetation を局所影響シグナルとして使う", () => {
    const cells = [
      createCell(0, [1, 2, 3], 0.1),
      createCell(1, [0], 0.9),
      createCell(2, [0], 0.6),
      createCell(3, [0], 0)
    ];

    expect(getNeighborVegetationInfluence(cells[0], cells)).toBeCloseTo((0.9 + 0.6 + 0) / 3);
  });

  it("近傍 moisture を局所影響シグナルとして使う", () => {
    const cells = [
      createCell(0, [1, 2, 3], 0.1, false, "land", 0.4, 0.5, 0.2),
      createCell(1, [0], 0.3, false, "land", 0.4, 0.5, 0.9),
      createCell(2, [0], 0.2, false, "land", 0.4, 0.5, 0.6),
      createCell(3, [0], 0.05, false, "land", 0.4, 0.5, 0.1)
    ];

    expect(getNeighborMoistureAverage(cells[0], cells)).toBeCloseTo((0.9 + 0.6 + 0.1) / 3);
  });

  it("water から 1 リング先にも moisture を伝播させる", () => {
    const cells = [
      createCell(0, [1], 0, false, "water"),
      createCell(1, [0, 2], 0.15, false, "land", 0.5, 0.6, 0.25),
      createCell(2, [1, 3], 0.15, false, "land", 0.5, 0.6, 0.1),
      createCell(3, [2], 0.15, false, "land", 0.5, 0.6, 0.05)
    ];

    const next = stepSimulation(cells, { ...DEFAULT_RULE_CONFIG, moistureDecay: 0, vegetationMoistureConsumption: 0 });

    expect(next[1].moisture).toBeGreaterThan(next[2].moisture);
    expect(next[2].moisture).toBeGreaterThan(next[3].moisture);
    expect(next[2].moisture).toBeGreaterThan(cells[2].moisture);
  });

  it("vegetation が多いセルほど moisture を少し消費する", () => {
    const sparse = createCell(0, [1], 0.05, false, "land", 0.5, 0.5, 0.42);
    const lush = createCell(0, [1], 0.85, false, "land", 0.5, 0.5, 0.42);
    const sparseCells = [
      sparse,
      createCell(1, [0], 0.1, false, "land", 0.5, 0.5, 0.42)
    ];
    const lushCells = [
      lush,
      createCell(1, [0], 0.1, false, "land", 0.5, 0.5, 0.42)
    ];

    const sparseNext = stepSimulation(sparseCells)[0].moisture;
    const lushNext = stepSimulation(lushCells)[0].moisture;

    expect(lushNext).toBeLessThan(sparseNext);
  });

  it("moisture が不足すると vegetation を 0 方向へ乾燥させる", () => {
    const cells = [
      createCell(0, [1, 2], 0.75, false, "land", 0.2, 0.2, 0.02),
      createCell(1, [0], 0.05, false, "land", 0.2, 0.2, 0.01),
      createCell(2, [0], 0.03, false, "land", 0.2, 0.2, 0.01)
    ];

    const next = stepSimulation(cells, DEFAULT_RULE_CONFIG);

    expect(next[0].vegetation).toBeLessThan(cells[0].vegetation);
  });

  it("乾燥が続くと植生は一日では消えず、十日かけて衰退する", () => {
    let cells = [
      createCell(0, [1, 2], 0.28, false, "land", 0.15, 0.15, 0.01),
      createCell(1, [0], 0.01, false, "land", 0.15, 0.15, 0.01),
      createCell(2, [0], 0.01, false, "land", 0.15, 0.15, 0.01)
    ];

    for (let index = 0; index < 10 * 360; index += 1) {
      cells = stepSimulation(cells, DEFAULT_RULE_CONFIG);
      if (index === 359) {
        expect(cells[0].vegetation).toBeGreaterThan(0.2);
        expect(cells[0].vegetation).toBeLessThan(0.28);
      }
    }

    expect(cells[0].vegetation).toBeLessThan(0.05);
  });

  it("最適 moisture 帯域から外れると moisture 起因の growth を抑える", () => {
    const cell = createCell(0, [1, 2], 0.25, false, "land", 0.4, 0.4, 0.1);
    const cells = [
      cell,
      createCell(1, [0], 0.02, false, "land", 0.4, 0.4, 0.1),
      createCell(2, [0], 0.01, false, "land", 0.4, 0.4, 0.1)
    ];
    const belowThreshold = cells.map((entry) => ({
      ...entry,
      nextMoisture: 0.12
    }));
    const aboveThreshold = cells.map((entry) => ({
      ...entry,
      nextMoisture: 0.28
    }));

    const dryNext = updateVegetation(belowThreshold[0], belowThreshold, { config: DEFAULT_RULE_CONFIG });
    const wetNext = updateVegetation(aboveThreshold[0], aboveThreshold, { config: DEFAULT_RULE_CONFIG });

    expect(dryNext).toBeLessThan(cell.vegetation);
    expect(wetNext).toBeGreaterThan(dryNext);
  });

  it("同じ moisture でも fertility が高いセルの方が先に vegetation を伸ばしやすい", () => {
    const lowFertility = createCell(0, [1], 0.18, false, "land", 0.1, 0.4, 0.03);
    const highFertility = createCell(0, [1], 0.18, false, "land", 0.9, 0.4, 0.03);
    const lowFertilityCells = [
      lowFertility,
      createCell(1, [0], 0.02, false, "land", 0.1, 0.4, 0.03)
    ].map((cell) => ({
      ...cell,
      nextMoisture: 0.03
    }));
    const highFertilityCells = [
      highFertility,
      createCell(1, [0], 0.02, false, "land", 0.9, 0.4, 0.03)
    ].map((cell) => ({
      ...cell,
      nextMoisture: 0.03
    }));

    const sparseNext = updateVegetation(lowFertilityCells[0], lowFertilityCells, { config: DEFAULT_RULE_CONFIG });
    const fertileNext = updateVegetation(highFertilityCells[0], highFertilityCells, { config: DEFAULT_RULE_CONFIG });

    expect(fertileNext).toBeGreaterThan(sparseNext);
  });

  it("最適帯域より乾いていても fertility と geology が高い方が伸びやすい", () => {
    const sparse = createCell(0, [1], 0.12, false, "land", 0.1, 0.1, 0.05);
    const rich = createCell(0, [1], 0.12, false, "land", 0.9, 0.9, 0.05);
    const sparseCells = [
      sparse,
      createCell(1, [0], 0.02, false, "land", 0.1, 0.1, 0.05)
    ].map((cell) => ({
      ...cell,
      nextMoisture: 0.05
    }));
    const richCells = [
      rich,
      createCell(1, [0], 0.02, false, "land", 0.9, 0.9, 0.05)
    ].map((cell) => ({
      ...cell,
      nextMoisture: 0.05
    }));

    const sparseNext = updateVegetation(sparseCells[0], sparseCells, { config: DEFAULT_RULE_CONFIG });
    const richNext = updateVegetation(richCells[0], richCells, { config: DEFAULT_RULE_CONFIG });

    expect(richNext).toBeGreaterThan(sparseNext);
  });

  it("vegetation があるセルは fertility を少し回復する", () => {
    const cell = createCell(0, [1], 0.8, false, "land", 0.3, 0.5, 0.55);
    const staged = [
      { ...cell, nextMoisture: 0.55, nextVegetation: 0.82 },
      { ...createCell(1, [0], 0.1, false, "land", 0.3, 0.5, 0.55), nextMoisture: 0.55, nextVegetation: 0.1 }
    ];

    const next = updateFertility(staged[0], staged, { config: DEFAULT_RULE_CONFIG });

    expect(next).toBeGreaterThan(cell.fertility);
  });

  it("乾燥した裸地は fertility を少し失う", () => {
    const cell = createCell(0, [1], 0.02, false, "land", 0.6, 0.5, 0.04);
    const staged = [
      { ...cell, nextMoisture: 0.04, nextVegetation: 0.01 },
      { ...createCell(1, [0], 0.01, false, "land", 0.6, 0.5, 0.04), nextMoisture: 0.04, nextVegetation: 0.01 }
    ];

    const next = updateFertility(staged[0], staged, { config: DEFAULT_RULE_CONFIG });

    expect(next).toBeLessThan(cell.fertility);
  });

  it("過湿なセルは fertility をより強く失う", () => {
    const cell = createCell(0, [1], 0.2, false, "land", 0.6, 0.5, 0.96);
    const staged = [
      { ...cell, nextMoisture: 0.96, nextVegetation: 0.18 },
      { ...createCell(1, [0], 0.15, false, "land", 0.6, 0.5, 0.96), nextMoisture: 0.96, nextVegetation: 0.15 }
    ];

    const next = updateFertility(staged[0], staged, { config: DEFAULT_RULE_CONFIG });

    expect(next).toBeLessThan(cell.fertility);
  });

  it("地形区分を反転しても植生・肥沃度・水収支は変わらない", () => {
    const cells = [
      createCell(0, [1], 0.4, false, "land", 0.5, 0.5, 0.38),
      createCell(1, [0], 0.6, false, "water")
    ];
    const flipped: Cell[] = cells.map(cell => ({
      ...cell, terrainKind: cell.terrainKind === "land" ? "water" : "land"
    }));
    const next = stepSimulation(cells);
    const other = stepSimulation(flipped);
    for (const cell of next) {
      expect(other[cell.id]).toEqual({ ...cell, terrainKind: flipped[cell.id].terrainKind });
    }
    expect(other[0].vegetation).toBeGreaterThan(cells[0].vegetation);
    expect(next[1].fertility).toBeLessThan(cells[1].fertility);
  });

  it("飽和した土壌では衰退し、水深が大きいほど速く減る", () => {
    const cell = createCell(0, [], 0.8, false, "land", 1, 1, 1);
    const after = (depth: number) => {
      const flooded = { ...cell, waterVolume: cell.waterVolume + depth * cell.area };
      return updateVegetation(flooded, [flooded], { config: DEFAULT_RULE_CONFIG });
    };
    expect(after(0)).toBeLessThan(cell.vegetation);
    expect(after(0.001)).toBeLessThan(after(0));
    expect(after(0.1)).toBeLessThan(after(0.001));
    expect(after(0.1)).toBeGreaterThan(0);
  });
});
