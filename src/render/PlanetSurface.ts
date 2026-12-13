import {
  BufferGeometry, Color, type Data3DTexture, Float32BufferAttribute, Mesh, Ray, Sphere, Vector3
} from "three/webgpu";

import { SEA_LEVEL } from "../sim/goldberg";
import type { Cell, GoldbergMeshData } from "../types";
import { colorForCell } from "./cellVisualAppearance";
import { createLandSurfaceMaterial, createWaterSurfaceMaterial } from "./surfaceCellMaterial";

export const SURFACE_RADIUS = 1.12;
const sand = new Color("#efd094");
const shallows = new Color("#64dccc");
const depths = new Color("#0b597b");

function height(cell: Cell) {
  const d = cell.elevation - SEA_LEVEL;
  return d < 0 ? d * 0.2 : 0.005 + 0.045 * d + 0.44 * d ** 3;
}

export class PlanetSurface {
  readonly landMesh;
  readonly waterMesh = new Mesh(new BufferGeometry(), createWaterSurfaceMaterial());
  readonly triangleCells: number[] = [];
  private readonly outlines: number[][] = [];
  private readonly radii: number[][] = [];
  private readonly starts: number[] = [];
  private readonly directions: Vector3[];
  private readonly baseRadii: Float64Array;
  private readonly owners: number[][];
  private readonly midpoints: [a: number, b: number, u: number, v: number][] = [];
  private readonly elevations: Float64Array;
  private readonly heights: Float64Array;
  private readonly colors: Color[];
  private readonly planetBounds = new Sphere();
  private readonly cellBounds: Sphere[];
  private readonly vertexCells: Uint32Array;
  private readonly boundarySources: number[] = [];

  constructor(mesh: GoldbergMeshData, noiseTexture: Data3DTexture) {
    this.landMesh = new Mesh(new BufferGeometry(), createLandSurfaceMaterial(noiseTexture));
    const { vertices, faces } = mesh.geometry;
    // 先頭はセル中心、次に共有頂点、最後に細分化で生じた辺の中点を並べる。
    this.directions = faces.map(face => new Vector3(...face.normal));
    this.owners = faces.map(face => [face.cellId]);
    for (const vertex of vertices) {
      this.directions.push(new Vector3(...vertex).normalize());
      this.owners.push([]);
    }
    for (const face of faces) {
      for (const i of face.vertexIndices) this.owners[faces.length + i].push(face.cellId);
    }

    const edges = new Map<string, number>();
    const midpoint = (a: number, b: number) => {
      const key = a < b ? a + ":" + b : b + ":" + a;
      const found = edges.get(key);
      if (found !== undefined) return found;
      const id = this.directions.length;
      this.directions.push(this.directions[a].clone().add(this.directions[b]).normalize());
      if (a >= faces.length && b >= faces.length && a < this.owners.length && b < this.owners.length) {
        const [u, v] = this.owners[a].filter(id => this.owners[b].includes(id));
        this.midpoints.push([a, b, u, v]);
      } else {
        this.midpoints.push([a, b, -1, -1]);
      }
      edges.set(key, id);
      return id;
    };

    const indices: number[] = [];
    for (const { cellId, vertexIndices } of faces) {
      this.radii.push([]);
      this.starts.push(this.triangleCells.length);
      const outline: number[] = [];
      const split = (a: number, b: number, c: number, depth: number) => {
        if (depth === 0) {
          indices.push(a, b, c);
          this.triangleCells.push(cellId);
          return;
        }
        const ab = midpoint(a, b), bc = midpoint(b, c), ca = midpoint(c, a);
        split(a, ab, ca, depth - 1);
        split(ab, b, bc, depth - 1);
        split(ca, bc, c, depth - 1);
        split(ab, bc, ca, depth - 1);
      };
      for (let i = 0; i < vertexIndices.length; i++) {
        const a = faces.length + vertexIndices[i];
        const b = faces.length + vertexIndices[(i + 1) % vertexIndices.length];
        split(cellId, a, b, 2);
        const m = midpoint(a, b);
        outline.push(a, midpoint(a, m), m, midpoint(m, b));
      }
      this.outlines.push(outline);
    }
    this.starts.push(this.triangleCells.length);

    const size = this.directions.length;
    // 陸と水面を同じ量だけ下げ、湖岸の位置とセル間の連続性を保つ。
    const bevelDepth = faces.reduce((sum, face) => sum + face.inradius, 0) / faces.length * 0.08;
    this.baseRadii = new Float64Array(size).fill(SURFACE_RADIUS);
    for (const outline of this.outlines) {
      for (const i of outline) this.baseRadii[i] = SURFACE_RADIUS - bevelDepth;
    }
    this.elevations = new Float64Array(faces.length).fill(NaN);
    this.heights = new Float64Array(size);
    this.colors = this.directions.map(() => new Color());
    // 三角形はセルごとに連続する。別セルで再び使う頂点だけ複製し、
    // computeVertexNormals の平均化をセル内に限定する。
    const lastCell = new Int32Array(size).fill(-1);
    const localIndex = new Uint32Array(size);
    const splitIndices = indices.map((source, i) => {
      const cell = this.triangleCells[Math.floor(i / 3)];
      if (lastCell[source] !== cell) {
        localIndex[source] = lastCell[source] === -1 ? source : size + this.boundarySources.length;
        if (lastCell[source] !== -1) this.boundarySources.push(source);
        lastCell[source] = cell;
      }
      return localIndex[source];
    });
    const land = this.landMesh.geometry;
    const water = this.waterMesh.geometry;
    const vertexCount = size + this.boundarySources.length;
    this.vertexCells = new Uint32Array(vertexCount);
    for (let i = 0; i < splitIndices.length; i++) {
      this.vertexCells[splitIndices[i]] = this.triangleCells[Math.floor(i / 3)];
    }
    for (const geometry of [land, water]) {
      geometry.setIndex(splitIndices);
      geometry.setAttribute("position", new Float32BufferAttribute(vertexCount * 3, 3));
      geometry.setAttribute("color", new Float32BufferAttribute(vertexCount * 3, 3));
    }
    land.setAttribute("groundCover", new Float32BufferAttribute(vertexCount * 2, 2));
    this.directions.forEach(({ x, y, z }, i) => {
      const radius = this.baseRadii[i];
      water.attributes.position.setXYZ(i, x * radius, y * radius, z * radius);
    });
    // 水面の形状は固定なので、セル内の法線を初期化時に一度だけ計算する。
    const position = water.attributes.position;
    this.boundarySources.forEach((source, j) => {
      position.setXYZ(size + j, position.getX(source), position.getY(source), position.getZ(source));
    });
    water.computeVertexNormals();
    water.computeBoundingSphere();
    this.cellBounds = faces.map(face => new Sphere(new Vector3().fromBufferAttribute(position, face.cellId)));
  }

