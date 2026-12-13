import { MeshStandardNodeMaterial, type Data3DTexture, type Node } from "three/webgpu";
import {
  attribute,
  color,
  float,
  mix,
  smoothstep,
  normalWorldGeometry,
  positionWorld,
  time,
  transformNormalToView,
  vec3
} from "three/tsl";
import { sampleSurfaceNoise } from "./surfaceNoise";

const LAND_SURFACE_ROUGHNESS = 0.66;
const WATER_SURFACE_ROUGHNESS = 0.15;

export function createLandSurfaceMaterial(noiseTexture: Data3DTexture) {
  const material = new MeshStandardNodeMaterial({
    color: "#ffffff",
    vertexColors: true,
    roughness: LAND_SURFACE_ROUGHNESS,
    metalness: 0.08
  });
  const cover = attribute("groundCover", "vec2");
  const broad = sampleSurfaceNoise(noiseTexture, positionWorld.mul(4.4)).a
    .add(sampleSurfaceNoise(noiseTexture, positionWorld.mul(17.6)).a.mul(0.3025));
  const patch = sampleSurfaceNoise(noiseTexture, positionWorld.mul(42)).a;
  const landShade = broad.mul(0.72).add(patch.mul(0.28)).mul(0.36).add(0.96);

  // 草の粒が画素より小さくなる遠景では、色むらを残して細かい凹凸を弱める。
  const grainPosition = positionWorld.mul(370);
  const detail = smoothstep(0.45, 1.6, grainPosition.fwidth().length()).oneMinus();
  const grain = sampleSurfaceNoise(noiseTexture, grainPosition).rgb.mul(detail);
  const density = smoothstep(0.01, 0.22, cover.x);
  const mask = smoothstep(0.05, 0.9, density.add(patch.mul(0.85)).add(grain.x.mul(0.35))).mul(density);
  const tint = mix(vec3(1.58, 1.30, 0.48), vec3(0.57, 1.42, 0.52), smoothstep(0.08, 0.58, cover.y));
  const grass = tint.mul(grain.x.mul(0.66).add(patch.mul(0.37)).add(1));
  material.colorNode = color(mix(vec3(1), grass, mask).mul(landShade));
  const normal = normalWorldGeometry.normalize().add(grain.mul(mask.mul(0.35)));
  material.normalNode = transformNormalToView(normal).normalize();

  return material;
}

export function createWaterSurfaceMaterial() {
  const material = new MeshStandardNodeMaterial({
    color: "#ffffff",
    vertexColors: true,
    roughness: WATER_SURFACE_ROUGHNESS,
    metalness: 0.08
  });
  const baseWorldNormal = normalWorldGeometry.normalize();
  const waveShade = createWaterShade(positionWorld);
  const basisSign = baseWorldNormal.z.greaterThanEqual(0).select(float(1), float(-1));
  const basisA = float(-1).div(basisSign.add(baseWorldNormal.z));
  const basisB = baseWorldNormal.x.mul(baseWorldNormal.y).mul(basisA);
  const tangentWorld = vec3(
    baseWorldNormal.x.mul(baseWorldNormal.x).mul(basisSign).mul(basisA).add(1),
    basisSign.mul(basisB),
    basisSign.mul(baseWorldNormal.x).negate()
  ).normalize();
  const bitangentWorld = vec3(
    basisB,
    baseWorldNormal.y.mul(baseWorldNormal.y).mul(basisA).add(basisSign),
    baseWorldNormal.y.negate()
  ).normalize();
  const sampleOffset = 0.02;
  const tangentSlope = createWaterHeight(positionWorld.add(tangentWorld.mul(sampleOffset)))
    .sub(createWaterHeight(positionWorld.sub(tangentWorld.mul(sampleOffset))))
    .div(sampleOffset * 2);
  const bitangentSlope = createWaterHeight(positionWorld.add(bitangentWorld.mul(sampleOffset)))
    .sub(createWaterHeight(positionWorld.sub(bitangentWorld.mul(sampleOffset))))
    .div(sampleOffset * 2);
  const localWaveNormal = vec3(
    tangentSlope.negate(),
    bitangentSlope.negate(),
    1
  ).normalize();
  const waveWorldNormal = tangentWorld.mul(localWaveNormal.x)
    .add(bitangentWorld.mul(localWaveNormal.y))
    .add(baseWorldNormal.mul(localWaveNormal.z))
    .normalize();

  material.colorNode = color(vec3(waveShade));
  // 斜光で岸の草木の影が長く伸びても水深の色を残す。
  material.receivedShadowNode = (shadow = float(1)) => shadow.mul(0.55).add(0.45);
  material.normalNode = transformNormalToView(waveWorldNormal).normalize();

  return material;
}

function createWaterHeight(positionNode: Node<"vec3">) {
  const phase = time.mul(1.35);
  const swell = positionNode.x.mul(12.6)
    .add(positionNode.z.mul(6.2))
    .add(phase)
    .sin();
  const crossWave = positionNode.x.mul(-9.4)
    .add(positionNode.y.mul(11.2))
    .add(phase.mul(1.7))
    .sin();
  const ripple = positionNode.y.mul(18.4)
    .add(positionNode.z.mul(-14.6))
    .add(phase.mul(2.4))
    .sin();

  return swell.mul(0.0032)
    .add(crossWave.mul(0.0019))
    .add(ripple.mul(0.0009));
}

function createWaterShade(positionNode: Node<"vec3">) {
  const phase = time.mul(1.05);
  const bandA = positionNode.x.mul(10.8)
    .add(positionNode.z.mul(-7.2))
    .add(phase)
    .sin();
  const bandB = positionNode.y.mul(15.6)
    .add(positionNode.x.mul(5.4))
    .add(phase.mul(1.6))
    .sin();

  return bandA.mul(0.05).add(bandB.mul(0.025)).add(1);
}
