import { FloatType, NearestFilter } from "three/webgpu";
import { expect, it } from "vitest";
import { createStarTexture } from "./stars";

it("星の配置は再現可能で、暗い星が多く暖色と寒色の両方を含む", () => {
  const a = createStarTexture();
  const b = createStarTexture();
  try {
    expect(a.type).toBe(FloatType);
    expect(a.minFilter).toBe(NearestFilter);
    expect(a.magFilter).toBe(NearestFilter);
    const { data, width } = a.image;
    const other = b.image.data;
    if (!(data instanceof Float32Array) || !(other instanceof Float32Array)) throw new Error("星の索引には浮動小数点数が必要です");
    expect(data.every((v, i) => v === other[i])).toBe(true);

    let dim = 0, bright = 0, warm = 0, cool = 0;
    const index = (v: number) => Math.min(width - 1, Math.floor((v + 1) * width / 2));
    for (let i = 0; i < data.length; i += 4) {
      const value = data[i + 3];
      if (!value) continue;
      const x = data[i], y = data[i + 1], z = data[i + 2];
      // 輪郭用に複製した区画からも、星の中心で同じ星を参照できる。
      const center = ((index(z) * width + index(y)) * width + index(x)) * 4;
      if (data[center + 3] !== value) throw new Error("星の中心が上書きされています");
      if (center !== i) continue;
      if (value % 1 < 0.1) dim++;
      if (value % 1 > 0.7) bright++;
      if (value < 4) warm++;
      if (value >= 12) cool++;
    }
    expect(dim).toBeGreaterThan(bright);
    expect(bright).toBeGreaterThan(0);
    expect(warm).toBeGreaterThan(0);
    expect(cool).toBeGreaterThan(0);
  } finally {
    a.dispose();
    b.dispose();
  }
});
