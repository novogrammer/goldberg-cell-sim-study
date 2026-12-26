import {
  BufferAttribute, BufferGeometry, CubicBezierCurve3, DynamicDrawUsage, Float32BufferAttribute,
  MathUtils, Mesh, Vector3
} from "three/webgpu";
import { surfaceWaterDepth } from "../sim/surfaceWater";
import type { Cell, CellFaceGeometry } from "../types";
import { SURFACE_RADIUS, type PlanetSurface, type SurfaceSamples } from "./PlanetSurface";
import { createRiverBankMaterial, createWaterSurfaceMaterial } from "./surfaceCellMaterial";

const SEGMENTS = 24;
const ROWS = SEGMENTS + 1;
const FLOATS_PER_STRIP = ROWS * 9;
const INDICES_PER_STRIP = SEGMENTS * 12;
const LIFT = 0.001;
const BANK_LIFT = LIFT * 0.55;
const BANK_SCALE = 1.55;
const FLOW_HIGH = 0.000012;
const FLOW_LOW = 0.000008;
const OUTLET_MARGIN = 0.00001;

function jitter(id: number) {
  const value = Math.sin((id + 1) * 12.9898) * 43758.5453;
  return 2 * (value - Math.floor(value)) - 1;
}

function waterLevel(cell: Cell) {
  return cell.elevation + surfaceWaterDepth(cell.waterVolume, cell.area);
}

function displayTarget(cell: Cell, cells: Cell[], previous: number) {
  const out = cell.surfaceOutflow;
  if (!out || cell.elevation <= cells[out.targetId].elevation) return -1;
  // 流量の判定は流出元ごと。流出先が変わっても表示中は下限を使う。
  if (previous < 0) return out.volume >= FLOW_HIGH * cell.area ? out.targetId : -1;
  if (out.volume <= FLOW_LOW * cell.area) return -1;
  if (previous === out.targetId) return previous;

  // 移動後の水位を比較する。実際の流出先・体積は変更しない。
  const oldLevel = waterLevel(cells[previous]);
  return oldLevel < waterLevel(cell) && oldLevel <= waterLevel(cells[out.targetId]) + OUTLET_MARGIN
    ? previous : out.targetId;
}

interface RiverStrip extends SurfaceSamples {
  points: Float32Array;
  banks: Float32Array;
  // 地形の起伏に左右されない根元との距離判定用。各断面の単位方向と川の半幅。
  channel: Float32Array;
  depths: Float32Array;
}

export class RiverPaths {
  readonly mesh = new Mesh(new BufferGeometry(), createWaterSurfaceMaterial());
  readonly banks = new Mesh(new BufferGeometry(), createRiverBankMaterial());
  private readonly bankPositions: Float32BufferAttribute;
  private readonly bankStrength: Float32BufferAttribute;
  private readonly positions: Float32BufferAttribute;
  private readonly normals: Float32BufferAttribute;
  private readonly shore: Float32BufferAttribute;
  private readonly bed: Float32BufferAttribute;
  private readonly paths;
  private readonly targets: Int32Array;
  private readonly maxHalfWidth: number;
  private readonly halfWidths: Float64Array;
  private readonly widthChanged: Uint8Array;

