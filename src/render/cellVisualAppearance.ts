import { Color } from "three/webgpu";

import type { Cell } from "../types";

export function colorForCell(cell: Cell): Color {
  if (cell.terrainKind === "water") {
    return new Color("#1d5ca8");
  }

  const barren = new Color("#c4995b").lerp(new Color("#98a245"), cell.fertility * 0.65);
  const fertile = new Color("#51944c");
  const moistureTint = new Color("#5a946f");
  const vegetationBlend = Math.pow(cell.vegetation, 0.78);
  const baseColor = barren.lerp(fertile, vegetationBlend);
  const moistureBlend = Math.pow(cell.moisture, 0.85) * 0.5;
  baseColor.lerp(moistureTint, moistureBlend);
  const rock = new Color("#837168").lerp(new Color("#c7c3af"), cell.geology);
  const exposure = Math.max(0, Math.min(1, (cell.elevation - 0.62) / 0.24));
  return baseColor.lerp(rock, exposure * (1 - cell.vegetation));
}
