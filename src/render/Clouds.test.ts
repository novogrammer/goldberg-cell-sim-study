import { expect, it } from "vitest";
import { createGoldbergMesh } from "../sim/goldberg";
import { fillCloudDensity, SIZE } from "./Clouds";

it("五角形と隣接セルの雲が重なる場所では両方の雲量が密度に反映される", () => {
  const { cells, geometry } = createGoldbergMesh(10);
  for (const cell of cells) cell.cloudCover = 0;
  const a = cells.find(cell => cell.isPentagon)!;
  const b = cells[a.neighbors[0]];
  const data = new Uint8Array(SIZE ** 3);
  a.cloudCover = 0.4;
  fillCloudDensity(data, geometry.faces, cells);
  const first = data.slice();
  a.cloudCover = 0;
  b.cloudCover = 0.4;
  fillCloudDensity(data, geometry.faces, cells);
  const shared = data.findIndex((value, i) => value > 10 && first[i] > 10);
  expect(shared).toBeGreaterThanOrEqual(0);
  const second = data[shared];
  a.cloudCover = 0.4;
  fillCloudDensity(data, geometry.faces, cells);
  expect(data[shared]).toBeGreaterThan(Math.max(first[shared], second));

  a.cloudCover = b.cloudCover = 0;
  fillCloudDensity(data, geometry.faces, cells);
  expect(data.findIndex(value => value > 0)).toBe(-1);
});
