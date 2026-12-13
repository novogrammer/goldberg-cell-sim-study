import { Data3DTexture, LinearFilter, RepeatWrapping } from "three/webgpu";
import { expect, it } from "vitest";
import { createLandSurfaceMaterial } from "./surfaceCellMaterial";
import { createSurfaceNoise } from "./surfaceNoise";
import { createTreeMaterial } from "./vegetationMaterial";

it("地表色、下草の法線、樹冠の法線が同じ 3D ノイズを参照する", () => {
  const noise = createSurfaceNoise();
  const land = createLandSurfaceMaterial(noise);
  const tree = createTreeMaterial(noise);
  try {
    expect(noise.image.data?.byteLength).toBe(64 ** 3 * 4);
    expect(noise.minFilter).toBe(LinearFilter);
    expect([noise.wrapS, noise.wrapT, noise.wrapR]).toEqual(Array(3).fill(RepeatWrapping));
    for (const root of [land.colorNode, land.normalNode, tree.normalNode]) {
      const textures = new Set<Data3DTexture>();
      root!.traverse(node => {
        if ("value" in node && node.value instanceof Data3DTexture) textures.add(node.value);
      });
      expect(textures.size).toBe(1);
      expect(textures.has(noise)).toBe(true);
    }
  } finally {
    tree.dispose();
    land.dispose();
    noise.dispose();
  }
});
