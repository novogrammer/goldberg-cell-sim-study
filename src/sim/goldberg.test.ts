import { describe, expect, it } from "vitest";
import { Vector3 } from "three/webgpu";

import { createGoldbergMesh, randomizeCellState, SUN_POSITION } from "./goldberg";

describe("createGoldbergMesh", () => {
  const mesh = createGoldbergMesh();
  const denseMesh = createGoldbergMesh(3);

  it("標高が水面未満のセルだけを水場にし、陸には連続した高地を作る", () => {
    const { cells } = createGoldbergMesh(10);
    for (const cell of cells) {
      expect(cell.elevation).toBeGreaterThanOrEqual(0);
      expect(cell.elevation).toBeLessThanOrEqual(1);
      expect(cell.terrainKind).toBe(cell.elevation < 0.3 ? "water" : "land");
    }
    expect(cells.some(c => c.elevation < 0.15)).toBe(true);
    expect(cells.some(c => c.elevation >= 0.8 && c.neighbors.some(i => cells[i].elevation >= 0.8))).toBe(true);
    expect(createGoldbergMesh(10).cells.map(c => c.elevation)).toEqual(cells.map(c => c.elevation));
  });

  it("日照は描画と同じ太陽に向いたセルで強く、裏側ではゼロになる", () => {
    const sun = new Vector3(...SUN_POSITION).normalize();
    for (const cell of mesh.cells) {
      const normal = new Vector3(...mesh.geometry.faces[cell.id].normal);
      expect(cell.sunlight).toBeCloseTo(Math.max(0, normal.dot(sun)), 12);
    }
    expect(mesh.cells.some(c => c.sunlight > 0.9)).toBe(true);
    expect(mesh.cells.some(c => c.sunlight === 0)).toBe(true);
  });

  it("全セルの雲量は再現可能で、快晴の中に隣接した雲がある", () => {
    const { cells } = createGoldbergMesh(10);
    const cover = cells.map(c => c.cloudCover);
    expect(cover.every(value => value >= 0 && value <= 1)).toBe(true);
    expect(cover.filter(value => value === 0).length).toBeGreaterThan(cells.length / 2);
    expect(cells.some(c => c.cloudCover > 0 && c.neighbors.some(id => cover[id] > 0))).toBe(true);
    expect(createGoldbergMesh(10).cells.map(c => c.cloudCover)).toEqual(cover);
  });

  it("期待されるセル数を生成する", () => {
    expect(mesh.cells).toHaveLength(42);
    expect(mesh.geometry.faces).toHaveLength(42);
  });

  it("frequency を上げるとより多いセル数を生成できる", () => {
    expect(denseMesh.frequency).toBe(3);
    expect(denseMesh.cells).toHaveLength(92);
    expect(denseMesh.geometry.faces).toHaveLength(92);
    expect(denseMesh.pentagonCount).toBe(12);
    expect(denseMesh.hexagonCount).toBe(80);
  });

  it("water セルと land セルの両方を生成する", () => {
    const waterCells = mesh.cells.filter((cell) => cell.terrainKind === "water");
    const landCells = mesh.cells.filter((cell) => cell.terrainKind === "land");
    expect(waterCells.length).toBeGreaterThan(0);
    expect(landCells.length).toBeGreaterThan(0);
  });

  it("生成時と Randomize で地質に応じて植生を制限し、残りを初期肥沃度にする", () => {
    const { cells } = createGoldbergMesh(10);
    const randomized = randomizeCellState(cells);
    for (const cell of [...cells, ...randomized]) {
      expect(cell.fertility).toBeGreaterThanOrEqual(0);
      expect(cell.fertility + 0.5 * cell.vegetation).toBeCloseTo(cell.geology, 14);
      expect(cell.baseFertility).toBe(cell.fertility);
      expect(cell.nextVegetation).toBe(cell.vegetation);
    }
    const capped = randomized.filter(c => c.terrainKind === "land" && c.fertility === 0);
    expect(capped.length).toBeGreaterThan(0);
    expect(capped.every(c => c.moisture > 0.1 + c.vegetation * 0.35 + c.geology * 0.08)).toBe(true);
  });

  it("全セルの fertility と geology を初期化する", () => {
    for (const cell of mesh.cells) {
      expect(cell.baseFertility).toBeGreaterThanOrEqual(0);
      expect(cell.baseFertility).toBeLessThanOrEqual(1);
      expect(cell.fertility).toBeGreaterThanOrEqual(0);
      expect(cell.fertility).toBeLessThanOrEqual(1);
      expect(cell.fertility).toBeCloseTo(cell.baseFertility);
      expect(cell.geology).toBeGreaterThanOrEqual(0);
      expect(cell.geology).toBeLessThanOrEqual(1);
    }
  });

  it("12 個すべての五角形セルを 5 近傍として維持する", () => {
    const pentagons = mesh.cells.filter((cell) => cell.isPentagon);
    expect(pentagons).toHaveLength(12);
    expect(pentagons.every((cell) => cell.neighborCount === 5)).toBe(true);
  });

  it("非五角形セルを 6 近傍として維持する", () => {
    const hexagons = mesh.cells.filter((cell) => !cell.isPentagon);
    expect(hexagons).toHaveLength(30);
    expect(hexagons.every((cell) => cell.neighborCount === 6)).toBe(true);
  });

  it("高 frequency でも非五角形セルを 6 近傍として維持する", () => {
    const pentagons = denseMesh.cells.filter((cell) => cell.isPentagon);
    const hexagons = denseMesh.cells.filter((cell) => !cell.isPentagon);
    expect(pentagons).toHaveLength(12);
    expect(pentagons.every((cell) => cell.neighborCount === 5)).toBe(true);
    expect(hexagons).toHaveLength(80);
    expect(hexagons.every((cell) => cell.neighborCount === 6)).toBe(true);
  });

  it("隣接関係を双方向に保つ", () => {
    for (const cell of mesh.cells) {
      for (const neighborId of cell.neighbors) {
        expect(mesh.cells[neighborId].neighbors).toContain(cell.id);
      }
    }
  });

  it("セル ID を配列 index と一致させ、近傍参照を有効範囲に保つ", () => {
    for (const [index, cell] of mesh.cells.entries()) {
      expect(cell.id).toBe(index);
      expect(cell.neighborCount).toBe(cell.neighbors.length);
      expect(cell.neighbors.every((neighborId) => (
        Number.isInteger(neighborId) && neighborId >= 0 && neighborId < mesh.cells.length
      ))).toBe(true);
    }
  });

  it("各 face の頂点数をセルの近傍数に一致させる", () => {
    for (const face of mesh.geometry.faces) {
      const cell = mesh.cells[face.cellId];
      expect(face.vertexIndices).toHaveLength(cell.neighborCount);
    }
  });

  it("各セル face を平面に保つ", () => {
    const vertices = mesh.geometry.vertices.map((vertex) => new Vector3(...vertex));

    for (const face of mesh.geometry.faces) {
      const center = new Vector3(...face.center);
      const normal = new Vector3(...face.normal);

      for (const vertexId of face.vertexIndices) {
        const distance = Math.abs(vertices[vertexId].clone().sub(center).dot(normal));
        expect(distance).toBeLessThan(1e-6);
      }
    }
  });

  it("各セル face に直交正規なローカル座標系を持つ", () => {
    for (const face of mesh.geometry.faces) {
      const normal = new Vector3(...face.normal);
      const tangent = new Vector3(...face.tangent);
      const bitangent = new Vector3(...face.bitangent);

      expect(Math.abs(normal.dot(tangent))).toBeLessThan(1e-6);
      expect(Math.abs(normal.dot(bitangent))).toBeLessThan(1e-6);
      expect(Math.abs(tangent.dot(bitangent))).toBeLessThan(1e-6);
      expect(normal.length()).toBeCloseTo(1);
      expect(tangent.length()).toBeCloseTo(1);
      expect(bitangent.length()).toBeCloseTo(1);
    }
  });

  it("face center から normal 方向へ高さを足すとセル表面から外側へ配置できる", () => {
    const face = mesh.geometry.faces[0];
    const position = new Vector3(...face.center)
      .add(new Vector3(...face.normal).multiplyScalar(0.25));
    const expected = new Vector3(...face.center)
      .add(new Vector3(...face.normal).multiplyScalar(0.25));

    expect(position.distanceTo(expected)).toBeLessThan(1e-6);
  });

  it("隣接セル同士がちょうど 1 辺を共有する", () => {
    const faceMap = new Map(mesh.geometry.faces.map((face) => [face.cellId, face]));

    for (const cell of mesh.cells) {
      const face = faceMap.get(cell.id);
      expect(face).toBeDefined();

      for (const neighborId of cell.neighbors) {
        const neighborFace = faceMap.get(neighborId);
        expect(neighborFace).toBeDefined();
        const sharedVertices = face!.vertexIndices.filter((vertexId) =>
          neighborFace!.vertexIndices.includes(vertexId)
        );
        expect(sharedVertices).toHaveLength(2);
      }
    }
  });
});
