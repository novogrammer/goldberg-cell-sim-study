export const DEFAULT_STEPS_PER_SECOND = 12;
// 標準速度で 1 周 30 秒。
export const STEPS_PER_ROTATION = 360;
const RADIANS_PER_STEP = 2 * Math.PI / STEPS_PER_ROTATION;

export class SimulationClock {
  private lastFrame: number | null = null;
  private stepInRotation = 0;
  private fraction = 0;

  get stepRotationAngle() {
    return this.stepInRotation * RADIANS_PER_STEP;
  }

  get rotationAngle() {
    return this.stepRotationAngle + this.fraction * RADIANS_PER_STEP;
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
    this.stepInRotation = (this.stepInRotation + 1) % STEPS_PER_ROTATION;
  }

  pause() {
    this.lastFrame = null;
  }

  reset() {
    this.lastFrame = null;
    this.stepInRotation = 0;
    this.fraction = 0;
  }
}
