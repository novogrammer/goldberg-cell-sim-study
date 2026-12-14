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
      isPlaying: true,
      autoRotate: false,
      speed: 6,
      brushTerrainKind: "land",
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
    expect(elements.speedStat.textContent).toBe("6");
    updateHud(elements, { ...initialHudState, autoRotate: true });
    expect(elements.rotateButton.getAttribute("aria-pressed")).toBe("true");
    expect(elements.speedSlider.disabled).toBe(false);
  });

  it("paint mode の HUD と選択中セル表示を更新する", () => {
    const initialHudState: HudState = {
      isPaintMode: true,
      isPlaying: false,
      autoRotate: true,
      speed: 9,
      brushTerrainKind: "water",
      selectedCellSummary: {
        cellId: 7,
        terrainKind: "water",
        moisture: "1.00",
        vegetation: "0.00",
        waterAdjacency: "1.00",
        fertility: "0.50",
        elevation: "0.20",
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
    expect(elements.toggleButton.disabled).toBe(true);
    expect(elements.rotateButton.disabled).toBe(true);
    expect(elements.speedSlider.disabled).toBe(true);
    expect(elements.speedSlider.value).toBe("9");
    expect(elements.viewportSelectionCard.hidden).toBe(false);
    expect(elements.brushGroup.hidden).toBe(false);
    expect(elements.waterButton.getAttribute("aria-pressed")).toBe("true");
    expect(elements.landButton.getAttribute("aria-pressed")).toBe("false");
    expect(elements.selectedStat.textContent).toBe("Cell 7");
    expect(elements.terrainStat.textContent).toBe("water");
    expect(elements.cloudCoverStat.textContent).toBe("0.37");
    expect(elements.waterVaporStat.textContent).toBe("0.64");
    expect(elements.elevationStat.textContent).toBe("0.20");
  });
});
