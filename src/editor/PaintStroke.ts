import type { Cell, ElevationBrush } from "../types";
import { editElevation } from "./planetEditor";

const SAMPLE_SPACING = 4; // CSS px
const DRAG_THRESHOLD = 4; // CSS px
const REPEAT_INTERVAL = 250; // ms

export class PaintStroke {
  private readonly visited = new Set<number>();
  private lastPoint: { x: number; y: number } | null = null;
  private hold: { id: number; x: number; y: number; next: number } | null = null;

  constructor(private readonly brush: ElevationBrush) {}

  repeat(cells: Cell[], now: number) {
    if (!this.hold || now < this.hold.next) return cells;
    // フレームが遅れても押下からの周期を保ち、描画更新は一度にまとめる。
    const steps = 1 + Math.floor((now - this.hold.next) / REPEAT_INTERVAL);
    this.hold.next += steps * REPEAT_INTERVAL;
    return editElevation(cells, [this.hold.id], this.brush, steps);
  }

  move(cells: Cell[], x: number, y: number, now: number, pick: (x: number, y: number) => number | null) {
    const start = this.lastPoint ?? { x, y };
    const dx = x - start.x, dy = y - start.y;
    const count = Math.max(1, Math.ceil(Math.hypot(dx, dy) / SAMPLE_SPACING));
    const ids: number[] = [];
    let id: number | null = null;
    // 変形前の地表で線分をたどり、同じセルは往復しても一度だけ編集する。
    for (let i = 1; i <= count; i++) {
      id = pick(start.x + dx * i / count, start.y + dy * i / count);
      if (id === null || this.visited.has(id)) continue;
      this.visited.add(id);
      ids.push(id);
    }

    if (!this.lastPoint && id !== null) {
      this.hold = { id, x, y, next: now + REPEAT_INTERVAL };
    } else if (this.hold && (id !== this.hold.id || Math.hypot(x - this.hold.x, y - this.hold.y) >= DRAG_THRESHOLD)) {
      this.hold = null;
    }
    this.lastPoint = { x, y };
    return { cells: editElevation(cells, ids, this.brush), id };
  }
}
