import { createGoldbergMesh } from "./goldberg";
import { soilFertility } from "./nutrients";
import { STEPS_PER_ROTATION } from "./simulationClock";
import { soilMoisture } from "./surfaceWater";
import type { Cell } from "../types";

interface InitialState {
  frequency: number;
  seed: number;
  steps: number;
  windAngle: number;
  cells: number[][];
}

// セル ID 順に並べ、地表流があるセルだけ末尾に流出先と体積を付ける。
export function encodeInitialCell(cell: Cell) {
  const row = [cell.baseFertility, cell.vegetation, cell.waterVolume, cell.waterVapor, cell.cloudCover, cell.rainfall];
  if (cell.surfaceOutflow) row.push(cell.surfaceOutflow.targetId, cell.surfaceOutflow.volume);
  return row;
}

export function createInitialState(snapshot: InitialState) {
  const mesh = createGoldbergMesh(snapshot.frequency);
  // 整数周で保存するため、時計とメッシュ生成時の日照は角度 0 のまま使える。
  if (snapshot.steps % STEPS_PER_ROTATION !== 0 || snapshot.cells.length !== mesh.cells.length) {
    throw new Error("初期状態が現在の自転周期またはメッシュと一致しません。npm run generate:initial-state で再生成してください。");
  }

  // Randomize が使う生成直後のメッシュには書き込まない。
  const cells: Cell[] = mesh.cells.map(cell => {
    const row = snapshot.cells[cell.id];
    if (row.length !== 6 && row.length !== 8) throw new Error(`初期状態のセル ${cell.id} の列数が不正です。`);
    const [baseFertility, vegetation, waterVolume, waterVapor, cloudCover, rainfall, targetId, volume] = row;
    const moisture = soilMoisture(waterVolume, cell.area);
    return {
      ...cell,
      baseFertility,
      fertility: soilFertility(cell.geology, vegetation),
      waterVolume,
      surfaceOutflow: row.length === 8 ? { targetId, volume } : null,
      rainfall,
      vegetation, nextVegetation: vegetation,
      moisture, nextMoisture: moisture,
      waterVapor, nextWaterVapor: waterVapor,
      cloudCover, nextCloudCover: cloudCover
    };
  });
  return { mesh, cells, windAngle: snapshot.windAngle };
}
