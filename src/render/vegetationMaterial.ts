import { MeshStandardNodeMaterial, type Node } from "three/webgpu";
import {
  atan,
  attribute,
  positionGeometry,
  positionLocal,
  referenceAttribute,
  time,
  vec3,
  vec4
} from "three/tsl";

const WEED_SWAY_SPEED = 1.65;
const WEED_SWAY_AMPLITUDE = 0.82;
const WEED_CROSS_SWAY_AMPLITUDE = 0.34;

export function createTreeMaterial() {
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
  return material;
}

export function createWeedMaterial() {
  const material = new MeshStandardNodeMaterial({
    color: "#ffffff",
    roughness: 0.88,
    metalness: 0.02
  });
  const heightWeight = positionGeometry.y.clamp(0, 1);
  // 密集した草の根元では空からの光が遮られる。
  material.colorNode = vec3(heightWeight.mul(0.65).add(0.55));
  const bendWeight = heightWeight.mul(heightWeight);
  const phase = time.mul(WEED_SWAY_SPEED).add(attribute("weedPhase", "float"));
  const sway = phase.sin().mul(WEED_SWAY_AMPLITUDE);
  const crossSway = phase
    .mul(1.37)
    .add(0.8)
    .sin()
    .mul(WEED_CROSS_SWAY_AMPLITUDE);

  // positionLocal はインスタンス変換済み。揺れには回転とスケールだけを適用する。
  const instanceMatrix: Node = referenceAttribute("instanceMatrix", "mat4");
  const offset = (instanceMatrix as Node<"mat4">).mul(vec4(sway, 0, crossSway, 0)).xyz;
  material.positionNode = positionLocal.add(offset.mul(bendWeight));

  return material;
}
