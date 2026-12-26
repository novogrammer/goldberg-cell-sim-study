import {
  BufferGeometry, Color, type Data3DTexture, Float32BufferAttribute, Mesh, Ray, Sphere, Triangle, Vector3
} from "three/webgpu";

import { SOIL_RETENTION, surfaceWaterDepth } from "../sim/surfaceWater";
import { SEA_LEVEL, SUN_POSITION } from "../sim/goldberg";
import type { Cell, GoldbergMeshData } from "../types";
import { colorForCell } from "./cellVisualAppearance";
import { createLandSurfaceMaterial, createWaterSurfaceMaterial } from "./surfaceCellMaterial";

export const SURFACE_RADIUS = 1.12;
const WATER_DEPTH_HIGH = 0.000005;
const WATER_DEPTH_LOW = 0;
// 乾いた側へ補間するための標高差。
const DRY_GAP = 0.001;
// 最遠ズームでも地表と水面の深度が競合しないよう、描画半径で確保する間隔。
const MIN_SURFACE_GAP = 0.0002;

// 標高と水位は同じ単位で補間し、頂点位置を決めるときだけ描画用の高さに変換する。
function height(elevation: number) {
  const d = elevation - SEA_LEVEL;
  return d < 0 ? d * 0.2 : 0.045 * d + 0.44 * (d * d * d);
}

function waterHeight(elevation: number, level: number) {
  const ground = height(elevation);
  return level > elevation
    ? Math.max(height(level), ground + MIN_SURFACE_GAP)
    : Math.min(height(level), ground - MIN_SURFACE_GAP);
}

// 中心と角の中点（半径の 50%）を中心と同じ高さにする。
// 2 回目の細分化でも内側は一定になり、外側だけが共有辺へ傾斜する。
function midpointLevel(levels: Float64Array, a: number, b: number, cellCount: number) {
  if (a < cellCount) return levels[a];
  if (b < cellCount) return levels[b];
  return (levels[a] + levels[b]) / 2;
}

// 地表と水面は同じ分割を使う。地表への投影時に頂点と重みを保存すれば、
// 水位や植生だけが変化したときはレイを再計算せず同じ場所を参照できる。
export interface SurfaceSamples {
  indices: Uint32Array;
  weights: Float32Array;
}

export class PlanetSurface {
  readonly landMesh;
  readonly waterMesh;
  readonly triangleCells: number[] = [];
  private readonly outlines: number[][] = [];
  private readonly radii: number[][] = [];
  private readonly starts: number[] = [];
  private lastTriangle = -1;
  private readonly sectorPlanes: Vector3[][] = [];
  private readonly directions: Vector3[];
  private readonly baseRadii: Float64Array;
  private readonly owners: number[][];
  private readonly midpoints: [a: number, b: number, u: number, v: number][] = [];
  private readonly elevations: Float64Array;
  private readonly waterLevels: Float64Array;
  private readonly colors: Color[];
  private readonly planetBounds = new Sphere();
  private readonly cellBounds: Sphere[];
  private readonly landRadiusSq: Float64Array;
  private readonly waterDirty: Uint8Array;
  private readonly cellVertexStarts: Uint32Array;
  private readonly vertexOffsets: Uint32Array;
  private readonly boundarySources: number[] = [];

  constructor(mesh: GoldbergMeshData, noiseTexture: Data3DTexture, readonly sunPosition = new Vector3(...SUN_POSITION)) {
    this.waterMesh = new Mesh(new BufferGeometry(), createWaterSurfaceMaterial(sunPosition));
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
      this.sectorPlanes.push(vertexIndices.map(v =>
        new Vector3().crossVectors(this.directions[cellId], this.directions[faces.length + v])
      ));
    }
    this.starts.push(this.triangleCells.length);

