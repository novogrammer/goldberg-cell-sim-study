import { describe, expect, it } from "vitest";
import { DEFAULT_STEPS_PER_SECOND, SimulationClock } from "./simulationClock";

const rotationPerStep = 13 / 12 * Math.PI / 180;

describe("SimulationClock", () => {
  it("フレーム間隔の余りを繰り越して Steps / sec の平均速度を保つ", () => {
    const clock = new SimulationClock();
    clock.advance(0, 24);
    let steps = 0;
    for (let frame = 1; frame <= 60; frame++) {
      if (clock.advance(frame * (1000 / 60), 24)) steps++;
    }
    expect(steps).toBe(24);
    expect(clock.rotationAngle).toBeCloseTo(24 * rotationPerStep, 12);
  });

  it("ステップの途中でも自転し、速度を変えても端数を保つ", () => {
    const clock = new SimulationClock();
    expect(clock.advance(100, 10)).toBe(false);
    expect(clock.advance(150, 10)).toBe(false);
    expect(clock.rotationAngle).toBeCloseTo(0.5 * rotationPerStep, 12);
    expect(clock.advance(175, 20)).toBe(true);
    expect(clock.rotationAngle).toBeCloseTo(rotationPerStep, 12);
  });

  it("長い遅延では 1 ステップだけ更新して余りを残す", () => {
    const clock = new SimulationClock();
    clock.advance(0, 10);
    expect(clock.advance(1010, 10)).toBe(true);
    expect(clock.rotationAngle).toBeCloseTo(1.1 * rotationPerStep, 12);
  });

  it("停止中の手動ステップは 自転と公転を進め、再開時に停止時間を加算しない", () => {
    const clock = new SimulationClock();
    clock.advance(0, 6);
    clock.advance(100, 6);
    clock.pause();
    clock.step();
    expect(clock.advance(5000, 6)).toBe(false);
    expect(clock.rotationAngle).toBeCloseTo(1.6 * rotationPerStep, 12);
    clock.reset();
    expect(clock.advance(9000, 6)).toBe(false);
    expect(clock.rotationAngle).toBe(0);
  });

  it.each([60, 120])("標準速度では %i Hz で等間隔に進み、30 秒で自転が 390 度、公転が 30 度進む", hz => {
    const clock = new SimulationClock();
    clock.advance(0, DEFAULT_STEPS_PER_SECOND);
    for (let frame = 1; frame <= 30 * hz; frame++) {
      const advanced = clock.advance(frame * 1000 / hz, DEFAULT_STEPS_PER_SECOND);
      expect(advanced).toBe(frame % (hz / 12) === 0);
    }
    expect(clock.rotationAngle).toBeCloseTo(Math.PI / 6, 12);
    expect(clock.orbitAngle).toBeCloseTo(Math.PI / 6, 12);
  });
});
