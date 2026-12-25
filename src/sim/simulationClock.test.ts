import { describe, expect, it } from "vitest";
import { SimulationClock } from "./simulationClock";

const degree = Math.PI / 180;

describe("SimulationClock", () => {
  it("フレーム間隔の余りを繰り越して Steps / sec の平均速度を保つ", () => {
    const clock = new SimulationClock();
    clock.advance(0, 24);
    let steps = 0;
    for (let frame = 1; frame <= 60; frame++) {
      if (clock.advance(frame * (1000 / 60), 24)) steps++;
    }
    expect(steps).toBe(24);
    expect(clock.rotationAngle).toBeCloseTo(24 * degree, 12);
  });

  it("ステップの途中でも自転し、速度を変えても端数を保つ", () => {
    const clock = new SimulationClock();
    expect(clock.advance(100, 10)).toBe(false);
    expect(clock.advance(150, 10)).toBe(false);
    expect(clock.rotationAngle).toBeCloseTo(0.5 * degree, 12);
    expect(clock.advance(175, 20)).toBe(true);
    expect(clock.rotationAngle).toBeCloseTo(degree, 12);
  });

  it("長い遅延では 1 ステップだけ更新して余りを残す", () => {
    const clock = new SimulationClock();
    clock.advance(0, 10);
    expect(clock.advance(1010, 10)).toBe(true);
    expect(clock.rotationAngle).toBeCloseTo(1.1 * degree, 12);
  });

  it("停止中の手動ステップは 1 度進み、再開時に停止時間を加算しない", () => {
    const clock = new SimulationClock();
    clock.advance(0, 6);
    clock.advance(100, 6);
    clock.pause();
    clock.step();
    expect(clock.advance(5000, 6)).toBe(false);
    expect(clock.rotationAngle).toBeCloseTo(1.6 * degree, 12);
    clock.reset();
    expect(clock.advance(9000, 6)).toBe(false);
    expect(clock.rotationAngle).toBe(0);
  });

  it("標準速度で 60 秒経つと元の向きに戻る", () => {
    const clock = new SimulationClock();
    for (let frame = 0; frame <= 3600; frame++) clock.advance(frame * 1000 / 60, 6);
    expect(clock.rotationAngle).toBeCloseTo(0, 12);
  });
});
