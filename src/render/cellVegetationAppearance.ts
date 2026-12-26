import {
  Color,
  Euler,
  InstancedBufferAttribute,
  InstancedMesh,
  MathUtils,
  Matrix4,
  Quaternion,
  Vector3
} from "three/webgpu";

import type { RiverPaths } from "./RiverPaths";
import type { PlanetSurface } from "./PlanetSurface";
import type { Cell, CellFaceGeometry } from "../types";

interface VegetationIndicatorState {
  visibleTreeCount: number;
  heightScale: number;
  radiusScale: number;
  tint: Color;
}

interface NeighborInfluence {
  cellId: number;
  weight: number;
}

export interface CellVegetationLayout {
  cellScale: number;
  sizeUnit: number;
  slots: { direction: Vector3; rotation: Quaternion }[];
  grass: { height: number; brightness: number; phase: number; flowering: number }[];
  trees: {
    scale: Vector3;
    tint: Color;
    influences: NeighborInfluence[];
  }[];
}

const PENTAGON_SCALE = 0.9;
const MIN_VEGETATION_THRESHOLD = 0.01;
const TREE_VEGETATION_THRESHOLD = 0.22;
const MAX_TREES = 5;
const SPARSE_GRASS_COUNT = 4;
const UNDERGROWTH_COUNT = 6;
const TREE_SPREAD = 1.18 * 1.18;
const dryGrass = new Color("#ffd089");
const freshGrass = new Color("#9de5b0");
const grassTint = new Color();
const sparseTint = new Color("#ffe9ad");
const forestTint = new Color("#96eddc");
const treeTint = new Color();
const individualTint = new Color();
const WEED_PHASE_STEP = Math.PI * (3 - Math.sqrt(5));
const localUp = new Vector3(0, 1, 0);
const tempScale = new Vector3();
const tempWorldPosition = new Vector3();
const tempMatrix = new Matrix4();
const TREE_LAYOUTS: ReadonlyArray<{ x: number; z: number }> = [
  { x: 0, z: 0 },
  { x: 0.4, z: 0.2 },
  { x: -0.37, z: 0.26 },
  { x: 0.2, z: -0.4 },
  { x: -0.28, z: -0.34 }
];

export const TREE_INSTANCE_COUNT = TREE_LAYOUTS.length;
export const WEED_INSTANCE_COUNT = 54;

// 内接円内で候補を面積一様に取り、既存の株から最も離れた点を順に採用する。
// 表示数が少ないときも先頭の株だけでセル全体に散らばる。
function createGrassPositions() {
  const points: { x: number; z: number }[] = [];
  const candidates = 12;
  for (let i = 0; i < WEED_INSTANCE_COUNT; i++) {
    let best = { x: 0, z: 0 };
    let bestDistance = -1;
    for (let j = 0; j < candidates; j++) {
      const seed = 2 * (i * candidates + j) + 1;
      const radius = 0.92 * Math.sqrt(variation(seed));
      const angle = variation(seed + 1) * Math.PI * 2;
      const x = radius * Math.cos(angle), z = radius * Math.sin(angle);
      let nearest = Infinity;
      for (const point of points) {
        nearest = Math.min(nearest, (point.x - x) ** 2 + (point.z - z) ** 2);
      }
      if (nearest > bestDistance) {
        best = { x, z };
        bestDistance = nearest;
      }
    }
    points.push(best);
  }
  return points;
}

const weedSlots = createGrassPositions().map(({ x, z }, index) => {
  const yaw = Math.atan2(x, z);
  const lean = 0.12 + (index % 9) * 0.045;
  const local = new Quaternion().setFromEuler(new Euler(Math.cos(yaw) * lean, yaw, -Math.sin(yaw) * lean));
  return { x, z, local };
});

// 整数を [0, 1) に写す。描画順や他の乱数の消費に左右されない。
function variation(key: number) {
  let n = Math.imul(key ^ (key >>> 16), 0x7feb352d);
  n = Math.imul(n ^ (n >>> 15), 0x846ca68b);
  return ((n ^ (n >>> 16)) >>> 0) / 0x100000000;
}

interface VegetationSizeMetrics {
  baseHeight: number;
  baseRadius: number;
  layoutScale: number;
}

export function getVegetationIndicatorState(cell: Cell): VegetationIndicatorState {
  if (cell.vegetation < MIN_VEGETATION_THRESHOLD) {
    return {
      visibleTreeCount: 0,
      heightScale: 0,
      radiusScale: 0,
      tint: new Color("#000000")
    };
  }

  const vegetation = Math.max(0, Math.min(1, cell.vegetation));
  const visibleTreeCount = Math.min(
    MAX_TREES,
    1 + Math.floor(
      Math.pow((vegetation - MIN_VEGETATION_THRESHOLD) / (1 - MIN_VEGETATION_THRESHOLD), 0.9) *
        (MAX_TREES - 0.0001)
    )
  );
  const vigor = Math.pow(vegetation, 0.72);

  return {
    visibleTreeCount,
    heightScale: 0.48 + vigor * 0.78,
    radiusScale: 0.62 + vigor * 0.36,
    tint: dryGrass.clone().lerp(freshGrass, Math.min(1, cell.moisture * 1.3 + vigor * 0.35))
  };
}