  sync(cells: Cell[]) {
    let changed = false;
    const land = this.landMesh.geometry;
    const water = this.waterMesh.geometry;
    const h = this.heights;
    const colors = this.colors;
    // 植生量と水分を地表色と同じ共有頂点で補間し、砂浜では下草を切る。
    const cover = land.attributes.groundCover;
    for (const cell of cells) {
      if (this.elevations[cell.id] !== cell.elevation) {
        changed = true;
        this.elevations[cell.id] = cell.elevation;
        h[cell.id] = height(cell);
        this.radii[cell.id].length = 0;
        for (const neighbor of cell.neighbors) this.radii[neighbor].length = 0;
      }
      colorForCell(cell, colors[cell.id]);
      if (cell.terrainKind === "water") cover.setXY(cell.id, 0, 0);
      else cover.setXY(cell.id, cell.vegetation, cell.moisture);
    }
    // 異なる地形の境界を水面に固定し、内陸では周囲の標高を補間する。
    for (let i = cells.length; i < this.owners.length; i++) {
      const [a, b, c] = this.owners[i];
      const coast = (h[a] < 0) !== (h[b] < 0) || (h[a] < 0) !== (h[c] < 0);
      if (changed) h[i] = coast ? 0 : (h[a] + h[b] + h[c]) / 3;
      if (coast) {
        colors[i].copy(sand);
        cover.setXY(i, 0, 0);
      } else {
        colors[i].copy(colors[a]).add(colors[b]).add(colors[c]).multiplyScalar(1 / 3);
        cover.setXY(i,
          (cover.getX(a) + cover.getX(b) + cover.getX(c)) / 3,
          (cover.getY(a) + cover.getY(b) + cover.getY(c)) / 3
        );
      }
    }
    for (let j = 0; j < this.midpoints.length; j++) {
      const i = this.owners.length + j;
      const [a, b, u, v] = this.midpoints[j];
      if (changed) h[i] = (h[a] + h[b]) / 2;
      colors[i].copy(colors[a]).lerp(colors[b], 0.5);
      if (u < 0 || (h[u] < 0) !== (h[v] < 0)) {
        cover.setXY(i, (cover.getX(a) + cover.getX(b)) / 2, (cover.getY(a) + cover.getY(b)) / 2);
        continue;
      }
      // 高地同士の間は尾根を保ち、孤立した高地の裾はなだらかにつなぐ。
      if (changed) {
        const ridge = h[u] > 0 ? Math.min(h[u], h[v]) : (h[u] + h[v]) / 2;
        h[i] = (h[i] + ridge) / 2;
      }
      cover.setXY(i,
        (cover.getX(a) + cover.getX(b) + cover.getX(u) + cover.getX(v)) / 4,
        (cover.getY(a) + cover.getY(b) + cover.getY(u) + cover.getY(v)) / 4
      );
      colors[i].lerp(colors[u], 1 / 3).lerp(colors[v], 1 / 4);
    }
    const tint = new Color();
    for (let i = 0; i < h.length; i++) {
      const { r, g, b } = colors[i];
      const shade = this.baseRadii[i] < SURFACE_RADIUS ? 0.7 : 1;
      land.attributes.color.setXYZ(i, r * shade, g * shade, b * shade);
      if (!changed) continue;
      const { x, y, z } = this.directions[i];
      const radius = this.baseRadii[i] + h[i];
      land.attributes.position.setXYZ(i, x * radius, y * radius, z * radius);
      tint.copy(shallows).lerp(depths, 1 - Math.exp(Math.min(0, h[i]) * 75));
      water.attributes.color.setXYZ(i, tint.r * shade, tint.g * shade, tint.b * shade);
    }
    // 境界の両側で法線以外の属性を一致させ、標高編集後も隙間を作らない。
    const { position, color } = land.attributes;
    for (let j = 0; j < this.boundarySources.length; j++) {
      const source = this.boundarySources[j];
      const target = h.length + j;
      color.setXYZ(target, color.getX(source), color.getY(source), color.getZ(source));
      cover.setXY(target, cover.getX(source), cover.getY(source));
      if (!changed) continue;
      position.setXYZ(target, position.getX(source), position.getY(source), position.getZ(source));
      const waterColor = water.attributes.color;
      waterColor.setXYZ(target, waterColor.getX(source), waterColor.getY(source), waterColor.getZ(source));
    }
    cover.needsUpdate = true;
    land.attributes.color.needsUpdate = true;
    if (changed) {
      land.attributes.position.needsUpdate = true;
      water.attributes.color.needsUpdate = true;
      land.computeVertexNormals();
      land.computeBoundingSphere();
      this.updatePickBounds();
    }
    return changed;
  }

