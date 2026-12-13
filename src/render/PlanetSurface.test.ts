import { Raycaster, Vector3 } from "three/webgpu";
import { describe, expect, it } from "vitest";
import { createGoldbergMesh } from "../sim/goldberg";
import { setCellTerrainKind } from "../editor/planetEditor";
import { PlanetSurface } from "./PlanetSurface";

describe("PlanetSurface", () => {
  it("平坦な陸と水面でも五角形・六角形の共有辺が一段低く、選択線はその上にある", () => {
    const mesh = createGoldbergMesh(3);
    const surface = new PlanetSurface(mesh);
    for (const kind of ["land", "water"] as const) {
      surface.sync(mesh.cells.map(c => ({
        ...c, terrainKind: kind, elevation: kind === "land" ? 0.5 : 0.2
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

  it("五角形と六角形の辺を共有し、細分化しても穴がない", () => {
    const mesh = createGoldbergMesh(3);
    const surface = new PlanetSurface(mesh);
    surface.sync(mesh.cells);
    const geometry = surface.landMesh.geometry;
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

  it("標高が変わらない更新では地形を維持し、頂点色は初期化時と同じ結果になる", () => {
    const mesh = createGoldbergMesh(2);
    const surface = new PlanetSurface(mesh);
    const reference = new PlanetSurface(mesh);
    try {
      surface.sync(mesh.cells);
      const land = surface.landMesh.geometry;
      const before = land.attributes.color.array.slice();
      const cells = mesh.cells.map(cell => ({ ...cell, moisture: 0.8, vegetation: 0.45 }));
      expect(surface.sync(cells)).toBe(false);
      reference.sync(cells);
      expect(land.attributes.color.array).not.toEqual(before);
      for (const key of ["color", "position", "normal"]) {
        expect(land.attributes[key].array).toEqual(reference.landMesh.geometry.attributes[key].array);
      }
    } finally {
      surface.dispose();
      reference.dispose();
    }
  });

  it("ペイント後も陸と水面を同じセル ID で選択できる", () => {
    const mesh = createGoldbergMesh();
    const surface = new PlanetSurface(mesh);
    const id = mesh.cells.find(c => c.isPentagon)!.id;
    const normal = new Vector3(...mesh.geometry.faces[id].normal);
    const ray = new Raycaster(normal.clone().multiplyScalar(3), normal.clone().negate());
    for (const kind of ["water", "land"] as const) {
      const cells = setCellTerrainKind(mesh.cells, id, kind);
      expect(surface.sync(cells)).toBe(true);
      expect(surface.sync(cells)).toBe(false);
      const hit = ray.intersectObjects([surface.landMesh, surface.waterMesh])[0];
      expect(hit.object).toBe(kind === "water" ? surface.waterMesh : surface.landMesh);
      expect(surface.triangleCells[hit.faceIndex!]).toBe(id);
      if (kind === "land") expect(surface.vegetationRadius(id, 0, normal)).toBeCloseTo(hit.point.length());
    }
    surface.dispose();
  });

  it("ペイントで隣接セルの斜面が変わると植生の接地点も更新する", () => {
    const mesh = createGoldbergMesh();
    const surface = new PlanetSurface(mesh);
    const cells = mesh.cells.map(c => ({ ...c, terrainKind: "land" as const, elevation: 0.7 }));
    const neighbor = cells[0].neighbors[0];
    const direction = new Vector3(...mesh.geometry.faces[0].normal)
      .lerp(new Vector3(...mesh.geometry.faces[neighbor].normal), 0.4).normalize();
    surface.sync(cells);
    const before = surface.vegetationRadius(0, 1, direction);
    surface.sync(setCellTerrainKind(cells, neighbor, "water"));
    expect(surface.vegetationRadius(0, 1, direction)).toBeLessThan(before);
    surface.dispose();
  });

  it("隣接した高地の共有辺が独立峰の裾より高くなる", () => {
    const mesh = createGoldbergMesh();
    const cells = mesh.cells.map(c => ({ ...c, terrainKind: "land" as const, elevation: 0.4 }));
    const surface = new PlanetSurface(mesh);
    cells[0].elevation = 0.95;
    surface.sync(cells);
    const peak = Math.max(...surface.outline(0).map(p => p.length()));
    cells[cells[0].neighbors[0]].elevation = 0.95;
    surface.sync(cells);
    expect(Math.max(...surface.outline(0).map(p => p.length()))).toBeGreaterThan(peak);
    surface.dispose();
  });
});
