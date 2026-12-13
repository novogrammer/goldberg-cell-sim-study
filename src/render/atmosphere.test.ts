import { DataUtils, DirectionalLight, LinearFilter, Scene, Vector3, type WebGPURenderer } from "three/webgpu";
import { expect, it, vi } from "vitest";
import { Atmosphere, createSunTransmittanceLut } from "./atmosphere";
import { SURFACE_RADIUS } from "./PlanetSurface";

it("太陽方向の透過率は大気上端の天頂方向で 1、地表では地平線に近いほど低くなる", () => {
  const lut = createSunTransmittanceLut();
  try {
    const { data, width, height } = lut.image;
    if (!(data instanceof Uint16Array)) throw new Error("半精度浮動小数点の LUT が必要です");
    expect(lut.minFilter).toBe(LinearFilter);
    expect(lut.magFilter).toBe(LinearFilter);
    const rgb = (x: number, y: number) => [0, 1, 2].map(c =>
      DataUtils.fromHalfFloat(data[4 * (y * width + x) + c])
    );
    expect(rgb(width - 1, height - 1)).toEqual([1, 1, 1]);

    // 半径 0.9〜1.35 のうち、基準半径 1.0 に対応する行。
    const surface = Math.round((height - 1) * 0.1 / 0.45);
    const zenith = rgb(width - 1, surface);
    const horizon = rgb(width / 2, surface);
    // 天頂方向は高度が光路長に比例するので、従来の 3 点積分で直接検算できる。
    const step = 0.35 / 3;
    const densities = [0.5, 1.5, 2.5].map(offset => {
      const h = step * offset;
      const t = Math.max(0, (h - 0.2) / 0.15);
      return Math.exp(-15 * h) * (1 - t * t * (3 - 2 * t));
    });
    for (const [c, coefficient] of [0.19, 0.77, 2.1].entries()) {
      const depth = densities.reduce((sum, d) => sum + coefficient * d + 0.32 * d * d, 0);
      expect(zenith[c]).toBeCloseTo(Math.exp(-depth * SURFACE_RADIUS * step), 3);
      expect(horizon[c]).toBeGreaterThan(0);
      expect(horizon[c]).toBeLessThan(zenith[c]);
    }
  } finally {
    lut.dispose();
  }
});

it("視線の LUT はカメラ距離と太陽との角度が同じなら再利用し、どちらかが変わると再描画する", () => {
  const sun = new DirectionalLight();
  sun.position.set(0, 1, 0);
  const atmosphere = new Atmosphere(new Scene(), sun);
  const render = vi.fn();
  const setRenderTarget = vi.fn();
  const renderer = { getRenderTarget: () => null, setRenderTarget, render } as unknown as WebGPURenderer;
  try {
    const position = new Vector3(0, 0, 4);
    atmosphere.update(renderer, position);
    atmosphere.update(renderer, position);
    atmosphere.update(renderer, position.set(4, 0, 0));
    expect(render).toHaveBeenCalledTimes(1);
    atmosphere.update(renderer, position.set(3, 0, 0));
    expect(render).toHaveBeenCalledTimes(2);
    atmosphere.update(renderer, position.set(0, 3, 0));
    expect(render).toHaveBeenCalledTimes(3);
    sun.position.set(0, -1, 0);
    atmosphere.update(renderer, position);
    expect(render).toHaveBeenCalledTimes(4);
    expect(setRenderTarget).toHaveBeenLastCalledWith(null);
  } finally {
    atmosphere.dispose();
    sun.dispose();
  }
});