export function getVegetationSizeMetrics(face: CellFaceGeometry): VegetationSizeMetrics {
  return {
    baseHeight: face.inradius * 1.45,
    baseRadius: face.inradius * 0.28,
    layoutScale: face.inradius * 0.92
  };
}

export function createCellVegetationLayout(
  face: CellFaceGeometry,
  cell: Cell,
  neighbors: CellFaceGeometry[] = []
): CellVegetationLayout {
  const normal = new Vector3(...face.normal).normalize();

  const cellScale = cell.isPentagon ? PENTAGON_SCALE : 1;
  const sizeUnit = getVegetationSizeMetrics(face).layoutScale / 0.92;
  const center = new Vector3(...face.center);
  const rotation = new Quaternion().setFromUnitVectors(localUp, normal);
  const cellNormal = localUp.clone().applyQuaternion(rotation);

  // 根元の方向と傾きは固定。標高編集時も半径だけを地表から取り直す。
  function place(x: number, z: number, local: Quaternion) {
    const direction = new Vector3(x * sizeUnit, 0, z * sizeUnit)
      .multiplyScalar(cellScale).applyQuaternion(rotation).add(center).normalize();
    const orientation = new Quaternion().setFromUnitVectors(cellNormal, direction).multiply(rotation).multiply(local);
    return { direction, rotation: orientation };
  }

  // 隣接 ID の並びは方角順ではないため、接平面上の方向から対応を求める。
  const adjacent = neighbors.map(neighbor => ({
    cellId: neighbor.cellId,
    direction: new Vector3(...neighbor.normal).projectOnPlane(normal).normalize()
  }));
  const angle = variation(cell.id + 1) * Math.PI * 2;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const trees: CellVegetationLayout["trees"] = [];
  const slots = TREE_LAYOUTS.map(({ x, z }, index) => {
    const seed = (cell.id * TREE_INSTANCE_COUNT + index + 1) * 8;
    const scale = new Vector3(
      0.85 + variation(seed) * 0.3,
      0.8 + variation(seed + 1) * 0.4,
      0.85 + variation(seed + 2) * 0.3
    );
    const warmth = (variation(seed + 3) - 0.5) * 0.44;
    const tint = new Color(1 + warmth, 1, 1 - warmth).multiplyScalar(0.9 + variation(seed + 4) * 0.2);

    // セル全体を回してから、内接円に収まる範囲で根元をずらす。
    const dx = (variation(seed + 5) - 0.5) * 0.2;
    const dz = (variation(seed + 6) - 0.5) * 0.2;
    const yaw = variation(seed + 7) * Math.PI * 2;
    const slot = place(
      (x * cos - z * sin + dx) * TREE_SPREAD, (x * sin + z * cos + dz) * TREE_SPREAD,
      new Quaternion().setFromAxisAngle(localUp, yaw)
    );

    // 中央の木は自セルだけで決める。外側の木は根元が向かう側の隣接セルを強く反映する。
    const influences: NeighborInfluence[] = [];
    if (index !== 0) {
      const outward = slot.direction.clone().projectOnPlane(normal).normalize();
      let total = 0;
      for (const { cellId, direction } of adjacent) {
        const weight = Math.max(0, outward.dot(direction)) ** 6;
        if (weight === 0) continue;
        influences.push({ cellId, weight });
        total += weight;
      }
      for (const influence of influences) influence.weight /= total;
    }
    trees.push({ scale, tint, influences });
    return slot;
  });

  // 群生の中心と株ごとの個体差は、植生の更新や表示順に左右されない。
  const patch = weedSlots[cell.id % WEED_INSTANCE_COUNT];
  const abundance = variation(cell.id + 103);
  const grass = weedSlots.map(({ x, z, local }, index) => {
    slots.push(place(x * cos - z * sin, x * sin + z * cos, local));
    const seed = cell.id * WEED_INSTANCE_COUNT + index;
    const distanceSq = (x - patch.x) ** 2 + (z - patch.z) ** 2;
    return {
      height: 0.7 + variation(seed) * 0.45,
      brightness: 0.74 + variation(seed + 72) * 0.52,
      phase: getWeedSwayPhase(cell.id, index),
      flowering: MathUtils.smoothstep(abundance - distanceSq * 0.65, 0.37, 0.62)
    };
  });
  return { cellScale, sizeUnit, slots, trees, grass };
}

function setInstanceTransform(
  mesh: InstancedMesh,
  index: number,
  layout: CellVegetationLayout,
  localScale: Vector3,
  tint: Color,
  slot: number,
  cellId: number,
  surface: Pick<PlanetSurface, "vegetationRadius">
) {
  const { direction, rotation } = layout.slots[slot];
  const radius = surface.vegetationRadius(cellId, slot, direction);
  tempWorldPosition.copy(direction).multiplyScalar(radius);
  tempScale.copy(localScale).multiplyScalar(layout.cellScale);
  tempMatrix.compose(tempWorldPosition, rotation, tempScale);
  mesh.setMatrixAt(index, tempMatrix);
  mesh.setColorAt(index, tint);
}

