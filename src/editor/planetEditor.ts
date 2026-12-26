import { initialWaterVolume, SEA_LEVEL } from "../sim/goldberg";
import type { Cell } from "../types";

interface PlanetEditorState {
  cells: Cell[];
  selectedCellId: number | null;
  lastPaintedCellId: number | null;
}

export function setCellTerrainKind(
  cells: Cell[],
  cellId: number,
  terrainKind: Cell["terrainKind"]
): Cell[] {
  const moisture = terrainKind === "water" ? 1 : 0;
  const vegetation = 0;

  return cells.map(cell => {
    if (cell.id !== cellId) {
      return cell.surfaceOutflow?.targetId === cellId ? { ...cell, surfaceOutflow: null } : cell;
    }
    const elevation = cell.terrainKind === terrainKind
      ? cell.elevation
      : SEA_LEVEL + (terrainKind === "water" ? -0.1 : 0.1);
    return {
      ...cell,
      terrainKind,
      elevation,
      surfaceOutflow: null,
      waterVolume: initialWaterVolume(cell.area, elevation, moisture),
      moisture,
      nextMoisture: moisture,
      fertility: cell.geology,
      vegetation,
      nextVegetation: vegetation
    };
  });
}

export function applyTerrainToCell(
  state: PlanetEditorState,
  cellId: number,
  terrainKind: Cell["terrainKind"]
): PlanetEditorState {
  if (state.lastPaintedCellId === cellId) {
    return state;
  }

  return {
    cells: setCellTerrainKind(state.cells, cellId, terrainKind),
    selectedCellId: cellId,
    lastPaintedCellId: cellId
  };
}

export function paintAtPickedPoint(
  state: PlanetEditorState,
  terrainKind: Cell["terrainKind"],
  pickedCellId: number | null
): PlanetEditorState {
  if (pickedCellId === null) {
    return state;
  }

  return applyTerrainToCell(state, pickedCellId, terrainKind);
}

export function toggleSelectedCell(
  selectedCellId: number | null,
  pickedCellId: number | null
): number | null {
  return selectedCellId === pickedCellId ? null : pickedCellId;
}