    const size = this.directions.length;
    // 陸と水面を同じ量だけ下げ、湖岸の位置とセル間の連続性を保つ。
    const bevelDepth = faces.reduce((sum, face) => sum + face.inradius, 0) / faces.length * 0.08;
    this.baseRadii = new Float64Array(size).fill(SURFACE_RADIUS);
    for (const outline of this.outlines) {
      for (const i of outline) this.baseRadii[i] = SURFACE_RADIUS - bevelDepth;
    }
    this.elevations = new Float64Array(size).fill(NaN);
    this.waterLevels = new Float64Array(size);
    this.colors = this.directions.map(() => new Color());
    // 三角形はセルごとに連続する。別セルで再び使う頂点だけ複製し、
    // computeVertexNormals の平均化をセル内に限定する。
    const lastCell = new Int32Array(size).fill(-1);
    const localIndex = new Uint32Array(size);
    this.waterDirty = new Uint8Array(faces.length);
    this.cellVertexStarts = new Uint32Array(faces.length + 1);
    const vertexOffsets: number[] = [];
    const splitIndices = indices.map((source, i) => {
      const cell = this.triangleCells[Math.floor(i / 3)];
      if (lastCell[source] !== cell) {
        localIndex[source] = lastCell[source] === -1 ? source : size + this.boundarySources.length;
        if (lastCell[source] !== -1) this.boundarySources.push(source);
        lastCell[source] = cell;
        // セル内で初めて使う頂点だけ、位置・法線配列でのオフセットを記録する。
        vertexOffsets.push(3 * localIndex[source]);
        this.cellVertexStarts[cell + 1] = vertexOffsets.length;
      }
      return localIndex[source];
    });
    this.vertexOffsets = new Uint32Array(vertexOffsets);
    const land = this.landMesh.geometry;
    const water = this.waterMesh.geometry;
    const vertexCount = size + this.boundarySources.length;
    this.landRadiusSq = new Float64Array(faces.length);
    // x: 描画半径の差、y: 補正前の水位と標高の差、z: 地質、w: 面取りの明度。
    const shore = new Float32BufferAttribute(vertexCount * 4, 4);
    for (const geometry of [land, water]) {
      geometry.setIndex(splitIndices);
      geometry.setAttribute("position", new Float32BufferAttribute(vertexCount * 3, 3));
      geometry.setAttribute("shore", shore);
    }
    land.setAttribute("color", new Float32BufferAttribute(vertexCount * 3, 3));
    water.setAttribute("bedColor", land.attributes.color);
    water.setAttribute("normal", new Float32BufferAttribute(vertexCount * 3, 3));
    water.boundingSphere = new Sphere();
    land.setAttribute("groundCover", new Float32BufferAttribute(vertexCount * 2, 2));
    this.cellBounds = faces.map(face => new Sphere(this.directions[face.cellId].clone().multiplyScalar(SURFACE_RADIUS)));
  }

  sync(cells: Cell[]) {
    let changed = false;
    const land = this.landMesh.geometry;
    const h = this.elevations;
    const w = this.waterLevels;
    this.waterDirty.fill(0);
    let waterChanged = false;
    const colors = this.colors;
    // 水底も地表と同じ属性を保ち、水が引いたときにそのまま露出する。
    const cover = land.attributes.groundCover;
    const shore = land.attributes.shore;
    for (const cell of cells) {
      // 初回と標高編集時は非表示から判定し、それ以外は前回の描画水位を使う。
      const wasVisible = h[cell.id] === cell.elevation && w[cell.id] > cell.elevation;
      if (h[cell.id] !== cell.elevation) {
        changed = true;
        h[cell.id] = cell.elevation;
        this.radii[cell.id].length = 0;
        for (const neighbor of cell.neighbors) this.radii[neighbor].length = 0;
      }
      colorForCell(cell, colors[cell.id]);
      cover.setXY(cell.id, cell.vegetation, cell.moisture);
      shore.setZ(cell.id, cell.geology);
      const depth = surfaceWaterDepth(cell.waterVolume, cell.area);
      // 保水容量を引く際の丸めで High ちょうどの水深を見落とさないよう、体積で判定する。
      const visible = wasVisible
        ? depth > WATER_DEPTH_LOW
        : cell.waterVolume >= cell.area * (SOIL_RETENTION + WATER_DEPTH_HIGH);
      const level = visible ? cell.elevation + depth : cell.elevation - DRY_GAP;
      if (w[cell.id] !== level) {
        w[cell.id] = level;
        waterChanged = true;
        // 共有辺と角で補間した位置が変わるため、隣接セルの法線と境界球も更新する。
        this.waterDirty[cell.id] = 1;
        for (const neighbor of cell.neighbors) this.waterDirty[neighbor] = 1;
      }
    }
    for (let i = cells.length; i < this.owners.length; i++) {
      const [a, b, c] = this.owners[i];
      if (changed) h[i] = (h[a] + h[b] + h[c]) / 3;
      shore.setZ(i, (shore.getZ(a) + shore.getZ(b) + shore.getZ(c)) / 3);
      colors[i].copy(colors[a]).add(colors[b]).add(colors[c]).multiplyScalar(1 / 3);
      cover.setXY(i,
        (cover.getX(a) + cover.getX(b) + cover.getX(c)) / 3,
        (cover.getY(a) + cover.getY(b) + cover.getY(c)) / 3
      );
    }
    for (let j = 0; j < this.midpoints.length; j++) {
      const i = this.owners.length + j;
      const [a, b, u, v] = this.midpoints[j];
      if (changed) h[i] = midpointLevel(h, a, b, cells.length);
      shore.setZ(i, (shore.getZ(a) + shore.getZ(b)) / 2);
      colors[i].copy(colors[a]).lerp(colors[b], 0.5);
      if (u < 0) {
        cover.setXY(i, (cover.getX(a) + cover.getX(b)) / 2, (cover.getY(a) + cover.getY(b)) / 2);
        continue;
      }
      // 高地同士の間は尾根を保ち、孤立した高地の裾はなだらかにつなぐ。
      if (changed) {
        const ridge = h[u] > SEA_LEVEL && h[v] > SEA_LEVEL ? Math.min(h[u], h[v]) : (h[u] + h[v]) / 2;
        h[i] = (h[i] + ridge) / 2;
      }
      cover.setXY(i,
        (cover.getX(a) + cover.getX(b) + cover.getX(u) + cover.getX(v)) / 4,
        (cover.getY(a) + cover.getY(b) + cover.getY(u) + cover.getY(v)) / 4
      );
      colors[i].lerp(colors[u], 1 / 3).lerp(colors[v], 1 / 4);
    }
    for (let i = 0; i < h.length; i++) {
      const { r, g, b } = colors[i];
      const shade = this.baseRadii[i] < SURFACE_RADIUS ? 0.7 : 1;
      shore.setW(i, shade);
      land.attributes.color.setXYZ(i, r * shade, g * shade, b * shade);
      if (!changed) continue;
      const { x, y, z } = this.directions[i];
      const radius = this.baseRadii[i] + height(h[i]);
      land.attributes.position.setXYZ(i, x * radius, y * radius, z * radius);
    }
    // 境界の両側で法線以外の属性を一致させ、標高編集後も隙間を作らない。
    const { position, color } = land.attributes;
    for (let j = 0; j < this.boundarySources.length; j++) {
      const source = this.boundarySources[j];
      const target = h.length + j;
      color.setXYZ(target, color.getX(source), color.getY(source), color.getZ(source));
      shore.setZ(target, shore.getZ(source));
      shore.setW(target, shore.getW(source));
      cover.setXY(target, cover.getX(source), cover.getY(source));
      if (!changed) continue;
      position.setXYZ(target, position.getX(source), position.getY(source), position.getZ(source));
    }
    shore.needsUpdate = true;
    cover.needsUpdate = true;
    land.attributes.color.needsUpdate = true;
    if (changed) {
      land.attributes.position.needsUpdate = true;
      land.computeVertexNormals();
      land.computeBoundingSphere();
    }
    if (changed || waterChanged) {
      if (changed) this.waterDirty.fill(1);
      this.updateWater();
      this.updatePickBounds(changed);
    }
    return changed || waterChanged;
  }

  // 共有頂点は水のあるセルだけで補間し、乾いた側へ水がはみ出さないようにする。
  private updateWater() {
    const h = this.elevations;
    const w = this.waterLevels;
    for (let i = this.cellBounds.length; i < this.owners.length; i++) {
      const owners = this.owners[i];
      let sum = 0, count = 0;
      for (const id of owners) {
        if (w[id] > h[id]) {
          sum += w[id];
          count++;
        }
      }
      const level = count ? sum / count : h[i] - DRY_GAP;
      w[i] = count === owners.length ? level : Math.min(level, h[i] - DRY_GAP);
    }
    for (let j = 0; j < this.midpoints.length; j++) {
      const i = this.owners.length + j;
      const [a, b, u, v] = this.midpoints[j];
      if (u < 0) {
        w[i] = midpointLevel(w, a, b, this.cellBounds.length);
      } else if (w[u] > h[u] && w[v] > h[v]) {
        w[i] = (w[u] + w[v]) / 2;
      } else {
        const level = w[u] > h[u] ? w[u] : w[v] > h[v] ? w[v] : h[i] - DRY_GAP;
        w[i] = Math.min(level, h[i] - DRY_GAP);
      }
    }
    const water = this.waterMesh.geometry;
    const { position, shore } = water.attributes;
    let maxRadius = 0;
    for (let i = 0; i < w.length; i++) {
      const { x, y, z } = this.directions[i];
      const radius = this.baseRadii[i] + waterHeight(h[i], w[i]);
      maxRadius = Math.max(maxRadius, radius);
      position.setXYZ(i, x * radius, y * radius, z * radius);
      shore.setXY(i, radius - this.baseRadii[i] - height(h[i]), w[i] - h[i]);
    }
    for (let j = 0; j < this.boundarySources.length; j++) {
      const source = this.boundarySources[j];
      const target = w.length + j;
      position.setXYZ(target, position.getX(source), position.getY(source), position.getZ(source));
      shore.setXY(target, shore.getX(source), shore.getY(source));
    }
    position.needsUpdate = true;
    water.boundingSphere!.radius = maxRadius + 1e-7;
    this.updateWaterNormals();
  }

  // セル境界で頂点が分離されているので、対象セル内だけで面積重み付き法線を再計算できる。
  private updateWaterNormals() {
    const water = this.waterMesh.geometry;
    const index = water.index!.array;
    const p = water.attributes.position.array;
    const n = water.attributes.normal.array;
    for (let id = 0; id < this.waterDirty.length; id++) {
      if (!this.waterDirty[id]) continue;
      const start = this.cellVertexStarts[id], end = this.cellVertexStarts[id + 1];
      for (let j = start; j < end; j++) {
        const k = this.vertexOffsets[j];
        n[k] = n[k + 1] = n[k + 2] = 0;
      }
      const stop = 3 * this.starts[id + 1];
      for (let i = 3 * this.starts[id]; i < stop; i += 3) {
        const a = 3 * index[i], b = 3 * index[i + 1], c = 3 * index[i + 2];
        const ux = p[c] - p[b], uy = p[c + 1] - p[b + 1], uz = p[c + 2] - p[b + 2];
        const vx = p[a] - p[b], vy = p[a + 1] - p[b + 1], vz = p[a + 2] - p[b + 2];
        const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
        for (let j = i; j < i + 3; j++) {
          const k = 3 * index[j];
          n[k] += x;
          n[k + 1] += y;
          n[k + 2] += z;
        }
      }
      for (let j = start; j < end; j++) {
        const i = this.vertexOffsets[j];
        const x = n[i], y = n[i + 1], z = n[i + 2];
        const scale = 1 / (Math.sqrt(x * x + y * y + z * z) || 1);
        n[i] *= scale;
        n[i + 1] *= scale;
        n[i + 2] *= scale;
      }
    }
    water.attributes.normal.needsUpdate = true;
  }

  // 地形と変動する水面の両方を覆う。
  private updatePickBounds(terrainChanged: boolean) {
    const land = this.landMesh.geometry;
    const water = this.waterMesh.geometry;
    this.planetBounds.copy(land.boundingSphere!).union(water.boundingSphere!);
    const point = new Vector3();
    const landPositions = land.attributes.position.array;
    const waterPositions = water.attributes.position.array;
    for (let id = 0; id < this.cellBounds.length; id++) {
      if (!this.waterDirty[id]) continue;
      const sphere = this.cellBounds[id];
      const start = this.cellVertexStarts[id], end = this.cellVertexStarts[id + 1];
      // 球の中心は固定。地表側の最大距離は標高が変わるまで再利用する。
      if (terrainChanged) {
        let landSq = 0;
        for (let j = start; j < end; j++) {
          point.fromArray(landPositions, this.vertexOffsets[j]);
          landSq = Math.max(landSq, point.distanceToSquared(sphere.center));
        }
        this.landRadiusSq[id] = landSq;
      }
      let radiusSq = this.landRadiusSq[id];
      for (let j = start; j < end; j++) {
        point.fromArray(waterPositions, this.vertexOffsets[j]);
        radiusSq = Math.max(radiusSq, point.distanceToSquared(sphere.center));
      }
      sphere.radius = Math.sqrt(radiusSq) + 1e-7;
    }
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
    return this.outlines[cellId]?.map(i => {
      const elevation = this.elevations[i], level = this.waterLevels[i];
      const top = level > elevation ? waterHeight(elevation, level) : height(elevation);
      return this.directions[i].clone().multiplyScalar(this.baseRadii[i] + top + 0.002);
    });
  }

  // 植生の根元を、所属セルの三角形だけに対して投影する。
  vegetationRadius(cellId: number, slot: number, direction: Vector3) {
    return this.radii[cellId][slot] ??= this.radiusAt(cellId, direction);
  }

  // 海底など、全頂点で十分な深さがあるセルを流路の生成前に除く。
  isSubmerged(cellId: number, clearance: number) {
    const { index, attributes } = this.waterMesh.geometry;
    const shore = attributes.shore.array, indices = index!.array;
    for (let i = this.starts[cellId] * 3; i < this.starts[cellId + 1] * 3; i++) {
      if (shore[indices[i] * 4] <= clearance) return false;
    }
    return true;
  }

  // 細分化後の共有辺に沿って補間し、境界上のレイ判定の丸め誤差を避ける。
  edgePoint(cellId: number, edge: number, fraction: number, samples?: SurfaceSamples, offset = 0) {
    const outline = this.outlines[cellId];
    const offsetOnEdge = (edge + fraction) * 4;
    const i = Math.floor(offsetOnEdge);
    const positions = this.landMesh.geometry.attributes.position;
    const u = outline[i % outline.length], v = outline[(i + 1) % outline.length];
    if (samples) {
      samples.indices.set([u, v, v], offset);
      samples.weights.set([1 - (offsetOnEdge - i), offsetOnEdge - i, 0], offset);
    }
    const a = new Vector3().fromBufferAttribute(positions, u);
    const b = new Vector3().fromBufferAttribute(positions, v);
    return a.lerp(b, offsetOnEdge - i);
  }

  radiusAt(cellId: number, direction: Vector3, samples?: SurfaceSamples, offset = 0) {
    const { index, attributes } = this.landMesh.geometry;
    const indices = index!.array;
    const ray = new Ray(new Vector3(), direction);
    const a = new Vector3(), b = new Vector3(), c = new Vector3(), hit = new Vector3();
    // 流路の連続サンプルは同じ三角形やその近傍に集まる。
    // 中心と隣り合う角で囲む扇形に絞る。各扇形は 2 回の細分化で 16 面になる。
    const planes = this.sectorPlanes[cellId];
    let start = this.starts[cellId], end = this.starts[cellId + 1];
    for (let i = 0; i < planes.length; i++) {
      if (planes[i].dot(direction) >= 0 && planes[(i + 1) % planes.length].dot(direction) <= 0) {
        start += i * 16;
        end = start + 16;
        break;
      }
    }
    const hint = this.lastTriangle >= start && this.lastTriangle < end ? this.lastTriangle : start;
    for (let i = 0; i < end - start; i++) {
      let t = hint + (i % 2 ? -(i + 1) / 2 : i / 2);
      if (t < start) t += end - start;
      if (t >= end) t -= end - start;
      a.fromBufferAttribute(attributes.position, indices[3 * t]);
      b.fromBufferAttribute(attributes.position, indices[3 * t + 1]);
      c.fromBufferAttribute(attributes.position, indices[3 * t + 2]);
      if (ray.intersectTriangle(a, b, c, false, hit)) {
        this.lastTriangle = t;
        const radius = hit.length();
        if (samples) {
          samples.indices[offset] = indices[3 * t];
          samples.indices[offset + 1] = indices[3 * t + 1];
          samples.indices[offset + 2] = indices[3 * t + 2];
          Triangle.getBarycoord(hit, a, b, c, hit);
          hit.toArray(samples.weights, offset);
        }
        return radius;
      }
    }
    if (samples) {
      samples.indices[offset] = cellId;
      samples.weights[offset] = 1;
    }
    return SURFACE_RADIUS + height(this.elevations[cellId]);
  }

  dispose() {
    for (const mesh of [this.landMesh, this.waterMesh]) {
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
  }
}