  constructor(private readonly faces: CellFaceGeometry[], private readonly surface: PlanetSurface) {
    this.paths = faces.map(face => ({
      hub: new Vector3(...face.normal)
        .addScaledVector(new Vector3(...face.tangent), face.inradius * 0.18 * jitter(2 * face.cellId))
        .addScaledVector(new Vector3(...face.bitangent), face.inradius * 0.18 * jitter(2 * face.cellId + 1))
        .normalize(),
      elevation: NaN, incoming: 0, main: -1, target: -1, strip: null as RiverStrip | null
    }));
    this.targets = new Int32Array(faces.length).fill(-1);
    this.maxHalfWidth = 0.12 * faces.reduce((sum, face) => sum + face.inradius, 0) / faces.length;
    this.halfWidths = new Float64Array(faces.length);
    this.widthChanged = new Uint8Array(faces.length);
    // 1 セルにつき流出は最大 1 辺。1 辺は境界の両側の曲線 2 本で構成する。
    // 各断面は左右の岸と中央の 3 頂点。中央も地表に沿わせて尾根への埋没を抑える。
    const capacity = faces.length * 2;
    const indices = new Uint32Array(capacity * INDICES_PER_STRIP);
    let index = 0;
    for (let strip = 0; strip < capacity; strip++) {
      for (let i = 0; i < SEGMENTS; i++) {
        const base = (strip * ROWS + i) * 3;
        for (const a of [base, base + 1]) {
          indices[index++] = a;
          indices[index++] = a + 3;
          indices[index++] = a + 1;
          indices[index++] = a + 1;
          indices[index++] = a + 3;
          indices[index++] = a + 4;
        }
      }
    }
    this.mesh.geometry.setIndex(new BufferAttribute(indices, 1));
    this.positions = new Float32BufferAttribute(capacity * FLOATS_PER_STRIP, 3);
    this.positions.setUsage(DynamicDrawUsage);
    this.mesh.geometry.setAttribute("position", this.positions);
    const count = this.positions.count;
    this.normals = new Float32BufferAttribute(count * 3, 3).setUsage(DynamicDrawUsage);
    this.shore = new Float32BufferAttribute(count * 4, 4).setUsage(DynamicDrawUsage);
    this.bed = new Float32BufferAttribute(count * 3, 3).setUsage(DynamicDrawUsage);
    this.mesh.geometry.setAttribute("normal", this.normals);
    this.mesh.geometry.setAttribute("shore", this.shore);
    this.mesh.geometry.setAttribute("bedColor", this.bed);
    this.mesh.receiveShadow = true;
    this.bankPositions = new Float32BufferAttribute(count * 3, 3).setUsage(DynamicDrawUsage);
    this.bankStrength = new Float32BufferAttribute(count, 1).setUsage(DynamicDrawUsage);
    this.banks.geometry.setIndex(this.mesh.geometry.index);
    this.banks.geometry.setAttribute("position", this.bankPositions);
    this.banks.geometry.setAttribute("normal", this.normals);
    this.banks.geometry.setAttribute("shore", this.shore);
    this.banks.geometry.setAttribute("bank", this.bankStrength);
    this.banks.name = "RiverBanks";
    this.banks.receiveShadow = true;
    this.banks.frustumCulled = false;
    this.banks.visible = false;
    this.mesh.name = "RiverPaths";
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }

  sync(cells: Cell[]) {
    let terrainChanged = false;
    for (const cell of cells) {
      // Paint で以前の描画先だけが編集された場合も、その経路の履歴を破棄する。
      const previous = this.targets[cell.id];
      const reset = this.paths[cell.id].elevation !== cell.elevation ||
        (previous >= 0 && this.paths[previous].elevation !== cells[previous].elevation);
      this.targets[cell.id] = displayTarget(cell, cells, reset ? -1 : previous);
      // セル直径に対する幅を 0.5% 刻みにし、微小な流量変化での再投影を避ける。
      const ratio = this.targets[cell.id] < 0 ? 0
        : Math.max(0.02, Math.min(0.12, Math.round(75 * Math.sqrt(cell.surfaceOutflow!.volume) * 200) / 200));
      const halfWidth = ratio * this.faces[cell.id].inradius;
      this.widthChanged[cell.id] = Number(halfWidth !== this.halfWidths[cell.id]);
      this.halfWidths[cell.id] = halfWidth;
      if (reset) terrainChanged = true;
    }
    let changed = terrainChanged;
    for (const { id, neighbors } of cells) {
      const path = this.paths[id];
      path.elevation = cells[id].elevation;
      const target = this.targets[id];
      let resized = this.widthChanged[id];
      let incoming = 0;
      for (let i = 0; i < neighbors.length; i++) {
        if (this.targets[neighbors[i]] === id) {
          incoming |= 1 << i;
          resized |= this.widthChanged[neighbors[i]];
        }
      }
      // 深く沈んだ部分は省く。岸を含むセルでは水面下まで伸ばして深度テストに任せる。
      if ((incoming || target >= 0) && this.surface.isSubmerged(id, LIFT * 3)) {
        if (path.strip) {
          path.strip = null;
          path.incoming = 0;
          path.target = -1;
          changed = true;
        }
        continue;
      }
      if (!terrainChanged && !resized && incoming === path.incoming && target === path.target) continue;
      changed = true;
      const sources = neighbors.filter(n => this.targets[n] === id);
      // 本流が消えるまでは流量の順位が変わっても合流の形を保つ。
      if (!sources.includes(path.main)) {
        path.main = -1;
        for (const n of sources) {
          if (path.main < 0 || cells[n].surfaceOutflow!.volume > cells[path.main].surfaceOutflow!.volume) path.main = n;
        }
      }
      path.incoming = incoming;
      path.target = target;
      path.strip = this.buildCell(id, sources);
    }
    let count = 0;
    for (const { strip } of this.paths) {
      if (!strip) continue;
      if (changed) {
        this.positions.array.set(strip.points, count * 3);
        this.bankPositions.array.set(strip.banks, count * 3);
      }
      this.updateWater(strip, count);
      count += strip.points.length / 3;
    }
    for (const mesh of [this.mesh, this.banks]) {
      mesh.visible = count > 0;
      mesh.geometry.setDrawRange(0, count * 3 / FLOATS_PER_STRIP * INDICES_PER_STRIP);
    }
    if (!count) return;
    for (const attr of [this.positions, this.bankPositions, this.bankStrength, this.normals, this.shore, this.bed]) {
      if (!changed && (attr === this.positions || attr === this.bankPositions)) continue;
      attr.clearUpdateRanges();
      attr.addUpdateRange(0, count * attr.itemSize);
      attr.needsUpdate = true;
    }
  }

