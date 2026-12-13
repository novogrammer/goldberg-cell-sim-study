import { MeshStandardNodeMaterial, type Node } from "three/webgpu";
import {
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
