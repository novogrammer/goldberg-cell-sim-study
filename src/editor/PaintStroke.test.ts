import { expect, it } from "vitest";
import { createGoldbergMesh } from "../sim/goldberg";
import { PaintStroke } from "./PaintStroke";

const cells = createGoldbergMesh().cells.map(cell => ({ ...cell, elevation: 0.5 }));
const pick = (x: number) => Math.floor(x / 10);

it.each(["raise", "lower"] as const)("%s は押下直後から 250 ms ごとに同じ量を加減する", brush => {
  const stroke = new PaintStroke(brush);
  const delta = brush === "raise" ? 0.05 : -0.05;
  const first = stroke.move(cells, 1, 1, 100, pick).cells;
  expect(first[0].elevation).toBeCloseTo(0.5 + delta);
  expect(stroke.repeat(first, 349)).toBe(first);
  const second = stroke.repeat(first, 350);
  expect(second[0].elevation).toBeCloseTo(0.5 + 2 * delta);
  stroke.move(second, 2, 2, 355, pick);
  const fourth = stroke.repeat(second, 855);
  expect(fourth[0].elevation).toBeCloseTo(0.5 + 4 * delta);
  expect(stroke.repeat(fourth, 1099)).toBe(fourth);
  const limit = stroke.repeat(fourth, 3000);
  expect(limit[0].elevation).toBe(brush === "raise" ? 1 : 0);
  expect(stroke.repeat(limit, 3200)).toBe(limit);
});

it("高速ドラッグは中間セルを補間し、折り返しても重複せず、停止後に連続編集しない", () => {
  const stroke = new PaintStroke("raise");
  const first = stroke.move(cells, 1, 1, 0, pick).cells;
  const next = stroke.move(first, 41, 1, 30, pick).cells;
  expect(next.slice(0, 6).map(c => c.elevation)).toEqual([0.55, 0.55, 0.55, 0.55, 0.55, 0.5]);
  expect(stroke.move(next, 1, 1, 60, pick).cells).toBe(next);
  expect(stroke.repeat(next, 500)).toBe(next);
});

it("同じセル内でもドラッグを始めたら反復を止める", () => {
  const stroke = new PaintStroke("lower");
  const first = stroke.move(cells, 1, 1, 0, pick).cells;
  stroke.move(first, 6, 1, 50, pick);
  expect(stroke.repeat(first, 500)).toBe(first);
});
