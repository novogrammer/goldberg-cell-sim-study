import type { Cell } from "../types";

// docs/surface-water.md の試算値。長さの単位は描画上の半径ではなく標高に合わせる。
export const ATMOSPHERE_DEPTH_UNIT = 0.01; // 水蒸気量・雲量 1 に相当する水深。
export const SOIL_RETENTION = 0.01;
const FLOW_SPEED = 0.5;
const LEVEL_EPSILON = 1e-14;

export function soilMoisture(volume: number, area: number, retention = SOIL_RETENTION) {
  return Math.min(1, volume / (area * retention));
}

export function surfaceWaterDepth(volume: number, area: number, retention = SOIL_RETENTION) {
  return Math.max(0, volume - area * retention) / area;
}

export class SurfaceWater {
  // 土壌と地表の合計体積。初期化後は Cell.moisture や terrainKind を参照しない。
  readonly waterVolume: Float64Array;
  private readonly delta: Float64Array;
  private readonly levels: Float64Array;
  private readonly downstream: Int32Array;
  private readonly inflows: Uint8Array;

  constructor(private readonly cells: readonly Cell[], readonly retention = SOIL_RETENTION) {
    if (!Number.isFinite(retention) || retention <= 0) throw new RangeError("Invalid soil retention");
    this.waterVolume = Float64Array.from(cells, cell => cell.waterVolume);
    this.delta = new Float64Array(cells.length);
    this.levels = new Float64Array(cells.length);
    this.downstream = new Int32Array(cells.length);
    this.inflows = new Uint8Array(cells.length);
  }

  moisture(id: number) {
    return soilMoisture(this.waterVolume[id], this.cells[id].area, this.retention);
  }

  waterDepth(id: number) {
    return surfaceWaterDepth(this.waterVolume[id], this.cells[id].area, this.retention);
  }

  waterLevel(id: number) {
    return this.cells[id].elevation + this.waterDepth(id);
  }

  diffuse(spread: number) {
    if (!(spread >= 0 && spread <= 1)) throw new RangeError("Invalid moisture spread");
    if (spread === 0) return;
    this.delta.fill(0);
    for (const cell of this.cells) {
      const { id, area, neighborCount, neighbors } = cell;
      const moisture = this.moisture(id);
      for (const otherId of neighbors) {
        if (otherId <= id) continue;
        const other = this.cells[otherId];
        // 共有辺ごとに一度だけ計算し、合計流出量を各セルの保有量以内に収める。
        const edgeArea = Math.min(area / neighborCount, other.area / other.neighborCount);
        // 全量を配るときの丸め誤差も、送り手の残量で制限してから両側に反映する。
        const requested = (moisture - this.moisture(otherId)) * this.retention * spread * edgeArea;
        const volume = requested > 0
          ? Math.min(requested, this.waterVolume[id] + this.delta[id])
          : -Math.min(-requested, this.waterVolume[otherId] + this.delta[otherId]);
        this.delta[id] -= volume;
        this.delta[otherId] += volume;
      }
    }
    for (let i = 0; i < this.cells.length; i++) this.waterVolume[i] += this.delta[i];
  }

  routeSurfaceWater() {
    const outflows = new Array<Cell["surfaceOutflow"]>(this.cells.length).fill(null);
    this.inflows.fill(0);
    for (const { id } of this.cells) this.levels[id] = this.waterLevel(id);
    for (const { id, neighbors, elevation } of this.cells) {
      let target = id;
      if (this.levels[id] > elevation) {
        for (const neighbor of neighbors) {
          if (this.levels[neighbor] < this.levels[target] - LEVEL_EPSILON) target = neighbor;
        }
      }
      this.downstream[id] = target;
      if (target !== id) this.inflows[target]++;
    }

    // 全流路を同じ時点の水位で解き、流入した水が一度に複数の辺を渡るのを防ぐ。
    this.delta.fill(0);
    for (const { id, area } of this.cells) {
      const target = this.downstream[id];
      if (target === id) continue;
      const drop = this.levels[id] - this.levels[target];
      const equalizingVolume = drop / (1 / area + this.inflows[target] / this.cells[target].area);
      const volume = FLOW_SPEED * Math.min(this.waterDepth(id) * area, equalizingVolume);
      this.delta[id] -= volume;
      this.delta[target] += volume;
      if (volume > 0) outflows[id] = { targetId: target, volume };
    }
    for (let i = 0; i < this.cells.length; i++) this.waterVolume[i] += this.delta[i];
    return outflows;
  }
}
