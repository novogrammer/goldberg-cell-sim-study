import {
  BoxGeometry,
  Data3DTexture,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  Quaternion,
  Vector3
} from "three/webgpu";
import { describe, expect, it } from "vitest";

import {
  createCellVegetationLayout,
  getVegetationIndicatorState,
  getVegetationSizeMetrics,
  syncPackedVegetationInstances,
  TREE_INSTANCE_COUNT,
  WEED_INSTANCE_COUNT
} from "./cellVegetationAppearance";
import { PlanetSurface } from "./PlanetSurface";
import { SOIL_RETENTION } from "../sim/surfaceWater";
import { createGoldbergMesh } from "../sim/goldberg";
import type { Cell, CellFaceGeometry } from "../types";

function createCell(overrides: Partial<Cell> = {}): Cell {
  return {
    id: 0,
    neighbors: [1, 2, 3, 4, 5, 6],
    neighborCount: 6,
    isPentagon: false,
    elevation: 0.5,
    baseFertility: 0.5,
    fertility: 0.5,
    geology: 0.5,
    sunlight: 1,
    area: 1,
    windInflows: [],
    cloudCover: 0,
    nextCloudCover: 0,
    rainfall: 0,
    surfaceOutflow: null,
    waterVapor: 0,
    nextWaterVapor: 0,
    moisture: 0.5,
    waterVolume: 0.005,
    nextMoisture: 0.5,
    vegetation: 0,
    nextVegetation: 0,
    ...overrides
  };
}

function createFace(overrides: Partial<CellFaceGeometry> = {}): CellFaceGeometry {
  return {
    cellId: 0,
    vertexIndices: [0, 1, 2, 3, 4, 5],
    center: [0, 0, 1.12],
    normal: [0, 0, 1],
    tangent: [1, 0, 0],
    bitangent: [0, 1, 0],
    inradius: 0.08,
    circumradius: 0.1,
    ...overrides
  };
}

function createVegetationTestMesh(capacity: number) {
  return new InstancedMesh(new BoxGeometry(1, 1, 1), new MeshBasicMaterial(), capacity);
}

const surface = { vegetationRadius: () => 1.12 };

