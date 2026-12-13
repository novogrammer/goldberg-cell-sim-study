import { Color } from "three/webgpu";

import type { Cell } from "../types";

const water = new Color("#1d5ca8");
const soil = new Color("#c4995b");
const grass = new Color("#98a245");
const fertile = new Color("#51944c");
const moistureTint = new Color("#5a946f");
const darkRock = new Color("#837168");
const lightRock = new Color("#c7c3af");
const rock = new Color();

export function colorForCell(cell: Cell, target = new Color()): Color {
  if (cell.terrainKind === "water") {
    return target.copy(water);
  }

  const barren = target.copy(soil).lerp(grass, cell.fertility * 0.65);
  const vegetationBlend = Math.pow(cell.vegetation, 0.78);
  const baseColor = barren.lerp(fertile, vegetationBlend);
  const moistureBlend = Math.pow(cell.moisture, 0.85) * 0.5;
  baseColor.lerp(moistureTint, moistureBlend);
  rock.copy(darkRock).lerp(lightRock, cell.geology);
  const exposure = Math.max(0, Math.min(1, (cell.elevation - 0.62) / 0.24));
  return baseColor.lerp(rock, exposure * (1 - cell.vegetation));
}