  private updateWater(strip: RiverStrip, start: number) {
    const { indices, weights, depths } = strip;
    const water = this.surface.waterMesh.geometry.attributes;
    const landNormals = this.surface.landMesh.geometry.attributes.normal.array;
    const normals = water.normal.array, bed = water.bedColor.array, shore = water.shore.array;
    // 水面の描画半径が川に達するまでに、色と法線をその地点の海・湖に揃える。
    for (let i = 0; i < indices.length; i += 3) {
      const a = indices[i], b = indices[i + 1], c = indices[i + 2];
      const u = weights[i], v = weights[i + 1], w = weights[i + 2];
      const gap = shore[4 * a] * u + shore[4 * b] * v + shore[4 * c] * w;
      const depth = shore[4 * a + 1] * u + shore[4 * b + 1] * v + shore[4 * c + 1] * w;
      const shade = shore[4 * a + 3] * u + shore[4 * b + 3] * v + shore[4 * c + 3] * w;
      const blend = MathUtils.smoothstep(gap, LIFT * 0.35, LIFT);
      const middle = i % 9 === 3;
      const riverDepth = depths[Math.floor(i / 9)] * (middle ? 1 : 0.32);
      const geology = shore[4 * a + 2] * u + shore[4 * b + 2] * v + shore[4 * c + 2] * w;
      this.bankStrength.setX(start + i / 3, middle ? 1 - blend : 0);
      // 川の帯には海岸の砂色をつけない。岸の判定に使う地表との差は常に正。
      this.shore.setXYZW(start + i / 3, LIFT, MathUtils.lerp(riverDepth, depth, blend), geology, shade);
      for (let k = 0; k < 3; k++) {
        const x = 3 * a + k, y = 3 * b + k, z = 3 * c + k;
        const out = start * 3 + i + k;
        this.bed.array[out] = bed[x] * u + bed[y] * v + bed[z] * w;
        const ground = landNormals[x] * u + landNormals[y] * v + landNormals[z] * w;
        const lake = normals[x] * u + normals[y] * v + normals[z] * w;
        this.normals.array[out] = MathUtils.lerp(ground, lake, blend);
      }
    }
  }

  private crossing(id: number, neighbor: number, halfWidth: number, strip: RiverStrip, edgeStart: number) {
    const a = Math.min(id, neighbor), b = Math.max(id, neighbor);
    const vertices = this.faces[a].vertexIndices;
    const other = this.faces[b].vertexIndices;
    const edge = vertices.findIndex((v, i) => other.includes(v) && other.includes(vertices[(i + 1) % vertices.length]));
    const at = (t: number) => this.surface.edgePoint(a, edge, t);
    const offset = halfWidth / at(0).distanceTo(at(1));
    const mid = 0.5 + 0.2 * jitter(a * this.faces.length + b);
    // 両側で同じ共有辺を使い、セルから見た左右だけを反転する。
    const sign = id === a ? 1 : -1;
    return [-1, 0, 1].map((side, i) => {
      const shift = side * sign * offset;
      const k = edgeStart + i * 3;
      const bank = at(mid + shift * BANK_SCALE);
      bank.setLength(bank.length() + BANK_LIFT).toArray(strip.banks, k);
      return this.surface.edgePoint(a, edge, mid + shift, strip, k);
    });
  }

  // 浅瀬の色と波のための深さ。境界の両側で同じ川幅には同じ値を使う。
  private visualDepth(halfWidth: number) {
    return 0.014 + 0.028 * Math.min(1, halfWidth / this.maxHalfWidth);
  }

