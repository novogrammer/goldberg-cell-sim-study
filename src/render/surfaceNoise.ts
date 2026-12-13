import { Data3DTexture, LinearFilter, RepeatWrapping, type Node } from "three/webgpu";
import { texture3D } from "three/tsl";
import { ImprovedNoise } from "three/addons/math/ImprovedNoise.js";

const SIZE = 64;
const PERIOD = 16;

export function createSurfaceNoise() {
  const noise = new ImprovedNoise();
  const field = new Float32Array(SIZE ** 3);
  const data = new Uint8Array(field.length * 4);
  const index = (x: number, y: number, z: number) =>
    (x % SIZE) + SIZE * ((y % SIZE) + SIZE * (z % SIZE));
  const encode = (v: number) => Math.round(Math.max(0, Math.min(255, (v + 1) * 127.5)));

  // 各軸の最後の 2 格子で次の周期の値へつなぎ、繰り返し境界を隠す。
  const fade = (v: number) => Math.max(0, (v - PERIOD + 2) / 2);
  function sampleX(x: number, y: number, z: number) {
    const t = fade(x);
    const a = noise.noise(x, y, z);
    return t === 0 ? a : a + t * (noise.noise(x - PERIOD, y, z) - a);
  }
  function sampleXY(x: number, y: number, z: number) {
    const t = fade(y);
    const a = sampleX(x, y, z);
    return t === 0 ? a : a + t * (sampleX(x, y - PERIOD, z) - a);
  }
  for (let i = 0; i < field.length; i++) {
    const x = (i % SIZE) * PERIOD / SIZE;
    const y = (Math.floor(i / SIZE) % SIZE) * PERIOD / SIZE;
    const z = Math.floor(i / (SIZE * SIZE)) * PERIOD / SIZE;
    const t = fade(z);
    const a = sampleXY(x, y, z);
    field[i] = t === 0 ? a : a + t * (sampleXY(x, y, z - PERIOD) - a);
  }

  // RGB は参照位置をずらした法線用の 3 成分。A は地表色用に 2 周波数を合成する。
  for (let i = 0; i < field.length; i++) {
    const x = i % SIZE, y = Math.floor(i / SIZE) % SIZE, z = Math.floor(i / (SIZE * SIZE));
    data[4 * i] = encode(field[i] * 1.2);
    data[4 * i + 1] = encode(field[index(x + 21, y + 17, z + 9)] * 1.2);
    data[4 * i + 2] = encode(field[index(x + 7, y + 37, z + 43)] * 1.2);
    data[4 * i + 3] = encode(field[i] + 0.55 * field[index(x * 2, y * 2, z * 2)]);
  }
  const texture = new Data3DTexture(data, SIZE, SIZE, SIZE);
  texture.wrapS = texture.wrapT = texture.wrapR = RepeatWrapping;
  texture.minFilter = texture.magFilter = LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

export function sampleSurfaceNoise(texture: Data3DTexture, point: Node<"vec3">) {
  const uvw = point.div(PERIOD).add(0.5 / SIZE);
  return texture3D(texture, uvw, 0).mul(2).sub(1);
}
