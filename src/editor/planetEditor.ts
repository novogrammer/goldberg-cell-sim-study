import type { Cell, ElevationBrush } from "../types";

const ELEVATION_STEP = 0.05;

export function editElevation(cells: Cell[], ids: readonly number[], brush: ElevationBrush, steps = 1): Cell[] {
  if (!ids.length) return cells;
  const delta = (brush === "raise" ? 1 : -1) * ELEVATION_STEP * steps;
  const edits = new Map<number, number>();
  for (const id of ids) {
    const current = cells[id].elevation;
    const elevation = Math.max(0, Math.min(1, current + delta));
    if (elevation !== current) edits.set(id, elevation);
  }
  if (!edits.size) return cells;
  // 水は次のステップで移動する。旧地形で計算した流出記録だけを無効化する。
  return cells.map(cell => {
    const elevation = edits.get(cell.id);
    if (elevation !== undefined) return { ...cell, elevation, surfaceOutflow: null };
    if (cell.surfaceOutflow && edits.has(cell.surfaceOutflow.targetId)) {
      return { ...cell, surfaceOutflow: null };
    }
    return cell;
  });
}

export function toggleSelectedCell(
  selectedCellId: number | null,
  pickedCellId: number | null
): number | null {
  return selectedCellId === pickedCellId ? null : pickedCellId;
}
