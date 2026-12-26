import type { AppElements, HudState } from "./types";

export function updateHud(elements: AppElements, hudState: HudState) {
  const {
    isPaintMode,
    isPlaying,
    speed,
    brush,
    selectedCellSummary
  } = hudState;

  elements.appShell.dataset.mode = isPaintMode ? "paint" : "view";
  elements.cameraGroup.hidden = isPaintMode;
  elements.planetButton.setAttribute("aria-pressed", String(hudState.cameraFrame === "planet"));
  elements.spaceButton.setAttribute("aria-pressed", String(hudState.cameraFrame === "space"));
  elements.brushGroup.hidden = !isPaintMode;
  elements.raiseButton.setAttribute("aria-pressed", String(brush === "raise"));
  elements.lowerButton.setAttribute("aria-pressed", String(brush === "lower"));
  elements.speedStat.textContent = String(speed);
  elements.viewModeButton.setAttribute("aria-pressed", String(!isPaintMode));
  elements.paintModeButton.setAttribute("aria-pressed", String(isPaintMode));
  elements.speedSlider.value = String(speed);
  elements.toggleButton.textContent = isPlaying ? "Pause" : "Play";

  elements.viewportSelectionCard.hidden = !selectedCellSummary;
  if (!selectedCellSummary) return;
  elements.selectedStat.textContent = `Cell ${selectedCellSummary.cellId}`;
  elements.elevationStat.textContent = selectedCellSummary.elevation;
  elements.waterDepthStat.textContent = selectedCellSummary.waterDepth;
  elements.waterLevelStat.textContent = selectedCellSummary.waterLevel;
  elements.moistureStat.textContent = selectedCellSummary.moisture;
  elements.vegetationStat.textContent = selectedCellSummary.vegetation;
  elements.waterAdjStat.textContent = selectedCellSummary.waterAdjacency;
  elements.fertilityStat.textContent = selectedCellSummary.fertility;
  elements.cloudCoverStat.textContent = selectedCellSummary.cloudCover;
  elements.waterVaporStat.textContent = selectedCellSummary.waterVapor;
  elements.geologyStat.textContent = selectedCellSummary.geology;
}