describe("cellVegetationAppearance", () => {
  it("植生量と水分が同じなら水深で表示を変えない", () => {
    const cell = createCell({ vegetation: 1 });
    expect(getVegetationIndicatorState({ ...cell, waterVolume: cell.area * (SOIL_RETENTION + 0.1) }))
      .toEqual(getVegetationIndicatorState(cell));
  });

  it("vegetation が高いほど木の本数と植生のスケールを増やす", () => {
    const sparse = getVegetationIndicatorState(createCell({ vegetation: 0.1 }));
    const dense = getVegetationIndicatorState(createCell({ vegetation: 0.9 }));

    expect(sparse.visibleTreeCount).toBeGreaterThan(0);
    expect(dense.visibleTreeCount).toBeGreaterThan(sparse.visibleTreeCount);
    expect(dense.heightScale).toBeGreaterThan(sparse.heightScale);
    expect(dense.radiusScale).toBeGreaterThan(sparse.radiusScale);
  });

  it("大きいセルほど植生オブジェクトの基準サイズも大きくする", () => {
    const small = getVegetationSizeMetrics(createFace({ inradius: 0.08 }));
    const large = getVegetationSizeMetrics(createFace({ inradius: 0.21 }));

    expect(large.baseHeight).toBeGreaterThan(small.baseHeight);
    expect(large.baseRadius).toBeGreaterThan(small.baseRadius);
    expect(large.layoutScale).toBeGreaterThan(small.layoutScale);
  });

  it("frequency=3 のメッシュでは frequency=10 より大きい植生サイズを使う", () => {
    const coarseMesh = createGoldbergMesh(3);
    const denseMesh = createGoldbergMesh(10);
    const coarseFace = coarseMesh.geometry.faces.find((face) => !coarseMesh.cells[face.cellId].isPentagon);
    const denseFace = denseMesh.geometry.faces.find((face) => !denseMesh.cells[face.cellId].isPentagon);

    expect(coarseFace).toBeDefined();
    expect(denseFace).toBeDefined();

    const coarseMetrics = getVegetationSizeMetrics(coarseFace!);
    const denseMetrics = getVegetationSizeMetrics(denseFace!);

    expect(coarseMetrics.baseHeight).toBeGreaterThan(denseMetrics.baseHeight);
    expect(coarseMetrics.baseRadius).toBeGreaterThan(denseMetrics.baseRadius);
    expect(coarseMetrics.layoutScale).toBeGreaterThan(denseMetrics.layoutScale);
  });

  it("vegetation が 0 のセルは tree / weed の count に含めない", () => {
    const treeMesh = createVegetationTestMesh(TREE_INSTANCE_COUNT);
    const weedMesh = createVegetationTestMesh(WEED_INSTANCE_COUNT);
    const cell = createCell({ vegetation: 0 });
    const face = createFace();
    const layouts = new Map([[cell.id, createCellVegetationLayout(face, cell)]]);

    syncPackedVegetationInstances(
      treeMesh,
      weedMesh,
      [cell],
      (cellId) => layouts.get(cellId),
      surface
    );

    expect(treeMesh.count).toBe(0);
    expect(weedMesh.count).toBe(0);
  });

  it("草は裸地から草原にかけて増え、樹冠が広がると減る", () => {
    const trees = createVegetationTestMesh(TREE_INSTANCE_COUNT);
    const grass = createVegetationTestMesh(WEED_INSTANCE_COUNT);
    const cell = createCell();
    const layout = createCellVegetationLayout(createFace(), cell);
    const counts = [0.009, 0.01, 0.1, 0.19, 0.22, 0.52, 0.82, 1].map(vegetation => {
      cell.vegetation = vegetation;
      syncPackedVegetationInstances(trees, grass, [cell], () => layout, surface);
      return grass.count;
    });
    expect(counts).toEqual([0, 4, 29, 54, 54, 30, 6, 6]);
  });

  it("五角形と六角形の草が内接円内で外側にも広がり、成長しても根元が動かない", () => {
    const mesh = createGoldbergMesh(3);
    for (const pentagon of [true, false]) {
      const cell = mesh.cells.find(c => c.isPentagon === pentagon)!;
      const face = mesh.geometry.faces[cell.id];
      const center = new Vector3(...face.center);
      const normal = new Vector3(...face.normal);
      const layout = createCellVegetationLayout(face, cell);
      const regrown = createCellVegetationLayout(face, { ...cell, vegetation: 0.2 });
      const roots = layout.slots.slice(TREE_INSTANCE_COUNT);
      expect(roots).toEqual(regrown.slots.slice(TREE_INSTANCE_COUNT));
      const distances = roots.map(({ direction }) => {
        const root = direction.clone().multiplyScalar(center.dot(normal) / direction.dot(normal));
        return root.distanceTo(center) / (face.inradius * layout.cellScale);
      });
      expect(Math.max(...distances)).toBeLessThan(1);
      expect(distances.filter(r => r > 0.75).length).toBeGreaterThan(WEED_INSTANCE_COUNT / 3);
      expect(distances.some(r => r < 0.25)).toBe(true);
    }
  });

  it("高 vegetation の land セルは visible 本数だけ count を増やす", () => {
    const treeMesh = createVegetationTestMesh(TREE_INSTANCE_COUNT * 2);
    const weedMesh = createVegetationTestMesh(WEED_INSTANCE_COUNT * 2);
    const sparseCell = createCell({ id: 0, vegetation: 0.1 });
    const denseCell = createCell({ id: 1, vegetation: 0.9 });
    const sparseLayout = createCellVegetationLayout(createFace({ cellId: 0 }), sparseCell);
    const denseLayout = createCellVegetationLayout(createFace({ cellId: 1 }), denseCell);
    const layouts = new Map([
      [sparseCell.id, sparseLayout],
      [denseCell.id, denseLayout]
    ]);
    const sparseState = getVegetationIndicatorState(sparseCell);
    const denseState = getVegetationIndicatorState(denseCell);

    syncPackedVegetationInstances(
      treeMesh,
      weedMesh,
      [sparseCell, denseCell],
      (cellId) => layouts.get(cellId),
      surface
    );

    const sparseVisibleTreeCount = sparseCell.vegetation >= 0.22 ? sparseState.visibleTreeCount : 0;
    const denseVisibleTreeCount = denseCell.vegetation >= 0.22 ? denseState.visibleTreeCount : 0;

    expect(treeMesh.count).toBe(sparseVisibleTreeCount + denseVisibleTreeCount);
    expect(weedMesh.count).toBe(29 + 6);
  });

  it("木の個体差はセル ID と配置番号で決まり、植生量や描画順に依存しない", () => {
    const cell = createCell({ id: 7, vegetation: 1 });
    const face = createFace({ cellId: 7 });
    const layout = createCellVegetationLayout(face, cell);
    const regrown = createCellVegetationLayout(face, { ...cell, vegetation: 0.3 });
    expect(regrown).toEqual(layout);
    expect(layout.trees[0]).not.toEqual(layout.trees[1]);

    const other = createCell({ vegetation: 1 });
    const first = createCellVegetationLayout(createFace(), other);
    expect(layout.trees[0]).not.toEqual(first.trees[0]);
    expect(layout.slots[0].direction).not.toEqual(first.slots[0].direction);
    const trees = createVegetationTestMesh(TREE_INSTANCE_COUNT * 2);
    const weeds = createVegetationTestMesh(WEED_INSTANCE_COUNT * 2);
    const getLayout = (id: number) => id === cell.id ? layout : first;
    syncPackedVegetationInstances(trees, weeds, [cell], getLayout, surface);
    const matrices = trees.instanceMatrix.array.slice(0, TREE_INSTANCE_COUNT * 16);
    const colors = trees.instanceColor!.array.slice(0, TREE_INSTANCE_COUNT * 3);
    syncPackedVegetationInstances(trees, weeds, [other, cell], getLayout, surface);
    expect(trees.instanceMatrix.array.slice(TREE_INSTANCE_COUNT * 16)).toEqual(matrices);
    expect(trees.instanceColor!.array.slice(TREE_INSTANCE_COUNT * 3)).toEqual(colors);
  });

  it("五角形を含む全セルで木の根元が内接円に収まる", () => {
    const { cells, geometry } = createGoldbergMesh(10);
    let maxOffset = 0;
    for (const face of geometry.faces) {
      const layout = createCellVegetationLayout(face, cells[face.cellId]);
      const center = new Vector3(...face.center);
      const normal = new Vector3(...face.normal);
      for (const { direction } of layout.slots.slice(0, TREE_INSTANCE_COUNT)) {
        const root = direction.clone().multiplyScalar(center.dot(normal) / direction.dot(normal));
        maxOffset = Math.max(maxOffset, root.distanceTo(center) / face.inradius);
      }
    }
    expect(maxOffset).toBeLessThan(1);
  });

  it.each([true, false])("樹形は隣の植生量に応じて変わり、隣の水深には依存しない (isPentagon=%s)", isPentagon => {
    const { cells, geometry } = createGoldbergMesh(3);
    const cell = cells.find(c => c.isPentagon === isPentagon)!;
    const face = geometry.faces[cell.id];
    const neighbors = cell.neighbors.map(id => geometry.faces[id]);
    const layout = createCellVegetationLayout(face, cell, neighbors);
    const trees = createVegetationTestMesh(TREE_INSTANCE_COUNT);
    const weeds = createVegetationTestMesh(WEED_INSTANCE_COUNT);
    for (const c of cells) {
      c.waterVolume = c.area * SOIL_RETENTION;
      c.vegetation = 1;
    }

    const sample = () => {
      syncPackedVegetationInstances(trees, weeds, cells, id => id === cell.id ? layout : undefined, surface);
      expect(trees.count).toBe(TREE_INSTANCE_COUNT);
      return layout.trees.map((_, index) => {
        const matrix = new Matrix4();
        trees.getMatrixAt(index, matrix);
        return {
          root: new Vector3().setFromMatrixPosition(matrix),
          size: new Vector3().setFromMatrixScale(matrix)
        };
      });
    };

    const forest = sample();
    const root = forest[1].root;
    const nearest = neighbors.reduce((a, b) =>
      root.angleTo(new Vector3(...a.normal)) < root.angleTo(new Vector3(...b.normal)) ? a : b
    );
    const neighbor = cells[nearest.cellId];
    neighbor.vegetation = 0;
    const grass = sample();
    neighbor.waterVolume = neighbor.area * (SOIL_RETENTION + 0.1);
    const lake = sample();

    expect(lake).toEqual(grass);
    expect(grass[0]).toEqual(forest[0]);
    expect(lake[1].root).toEqual(forest[1].root);
    for (const axis of ["x", "y", "z"] as const) {
      expect(grass[1].size[axis]).toBeLessThan(forest[1].size[axis]);
    }
    expect(lake.slice(2).some((tree, i) => tree.size.equals(forest[i + 2].size))).toBe(true);
  });

  it("tree を配置位置ごとの球面法線へ向ける", () => {
    const treeMesh = createVegetationTestMesh(TREE_INSTANCE_COUNT);
    const weedMesh = createVegetationTestMesh(WEED_INSTANCE_COUNT);
    const cell = createCell({ vegetation: 0.9 });
    const face = createFace({ inradius: 0.2 });
    const layout = createCellVegetationLayout(face, cell);

    syncPackedVegetationInstances(
      treeMesh,
      weedMesh,
      [cell],
      () => layout,
      surface
    );

    const centerMatrix = new Matrix4();
    const offsetMatrix = new Matrix4();
    const centerPosition = new Vector3();
    const offsetPosition = new Vector3();
    const centerRotation = new Quaternion();
    const offsetRotation = new Quaternion();
    const scale = new Vector3();
    treeMesh.getMatrixAt(0, centerMatrix);
    treeMesh.getMatrixAt(1, offsetMatrix);
    centerMatrix.decompose(centerPosition, centerRotation, scale);
    offsetMatrix.decompose(offsetPosition, offsetRotation, scale);

    const centerUp = new Vector3(0, 1, 0).applyQuaternion(centerRotation).normalize();
    const offsetUp = new Vector3(0, 1, 0).applyQuaternion(offsetRotation).normalize();

    expect(centerUp.dot(centerPosition.normalize())).toBeCloseTo(1);
    expect(offsetUp.dot(offsetPosition.normalize())).toBeCloseTo(1);
    expect(centerUp.angleTo(offsetUp)).toBeGreaterThan(0.01);
  });

  it("weed の根元を地表へ接地する", () => {
    const treeMesh = createVegetationTestMesh(TREE_INSTANCE_COUNT);
    const weedMesh = createVegetationTestMesh(WEED_INSTANCE_COUNT);
    const cell = createCell({ vegetation: 0.9 });
    const layout = createCellVegetationLayout(createFace({ inradius: 0.2 }), cell);

    syncPackedVegetationInstances(
      treeMesh,
      weedMesh,
      [cell],
      () => layout,
      surface
    );

    const matrix = new Matrix4();
    const position = new Vector3();
    for (const index of [0, weedMesh.count - 1]) {
      weedMesh.getMatrixAt(index, matrix);
      position.setFromMatrixPosition(matrix);
      expect(position.length()).toBeCloseTo(
        surface.vegetationRadius()
      );
    }
  });

  it("水場の草木は冠水しても水が引いても同じ地表に根付く", () => {
    const mesh = createGoldbergMesh(2);
    const cell = mesh.cells.find(c => c.waterVolume > c.area * SOIL_RETENTION)!;
    cell.vegetation = 1;
    const layout = createCellVegetationLayout(mesh.geometry.faces[cell.id], cell);
    const ground = new PlanetSurface(mesh, new Data3DTexture());
    const trees = createVegetationTestMesh(TREE_INSTANCE_COUNT);
    const weeds = createVegetationTestMesh(WEED_INSTANCE_COUNT);
    const sample = (depth: number) => {
      cell.waterVolume = cell.area * (SOIL_RETENTION + depth);
      ground.sync(mesh.cells);
      syncPackedVegetationInstances(
        trees, weeds, mesh.cells, id => id === cell.id ? layout : undefined, ground
      );
      expect(trees.count).toBe(TREE_INSTANCE_COUNT);
      expect(weeds.count).toBe(6);
      return [trees.instanceMatrix.array.slice(), weeds.instanceMatrix.array.slice()];
    };
    try {
      const dry = sample(0);
      expect(sample(0.05)).toEqual(dry);
      expect(sample(0.4)).toEqual(dry);
      expect(sample(0)).toEqual(dry);
    } finally {
      ground.dispose();
    }
  });
});
