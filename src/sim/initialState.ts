import { createGoldbergMesh } from "./goldberg";
import snapshot from "./initial-state.json";
import { STEPS_PER_ROTATION } from "./simulationClock";
import type { Cell } from "../types";

export function createInitialState() {
  const mesh = createGoldbergMesh(snapshot.frequency);
  // 整数周で保存するため、時計とメッシュ生成時の日照は角度 0 のまま使える。
  if (snapshot.steps % STEPS_PER_ROTATION !== 0 || snapshot.cells.length !== mesh.cells.length) {
    throw new Error("初期状態が現在の自転周期またはメッシュと一致しません。npm run generate:initial-state で再生成してください。");
  }

  // Randomize が使う生成直後のメッシュには書き込まない。
  const cells: Cell[] = mesh.cells.map(cell => {
    const saved = snapshot.cells[cell.id];
    return {
      ...cell,
      ...saved,
      surfaceOutflow: saved.surfaceOutflow && { ...saved.surfaceOutflow },
      nextVegetation: saved.vegetation,
      nextMoisture: saved.moisture,
      nextWaterVapor: saved.waterVapor,
      nextCloudCover: saved.cloudCover
    };
  });
  return { mesh, cells, windAngle: snapshot.windAngle };
}
