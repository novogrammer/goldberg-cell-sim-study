// @vitest-environment jsdom

import { afterEach, describe, expect, it } from "vitest";
import { createAppLayout } from "./createAppLayout";
import { updateHud } from "./updateHud";
import type { HudState } from "./types";

function createTestElements(initialHudState: HudState) {
  const root = document.createElement("div");
  document.body.append(root);

  const elements = createAppLayout(root, {
    cellCount: 42,
    pentagonCount: 12,
    hexagonCount: 30,
    frequency: 10
  }, initialHudState);

  return { root, elements };
}

describe("updateHud", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("view mode の HUD と未選択表示を更新する", () => {
    const initialHudState: HudState = {
      isPaintMode: false,
      cameraFrame: "planet",
      isPlaying: true,
      speed: 6,
      brush: "raise",
      selectedCellSummary: null
    };
    const { elements } = createTestElements(initialHudState);

    updateHud(elements, initialHudState);

    expect(elements.appShell.dataset.mode).toBe("view");
    expect(elements.toggleButton.textContent).toBe("Pause");
    expect(elements.viewModeButton.getAttribute("aria-pressed")).toBe("true");
    expect(elements.paintModeButton.getAttribute("aria-pressed")).toBe("false");
    expect(elements.viewportSelectionCard.hidden).toBe(true);
    expect(elements.brushGroup.hidden).toBe(true);
    expect(elements.cameraGroup.hidden).toBe(false);
    expect(elements.planetButton.getAttribute("aria-pressed")).toBe("true");
    updateHud(elements, { ...initialHudState, cameraFrame: "space" });
    expect(elements.spaceButton.getAttribute("aria-pressed")).toBe("true");
    expect(elements.planetButton.getAttribute("aria-pressed")).toBe("false");
    expect(elements.speedStat.textContent).toBe("6");
    expect(elements.speedSlider.disabled).toBe(false);
  });

  it("paint mode の HUD と選択中セル表示を更新する", () => {
    const initialHudState: HudState = {
      isPaintMode: true,
      cameraFrame: "planet",
      isPlaying: false,
      speed: 9,
      brush: "lower",
      selectedCellSummary: {
        cellId: 7,
        elevation: "0.200000",
        waterDepth: "0.000015",
        waterLevel: "0.200015",
        moisture: "1.00",
        vegetation: "0.00",
        waterAdjacency: "1.00",
        fertility: "0.50",
        cloudCover: "0.37",
        waterVapor: "0.64",
        geology: "0.60"
      }
    };
    const { elements } = createTestElements(initialHudState);

    updateHud(elements, initialHudState);

    expect(elements.appShell.dataset.mode).toBe("paint");
    expect(elements.toggleButton.textContent).toBe("Play");
    expect(elements.viewModeButton.getAttribute("aria-pressed")).toBe("false");
    expect(elements.paintModeButton.getAttribute("aria-pressed")).toBe("true");
    expect(elements.toggleButton.disabled).toBe(false);
    expect(elements.speedSlider.disabled).toBe(false);
    expect(elements.speedSlider.value).toBe("9");
    expect(elements.viewportSelectionCard.hidden).toBe(false);
    expect(elements.brushGroup.hidden).toBe(false);
    expect(elements.cameraGroup.hidden).toBe(true);
    expect(elements.lowerButton.getAttribute("aria-pressed")).toBe("true");
    expect(elements.raiseButton.getAttribute("aria-pressed")).toBe("false");
    expect(elements.selectedStat.textContent).toBe("Cell 7");
    expect(elements.elevationStat.textContent).toBe("0.200000");
    expect(elements.waterDepthStat.textContent).toBe("0.000015");
    expect(elements.waterLevelStat.textContent).toBe("0.200015");
    expect(elements.cloudCoverStat.textContent).toBe("0.37");
    expect(elements.waterVaporStat.textContent).toBe("0.64");
  });
});
