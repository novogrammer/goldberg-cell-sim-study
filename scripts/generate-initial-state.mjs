import { writeFile } from "node:fs/promises";
import { runnerImport } from "vite";

const { createGoldbergMesh, randomizeCellState } = (await runnerImport("./src/sim/goldberg.ts")).module;
const { DEFAULT_RULE_CONFIG, stepSimulation } = (await runnerImport("./src/sim/simulation.ts")).module;
const { SimulationClock, STEPS_PER_ROTATION } = (await runnerImport("./src/sim/simulationClock.ts")).module;

const frequency = 10;
const seed = 0.5;
const steps = 10 * STEPS_PER_ROTATION;
const mesh = createGoldbergMesh(frequency);
const clock = new SimulationClock();
let cells = randomizeCellState(mesh.cells, seed);
let windAngle = 0;
for (let i = 0; i < steps; i++) {
  clock.step();
  windAngle = (windAngle + DEFAULT_RULE_CONFIG.windSpeed) % (2 * Math.PI);
  cells = stepSimulation(cells, DEFAULT_RULE_CONFIG, {
    faces: mesh.geometry.faces,
    rotationAngle: clock.stepRotationAngle
  });
}

// セル ID 順で保存。地形・近傍関係・風の経路は起動時にメッシュから復元する。
const state = cells.map(cell => ({
  baseFertility: cell.baseFertility,
  fertility: cell.fertility,
  vegetation: cell.vegetation,
  moisture: cell.moisture,
  waterVolume: cell.waterVolume,
  surfaceOutflow: cell.surfaceOutflow,
  waterVapor: cell.waterVapor,
  cloudCover: cell.cloudCover,
  rainfall: cell.rainfall
}));
const snapshot = { frequency, seed, steps, windAngle, cells: state };
await writeFile(new URL("../src/sim/initial-state.json", import.meta.url), JSON.stringify(snapshot) + "\n");
console.log(`Saved ${cells.length} cells after ${steps} steps.`);
