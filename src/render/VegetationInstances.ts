import {
  BoxGeometry,
  ConeGeometry,
  InstancedBufferAttribute,
  InstancedMesh,
  MeshStandardMaterial
} from "three/webgpu";

import type { PlanetSurface } from "./PlanetSurface";
import type { Cell } from "../types";
import {
  TREE_INSTANCE_COUNT,
  WEED_INSTANCE_COUNT,
  syncPackedVegetationInstances,
  type CellVegetationLayout
} from "./cellVegetationAppearance";
import { createWeedMaterial } from "./vegetationMaterial";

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

  private readonly treeGeometry = new ConeGeometry(1, 1, 5);
  private readonly treeMaterial = new MeshStandardMaterial({
    color: "#ffffff",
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
