import { createGoldbergMesh, randomizeCellState, SEA_LEVEL } from "../src/sim/goldberg";
import { stepSimulation } from "../src/sim/simulation";
import { SimulationClock, STEPS_PER_ROTATION } from "../src/sim/simulationClock";
import { surfaceWaterDepth } from "../src/sim/surfaceWater";

// 単位は標高と同じ。0/0 は現行、上下限が同じ正値の行は単一しきい値の比較用。
const thresholds = [
  [0, 0], [1e-6, 0], [3e-6, 0], [5e-6, 0], [5e-6, 1e-6], [5e-6, 5e-6],
  [1e-5, 0], [1e-5, 1e-6], [2e-5, 0], [5e-5, 1e-5], [1e-4, 2e-5]
];
const bounds = [1e-6, 5e-6, 1e-5, 1e-4, 1e-3, 1e-2];
const mesh = createGoldbergMesh(10);
const rotation = STEPS_PER_ROTATION;
const start = 20 * rotation;

function measure(seed: number) {
  let cells = randomizeCellState(mesh, seed);
  const clock = new SimulationClock();
  const candidates = thresholds.map(([high, low]) => ({
    high, low, visible: new Uint8Array(cells.length), since: new Int32Array(cells.length),
    on: 0, off: 0, flash: 0, shortWet: 0, shortDry: 0, wet: 0, inland: 0, shallow: 0,
    depthBins: Array<number>(bounds.length + 1).fill(0),
    onsetBins: Array<number>(bounds.length + 1).fill(0)
  }));

  // 先に20周分の履歴を作る。観測窓に入った時点での表示を新規出現に数えない。
  for (let step = 0; step <= 30 * rotation; step++) {
    if (step > 0) {
      clock.step();
      cells = stepSimulation(cells, undefined, {
        faces: mesh.geometry.faces, rotationAngle: clock.stepRotationAngle, orbitAngle: clock.stepOrbitAngle
      });
    }
    for (const { id, waterVolume, area, elevation } of cells) {
      const depth = surfaceWaterDepth(waterVolume, area);
      const wet = elevation + depth > elevation;
      let bin = 0;
      while (bin < bounds.length && depth >= bounds[bin]) bin++;
      for (const m of candidates) {
        const was = m.visible[id] === 1;
        const show = wet && (was ? depth > m.low : depth >= m.high);
        if (show !== was) {
          const duration = step - m.since[id];
          if (step > start) {
            if (show) {
              m.on++;
              m.onsetBins[bin]++;
              if (duration <= 2) m.shortDry++;
            } else {
              m.off++;
              if (duration === 1) m.flash++;
              if (duration <= 2) m.shortWet++;
            }
          }
          m.since[id] = step;
          m.visible[id] = Number(show);
        }
        if (step > start && show) {
          m.wet++;
          if (elevation >= SEA_LEVEL) m.inland++;
          if (depth < 1e-3) m.shallow++;
          m.depthBins[bin]++;
        }
      }
    }
  }

  for (const m of candidates) {
    console.log([seed, m.high, m.low, m.on, m.off, m.flash, m.shortWet, m.shortDry,
      m.wet, m.inland, m.shallow, ...m.depthBins, ...m.onsetBins].join(","));
  }
}

const bins = ["lt1e-6", "lt5e-6", "lt1e-5", "lt1e-4", "lt1e-3", "lt1e-2", "ge1e-2"];
console.log(["seed", "high", "low", "on", "off", "flash", "shortWet", "shortDry", "wet", "inland",
  "shallow", ...bins.map(b => "depth_" + b), ...bins.map(b => "onset_" + b)].join(","));
for (const seed of [0.5, 1, 42, 123, 789]) measure(seed);
