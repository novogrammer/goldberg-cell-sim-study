import { MeshStandardNodeMaterial, type Data3DTexture, type Node } from "three/webgpu";
import {
  attribute,
  color,
  float,
  mix,
  smoothstep,
  normalLocal,
  positionLocal,
  positionViewDirection,
  positionWorld,
  time,
  transformNormalToView,
  varying,
  vec3
} from "three/tsl";
import { SUN_POSITION } from "../sim/goldberg";
import { sampleSurfaceNoise } from "./surfaceNoise";

const LAND_SURFACE_ROUGHNESS = 0.66;
const WATER_SURFACE_ROUGHNESS = 0.30;

// 水面と地表が交差する三角形だけで、交差線までの距離を画素単位で近似する。
function shoreBand(gap: Node<"float">, width: number) {
  const side = varying(gap.sign());
  const crossing = side.fwidth().greaterThan(0.0001);
  const distance = gap.abs().div(gap.fwidth().max(0.000001));
  return crossing.select(smoothstep(0, width, distance).oneMinus(), float(0));
}

export function createLandSurfaceMaterial(noiseTexture: Data3DTexture) {
  const material = new MeshStandardNodeMaterial({
    color: "#ffffff",
    vertexColors: true,
    roughness: LAND_SURFACE_ROUGHNESS,
    metalness: 0.08
  });
  const cover = attribute("groundCover", "vec2");
  const broad = sampleSurfaceNoise(noiseTexture, positionLocal.mul(4.4)).a
    .add(sampleSurfaceNoise(noiseTexture, positionLocal.mul(17.6)).a.mul(0.3025));
  const patch = sampleSurfaceNoise(noiseTexture, positionLocal.mul(42)).a;
  const landShade = broad.mul(0.72).add(patch.mul(0.28)).mul(0.36).add(0.96);

  // 草の粒が画素より小さくなる遠景では、色むらを残して細かい凹凸を弱める。
  const grainPosition = positionLocal.mul(370);
  const detail = smoothstep(0.45, 1.6, grainPosition.fwidth().length()).oneMinus();
  const grain = sampleSurfaceNoise(noiseTexture, grainPosition).rgb.mul(detail);
  const density = smoothstep(0.01, 0.22, cover.x);
  const mask = smoothstep(0.05, 0.9, density.add(patch.mul(0.85)).add(grain.x.mul(0.35))).mul(density);
  const tint = mix(vec3(1.58, 1.30, 0.48), vec3(0.57, 1.42, 0.52), smoothstep(0.08, 0.58, cover.y));
  const grass = tint.mul(grain.x.mul(0.66).add(patch.mul(0.37)).add(1));
  const bank = shoreBand(attribute("shore", "vec4").x, 2.8);
  const wetSoil = mix(vec3(1), vec3(0.52, 0.56, 0.59), bank);
  material.colorNode = color(mix(vec3(1), grass, mask).mul(landShade).mul(wetSoil));
  const normal = normalLocal.normalize().add(grain.mul(mask.mul(0.35)));
  material.normalNode = transformNormalToView(normal).normalize();

  return material;
}

// 半周期ずらした 2 つの参照位置を交互に戻し、蛇行部分での伸びを抑える。
function riverRipples(texture: Data3DTexture) {
  const flow = attribute("riverFlow", "vec4");
  const direction = flow.xyz.normalize();
  const noiseScale = 160;
  const cycleRate = 0.8;
  const point = positionLocal.mul(noiseScale);
  const phase = time.mul(cycleRate).fract();
  const shifted = phase.add(0.5).fract();
  // 周期は全球共通。移動距離だけを変え、水位が変わっても経過時間に比例する位相の飛びを防ぐ。
  const travel = flow.xyz.mul(noiseScale / cycleRate);
  const a = sampleSurfaceNoise(texture, point.sub(travel.mul(phase.sub(0.5))));
  const b = sampleSurfaceNoise(texture, point.sub(travel.mul(shifted.sub(0.5))).add(vec3(3, 7, 11)));
  const noise = mix(a, b, phase.mul(2).sub(1).abs());
  const detail = smoothstep(0.45, 1.25, point.fwidth().length()).oneMinus();
  const strength = flow.w.mul(detail);
  const across = normalLocal.cross(direction).normalize();
  return {
    slope: direction.mul(noise.x.mul(0.22)).add(across.mul(noise.y.mul(0.11))).mul(strength),
    shade: noise.a.mul(strength).mul(0.4).add(1)
  };
}

