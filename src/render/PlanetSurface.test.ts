import { Data3DTexture, BufferGeometry, Raycaster, Vector3 } from "three/webgpu";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { describe, expect, it } from "vitest";
import { createGoldbergMesh, SEA_LEVEL } from "../sim/goldberg";
import { editElevation } from "../editor/planetEditor";
import { SOIL_RETENTION } from "../sim/surfaceWater";
import { SURFACE_RADIUS, PlanetSurface } from "./PlanetSurface";

// 位置だけを使って境界を溶接し、セル間で頂点を共有した場合の水面を復元する。
function sharedWater(water: BufferGeometry) {
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", water.attributes.position);
  geometry.setIndex(water.index);
  return mergeVertices(geometry);
}

describe("PlanetSurface", () => {
  it.each([true, false])("地表と水面は中心から2リングまで同じ高さで、3リング目から傾斜する (五角形 %s)", isPentagon => {
    const mesh = createGoldbergMesh(2);
    const surface = new PlanetSurface(mesh, new Data3DTexture());
    const id = mesh.cells.find(c => c.isPentagon === isPentagon)!.id;
    const cells = mesh.cells.map(c => ({
      ...c, elevation: c.id === id ? 0.6 : 0.2, waterVolume: c.area * (SOIL_RETENTION + 0.1)
    }));
    try {
      surface.sync(cells);
      const indices = surface.landMesh.geometry.index!.array;
      const visited = new Set([id]);
      for (let ring = 1; ring <= 3; ring++) {
        const next = new Set<number>();
        for (let i = 0; i < indices.length; i += 3) {
          const triangle = indices.subarray(i, i + 3);
          if (triangle.some(v => visited.has(v))) {
            for (const v of triangle) if (!visited.has(v)) next.add(v);
          }
        }
        expect(next.size).toBe(ring * cells[id].neighborCount);
        for (const { geometry } of [surface.landMesh, surface.waterMesh]) {
          const radius = (i: number) => new Vector3().fromBufferAttribute(geometry.attributes.position, i).length();
          const center = radius(id);
          for (const i of next) {
            if (ring <= 2) expect(radius(i)).toBeCloseTo(center, 6);
            else expect(radius(i)).toBeLessThan(center - 0.001);
          }
        }
        for (const i of next) visited.add(i);
      }
    } finally {
      surface.dispose();
    }
  });

  it.each([true, false])("水深 0.000005 で水面が現れ、ゼロまで残る (五角形 %s)", isPentagon => {
    const mesh = createGoldbergMesh(2);
    const surface = new PlanetSurface(mesh, new Data3DTexture());
    const cell = mesh.cells.find(c => c.isPentagon === isPentagon)!;
    const shore = surface.waterMesh.geometry.attributes.shore;
    const syncDepth = (depth: number) => {
      const volume = cell.area * (SOIL_RETENTION + depth);
      cell.waterVolume = volume;
      surface.sync(mesh.cells);
      expect(cell.waterVolume).toBe(volume);
      return shore.getX(cell.id) > 0;
    };
    try {
      expect(syncDepth(0.0000049)).toBe(false);
      expect(syncDepth(0.000005)).toBe(true);
      expect(syncDepth(0.000001)).toBe(true);
      expect(shore.getY(cell.id)).toBeCloseTo(0.000001, 10);
      expect(syncDepth(0)).toBe(false);
      expect(syncDepth(0.000001)).toBe(false);
      expect(syncDepth(0.000006)).toBe(true);
      cell.elevation -= 0.01;
      expect(syncDepth(0.000001)).toBe(false);
    } finally {
      surface.dispose();
    }
  });

  it("岸は描画上の高低差、浅瀬は実際の水深と最新の地表色を使う", () => {
    const mesh = createGoldbergMesh(2);
    const surface = new PlanetSurface(mesh, new Data3DTexture());
    const cells = mesh.cells.map(c => ({
      ...c, elevation: 0.42, geology: 0.25, vegetation: 0, waterVolume: c.area * SOIL_RETENTION
    }));
    try {
      cells[0].waterVolume += cells[0].area * 0.00001;
      surface.sync(cells);
      const land = surface.landMesh.geometry.attributes;
      const water = surface.waterMesh.geometry.attributes;
      expect(water.shore === land.shore).toBe(true);
      expect(water.shore.getX(0)).toBeGreaterThan(0.0001);
      expect(water.shore.getX(1)).toBeLessThan(0);
      expect(water.shore.getY(0)).toBeCloseTo(0.00001, 9);
      expect(water.shore.getZ(0)).toBe(0.25);
      const before = water.bedColor.getX(0);
      cells[0].vegetation = 0.9;
      cells[0].geology = 0.8;
      expect(surface.sync(cells)).toBe(false);
      expect(water.bedColor.getX(0)).not.toBe(before);
      expect(water.bedColor.getX(0)).toBe(land.color.getX(0));
      expect(water.shore.getZ(0)).toBeCloseTo(0.8);
      expect(surface.waterMesh.material.transparent).toBe(false);
    } finally {
      surface.dispose();
    }
  });

  it("ごく浅い水面と乾いた地表は平坦部でも境界でも十分に離れる", () => {
    const mesh = createGoldbergMesh(2);
    const surface = new PlanetSurface(mesh, new Data3DTexture());
    const land = surface.landMesh.geometry.attributes.position;
    const water = surface.waterMesh.geometry.attributes.position;
    const point = new Vector3();
    try {
      for (const depth of [0.00001, 0]) {
        surface.sync(mesh.cells.map(c => ({
          ...c, elevation: 0.42, waterVolume: c.area * (SOIL_RETENTION + depth)
        })));
        let minGap = Infinity;
        for (let i = 0; i < land.count; i++) {
          const gap = point.fromBufferAttribute(water, i).length() - point.fromBufferAttribute(land, i).length();
          minGap = Math.min(minGap, depth > 0 ? gap : -gap);
        }
        expect(minGap).toBeGreaterThan(0.0001);
      }
    } finally {
      surface.dispose();
    }
  });

  it("標高を固定したまま低地が干上がり、高地が冠水しても地表と水面を選択できる", () => {
    const mesh = createGoldbergMesh(3);
    const surface = new PlanetSurface(mesh, new Data3DTexture());
    const cells = mesh.cells.map(c => ({ ...c, waterVolume: c.area * SOIL_RETENTION }));
    const land = surface.landMesh.geometry.attributes;
    const water = surface.waterMesh.geometry.attributes;
    try {
      surface.sync(cells);
      const ground = land.position.array.slice();
      const normals = land.normal.array.slice();
      for (const kind of ["water", "land"] as const) {
        const cell = cells.find(c => (c.elevation < SEA_LEVEL) === (kind === "water"))!;
        const direction = new Vector3(...mesh.geometry.faces[cell.id].normal);
        const ray = new Raycaster(direction.clone().multiplyScalar(3), direction.clone().negate());
        const front = () => ray.intersectObjects([surface.landMesh, surface.waterMesh])[0].object;
        expect(front() === surface.landMesh).toBe(true);
        cell.waterVolume += 0.08 * cell.area;
        expect(surface.sync(cells)).toBe(true);
        expect(surface.sync(cells)).toBe(false);
        expect(front() === surface.waterMesh).toBe(true);
        expect(surface.pickCell(ray.ray)).toBe(cell.id);
        expect(water.shore.getY(cell.id)).toBeCloseTo(0.08);
        const radius = () => new Vector3().fromBufferAttribute(water.position, cell.id).length();
        const high = radius();
        cell.waterVolume -= 0.04 * cell.area;
        surface.sync(cells);
        expect(radius()).toBeLessThan(high);
        expect(water.shore.getY(cell.id)).toBeCloseTo(0.04);
        cell.waterVolume = 0;
        surface.sync(cells);
        expect(front() === surface.landMesh).toBe(true);
        expect(surface.pickCell(ray.ray)).toBe(cell.id);
      }
      expect(land.position.array).toEqual(ground);
      expect(land.normal.array).toEqual(normals);
    } finally {
      surface.dispose();
    }
  });

  it("水深が違っても同じ水位は同じ半径になり、選択線は水位に追従する", () => {
    const mesh = createGoldbergMesh(2);
    const surface = new PlanetSurface(mesh, new Data3DTexture());
    const cells = mesh.cells.map(c => {
      const elevation = c.isPentagon ? 0.2 : 0.1;
      return { ...c, elevation, waterVolume: c.area * (SOIL_RETENTION + 0.3 - elevation) };
    });
    try {
      surface.sync(cells);
      const water = surface.waterMesh.geometry.attributes.position;
      for (const c of cells) {
        expect(new Vector3().fromBufferAttribute(water, c.id).length()).toBeCloseTo(SURFACE_RADIUS, 6);
      }
      const before = surface.outline(0);
      for (const c of cells) c.waterVolume -= 0.05 * c.area;
      surface.sync(cells);
      surface.outline(0).forEach((p, i) => expect(before[i].length() - p.length()).toBeCloseTo(0.01, 6));
    } finally {
      surface.dispose();
    }
  });

  it("乾いた高地の標高を水位に混ぜず、共有頂点で水面が斜面の下に入る", () => {
    const mesh = createGoldbergMesh(2);
    const surface = new PlanetSurface(mesh, new Data3DTexture());
    const cells = mesh.cells.map(c => ({ ...c, elevation: 0.2, waterVolume: c.area * (SOIL_RETENTION + 0.1) }));
    const vertex = mesh.geometry.faces[0].vertexIndices[0];
    const i = cells.length + vertex;
    const radius = (geometry: BufferGeometry) => new Vector3().fromBufferAttribute(geometry.attributes.position, i).length();
    try {
      surface.sync(cells);
      const before = radius(surface.waterMesh.geometry);
      cells[0].elevation = 0.95;
      cells[0].waterVolume = 0;
      surface.sync(cells);
      expect(radius(surface.waterMesh.geometry)).toBeCloseTo(before, 6);
      expect(radius(surface.landMesh.geometry)).toBeGreaterThan(before);
      cells[0].waterVolume = cells[0].area * SOIL_RETENTION;
      expect(surface.sync(cells)).toBe(false);
    } finally {
      surface.dispose();
    }
  });

  it("平坦な陸と水面でも五角形・六角形の共有辺が一段低く、選択線はその上にある", () => {
    const mesh = createGoldbergMesh(3);
    const surface = new PlanetSurface(mesh, new Data3DTexture());
    for (const kind of ["land", "water"] as const) {
      surface.sync(mesh.cells.map(c => ({
        ...c, elevation: kind === "land" ? 0.5 : 0.2,
        waterVolume: kind === "water" ? c.area * (SOIL_RETENTION + 0.1) : 0
      })));
      const geometry = (kind === "land" ? surface.landMesh : surface.waterMesh).geometry;
      const position = geometry.attributes.position;
      for (const pentagon of [true, false]) {
        const id = mesh.cells.find(c => c.isPentagon === pentagon)!.id;
        const center = new Vector3().fromBufferAttribute(position, id);
        for (const point of surface.outline(id)) {
          const direction = point.clone().normalize();
          const ray = new Raycaster(direction.clone().multiplyScalar(3), direction.negate());
          const hit = ray.intersectObject(kind === "land" ? surface.landMesh : surface.waterMesh)[0];
          expect(hit.point.length()).toBeLessThan(center.length() - 0.001);
          expect(point.length() - hit.point.length()).toBeCloseTo(0.002, 5);
        }
      }
    }
    surface.dispose();
  });

  it("水面は五角形と六角形の境界で位置が一致し、細分化しても穴がない", () => {
    const mesh = createGoldbergMesh(3);
    const surface = new PlanetSurface(mesh, new Data3DTexture());
    surface.sync(mesh.cells);
    const geometry = sharedWater(surface.waterMesh.geometry);
    const indices = geometry.index!.array;
    const edges = new Map<number, number>();
    for (let i = 0; i < indices.length; i++) {
      const a = indices[i], b = indices[i % 3 === 2 ? i - 2 : i + 1];
      const edge = Math.min(a, b) * geometry.attributes.position.count + Math.max(a, b);
      edges.set(edge, (edges.get(edge) ?? 0) + 1);
    }
    expect([...edges.values()].every(count => count === 2)).toBe(true);
    expect(surface.triangleCells).toHaveLength(60 * 3 ** 2 * 16);
    expect(geometry.attributes.position.count).toBe(indices.length / 6 + 2);
    surface.dispose();
  });

  it("水面も陸と同じ境界で頂点を分け、セル内の面だけで法線を計算する", () => {
    const mesh = createGoldbergMesh(2);
    const surface = new PlanetSurface(mesh, new Data3DTexture());
    surface.sync(mesh.cells);
    try {
      const water = surface.waterMesh.geometry;
      expect(water.index!.array).toEqual(surface.landMesh.geometry.index!.array);
      const split = water.clone();
      split.computeVertexNormals();
      expect(water.attributes.normal.array).toEqual(split.attributes.normal.array);
    } finally {
      surface.dispose();
    }
  });

  it.each([true, false])("水位の変化と標高編集の後も水面法線が全更新と一致する (五角形 %s)", isPentagon => {
    const mesh = createGoldbergMesh(2);
    const surface = new PlanetSurface(mesh, new Data3DTexture());
    const cell = mesh.cells.find(c => c.isPentagon === isPentagon)!;
    for (const c of mesh.cells) c.waterVolume = c.area * (SOIL_RETENTION + 0.05);
    surface.sync(mesh.cells);
    const water = surface.waterMesh.geometry;
    const reference = new BufferGeometry();
    reference.setIndex(water.index);
    reference.setAttribute("position", water.attributes.position);
    const check = () => {
      surface.sync(mesh.cells);
      reference.computeVertexNormals();
      expect(water.attributes.normal.array).toEqual(reference.attributes.normal.array);
    };
    try {
      for (const depth of [0.1, 0, 0.02]) {
        cell.waterVolume = cell.area * (SOIL_RETENTION + depth);
        check();
      }
      cell.elevation += 0.1;
      check();
      mesh.cells[cell.neighbors[0]].waterVolume = 0;
      check();
    } finally {
      reference.dispose();
      surface.dispose();
    }
  });

  it("陸の境界は位置・色・下草を揃えたまま法線を分け、セル内部では頂点を共有する", () => {
    const mesh = createGoldbergMesh(2);
    const surface = new PlanetSurface(mesh, new Data3DTexture());
    try {
      surface.sync(mesh.cells.map(c => ({ ...c, elevation: 0.5 })));
      const land = surface.landMesh.geometry;
      const water = surface.waterMesh.geometry;
      const shared = sharedWater(water).index!.array;
      const indices = land.index!.array;
      const owners = new Map<number, Map<number, number>>();
      for (let i = 0; i < shared.length; i++) {
        const cell = surface.triangleCells[Math.floor(i / 3)];
        const byCell = owners.get(shared[i]) ?? new Map<number, number>();
        if (byCell.has(cell) && byCell.get(cell) !== indices[i]) throw new Error("セル内の頂点が分離");
        byCell.set(cell, indices[i]);
        owners.set(shared[i], byCell);
      }
      const { position, normal, color, groundCover } = land.attributes;
      for (const byCell of owners.values()) {
        const [first, ...others] = byCell.values();
        for (const other of others) {
          expect(other).not.toBe(first);
          for (const attr of [position, color, groundCover, land.attributes.shore]) {
            expect(attr.array.slice(first * attr.itemSize, (first + 1) * attr.itemSize))
              .toEqual(attr.array.slice(other * attr.itemSize, (other + 1) * attr.itemSize));
          }
          const n = new Vector3().fromBufferAttribute(normal, first);
          expect(n.dot(new Vector3().fromBufferAttribute(normal, other))).toBeLessThan(0.9999);
        }
      }
    } finally {
      surface.dispose();
    }
  });

  it("標高が変わらない更新では地形を維持し、頂点色は初期化時と同じ結果になる", () => {
    const mesh = createGoldbergMesh(2);
    const surface = new PlanetSurface(mesh, new Data3DTexture());
    const reference = new PlanetSurface(mesh, new Data3DTexture());
    try {
      surface.sync(mesh.cells);
      const land = surface.landMesh.geometry;
      const before = land.attributes.color.array.slice();
      const cells = mesh.cells.map(cell => ({ ...cell, moisture: 0.8, vegetation: 0.45 }));
      expect(surface.sync(cells)).toBe(false);
      reference.sync(cells);
      expect(land.attributes.color.array).not.toEqual(before);
      for (const key of ["color", "groundCover", "position", "normal"]) {
        expect(land.attributes[key].array).toEqual(reference.landMesh.geometry.attributes[key].array);
      }
    } finally {
      surface.dispose();
      reference.dispose();
    }
  });

  it("下草は水底を含む全セルで植生量と水分を補間する", () => {
    const mesh = createGoldbergMesh(2);
    const surface = new PlanetSurface(mesh, new Data3DTexture());
    try {
      const land = mesh.cells.map(cell => ({
        ...cell, elevation: 0.5, vegetation: 0.25, moisture: 0.75
      }));
      surface.sync(land);
      const cover = surface.landMesh.geometry.attributes.groundCover;
      for (let i = 0; i < cover.count; i++) {
        expect(cover.getX(i)).toBe(0.25);
        expect(cover.getY(i)).toBe(0.75);
      }
      const lake = land.find(cell => cell.isPentagon)!;
      lake.vegetation = 0;
      lake.moisture = 1;
      lake.waterVolume = lake.area * (SOIL_RETENTION + 0.1);
      surface.sync(land);
      expect(cover.getX(lake.id)).toBe(0);
      for (const vertex of mesh.geometry.faces[lake.id].vertexIndices) {
        expect(cover.getX(land.length + vertex)).toBeCloseTo(0.5 / 3);
      }
      expect(cover.getX(lake.neighbors[0])).toBe(0.25);
    } finally {
      surface.dispose();
    }
  });

  it("湖岸や輪郭を斜めに横切るレイでも全三角形の判定と一致する", () => {
    const mesh = createGoldbergMesh(3);
    const surface = new PlanetSurface(mesh, new Data3DTexture());
    try {
      surface.sync(mesh.cells);
      const origin = new Vector3(2, 1, 3);
      for (const face of mesh.geometry.faces) {
        const target = new Vector3(...face.center);
        const ray = new Raycaster(origin, target.sub(origin).normalize());
        const hit = ray.intersectObjects([surface.landMesh, surface.waterMesh])[0];
        const expected = hit ? surface.triangleCells[hit.faceIndex!] : null;
        expect(surface.pickCell(ray.ray)).toBe(expected);
      }
    } finally {
      surface.dispose();
    }
  });

  it.each([true, false])("輪郭の水位変化と標高編集に続けて選択判定が追従する (五角形 %s)", isPentagon => {
    const mesh = createGoldbergMesh();
    const surface = new PlanetSurface(mesh, new Data3DTexture());
    try {
      const cells = mesh.cells.map(c => ({ ...c, elevation: 0.4, waterVolume: 0 }));
      const peak = cells.find(c => c.isPentagon === isPentagon)!;
      const face = mesh.geometry.faces[peak.id];
      const tangent = new Vector3(...face.tangent).normalize();
      const origin = new Vector3(...face.normal).multiplyScalar(1.23).addScaledVector(tangent, 3);
      const ray = new Raycaster(origin, tangent.negate());
      surface.sync(cells);
      expect(surface.pickCell(ray.ray)).toBeNull();
      peak.waterVolume = peak.area * (SOIL_RETENTION + 0.6);
      surface.sync(cells);
      expect(surface.pickCell(ray.ray)).toBe(peak.id);
      peak.waterVolume = 0;
      surface.sync(cells);
      expect(surface.pickCell(ray.ray)).toBeNull();
      peak.elevation = 1;
      surface.sync(cells);
      expect(surface.pickCell(ray.ray)).toBe(peak.id);
      const neighbor = cells[peak.neighbors[0]];
      neighbor.waterVolume = neighbor.area * (SOIL_RETENTION + 0.05);
      surface.sync(cells);
      expect(surface.pickCell(ray.ray)).toBe(peak.id);
      peak.elevation = 0.4;
      surface.sync(cells);
      expect(surface.pickCell(ray.ray)).toBeNull();
    } finally {
      surface.dispose();
    }
  });

  it("ペイント後も陸と水面を同じセル ID で選択できる", () => {
    const mesh = createGoldbergMesh();
    const surface = new PlanetSurface(mesh, new Data3DTexture());
    const id = mesh.cells.find(c => c.isPentagon)!.id;
    const normal = new Vector3(...mesh.geometry.faces[id].normal);
    const ray = new Raycaster(normal.clone().multiplyScalar(3), normal.clone().negate());
    for (const kind of ["water", "land"] as const) {
      const cell = mesh.cells[id];
      cell.waterVolume = kind === "water" ? cell.area * (SOIL_RETENTION + 0.1) : 0;
      const cells = editElevation(mesh.cells, [id], kind === "water" ? "raise" : "lower");
      expect(surface.sync(cells)).toBe(true);
      expect(surface.sync(cells)).toBe(false);
      const hit = ray.intersectObjects([surface.landMesh, surface.waterMesh])[0];
      expect(hit.object).toBe(kind === "water" ? surface.waterMesh : surface.landMesh);
      expect(surface.triangleCells[hit.faceIndex!]).toBe(id);
      expect(surface.pickCell(ray.ray)).toBe(id);
      if (kind === "land") expect(surface.vegetationRadius(id, 0, normal)).toBeCloseTo(hit.point.length());
    }
    surface.dispose();
  });

  it("ペイントで隣接セルの斜面が変わると植生の接地点も更新する", () => {
    const mesh = createGoldbergMesh();
    const surface = new PlanetSurface(mesh, new Data3DTexture());
    const cells = mesh.cells.map(c => ({ ...c, elevation: 0.7 }));
    const neighbor = cells[0].neighbors[0];
    const direction = new Vector3(...mesh.geometry.faces[0].normal)
      .lerp(new Vector3(...mesh.geometry.faces[neighbor].normal), 0.4).normalize();
    surface.sync(cells);
    const before = surface.vegetationRadius(0, 1, direction);
    surface.sync(editElevation(cells, [neighbor], "lower"));
    expect(surface.vegetationRadius(0, 1, direction)).toBeLessThan(before);
    surface.dispose();
  });

  it("隣接した高地の共有辺が独立峰の裾より高くなる", () => {
    const mesh = createGoldbergMesh();
    const cells = mesh.cells.map(c => ({ ...c, elevation: 0.4 }));
    const surface = new PlanetSurface(mesh, new Data3DTexture());
    cells[0].elevation = 0.95;
    surface.sync(cells);
    const peak = Math.max(...surface.outline(0).map(p => p.length()));
    cells[cells[0].neighbors[0]].elevation = 0.95;
    surface.sync(cells);
    expect(Math.max(...surface.outline(0).map(p => p.length()))).toBeGreaterThan(peak);
    surface.dispose();
  });
});
