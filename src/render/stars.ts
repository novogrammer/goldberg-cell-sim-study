import { Data3DTexture, FloatType, NearestFilter, type Node } from "three/webgpu";
import { dFdx, dFdy, mix, texture3D, vec3 } from "three/tsl";

const SIZE = 64;
const REACH = 0.006;

// ワールド方向から星を引く索引。星の光が届く隣の区画にも同じ値を入れ、境界での欠けを防ぐ。
export function createStarTexture() {
  const data = new Float32Array(SIZE ** 3 * 4);
  let seed = 719;
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  }

  const index = (n: number) => Math.min(SIZE - 1, Math.max(0, Math.floor((n + 1) * SIZE / 2)));
  const slots: number[] = [];
  for (let i = 0; i < 10500; i++) {
    // 方位角と高さを一様に選ぶ。極付近にも同じ面積密度で星を置く。
    const y = random() * 2 - 1;
    const angle = random() * 2 * Math.PI;
    const r = Math.sqrt(1 - y * y);
    const x = r * Math.cos(angle), z = r * Math.sin(angle);
    slots.length = 0;
    for (let k = index(z - REACH); k <= index(z + REACH); k++) {
      for (let j = index(y - REACH); j <= index(y + REACH); j++) {
        for (let h = index(x - REACH); h <= index(x + REACH); h++) {
          slots.push(((k * SIZE + j) * SIZE + h) * 4);
        }
      }
    }
    // 先に置いた星の輪郭を上書きしない。
    if (slots.some(offset => data[offset + 3] !== 0)) continue;

    // RGB に星の方向、A の整数部に暖色〜寒色の段階、小数部に明るさを保存する。
    const temperature = Math.floor((random() + random()) * 8);
    const brightness = 0.025 + 0.95 * random() ** 5;
    for (const offset of slots) {
      data[offset] = x;
      data[offset + 1] = y;
      data[offset + 2] = z;
      data[offset + 3] = temperature + brightness;
    }
  }

  const stars = new Data3DTexture(data, SIZE, SIZE, SIZE);
  stars.type = FloatType;
  stars.minFilter = stars.magFilter = NearestFilter;
  stars.needsUpdate = true;
  return stars;
}

export function starlight(stars: Data3DTexture, ray: Node<"vec3">) {
  const star = texture3D(stars, ray.mul(0.5).add(0.5), 0).toConst();
  const brightness = star.a.fract().toConst();
  const temperature = star.a.floor().div(15).toConst();
  const warm = mix(vec3(1, 0.46, 0.22), vec3(1, 0.96, 0.90), temperature.mul(2).min(1));
  const tint = mix(warm, vec3(0.44, 0.68, 1), temperature.mul(2).sub(1).max(0));

  // 星の見かけの半径は角度で決め、画素が大きいときだけ光を広げてちらつきを抑える。
  const offset = ray.sub(star.rgb).toConst();
  const distance2 = offset.dot(offset).toConst();
  const dx = dFdx(ray).toConst(), dy = dFdy(ray).toConst();
  const pixel2 = dx.dot(dx).max(dy.dot(dy)).toConst();
  const radius = brightness.mul(0.00052).add(0.00038).toConst();
  const radius2 = radius.mul(radius).toConst();
  const width2 = radius2.add(pixel2.mul(0.22)).toConst();
  const core = distance2.negate().div(width2).exp().mul(radius2.div(width2));
  const glow = distance2.mul(-200000).exp().mul(brightness).mul(0.055);
  return tint.mul(core.add(glow)).mul(brightness).mul(1.4);
}
