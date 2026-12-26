import { Matrix4, Vector3 } from "three/webgpu";
import { expect, it } from "vitest";
import { createGoldbergMesh, setSunPosition, SUN_POSITION } from "./goldberg";
import { DEFAULT_RULE_CONFIG, stepSimulation } from "./simulation";
import { SimulationClock } from "./simulationClock";

it("自転後の全セルの日照がワールド座標の法線と太陽方向に一致する", () => {
  const { cells, geometry: { faces } } = createGoldbergMesh(3);
  const initial = cells.map(cell => cell.sunlight);
  const sun = new Vector3(...SUN_POSITION).normalize();
  for (const angle of [Math.PI / 2, Math.PI, 2 * Math.PI]) {
    const rotation = new Matrix4().makeRotationY(angle);
    const next = stepSimulation(cells, DEFAULT_RULE_CONFIG, { faces, rotationAngle: angle, orbitAngle: 0 });
    for (const cell of next) {
      const normal = new Vector3(...faces[cell.id].normal).applyMatrix4(rotation);
      expect(cell.sunlight).toBeCloseTo(Math.max(0, normal.dot(sun)), 12);
    }
  }
  expect(cells.map(cell => cell.sunlight)).toEqual(initial);
});

it("日没したステップから夜間の蒸発倍率を使う", () => {
  const { cells, geometry: { faces } } = createGoldbergMesh(2);
  const id = faces.find(face => face.normal[2] > 0.99)!.cellId;
  const cell = cells[id];
  expect(cell.sunlight).toBeGreaterThan(0);
  cell.waterVapor = 0;
  cell.cloudCover = 0;
  cell.waterVolume = cell.area * 0.1;
  const config = { ...DEFAULT_RULE_CONFIG, windSpeed: 0, vegetationMoistureConsumption: 0 };
  const next = stepSimulation(cells, config, { faces, rotationAngle: Math.PI / 2, orbitAngle: 0 });
  expect(next[id].sunlight).toBe(0);
  expect(next[id].waterVapor).toBeCloseTo(config.moistureDecay * config.nightEvaporationRatio, 12);
});

it("フレームの端数にかかわらず手動と自動で同じステップの日照を使う", () => {
  const auto = new SimulationClock();
  const manual = new SimulationClock();
  auto.advance(0, 6);
  expect(auto.advance(200, 6)).toBe(true);
  manual.step();
  expect(auto.orbitAngle).toBeCloseTo(1.2 * 2 * Math.PI / 4320, 12);
  expect(auto.stepOrbitAngle).toBe(manual.orbitAngle);
  expect(auto.rotationAngle).toBeGreaterThan(manual.rotationAngle);
  expect(auto.stepRotationAngle).toBe(manual.rotationAngle);
  for (let i = 1; i < 360; i++) auto.step();
  expect(auto.stepRotationAngle).toBeCloseTo(Math.PI / 6, 12);
});

it("春分から3日ごとに夏至・秋分・冬至を通り、12日で日照が一巡する", () => {
  const clock = new SimulationClock();
  const { cells, geometry: { faces } } = createGoldbergMesh(2);
  const sun = new Vector3();
  for (const [quarter, degrees] of [0, 23.4, 0, -23.4, 0].entries()) {
    if (quarter > 0) for (let i = 0; i < 1080; i++) clock.step();
    expect(clock.stepRotationAngle).toBeCloseTo((quarter % 4) * Math.PI / 2, 12);
    setSunPosition(sun, clock.orbitAngle);
    expect(sun.length()).toBeCloseTo(Math.hypot(...SUN_POSITION), 12);
    expect(Math.asin(sun.normalize().y) * 180 / Math.PI).toBeCloseTo(degrees, 10);
    const next = stepSimulation(cells, DEFAULT_RULE_CONFIG, {
      faces, rotationAngle: clock.stepRotationAngle, orbitAngle: clock.stepOrbitAngle
    });
    sun.applyAxisAngle(new Vector3(0, 1, 0), -clock.stepRotationAngle);
    for (const cell of next) {
      const normal = new Vector3(...faces[cell.id].normal);
      expect(cell.sunlight).toBeCloseTo(Math.max(0, normal.dot(sun)), 12);
    }
  }
  expect(clock.stepOrbitAngle).toBe(0);
  clock.step();
  clock.reset();
  expect(clock.orbitAngle).toBe(0);
});

it("1年で太陽が黄道を1周し、惑星は星空に対して13周、太陽に対して12周する", () => {
  const clock = new SimulationClock();
  const sun = new Vector3(...SUN_POSITION);
  const tilt = 23.4 * Math.PI / 180;
  const axis = new Vector3(0, 1, 0).applyAxisAngle(sun.clone().normalize(), tilt);
  const turn = 2 * Math.PI;
  let previous = Math.atan2(sun.x, sun.z);
  let spin = 0;
  let orbit = 0;
  let planeError = 0;
  for (let i = 0; i < 4320; i++) {
    const before = clock.stepRotationAngle;
    clock.step();
    spin += (clock.stepRotationAngle - before + turn) % turn;
    setSunPosition(sun, clock.stepOrbitAngle);
    planeError = Math.max(planeError, Math.abs(axis.dot(sun)));
    const azimuth = Math.atan2(sun.x, sun.z);
    orbit += (azimuth - previous + turn) % turn;
    previous = azimuth;
  }
  expect(planeError).toBeLessThan(1e-12);
  expect(spin / turn).toBeCloseTo(13, 10);
  expect(orbit / turn).toBeCloseTo(1, 10);
  expect((spin - orbit) / turn).toBeCloseTo(12, 10);
});
