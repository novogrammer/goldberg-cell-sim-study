import {
  BoxGeometry,
  Color,
  CylinderGeometry,
  Float32BufferAttribute,
  IcosahedronGeometry,
  InstancedBufferAttribute,
  InstancedMesh,
  MeshStandardMaterial
} from "three/webgpu";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

import type { PlanetSurface } from "./PlanetSurface";
import type { Cell } from "../types";
import {
  TREE_INSTANCE_COUNT,
  WEED_INSTANCE_COUNT,
  syncPackedVegetationInstances,
  type CellVegetationLayout
} from "./cellVegetationAppearance";
import { createWeedMaterial } from "./vegetationMaterial";

// 地表を Y=0 に揃え、斜面で幹の根元が浮かないように少し埋める。
function createBroadleafGeometry() {
  const trunk = new CylinderGeometry(0.09, 0.15, 0.64, 5, 1, true)
    .translate(0, 0.24, 0).toNonIndexed();
  const parts = [
    trunk,
    new IcosahedronGeometry().rotateZ(0.25).scale(0.75, 0.32, 0.79).translate(0.04, 0.69, 0),
    new IcosahedronGeometry().rotateY(0.6).scale(0.65, 0.25, 0.65).translate(-0.45, 0.59, 0.25),
    new IcosahedronGeometry().rotateX(0.5).scale(0.58, 0.23, 0.65).translate(0.44, 0.54, -0.31)
  ];
  const geometry = mergeGeometries(parts);
  geometry.deleteAttribute("uv");
  const position = geometry.getAttribute("position");
  const colors = new Float32BufferAttribute(position.count * 3, 3);
  const trunkCount = trunk.getAttribute("position").count;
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
  private readonly treeMaterial = new MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.88,
    metalness: 0.02
  });
  private readonly weedGeometry = new BoxGeometry(1, 1, 0.2, 1, 4, 1)
    .translate(0, 0.5, 0);
  private readonly weedMaterial = createWeedMaterial();
  private readonly weedPhaseAttribute: InstancedBufferAttribute;

  constructor(maxCellCount: number) {
    const treeCapacity = maxCellCount * TREE_INSTANCE_COUNT;
    const weedCapacity = maxCellCount * WEED_INSTANCE_COUNT;

    this.weedPhaseAttribute = new InstancedBufferAttribute(
      new Float32Array(weedCapacity),
      1
    );
    this.weedGeometry.setAttribute("weedPhase", this.weedPhaseAttribute);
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
    surface: Pick<PlanetSurface, "vegetationRadius">
  ) {
    syncPackedVegetationInstances(
      this.treeMesh,
      this.weedMesh,
      cells,
      getLayout,
      surface,
      this.weedPhaseAttribute
    );
    for (const mesh of [this.treeMesh, this.weedMesh]) {
      markVisibleRange(mesh.instanceMatrix, mesh.count);
      if (mesh.instanceColor) markVisibleRange(mesh.instanceColor, mesh.count);
    }
    markVisibleRange(this.weedPhaseAttribute, this.weedMesh.count);
  }

  dispose() {
    this.treeGeometry.dispose();
    this.treeMaterial.dispose();
    this.weedGeometry.dispose();
    this.weedMaterial.dispose();
  }
}
