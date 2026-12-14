import type { AppElements, HudState } from "./types";

export function updateHud(elements: AppElements, hudState: HudState) {
  const {
    isPaintMode,
    isPlaying,
    autoRotate,
    speed,
    brushTerrainKind,
    selectedCellSummary
  } = hudState;

  elements.appShell.dataset.mode = isPaintMode ? "paint" : "view";
  elements.brushGroup.hidden = !isPaintMode;
  elements.landButton.setAttribute("aria-pressed", String(brushTerrainKind === "land"));
  elements.waterButton.setAttribute("aria-pressed", String(brushTerrainKind === "water"));
  elements.rotateButton.setAttribute("aria-pressed", String(autoRotate && !isPaintMode));
  elements.speedStat.textContent = String(speed);
  elements.viewModeButton.setAttribute("aria-pressed", String(!isPaintMode));
  elements.paintModeButton.setAttribute("aria-pressed", String(isPaintMode));
  elements.toggleButton.disabled = isPaintMode;
  elements.rotateButton.disabled = isPaintMode;
  elements.speedSlider.disabled = isPaintMode;
  elements.speedSlider.value = String(speed);
  elements.toggleButton.textContent = isPlaying ? "Pause" : "Play";

  elements.viewportSelectionCard.hidden = !selectedCellSummary;
  if (!selectedCellSummary) return;
  elements.selectedStat.textContent = `Cell ${selectedCellSummary.cellId}`;
  elements.terrainStat.textContent = selectedCellSummary.terrainKind;
  elements.moistureStat.textContent = selectedCellSummary.moisture;
  elements.vegetationStat.textContent = selectedCellSummary.vegetation;
  elements.waterAdjStat.textContent = selectedCellSummary.waterAdjacency;
  elements.fertilityStat.textContent = selectedCellSummary.fertility;
  elements.elevationStat.textContent = selectedCellSummary.elevation;
  elements.cloudCoverStat.textContent = selectedCellSummary.cloudCover;
  elements.waterVaporStat.textContent = selectedCellSummary.waterVapor;
  elements.geologyStat.textContent = selectedCellSummary.geology;
}
