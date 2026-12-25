import { Matrix4, Vector3 } from "three/webgpu";
import { expect, it } from "vitest";
import { createGoldbergMesh, SUN_POSITION } from "./goldberg";
import { DEFAULT_RULE_CONFIG, stepSimulation } from "./simulation";
import { SimulationClock } from "./simulationClock";

it("自転後の全セルの日照がワールド座標の法線と太陽方向に一致する", () => {
  const { cells, geometry: { faces } } = createGoldbergMesh(3);
  const initial = cells.map(cell => cell.sunlight);
  const sun = new Vector3(...SUN_POSITION).normalize();
  for (const angle of [Math.PI / 2, Math.PI, 2 * Math.PI]) {
    const rotation = new Matrix4().makeRotationY(angle);
    const next = stepSimulation(cells, DEFAULT_RULE_CONFIG, { faces, rotationAngle: angle });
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
  const next = stepSimulation(cells, config, { faces, rotationAngle: Math.PI / 2 });
  expect(next[id].sunlight).toBe(0);
  expect(next[id].waterVapor).toBeCloseTo(config.moistureDecay * config.nightEvaporationRatio, 12);
});

it("フレームの端数にかかわらず手動と自動で同じステップの日照を使う", () => {
  const auto = new SimulationClock();
  const manual = new SimulationClock();
  auto.advance(0, 6);
  expect(auto.advance(200, 6)).toBe(true);
  manual.step();
  expect(auto.rotationAngle).toBeGreaterThan(manual.rotationAngle);
  expect(auto.stepRotationAngle).toBe(manual.rotationAngle);
  for (let i = 1; i < 360; i++) auto.step();
  expect(auto.stepRotationAngle).toBe(0);
});
