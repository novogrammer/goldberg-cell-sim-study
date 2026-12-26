import { getAdjacentWaterInfluence } from "../sim/simulation";
import { surfaceWaterDepth } from "../sim/surfaceWater";
import type { Cell } from "../types";
import type { SelectedCellSummary } from "./types";

function formatFertility(cell: Cell): string {
  const base = cell.baseFertility.toFixed(2);
  const delta = cell.fertility - cell.baseFertility;

  if (Math.abs(delta) < 0.005) {
    return base;
  }

  return `${base} ${delta >= 0 ? "+" : "-"}${Math.abs(delta).toFixed(2)}`;
}

export function buildSelectedCellSummary(
  cells: Cell[],
  selectedCellId: number | null
): SelectedCellSummary | null {
  if (selectedCellId === null) {
    return null;
  }

  const selectedCell = cells[selectedCellId];
  if (!selectedCell) {
    return null;
  }

  const depth = surfaceWaterDepth(selectedCell.waterVolume, selectedCell.area);
  const waterAdjacency = getAdjacentWaterInfluence(selectedCell, cells);
  return {
    cellId: selectedCellId,
    elevation: selectedCell.elevation.toFixed(6),
    waterDepth: depth > 0 && depth < 0.000001 ? "<0.000001" : depth.toFixed(6),
    waterLevel: (selectedCell.elevation + depth).toFixed(6),
    moisture: selectedCell.moisture.toFixed(2),
    vegetation: selectedCell.vegetation.toFixed(2),
    waterAdjacency: waterAdjacency.toFixed(2),
    fertility: formatFertility(selectedCell),
    cloudCover: selectedCell.cloudCover.toFixed(2),
    waterVapor: selectedCell.waterVapor.toFixed(2),
    geology: selectedCell.geology.toFixed(2)
  };
}