function canopyDensity(vegetation: number) {
  return Math.max(0, Math.min(1, (vegetation - TREE_VEGETATION_THRESHOLD) / 0.6));
}

export function syncPackedVegetationInstances(
  treeMesh: InstancedMesh,
  weedMesh: InstancedMesh,
  cells: Cell[],
  getLayout: (cellId: number) => CellVegetationLayout | undefined,
  surface: Pick<PlanetSurface, "vegetationRadius">,
  weedParams?: InstancedBufferAttribute,
  rivers?: Pick<RiverPaths, "bankDistance">
) {
  let treePackedIndex = 0;
  let weedPackedIndex = 0;

  for (const cell of cells) {
    const layout = getLayout(cell.id);
    if (!layout) {
      continue;
    }

    const state = getVegetationIndicatorState(cell);
    if (state.visibleTreeCount === 0) continue;
    const canopy = canopyDensity(cell.vegetation);
    const treeBaseHeight = layout.sizeUnit * 1.18;
    // 樹冠が疎林では離れ、密林では隣の木に重なる幅まで育つ。
    const treeBaseRadius = layout.sizeUnit * (0.26 + 0.48 * canopy);
    treeTint.copy(sparseTint).lerp(forestTint, canopy);
    const weedBaseHeight = layout.sizeUnit * 0.559;
    const weedBaseRadius = layout.sizeUnit * 0.095;

    for (let index = 0; index < TREE_INSTANCE_COUNT; index += 1) {
      const isVisible =
        cell.vegetation >= TREE_VEGETATION_THRESHOLD && index < state.visibleTreeCount;

      if (!isVisible) {
        continue;
      }

      const distance = rivers?.bankDistance(cell.id, layout.slots[index].direction) ?? Infinity;
      const growth = MathUtils.smoothstep(distance / layout.sizeUnit, 0.07, 0.32);
      if (growth === 0) continue;
      const tree = layout.trees[index];
      // 隣の樹冠が密な方向へ広げ、疎な方向では低くする。
      let edge = 0;
      for (const { cellId, weight } of tree.influences) {
        const neighbor = cells[cellId];
        edge += weight * (canopyDensity(neighbor.vegetation) - 0.5);
      }
      const height = treeBaseHeight * state.heightScale * (1 - index * 0.08) * (1 + 0.42 * edge);
      const radius = treeBaseRadius * state.radiusScale * (1 - index * 0.035) * (1 + 0.6 * edge);
      tempScale.set(radius, height, radius).multiply(tree.scale).multiplyScalar(growth);
      individualTint.copy(treeTint).multiply(tree.tint);

      setInstanceTransform(
        treeMesh,
        treePackedIndex,
        layout,
        tempScale,
        individualTint,
        index,
        cell.id,
        surface
      );
      treePackedIndex += 1;
    }

    // 草原で最も密になり、樹冠が広がると下草が減る。
    const visibleWeedCount = Math.round(canopy > 0
      ? MathUtils.lerp(WEED_INSTANCE_COUNT, UNDERGROWTH_COUNT, canopy)
      : MathUtils.lerp(SPARSE_GRASS_COUNT, WEED_INSTANCE_COUNT,
          MathUtils.smoothstep(cell.vegetation, MIN_VEGETATION_THRESHOLD, 0.19)));

    // 湿り気のある草地で花が開く。セルごとの群生位置は固定し、森では花を減らす。
    const bloom = MathUtils.smoothstep(cell.vegetation, 0.04, 0.19) *
      (1 - MathUtils.smoothstep(cell.vegetation, 0.38, 0.68)) *
      MathUtils.smoothstep(cell.moisture, 0.08, 0.24);
    const radius = weedBaseRadius * state.radiusScale;
    for (let index = 0; index < visibleWeedCount; index++) {
      const slot = TREE_INSTANCE_COUNT + index;
      const distance = rivers?.bankDistance(cell.id, layout.slots[slot].direction) ?? Infinity;
      const growth = MathUtils.smoothstep(distance / layout.sizeUnit, 0, 0.14);
      if (growth === 0) continue;
      const grass = layout.grass[index];
      tempScale.set(radius, weedBaseHeight * state.heightScale * grass.height, radius).multiplyScalar(growth);
      grassTint.copy(state.tint).multiplyScalar(grass.brightness);

      setInstanceTransform(
        weedMesh,
        weedPackedIndex,
        layout,
        tempScale,
        grassTint,
        slot,
        cell.id,
        surface
      );
      weedParams?.setXY(weedPackedIndex, grass.phase, bloom * grass.flowering);
      weedPackedIndex += 1;
    }
  }

  treeMesh.count = treePackedIndex;
  weedMesh.count = weedPackedIndex;
}

function getWeedSwayPhase(cellId: number, weedIndex: number) {
  const logicalWeedId = cellId * WEED_INSTANCE_COUNT + weedIndex;
  return (logicalWeedId * WEED_PHASE_STEP) % (Math.PI * 2);
}
