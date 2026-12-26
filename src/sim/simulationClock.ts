export const DEFAULT_STEPS_PER_SECOND = 12;
// 標準速度で 1 平均太陽日が 30 秒。
export const STEPS_PER_DAY = 360;
const DAYS_PER_YEAR = 12;
const STEPS_PER_YEAR = DAYS_PER_YEAR * STEPS_PER_DAY;
// 順行自転なので、恒星に対する回転は公転の分だけ年に 1 周多い。
const ROTATIONS_PER_YEAR = DAYS_PER_YEAR + 1;
const ORBIT_RADIANS_PER_STEP = 2 * Math.PI / STEPS_PER_YEAR;
const ROTATION_RADIANS_PER_STEP = ROTATIONS_PER_YEAR * ORBIT_RADIANS_PER_STEP;

export class SimulationClock {
  private lastFrame: number | null = null;
  private stepInYear = 0;
  private fraction = 0;

  get stepRotationAngle() {
    return (this.stepInYear * ROTATIONS_PER_YEAR % STEPS_PER_YEAR) * ORBIT_RADIANS_PER_STEP;
  }

  get rotationAngle() {
    return this.stepRotationAngle + this.fraction * ROTATION_RADIANS_PER_STEP;
  }

  get stepOrbitAngle() {
    return this.stepInYear * ORBIT_RADIANS_PER_STEP;
  }

  get orbitAngle() {
    return (this.stepInYear + this.fraction) * ORBIT_RADIANS_PER_STEP;
  }

  // 自動更新は遅延時も 1 フレームに 1 回まで。端数は描画と次の更新に使う。
  advance(timestamp: number, stepsPerSecond: number): boolean {
    const elapsed = timestamp - (this.lastFrame ?? timestamp);
    this.lastFrame = timestamp;
    const progress = this.fraction + elapsed * stepsPerSecond / 1000;
    const wholeSteps = Math.floor(progress + 1e-10);
    this.fraction = Math.max(0, progress - wholeSteps);
    if (wholeSteps === 0) return false;
    this.step();
    return true;
  }

  step() {
    this.stepInYear = (this.stepInYear + 1) % STEPS_PER_YEAR;
  }

  pause() {
    this.lastFrame = null;
  }

  reset() {
    this.lastFrame = null;
    this.stepInYear = 0;
    this.fraction = 0;
  }
}
