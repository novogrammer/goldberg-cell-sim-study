import {
  BufferGeometry,
  Color,
  CylinderGeometry,
  type Data3DTexture,
  Float32BufferAttribute,
  IcosahedronGeometry,
  InstancedBufferAttribute,
  InstancedMesh
} from "three/webgpu";
import { mergeGeometries, mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";

import type { RiverPaths } from "./RiverPaths";
import type { PlanetSurface } from "./PlanetSurface";
import type { Cell } from "../types";
import {
  TREE_INSTANCE_COUNT,
  WEED_INSTANCE_COUNT,
  syncPackedVegetationInstances,
  type CellVegetationLayout
} from "./cellVegetationAppearance";
import { createTreeMaterial, createWeedMaterial } from "./vegetationMaterial";

function crownRandom(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
}

function createCrownLobe(seed: number) {
  const random = crownRandom(seed);
  const sphere = new IcosahedronGeometry(1, 1);
  // UV の継ぎ目でも位置を共有し、変形後に隙間ができないようにする。
  sphere.deleteAttribute("uv");
  sphere.deleteAttribute("normal");
  const geometry = mergeVertices(sphere);
  const position = geometry.getAttribute("position");
  for (let i = 0; i < position.count; i++) {
    // 樹冠の塊ごとに固定した乱数で、半径を ±18% 変える。
    const radius = 0.82 + 0.36 * random();
    position.setXYZ(i, position.getX(i) * radius, position.getY(i) * radius, position.getZ(i) * radius);
  }
  geometry.computeVertexNormals();
  return geometry;
}

// 地表を Y=0 に揃え、斜面で幹の根元が浮かないように少し埋める。
function createBroadleafGeometry() {
  const trunk = new CylinderGeometry(0.09, 0.15, 0.64, 5, 1, true)
    .translate(0, 0.24, 0);
  trunk.deleteAttribute("uv");
  const parts = [
    trunk,
    createCrownLobe(1).rotateZ(0.25).scale(0.75, 0.32, 0.79).translate(0.04, 0.69, 0),
    createCrownLobe(2).rotateY(0.6).scale(0.65, 0.25, 0.65).translate(-0.45, 0.59, 0.25),
    createCrownLobe(3).rotateX(0.5).scale(0.58, 0.23, 0.65).translate(0.44, 0.54, -0.31)
  ];
  const geometry = mergeGeometries(parts);
  const position = geometry.getAttribute("position");
  const colors = new Float32BufferAttribute(position.count * 3, 3);
  const trunkCount = trunk.getAttribute("position").count;
  const leafMask = new Float32BufferAttribute(position.count, 1);
  leafMask.array.fill(1, trunkCount);
  geometry.setAttribute("leafMask", leafMask);
  const bark = new Color("#89532e");
  const shade = new Color("#215439");
  const sunlit = new Color("#c0df63");
  const leaf = new Color();
  for (let i = 0; i < position.count; i++) {
    const height = Math.max(0, Math.min(1, (position.getY(i) - 0.38) / 0.62));
    const color = i < trunkCount ? bark : leaf.copy(shade).lerp(sunlit, height ** 1.5);
    colors.setXYZ(i, color.r, color.g, color.b);
  }
  geometry.setAttribute("color", colors);
  return geometry;
}

// 一株の葉は根元と中ほどに幅を持たせ、先端を外側に反らせる。
function createGrassGeometry() {
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const root = new Color("#465330");
  const blade = new Color("#a4c955");
  const tip = new Color("#eff787");
  const center = new Color("#ff9612");
  const petal = new Color("#fffde5");
  function vertex(x: number, y: number, z: number, color: Color) {
    positions.push(x, y, z);
    colors.push(color.r, color.g, color.b);
    return positions.length / 3 - 1;
  }

  for (let i = 0; i < 6; i++) {
    const angle = i * Math.PI * 2 / 5;
    const x = Math.cos(angle), z = Math.sin(angle);
    const stem = i === 5;
    const spread = stem ? 0 : (1.28 + (i % 3) * 0.33) * 1.2;
    const height = stem ? 1 : 0.55 + (i * 3 % 5) * 0.08;
    const width = stem ? 0.11 : 0.30;
    const a = vertex(-z * width, 0, x * width, root);
    const b = vertex(z * width, 0, -x * width, root);
    const c = vertex(x * spread * 0.34 - z * width, height * 0.65, z * spread * 0.34 + x * width, blade);
    const d = vertex(x * spread * 0.34 + z * width, height * 0.65, z * spread * 0.34 - x * width, blade);
    const end = vertex(x * spread, height, z * spread, tip);
    indices.push(a, b, c, b, d, c, c, d, end);
  }

  // 花は茎の先端と同じ高さに置き、開花量に応じてシェーダーで広げる。
  const core = vertex(0, 1, 0, center);
  for (let i = 0; i < 5; i++) {
    const angle = -i * Math.PI * 2 / 5;
    const a = vertex(Math.cos(angle - 0.49), 1, Math.sin(angle - 0.49), petal);
    const b = vertex(Math.cos(angle + 0.49), 1, Math.sin(angle + 0.49), petal);
    const end = vertex(1.36 * Math.cos(angle), 1, 1.36 * Math.sin(angle), petal);
    indices.push(core, b, a, a, b, end);
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function createInstanceColor(capacity: number) {
  return new InstancedBufferAttribute(
    new Float32Array(capacity * 3).fill(1),
    3
  );
}

// WebGPU では DynamicDrawUsage が毎フレーム転送を招くため、同期時だけ更新を通知する。
function markVisibleRange(attribute: InstancedBufferAttribute, count: number) {
  if (count === 0) return;
  attribute.clearUpdateRanges();
  attribute.addUpdateRange(0, count * attribute.itemSize);
  attribute.needsUpdate = true;
}

export class VegetationInstances {
  readonly treeMesh: InstancedMesh;
  readonly weedMesh: InstancedMesh;

  private readonly treeGeometry = createBroadleafGeometry();
  private readonly treeMaterial;
  private readonly weedGeometry = createGrassGeometry();
  private readonly weedMaterial = createWeedMaterial();
  private readonly weedParams: InstancedBufferAttribute;

  constructor(maxCellCount: number, noiseTexture: Data3DTexture) {
    this.treeMaterial = createTreeMaterial(noiseTexture);
    const treeCapacity = maxCellCount * TREE_INSTANCE_COUNT;
    const weedCapacity = maxCellCount * WEED_INSTANCE_COUNT;

    this.weedParams = new InstancedBufferAttribute(
      new Float32Array(weedCapacity * 2),
      2
    );
    this.weedGeometry.setAttribute("weedParams", this.weedParams);
    this.treeMesh = new InstancedMesh(
      this.treeGeometry,
      this.treeMaterial,
      treeCapacity
    );
    this.weedMesh = new InstancedMesh(
      this.weedGeometry,
      this.weedMaterial,
      weedCapacity
    );
    this.treeMesh.instanceColor = createInstanceColor(treeCapacity);
    this.weedMesh.instanceColor = createInstanceColor(weedCapacity);
    this.treeMesh.count = 0;
    this.weedMesh.count = 0;
  }

  sync(
    cells: Cell[],
    getLayout: (cellId: number) => CellVegetationLayout | undefined,
    surface: Pick<PlanetSurface, "vegetationRadius">,
    rivers?: Pick<RiverPaths, "bankDistance">
  ) {
    syncPackedVegetationInstances(
      this.treeMesh,
      this.weedMesh,
      cells,
      getLayout,
      surface,
      this.weedParams,
      rivers
    );
    for (const mesh of [this.treeMesh, this.weedMesh]) {
      markVisibleRange(mesh.instanceMatrix, mesh.count);
      if (mesh.instanceColor) markVisibleRange(mesh.instanceColor, mesh.count);
    }
    markVisibleRange(this.weedParams, this.weedMesh.count);
  }

  dispose() {
    this.treeGeometry.dispose();
    this.treeMaterial.dispose();
    this.weedGeometry.dispose();
    this.weedMaterial.dispose();
  }
}