  // セルの水面中心から最も遠い頂点までを覆う。標高が変わったときだけ更新する。
  private updatePickBounds() {
    const land = this.landMesh.geometry;
    const water = this.waterMesh.geometry;
    this.planetBounds.copy(land.boundingSphere!).union(water.boundingSphere!);
    const point = new Vector3();
    for (const sphere of this.cellBounds) sphere.radius = 0;
    for (let i = 0; i < this.vertexCells.length; i++) {
      const sphere = this.cellBounds[this.vertexCells[i]];
      sphere.radius = Math.max(sphere.radius,
        point.fromBufferAttribute(land.attributes.position, i).distanceToSquared(sphere.center),
        point.fromBufferAttribute(water.attributes.position, i).distanceToSquared(sphere.center));
    }
    for (const sphere of this.cellBounds) sphere.radius = Math.sqrt(sphere.radius) + 1e-7;
  }

  pickCell(ray: Ray): number | null {
    const entry = ray.intersectSphere(this.planetBounds, new Vector3());
    if (!entry) return null;
    // 球との交点から先を調べ、輪郭付近で手前の山に当たる場合も候補に含める。
    const path = new Ray(entry, ray.direction);
    const land = this.landMesh.geometry;
    const water = this.waterMesh.geometry;
    const indices = land.index!.array;
    const a = new Vector3(), b = new Vector3(), c = new Vector3(), hit = new Vector3();
    let closest = Infinity;
    let picked: number | null = null;
    const candidates: number[] = [];
    for (let id = 0; id < this.cellBounds.length; id++) {
      if (path.intersectsSphere(this.cellBounds[id])) candidates.push(id);
    }
    // 共有辺で同じ距離になった場合も従来の陸、水面、三角形の順序を保つ。
    for (const { attributes } of [land, water]) {
      for (const id of candidates) {
        for (let t = this.starts[id]; t < this.starts[id + 1]; t++) {
          a.fromBufferAttribute(attributes.position, indices[3 * t]);
          b.fromBufferAttribute(attributes.position, indices[3 * t + 1]);
          c.fromBufferAttribute(attributes.position, indices[3 * t + 2]);
          if (!ray.intersectTriangle(a, b, c, true, hit)) continue;
          const distance = ray.origin.distanceTo(hit);
          if (distance < closest) {
            closest = distance;
            picked = id;
          }
        }
      }
    }
    return picked;
  }

  outline(cellId: number) {
    return this.outlines[cellId]?.map(i =>
      this.directions[i].clone().multiplyScalar(this.baseRadii[i] + Math.max(0, this.heights[i]) + 0.002)
    );
  }

  // 植生の根元を、所属セルの三角形だけに対して投影する。
  vegetationRadius(cellId: number, slot: number, direction: Vector3) {
    return this.radii[cellId][slot] ??= this.radiusAt(cellId, direction);
  }

  private radiusAt(cellId: number, direction: Vector3) {
    const { index, attributes } = this.landMesh.geometry;
    const indices = index!.array;
    const ray = new Ray(new Vector3(), direction);
    const a = new Vector3(), b = new Vector3(), c = new Vector3(), hit = new Vector3();
    for (let t = this.starts[cellId]; t < this.starts[cellId + 1]; t++) {
      a.fromBufferAttribute(attributes.position, indices[3 * t]);
      b.fromBufferAttribute(attributes.position, indices[3 * t + 1]);
      c.fromBufferAttribute(attributes.position, indices[3 * t + 2]);
      if (ray.intersectTriangle(a, b, c, false, hit)) return hit.length();
    }
    return SURFACE_RADIUS + this.heights[cellId];
  }

  dispose() {
    for (const mesh of [this.landMesh, this.waterMesh]) {
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
  }
}