export function createWaterSurfaceMaterial(riverNoise?: Data3DTexture) {
  const material = new MeshStandardNodeMaterial({
    color: "#ffffff",
    roughness: WATER_SURFACE_ROUGHNESS,
    metalness: 0
  });
  const baseNormal = normalLocal.normalize();
  const shore = attribute("shore", "vec4");
  const depth = shore.y.max(0);
  // 浅瀬では波の勾配と明暗を一緒に弱め、水底と岸の色を残す。
  const waveStrength = mix(float(0.18), float(1), smoothstep(0, 0.07, depth));
  let waveShade = mix(float(1), createWaterShade(positionLocal), waveStrength);
  const basisSign = baseNormal.z.greaterThanEqual(0).select(float(1), float(-1));
  const basisA = float(-1).div(basisSign.add(baseNormal.z));
  const basisB = baseNormal.x.mul(baseNormal.y).mul(basisA);
  const tangent = vec3(
    baseNormal.x.mul(baseNormal.x).mul(basisSign).mul(basisA).add(1),
    basisSign.mul(basisB),
    basisSign.mul(baseNormal.x).negate()
  ).normalize();
  const bitangent = vec3(
    basisB,
    baseNormal.y.mul(baseNormal.y).mul(basisA).add(basisSign),
    baseNormal.y.negate()
  ).normalize();
  const sampleOffset = 0.02;
  const tangentSlope = createWaterHeight(positionLocal.add(tangent.mul(sampleOffset)))
    .sub(createWaterHeight(positionLocal.sub(tangent.mul(sampleOffset))))
    .div(sampleOffset * 2);
  const bitangentSlope = createWaterHeight(positionLocal.add(bitangent.mul(sampleOffset)))
    .sub(createWaterHeight(positionLocal.sub(bitangent.mul(sampleOffset))))
    .div(sampleOffset * 2);
  const localWaveNormal = vec3(
    tangentSlope.negate().mul(waveStrength),
    bitangentSlope.negate().mul(waveStrength),
    1
  ).normalize();
  let waveNormal = tangent.mul(localWaveNormal.x)
    .add(bitangent.mul(localWaveNormal.y))
    .add(baseNormal.mul(localWaveNormal.z))
    .normalize();

  if (riverNoise) {
    const ripple = riverRipples(riverNoise);
    waveNormal = waveNormal.add(ripple.slope).normalize();
    waveShade = waveShade.mul(ripple.shade);
  }

  const bed = attribute("bedColor", "vec3");
  const emerald = color(0x68dcbc);
  const turquoise = color(0x249eb1);
  const deep = color(0x0b597b);
  const shallows = mix(emerald, turquoise, smoothstep(0.01, 0.07, depth));
  const water = mix(shallows, deep, smoothstep(0.05, 0.20, depth)).mul(shore.w);
  // 極浅部では地表の頂点色を残し、砂から岩への変化は地質に合わせる。
  const bottom = mix(bed, water, smoothstep(0, 0.025, depth).mul(0.72).add(0.28));
  const bank = mix(color(0xffe4ae), color(0xb6beb6), smoothstep(0.25, 0.8, shore.z));
  const edge = shoreBand(shore.x, 2.4);
  material.colorNode = color(mix(bottom, bank, edge.mul(0.68)).mul(waveShade));
  // 斜光で岸の草木の影が長く伸びても水深の色を残す。
  material.receivedShadowNode = (shadow = float(1)) => shadow.mul(0.55).add(0.45);
  const viewNormal = transformNormalToView(waveNormal).normalize();
  material.normalNode = viewNormal;

  // 太陽の鏡面反射は標準材質に任せ、空からの反射だけを Schlick 近似で加える。
  const facing = viewNormal.dot(positionViewDirection).clamp(0, 1);
  const fresnel = facing.oneMinus().pow(5).mul(0.98).add(0.02);
  const sunHeight = positionWorld.normalize().dot(vec3(...SUN_POSITION).normalize());
  const daylight = smoothstep(-0.14, 0.35, sunHeight);
  const sky = mix(color(0xf6b281), color(0x80c6f3), smoothstep(-0.02, 0.28, sunHeight));
  const reflection = sky.mul(daylight).mul(fresnel).mul(shore.w).mul(0.55);
  material.emissiveNode = reflection;

  if (riverNoise) {
    // x は水面全体で 0、水際から外縁へ 1 まで増える。y は河口での減衰。
    const bank = attribute("bank", "vec2");
    const onBank = bank.x.max(0).sign();
    const soil = mix(color(0x805d38), color(0x514331), smoothstep(0.15, 0.55, shore.z));
    const earth = mix(soil, color(0x666660), smoothstep(0.55, 0.85, shore.z));
    material.colorNode = color(mix(material.colorNode, earth, onBank));
    material.normalNode = mix(viewNormal, transformNormalToView(baseNormal).normalize(), onBank);
    material.roughnessNode = mix(float(WATER_SURFACE_ROUGHNESS), float(0.88), onBank);
    material.emissiveNode = reflection.mul(onBank.oneMinus());
    // 水面は不透明のまま、外縁に向かって地表を透かす。
    material.transparent = true;
    const coverage = smoothstep(0, 1, bank.x.oneMinus().mul(bank.y)).mul(0.85);
    material.opacityNode = mix(float(1), coverage, onBank);
  }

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