  private buildCell(id: number, sources: number[]) {
    const { hub, main, target } = this.paths[id];
    const connections = target < 0 ? sources : [...sources, target];
    if (!connections.length) return null;
    const points = new Float32Array(connections.length * FLOATS_PER_STRIP);
    const strip = {
      points, banks: new Float32Array(points.length),
      channel: new Float32Array(connections.length * ROWS * 4),
      indices: new Uint32Array(points.length), weights: new Float32Array(points.length),
      depths: new Float32Array(connections.length * ROWS)
    };

    const center = new Vector3(...this.faces[id].normal);
    const from = main < 0 ? hub : this.paths[main].hub;
    const to = target < 0 ? hub : this.paths[target].hub;
    const tangent = to.clone().sub(from).projectOnPlane(hub).normalize();
    const joined = target >= 0 && main >= 0;
    const junctionWidth = joined ? (this.halfWidths[main] + this.halfWidths[id]) / 2 : 0;
    let offset = 0;
    for (const n of connections) {
      const halfWidth = this.halfWidths[n === target ? id : n];
      const edge = this.crossing(id, n, halfWidth, strip, offset + SEGMENTS * 9);
      strip.depths[offset / 9 + SEGMENTS] = this.visualDepth(halfWidth);
      const end = edge[1].clone().normalize();
      const channelStart = offset / 9 * 4;
      end.toArray(strip.channel, channelStart + SEGMENTS * 4);
      strip.channel[channelStart + SEGMENTS * 4 + 3] = halfWidth;
      const length = hub.distanceTo(end);
      // 中心から境界へ両側を描く。本流の入口・出口では接線を反転する。
      const startDir = n === main ? tangent.clone().negate() : tangent.clone();
      if (n !== main && n !== target) {
        startDir.negate().lerp(end.clone().sub(hub).normalize(), 0.65).normalize();
      }
      const outward = new Vector3(...this.faces[n].normal).sub(center).normalize();
      const curve = new CubicBezierCurve3(hub, hub.clone().addScaledVector(startDir, length * 0.4),
        end.clone().addScaledVector(outward, -length * 0.35), end);
      // 本流の両側は同じ断面を共有する。支流は本流の内側まで延ばし、中心で閉じる。
      const trunk = joined && (n === main || n === target);
      const point = new Vector3(), side = new Vector3(), vertex = new Vector3();
      const start = offset;
      for (let i = 0; i < SEGMENTS; i++) {
        const t = i / SEGMENTS;
        curve.getPoint(t, point).normalize();
        if (i === 0) side.copy(startDir);
        else curve.getTangent(t, side);
        side.crossVectors(point, side).normalize();
        const width = trunk ? junctionWidth + (halfWidth - junctionWidth) * t
          : halfWidth * Math.min(1, t * (joined ? 6 : 2));
        strip.depths[offset / 9] = this.visualDepth(width);
        point.toArray(strip.channel, channelStart + i * 4);
        strip.channel[channelStart + i * 4 + 3] = width;
        for (let j = -1; j <= 1; j++) {
          vertex.copy(point).addScaledVector(side, j * width / SURFACE_RADIUS).normalize();
          vertex.toArray(points, offset);
          if (j !== 0) {
            vertex.copy(point).addScaledVector(side, j * width * BANK_SCALE / SURFACE_RADIUS)
              .normalize().toArray(strip.banks, offset);
          }
          offset += 3;
        }
      }
      // 岸ごとに順に投影して、直前の地表三角形を再利用する。
      for (let j = 0; j < 3; j++) {
        for (let k = start + j * 3; k < offset; k += 9) {
          vertex.fromArray(points, k);
          const ground = this.surface.radiusAt(id, vertex, strip, k);
          vertex.multiplyScalar(ground + LIFT).toArray(points, k);
          if (j === 1) vertex.setLength(ground + BANK_LIFT).toArray(strip.banks, k);
        }
        if (j === 1) continue;
        for (let k = start + j * 3; k < offset; k += 9) {
          vertex.fromArray(strip.banks, k);
          vertex.multiplyScalar(this.surface.radiusAt(id, vertex) + BANK_LIFT).toArray(strip.banks, k);
        }
      }
      for (const p of edge) {
        p.setLength(p.length() + LIFT).toArray(points, offset);
        offset += 3;
      }
    }
    return strip;
  }

  // 単位球上で各線分の最近点とその位置の幅を調べる。合流点は最も近い岸を使う。
  bankDistance(cellId: number, direction: Vector3) {
    const channel = this.paths[cellId].strip?.channel;
    if (!channel) return Infinity;
    let distance = Infinity;
    for (let start = 0; start < channel.length; start += ROWS * 4) {
      for (let i = start; i < start + SEGMENTS * 4; i += 4) {
        const x = direction.x - channel[i], y = direction.y - channel[i + 1], z = direction.z - channel[i + 2];
        const dx = channel[i + 4] - channel[i], dy = channel[i + 5] - channel[i + 1], dz = channel[i + 6] - channel[i + 2];
        const lengthSq = dx * dx + dy * dy + dz * dz;
        const t = MathUtils.clamp((x * dx + y * dy + z * dz) / (lengthSq || 1), 0, 1);
        const width = MathUtils.lerp(channel[i + 3], channel[i + 7], t);
        const radial = Math.sqrt((x - t * dx) ** 2 + (y - t * dy) ** 2 + (z - t * dz) ** 2);
        distance = Math.min(distance, radial * SURFACE_RADIUS - width);
      }
    }
    return distance;
  }

  dispose() {
    this.banks.geometry.dispose();
    this.banks.material.dispose();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
