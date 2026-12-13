import { DoubleSide, MeshStandardNodeMaterial, type Data3DTexture, type Node } from "three/webgpu";
import {
  atan,
  attribute,
  normalWorldGeometry,
  positionGeometry,
  positionLocal,
  referenceAttribute,
  smoothstep,
  time,
  transformNormalToView,
  vec3,
  vec4
} from "three/tsl";
import { sampleSurfaceNoise } from "./surfaceNoise";

const WEED_SWAY_SPEED = 1.65;
const WEED_SWAY_AMPLITUDE = 0.82;
const WEED_CROSS_SWAY_AMPLITUDE = 0.34;

export function createTreeMaterial(noiseTexture: Data3DTexture) {
  const material = new MeshStandardNodeMaterial({
    vertexColors: true,
    roughness: 0.88,
    metalness: 0.02
  });

  // インスタンス行列の Y 軸は木の高さと外向きの方向を含む。
  // 雲と同じ +Y 軸まわりの東向きの風。赤道で最も強く、極に向かうほど弱い。
  const matrix: Node = referenceAttribute("instanceMatrix", "mat4");
  const axis = (matrix as Node<"mat4">).mul(vec4(0, 1, 0, 0)).xyz.toConst();
  const up = axis.normalize().toConst();
  const east = vec3(axis.z, 0, axis.x.negate());

  // 経度を整数倍して継ぎ目をつなぎ、風のうねりに木ごとの小さな揺れを重ねる。
  const longitude = atan(up.x, up.z);
  const gust = time.mul(1.75).sub(longitude.mul(7)).add(up.y.mul(4)).sin();
  const flutter = time.mul(3.6).add(up.dot(vec3(83, 57, 109))).sin();
  const sway = gust.mul(0.05).add(flutter.mul(0.016)).add(0.025);
  const height = positionGeometry.y.clamp(0, 1);
  material.positionNode = positionLocal.add(east.mul(sway).mul(height.mul(height)));

  // 揺れる前のローカル座標で葉の模様を固定し、遠景では細かな陰影を弱める。
  const leafPosition = positionGeometry.mul(vec3(16, 34, 16));
  const detail = smoothstep(0.45, 1.6, leafPosition.fwidth().length()).oneMinus();
  const strength = attribute("leafMask", "float").mul(detail).mul(0.85);
  const noise = sampleSurfaceNoise(noiseTexture, leafPosition).rgb;
  const normal = normalWorldGeometry.add(noise.mul(strength));
  material.normalNode = transformNormalToView(normal).normalize();
  return material;
}

export function createWeedMaterial() {
  const material = new MeshStandardNodeMaterial({
    vertexColors: true,
    side: DoubleSide,
    roughness: 0.88,
    metalness: 0.02
  });
  const heightWeight = positionGeometry.y.clamp(0, 1);
  const bendWeight = heightWeight.mul(heightWeight);
  const params = attribute("weedParams", "vec2");
  const phase = time.mul(WEED_SWAY_SPEED).add(params.x);
  const sway = phase.sin().mul(WEED_SWAY_AMPLITUDE);
  const crossSway = phase
    .mul(1.37)
    .add(0.8)
    .sin()
    .mul(WEED_CROSS_SWAY_AMPLITUDE);

  // positionLocal はインスタンス変換済み。揺れには回転とスケールだけを適用する。
  const instanceMatrix: Node = referenceAttribute("instanceMatrix", "mat4");
  // Y=1 の花弁だけを茎の先端へ縮める。閉じた花は面積が 0 になる。
  const closed = positionGeometry.y.equal(1).select(params.y.oneMinus(), 0);
  const petals = vec3(positionGeometry.x, 0, positionGeometry.z).mul(closed);
  const delta = vec3(sway, 0, crossSway).mul(bendWeight).sub(petals);
  const offset = (instanceMatrix as Node<"mat4">).mul(vec4(delta, 0)).xyz;
  material.positionNode = positionLocal.add(offset);

  return material;
}
