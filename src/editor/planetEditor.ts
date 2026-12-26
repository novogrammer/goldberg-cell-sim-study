import type { Cell, ElevationBrush } from "../types";

const ELEVATION_STEP = 0.05;

export function editElevation(cells: Cell[], cellId: number, brush: ElevationBrush): Cell[] {
  const current = cells[cellId];
  const delta = brush === "raise" ? ELEVATION_STEP : -ELEVATION_STEP;
  const elevation = Math.max(0, Math.min(1, current.elevation + delta));
  if (elevation === current.elevation) return cells;

  // 水は次のステップで移動する。旧地形で計算した流出記録だけを無効化する。
  return cells.map(cell => {
    if (cell.id !== cellId) {
      return cell.surfaceOutflow?.targetId === cellId ? { ...cell, surfaceOutflow: null } : cell;
    }
    return {
      ...cell,
      elevation,
      surfaceOutflow: null
    };
  });
}

export function toggleSelectedCell(
  selectedCellId: number | null,
  pickedCellId: number | null
): number | null {
  return selectedCellId === pickedCellId ? null : pickedCellId;
}
