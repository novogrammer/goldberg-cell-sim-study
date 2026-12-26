import { createGoldbergMesh, randomizeCellState, SEA_LEVEL } from "../src/sim/goldberg";
import { stepSimulation } from "../src/sim/simulation";
import { SimulationClock, STEPS_PER_ROTATION } from "../src/sim/simulationClock";
import type { Cell } from "../src/types";

const rotation = STEPS_PER_ROTATION;
const windowSteps = 10 * rotation;

class Stability {
  private targets: number[];
  private previous: number[];
  private flow: number[];
  private runs: number[];
  private chainRuns: number[];
  private durations: number[] = [];
  private active = 0;
  private continued = 0;
  private switched = 0;
  private weakened = 0;
  private stopped = 0;
  private largeChanges = 0;
  private chainSteps = 0;
  private longestChainRun = 0;
  private visibleChainSteps = 0;

  constructor(size: number, private mode: "all" | "downhill" | "reference", private threshold: number) {
    this.targets = Array(size).fill(-1);
    this.previous = Array(size).fill(-1);
    this.flow = Array(size).fill(0);
    this.runs = Array(size).fill(0);
    this.chainRuns = Array(size).fill(0);
  }

  observe(cells: Cell[]) {
    for (const { id, surfaceOutflow: out, area, elevation } of cells) {
      const included = out && out.volume > this.threshold * area &&
        (this.mode === "all" || elevation > cells[out.targetId].elevation) &&
        (this.mode !== "reference" || elevation >= SEA_LEVEL);
      const next = included ? out.targetId : -1;
      this.targets[id] = next;
      const prev = this.previous[id];
      if (prev >= 0) {
        if (next === prev) {
          this.continued++;
          const ratio = out!.volume / this.flow[id];
          if (ratio >= 2 || ratio <= 0.5) this.largeChanges++;
        } else {
          this.durations.push(this.runs[id]);
          this.runs[id] = 0;
          if (!out) this.stopped++;
          else if (out.targetId === prev) this.weakened++;
          else this.switched++;
        }
      }
      if (included) {
        this.active++;
        this.runs[id]++;
        this.flow[id] = out.volume;
      }
    }

    let hasChain = false;
    let visible = false;
    for (const { id } of cells) {
      const b = this.targets[id];
      const c = b >= 0 ? this.targets[b] : -1;
      const d = c >= 0 ? this.targets[c] : -1;
      if (d < 0) {
        this.chainRuns[id] = 0;
        continue;
      }
      hasChain = true;
      const same = this.previous[id] === b && this.previous[b] === c && this.previous[c] === d;
      const run = same ? this.chainRuns[id] + 1 : 1;
      this.chainRuns[id] = run;
      this.longestChainRun = Math.max(this.longestChainRun, run);
      if (run >= 3) visible = true;
    }
    if (hasChain) this.chainSteps++;
    if (visible) this.visibleChainSteps++;
    [this.previous, this.targets] = [this.targets, this.previous];
  }

  report(seed: number) {
    const lengths = this.durations.concat(this.runs.filter(n => n > 0)).sort((a, b) => a - b);
    const long = lengths.reduce((s, n) => s + (n >= rotation ? n : 0), 0);
    // 同じ辺で3ステップ目から表示する場合、各区間の最初の2回が除かれる。
    const visible = lengths.filter(n => n >= 3);
    const visibleSteps = visible.reduce((s, n) => s + n - 2, 0);
    console.log([seed, this.mode, this.threshold, this.active, this.continued, this.switched,
      this.weakened, this.stopped, this.largeChanges, lengths[Math.floor(lengths.length / 2)],
      long, this.chainSteps, this.longestChainRun,
      lengths.length, visible.length, visibleSteps, this.visibleChainSteps].join(","));
  }
}

console.log("seed,mode,threshold,active,continued,switched,weakened,stopped,factor2,medianRun,activeInLongRuns,chainSteps,longestChainRun,runs,visibleRuns,visibleSteps,visibleChainSteps");
const mesh = createGoldbergMesh(10);
const { cells, geometry } = mesh;
for (const seed of [0.5, 1, 42, 123, 789]) {
  const clock = new SimulationClock();
  let state = randomizeCellState(mesh, seed);
  const samples = [
    new Stability(cells.length, "all", 0),
    new Stability(cells.length, "downhill", 1e-5),
    new Stability(cells.length, "reference", 1e-5),
    new Stability(cells.length, "reference", 1e-4)
  ];
  for (let t = 1; t <= 30 * rotation; t++) {
    clock.step();
    state = stepSimulation(state, undefined, { faces: geometry.faces, rotationAngle: clock.stepRotationAngle, orbitAngle: clock.stepOrbitAngle });
    if (t > 20 * rotation) for (const sample of samples) sample.observe(state);
  }
  for (const sample of samples) sample.report(seed);
}
