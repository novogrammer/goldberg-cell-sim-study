import { Data3DTexture, StaticDrawUsage, InstancedBufferAttribute, Matrix4, Vector3 } from "three/webgpu";
import { describe, expect, it, vi } from "vitest";

import type { Cell, CellFaceGeometry } from "../types";
import { createCellVegetationLayout } from "./cellVegetationAppearance";
import { VegetationInstances } from "./VegetationInstances";

function createCell(overrides: Partial<Cell> = {}): Cell {
  return {
    id: 0,
    neighbors: [1, 2, 3, 4, 5, 6],
    neighborCount: 6,
    isPentagon: false,
    terrainKind: "land",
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
    vegetation: 0.9,
    nextVegetation: 0.9,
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

const surface = { vegetationRadius: () => 1.12 };

describe("VegetationInstances", () => {
  it("sync で植生 instance と更新情報を反映する", () => {
    const instances = new VegetationInstances(1, new Data3DTexture());
    const cell = createCell();
    const layout = createCellVegetationLayout(createFace(), cell);
    const initialTreeMatrixVersion = instances.treeMesh.instanceMatrix.version;
    const initialWeedMatrixVersion = instances.weedMesh.instanceMatrix.version;

    expect(instances.treeMesh.count).toBe(0);
    expect(instances.weedMesh.count).toBe(0);
    expect(instances.weedMesh.material).toMatchObject({
      isNodeMaterial: true,
      positionNode: expect.any(Object)
    });
    instances.weedMesh.geometry.computeBoundingBox();
    expect(instances.weedMesh.geometry.boundingBox?.min.y).toBeCloseTo(0);
    expect(instances.weedMesh.geometry.boundingBox?.max.y).toBeCloseTo(1);

    instances.sync([cell], (cellId) => cellId === cell.id ? layout : undefined, surface);

    expect(instances.treeMesh.count).toBeGreaterThan(0);
    expect(instances.weedMesh.count).toBeGreaterThan(0);
    expect(instances.treeMesh.instanceMatrix.usage).toBe(StaticDrawUsage);
    expect(instances.weedMesh.instanceMatrix.usage).toBe(StaticDrawUsage);
    expect(instances.treeMesh.instanceColor?.usage).toBe(StaticDrawUsage);
    expect(instances.weedMesh.instanceColor?.usage).toBe(StaticDrawUsage);
    const params = instances.weedMesh.geometry.getAttribute("weedParams");
    expect(params).toBeInstanceOf(InstancedBufferAttribute);
    if (!(params instanceof InstancedBufferAttribute)) {
      throw new Error("weedParams は InstancedBufferAttribute である必要があります");
    }
    expect(params.usage).toBe(StaticDrawUsage);
    expect(instances.treeMesh.instanceMatrix.version).toBeGreaterThan(
      initialTreeMatrixVersion
    );
    expect(instances.weedMesh.instanceMatrix.version).toBeGreaterThan(
      initialWeedMatrixVersion
    );
    expect(instances.treeMesh.instanceColor?.version).toBeGreaterThan(0);
    expect(instances.weedMesh.instanceColor?.version).toBeGreaterThan(0);

    instances.dispose();
  });

  it("描画前に再同期しても最新の表示範囲だけを転送対象にし、0 本なら更新しない", () => {
    const instances = new VegetationInstances(2, new Data3DTexture());
    const cell = createCell();
    const layout = createCellVegetationLayout(createFace(), cell);
    const { treeMesh, weedMesh } = instances;
    const phase = weedMesh.geometry.getAttribute("weedParams") as InstancedBufferAttribute;
    const attributes = [
      treeMesh.instanceMatrix, treeMesh.instanceColor!,
      weedMesh.instanceMatrix, weedMesh.instanceColor!, phase
    ];
    instances.sync([cell], () => layout, surface);
    cell.vegetation = 0.3;
    instances.sync([cell], () => layout, surface);
    expect(attributes.map(a => a.updateRanges)).toEqual(
      [treeMesh.count * 16, treeMesh.count * 3, weedMesh.count * 16, weedMesh.count * 3, weedMesh.count * 2]
        .map(count => [{ start: 0, count }])
    );

    const versions = attributes.map(a => a.version);
    cell.vegetation = 0;
    instances.sync([cell], () => layout, surface);
    expect(attributes.map(a => a.version)).toEqual(versions);
    expect(treeMesh.count).toBe(0);
    expect(weedMesh.count).toBe(0);
    instances.dispose();
  });

  it("幹と樹冠を単一の材質で描き、植生量が高いと接地した木の樹冠が重なる", () => {
    const instances = new VegetationInstances(1, new Data3DTexture());
    const tree = instances.treeMesh;
    const cell = createCell();
    const layout = createCellVegetationLayout(createFace(), cell);
    try {
      expect(tree.material).toMatchObject({
        vertexColors: true,
        isNodeMaterial: true,
        positionNode: expect.any(Object),
        normalNode: expect.any(Object)
      });
      expect(tree.geometry.groups).toHaveLength(0);
      const { position, color, leafMask } = tree.geometry.attributes;
      const indices = tree.geometry.index!;
      expect(position.count).toBeLessThan(indices.count);
      expect(leafMask.count).toBe(position.count);
      // 幹と樹冠の間でマスクが補間されないことを確認する。
      const masks = new Set<number>();
      for (let i = 0; i < indices.count; i += 3) {
        const mask = leafMask.getX(indices.getX(i));
        masks.add(mask);
        expect(leafMask.getX(indices.getX(i + 1))).toBe(mask);
        expect(leafMask.getX(indices.getX(i + 2))).toBe(mask);
      }
      expect(masks).toEqual(new Set([0, 1]));
      expect(color.count).toBe(position.count);
      tree.geometry.computeBoundingBox();
      expect(tree.geometry.boundingBox!.min.y).toBeLessThan(0);
      expect(tree.geometry.boundingBox!.max.y).toBeCloseTo(1, 1);

      const gap = (vegetation: number) => {
        cell.vegetation = vegetation;
        instances.sync([cell], () => layout, surface);
        expect(tree.count).toBeGreaterThanOrEqual(2);
        const [a, b] = [0, 1].map(index => {
          const matrix = new Matrix4();
          tree.getMatrixAt(index, matrix);
          const root = new Vector3().setFromMatrixPosition(matrix);
          expect(root.length()).toBeCloseTo(surface.vegetationRadius());
          return { root, radius: new Vector3().setFromMatrixScale(matrix).x };
        });
        return a.root.distanceTo(b.root) - a.radius - b.radius;
      };
      expect(gap(0.25)).toBeGreaterThan(0);
      expect(gap(1)).toBeLessThan(0);
      expect(tree.count).toBe(5);
    } finally {
      instances.dispose();
    }
  });

  it("所有する geometry と material を破棄する", () => {
    const instances = new VegetationInstances(1, new Data3DTexture());
    const treeGeometryDispose = vi.spyOn(instances.treeMesh.geometry, "dispose");
    const weedGeometryDispose = vi.spyOn(instances.weedMesh.geometry, "dispose");
    const treeMaterial = instances.treeMesh.material;
    const weedMaterial = instances.weedMesh.material;

    expect(Array.isArray(treeMaterial)).toBe(false);
    expect(Array.isArray(weedMaterial)).toBe(false);
    if (Array.isArray(treeMaterial) || Array.isArray(weedMaterial)) {
      throw new Error("VegetationInstances の material は単一である必要があります");
    }

    const treeMaterialDispose = vi.spyOn(treeMaterial, "dispose");
    const weedMaterialDispose = vi.spyOn(weedMaterial, "dispose");

    instances.dispose();

    expect(treeGeometryDispose).toHaveBeenCalledOnce();
    expect(weedGeometryDispose).toHaveBeenCalledOnce();
    expect(treeMaterialDispose).toHaveBeenCalledOnce();
    expect(weedMaterialDispose).toHaveBeenCalledOnce();
  });

  it("湿った草地で一部の株が開花し、乾燥や森林化で閉じる", () => {
    const instances = new VegetationInstances(1, new Data3DTexture());
    const cell = createCell({ vegetation: 0.2 });
    const layout = createCellVegetationLayout(createFace(), cell);
    const params = instances.weedMesh.geometry.getAttribute("weedParams");
    function flowers() {
      instances.sync([cell], () => layout, surface);
      return Array.from({ length: instances.weedMesh.count }, (_, i) => params.getY(i));
    }

    const meadow = flowers();
    expect(meadow).toContain(1);
    expect(meadow).toContain(0);
    cell.moisture = 0;
    expect(Math.max(...flowers())).toBe(0);
    cell.moisture = 0.5;
    expect(flowers()).toEqual(meadow);
    cell.vegetation = 0.9;
    expect(Math.max(...flowers())).toBe(0);
    instances.dispose();
  });

  it("packed slot が移動しても同じ株の位相と開花量を維持する", () => {
    const instances = new VegetationInstances(2, new Data3DTexture());
    const firstCell = createCell({ id: 0 });
    const targetCell = createCell({ id: 1, vegetation: 0.2 });
    const layouts = new Map([
      [firstCell.id, createCellVegetationLayout(createFace({ cellId: firstCell.id }), firstCell)],
      [targetCell.id, createCellVegetationLayout(createFace({ cellId: targetCell.id }), targetCell)]
    ]);
    const params = instances.weedMesh.geometry.getAttribute("weedParams");

    instances.sync([firstCell], (cellId) => layouts.get(cellId), surface);
    const firstCellWeedCount = instances.weedMesh.count;
    instances.sync([targetCell], (cellId) => layouts.get(cellId), surface);
    const targetPhaseBeforePackingShift = params.getX(1);
    const flower = params.getY(1);
    expect(flower).toBeGreaterThan(0);

    instances.sync([firstCell, targetCell], (cellId) => layouts.get(cellId), surface);

    expect(params.getY(firstCellWeedCount + 1)).toBe(flower);
    expect(params.getX(firstCellWeedCount + 1)).toBeCloseTo(
      targetPhaseBeforePackingShift
    );

    instances.dispose();
  });
});

it("川の中の草木は描かず、水際で縮め、流路がなくなると元の配置に戻す", () => {
  const instances = new VegetationInstances(1, new Data3DTexture());
  const cell = createCell();
  const layout = createCellVegetationLayout(createFace(), cell);
  const sample = (distance: number) => {
    instances.sync([cell], () => layout, surface, { bankDistance: () => distance * layout.sizeUnit });
    return [instances.treeMesh, instances.weedMesh].map(mesh => {
      if (!mesh.count) return 0;
      const matrix = new Matrix4();
      mesh.getMatrixAt(0, matrix);
      return new Vector3().setFromMatrixColumn(matrix, 1).length();
    });
  };
  try {
    const full = sample(1);
    expect(sample(-0.01)).toEqual([0, 0]);
    const shore = sample(0.1);
    for (let i = 0; i < 2; i++) {
      expect(shore[i]).toBeGreaterThan(0);
      expect(shore[i]).toBeLessThan(full[i]);
    }
    expect(sample(Infinity)).toEqual(full);
    expect(cell.vegetation).toBe(0.9);
  } finally {
    instances.dispose();
  }
});
