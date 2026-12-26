import { Data3DTexture, StaticDrawUsage, Vector3 } from "three/webgpu";
import { expect, it } from "vitest";
import { createGoldbergMesh } from "../sim/goldberg";
import { PlanetSurface } from "./PlanetSurface";
import { RiverPaths } from "./RiverPaths";

function setup() {
  const mesh = createGoldbergMesh(3);
  const { cells } = mesh;
  const center = cells.find(c => c.isPentagon)!;
  const [a, b, end] = center.neighbors.map(id => cells[id]);
  for (const c of cells) c.elevation = 0.6;
  center.elevation = 0.5;
  end.elevation = 0.4;
  const noise = new Data3DTexture();
  const surface = new PlanetSurface(mesh, noise);
  const rivers = new RiverPaths(mesh.geometry.faces, surface, noise);
  const sync = () => {
    surface.sync(cells);
    rivers.sync(cells);
    const geometry = rivers.mesh.geometry;
    const index = geometry.getIndex()!;
    const size = geometry.drawRange.count;
    const points = Array.from({ length: size ? index.getX(size - 1) + 1 : 0 }, (_, i) =>
      new Vector3().fromBufferAttribute(geometry.attributes.position, i));
    expect(points.every(p => Number.isFinite(p.length()))).toBe(true);
    return points;
  };
  return { a, b, center, end, rivers, surface, sync };
}

it("五角形で合流し、各共有辺の通過点と合流点が一致する", () => {
  const { a, b, center, end, rivers, surface, sync } = setup();
  try {
    a.surfaceOutflow = { targetId: center.id, volume: 0.002 };
    b.surfaceOutflow = { targetId: center.id, volume: 0.001 };
    center.surfaceOutflow = { targetId: end.id, volume: 0.003 };
    const points = sync();
    expect(rivers.mesh.visible).toBe(true);
    const strip = points.length / 6;
    // 各共有辺で両岸と中央が逆順に一致し、本流は合流点でも同じ断面を共有する。
    const starts: Vector3[][] = [], ends: Vector3[][] = [];
    for (let i = 0; i < points.length; i += strip) {
      starts.push(points.slice(i + 1, i + 4));
      ends.push(points.slice(i + strip - 4, i + strip - 1));
    }
    for (const [left, mid, right] of ends) {
      expect(left.distanceTo(right)).toBeGreaterThan(0);
      expect(ends).toContainEqual([right, mid, left]);
    }
    const trunk = starts.filter(([left, , right]) => !left.equals(right));
    expect(trunk).toHaveLength(2);
    expect(trunk[0]).toEqual([...trunk[1]].reverse());
    expect(starts).toContainEqual(Array(3).fill(trunk[0][1]));
    b.surfaceOutflow.volume = 0.004;
    expect(sync()).toEqual(points);
    b.surfaceOutflow = null;
    expect(sync().length).toBe(points.length * 2 / 3);
  } finally {
    rivers.dispose();
    surface.dispose();
  }
});

it("地表に沿って曲がり、標高の編集と流出の消滅を反映する", () => {
  const { a, center, rivers, surface, sync } = setup();
  try {
    a.surfaceOutflow = { targetId: center.id, volume: 1e-5 * a.area };
    expect(sync()).toHaveLength(0);
    a.surfaceOutflow.volume *= 2;
    const points = sync();
    const half = points.length / 2;
    const source = a.id < center.id ? points.slice(0, half) : points.slice(half);
    const line = source.filter((_, i) => i % 5 === 2);
    const normal = line[0].clone().cross(line.at(-1)!).normalize();
    expect(line.some(p => Math.abs(p.dot(normal)) > 0.001)).toBe(true);
    expect(source[1]).toEqual(source[3]);
    expect(points[half + 1]).toEqual(points[half + 3]);
    for (const [i, p] of source.slice(0, -5).entries()) {
      const r = surface.radiusAt(a.id, p.clone().normalize());
      expect(p.length() - r).toBeCloseTo(i % 5 === 0 || i % 5 === 4 ? 0.00055 : 0.001, 5);
    }
    a.elevation += 0.1;
    expect(sync()).not.toEqual(points);
    a.surfaceOutflow = null;
    expect(sync()).toHaveLength(0);
    expect(rivers.mesh.visible).toBe(false);
  } finally {
    rivers.dispose();
    surface.dispose();
  }
});

it("移動体積が4倍になると中心線を動かさずに幅が倍になり、上限で止まる", () => {
  const { a, center, rivers, surface, sync } = setup();
  try {
    // このテスト用の粗いメッシュでも表示しきい値を超えるようにする。
    a.area = 0.012;
    const measure = (ratio: number) => {
      a.surfaceOutflow = { targetId: center.id, volume: (ratio / 75) ** 2 };
      const points = sync();
      const half = points.length / 2;
      expect(points.slice(half - 5, half)).toEqual(points.slice(-5).reverse());
      return {
        width: points[half - 4].distanceTo(points[half - 2]),
        centers: points.filter((_, i) => i % 5 === 2)
      };
    };
    const small = measure(0.04), large = measure(0.08);
    expect(large.centers).toEqual(small.centers);
    expect(large.width / small.width).toBeCloseTo(2, 1);
    expect(measure(0.12)).toEqual(measure(0.24));
  } finally {
    rivers.dispose();
    surface.dispose();
  }
});

it("川幅に応じた浅瀬の色を使い、水位だけの変化で湖の水深に近づいて再び戻る", () => {
  const { a, center, rivers, surface, sync } = setup();
  try {
    a.area = 0.012;
    a.waterVolume = center.waterVolume = 0;
    a.surfaceOutflow = { targetId: center.id, volume: (0.04 / 75) ** 2 };
    const points = sync();
    const { shore, normal, bedColor, position } = rivers.mesh.geometry.attributes;
    const half = points.length / 2;
    const edge = half - 3;
    // 流路の中央で湖への補間を、両脇で浅瀬の水深を確認する。
    const nearLake = (center.id < a.id ? 0 : half) + 7;
    const bank = rivers.mesh.geometry.attributes.bank;
    const flow = rivers.mesh.geometry.attributes.riverFlow;
    const narrow = shore.getY(edge);
    a.surfaceOutflow.volume *= 4;
    const wide = sync();
    expect(shore.getY(edge)).toBeGreaterThan(narrow);
    expect(shore.getY(edge)).toBe(shore.getY(points.length - 3));
    expect(new Vector3().fromBufferAttribute(bedColor, edge))
      .toEqual(new Vector3().fromBufferAttribute(bedColor, points.length - 3));
    const dry = shore.getY(nearLake);
    expect(shore.getY(nearLake - 1)).toBeLessThan(dry);
    expect(shore.getY(nearLake + 1)).toBeLessThan(dry);
    expect(bank.getY(nearLake)).toBe(1);
    expect(flow.getW(nearLake)).toBe(1);
    expect(flow.getW(nearLake - 1)).toBeLessThan(flow.getW(nearLake));
    const before = position.array.slice(0, points.length * 3);
    center.waterVolume = center.area * (0.01 + 0.005);
    sync();
    const shallow = shore.getY(nearLake);
    expect(shallow).toBeLessThan(dry);
    expect(shallow).toBeGreaterThan(0.005);
    expect(bank.getY(nearLake)).toBeLessThan(1);
    expect(bank.getY(nearLake)).toBeGreaterThan(0);
    expect(flow.getW(nearLake)).toBe(bank.getY(nearLake));
    center.waterVolume = center.area * (0.01 + 0.06);
    expect(sync()).toEqual(wide);
    expect(shore.getY(nearLake)).toBeCloseTo(0.06, 5);
    expect(bank.getY(nearLake)).toBe(0);
    expect(flow.getW(nearLake)).toBe(0);
    expect(flow.getW(nearLake - 1)).toBe(0);
    expect(shore.getY(nearLake - 1)).toBeCloseTo(0.06, 5);
    expect(new Vector3().fromBufferAttribute(normal, nearLake).length()).toBeGreaterThan(0.9);
    center.waterVolume = 0;
    sync();
    expect(shore.getY(nearLake)).toBe(dry);
    expect(position.array.slice(0, points.length * 3)).toEqual(before);
  } finally {
    rivers.dispose();
    surface.dispose();
  }
});

it("深く水没した流路を省き、水が引いたら流出先と幅が同じでも再表示する", () => {
  const mesh = createGoldbergMesh(2);
  const cells = mesh.cells;
  const source = cells[0], lake = cells[source.neighbors[0]];
  for (const cell of cells) {
    cell.elevation = 0.35;
    cell.waterVolume = 0;
  }
  source.elevation = 0.36;
  source.surfaceOutflow = { targetId: lake.id, volume: 0.001 };
  const noise = new Data3DTexture();
  const surface = new PlanetSurface(mesh, noise);
  const rivers = new RiverPaths(mesh.geometry.faces, surface, noise);
  const sync = () => {
    surface.sync(cells);
    rivers.sync(cells);
    return rivers.mesh.geometry.drawRange.count;
  };
  try {
    const initial = sync();
    expect(initial).toBeGreaterThan(0);
    for (const cell of cells) cell.waterVolume = 0.15 * cell.area;
    expect(sync()).toBe(0);
    expect(rivers.mesh.visible).toBe(false);
    for (const cell of cells) cell.waterVolume = 0;
    expect(sync()).toBe(initial);
    expect(rivers.mesh.visible).toBe(true);
  } finally {
    rivers.dispose();
    surface.dispose();
  }
});

it("表示中だけ中間流量を維持し、上下のしきい値と流出なしで切り替える", () => {
  const { a, center, rivers, surface, sync } = setup();
  try {
    const visible = (flow: number) => {
      a.surfaceOutflow = { targetId: center.id, volume: flow * a.area };
      sync();
      return rivers.mesh.visible;
    };
    expect(visible(1e-5)).toBe(false);
    expect(visible(1.2e-5)).toBe(true);
    expect(visible(1e-5)).toBe(true);
    expect(visible(0.8e-5)).toBe(false);
    expect(visible(1e-5)).toBe(false);
    expect(visible(1.2e-5)).toBe(true);
    a.surfaceOutflow = null;
    sync();
    expect(visible(1e-5)).toBe(false);
  } finally {
    rivers.dispose();
    surface.dispose();
  }
});

it("水位差の小さい流出先変更は描画だけ保留し、許容幅を超えたら切り替える", () => {
  const { a, b, center, rivers, surface, sync } = setup();
  try {
    center.elevation = 0.6;
    a.elevation = b.elevation = 0.4;
    center.waterVolume = a.waterVolume = b.waterVolume = 0;
    const volume = 2e-5 * center.area;
    center.surfaceOutflow = { targetId: a.id, volume };
    const original = sync();
    center.surfaceOutflow = { targetId: b.id, volume };
    a.waterVolume = a.area * (0.01 + 0.000009);
    expect(sync()).toEqual(original);
    expect(center.surfaceOutflow).toEqual({ targetId: b.id, volume });
    a.waterVolume = a.area * (0.01 + 0.000011);
    const redirected = sync();
    expect(redirected).not.toEqual(original);
    center.surfaceOutflow = { targetId: a.id, volume };
    expect(sync()).toEqual(redirected);
    // 前回の描画先が自セルと同じ水位以上なら、差が小さくても維持しない。
    a.waterVolume = a.area * (0.01 + 0.199995);
    b.waterVolume = b.area * (0.01 + 0.200001);
    expect(sync()).toEqual(original);
  } finally {
    rivers.dispose();
    surface.dispose();
  }
});

it("描画上の旧流出先だけが編集されたら実際の流出先で判定し直す", () => {
  const { a, b, center, rivers, surface, sync } = setup();
  try {
    center.elevation = 0.6;
    a.elevation = b.elevation = 0.4;
    center.waterVolume = a.waterVolume = b.waterVolume = 0;
    center.surfaceOutflow = { targetId: a.id, volume: 2e-5 * center.area };
    const original = sync();
    center.surfaceOutflow = { targetId: b.id, volume: 1e-5 * center.area };
    expect(sync()).toHaveLength(original.length);
    a.elevation = 0.35;
    expect(sync()).toHaveLength(0);
    center.surfaceOutflow.volume = 2e-5 * center.area;
    expect(sync()).toHaveLength(original.length);
  } finally {
    rivers.dispose();
    surface.dispose();
  }
});

it("岸辺は川の外側で五角形との境界を共有し、根元と岸の距離は流路の消滅に追従する", () => {
  const { a, center, rivers, surface, sync } = setup();
  try {
    a.waterVolume = center.waterVolume = 0;
    a.surfaceOutflow = { targetId: center.id, volume: 0.002 };
    const points = sync();
    const { bank } = rivers.mesh.geometry.attributes;
    const half = points.length / 2;
    expect(rivers.mesh.geometry.groups).toHaveLength(0);
    expect(rivers.mesh.material.transparent).toBe(true);
    expect(rivers.mesh.material.depthWrite).toBe(true);
    for (const attribute of Object.values(rivers.mesh.geometry.attributes)) {
      expect(attribute).toMatchObject({
        usage: StaticDrawUsage,
        updateRanges: [{ start: 0, count: points.length * attribute.itemSize }]
      });
    }
    expect(Array.from({ length: 5 }, (_, i) => bank.getX(half - 5 + i))).toEqual([1, 0, 0, 0, 1]);
    expect(points.slice(half - 5, half)).toEqual(points.slice(-5).reverse());
    expect(points[half - 5].distanceTo(points[half - 1]))
      .toBeGreaterThan(points[half - 4].distanceTo(points[half - 2]));
    const mid = points[half - 3].clone().normalize();
    for (const id of [a.id, center.id]) {
      expect(rivers.bankDistance(id, mid)).toBeLessThan(0);
      expect(rivers.bankDistance(id, points[half - 5].clone().normalize())).toBeGreaterThan(0);
    }
    a.surfaceOutflow = null;
    sync();
    expect(rivers.mesh.visible).toBe(false);
    expect(rivers.bankDistance(center.id, mid)).toBe(Infinity);
  } finally {
    rivers.dispose();
    surface.dispose();
  }
});

it("川の両側で下流を向き、境界と五角形の合流点で速度ベクトルが一致する", () => {
  const { a, b, center, end, rivers, surface, sync } = setup();
  try {
    a.surfaceOutflow = { targetId: center.id, volume: 0.002 };
    b.surfaceOutflow = { targetId: center.id, volume: 0.001 };
    center.surfaceOutflow = { targetId: end.id, volume: 0.003 };
    const points = sync();
    const flow = rivers.mesh.geometry.attributes.riverFlow;
    const velocity = (i: number) => new Vector3().fromBufferAttribute(flow, i);
    const direction = (i: number) => velocity(i).normalize();
    const size = points.length / 6;
    const shared = new Map<string, Vector3>();
    let matches = 0;
    for (let start = 0; start < points.length; start += size) {
      // 流入・流出それぞれの中央列を確認する。合流点に寄せる支流の先端は除く。
      const mid = start + Math.floor(size / 10) * 5 + 2;
      const delta = points[mid + 5].clone().sub(points[mid - 5]).normalize();
      const sign = direction(mid).dot(delta);
      expect(Math.abs(sign)).toBeGreaterThan(0.9);
      for (const i of [start + 2, start + size - 3]) {
        const key = points[i].toArray().join(",");
        const d = velocity(i);
        expect(d.length()).toBeGreaterThan(0);
        const other = shared.get(key);
        if (other) {
          expect(d.distanceTo(other)).toBeLessThan(1e-7);
          matches++;
        }
        shared.set(key, d);
      }
    }
    expect(matches).toBe(5);
    // 末端の片側ずつについて、実際の上流セルから下流セルへの向きも検証する。
    const order = [a, b, center, end].sort((x, y) => x.id - y.id);
    let start = 0;
    for (const cell of order) {
      if (cell !== center) {
        const delta = points[start + size - 3].clone().sub(points[start + 2]);
        expect(direction(start + 2).dot(delta) * (cell === end ? -1 : 1)).toBeGreaterThan(0);
      }
      start += size * (cell === center ? 3 : 1);
    }
  } finally {
    rivers.dispose();
    surface.dispose();
  }
});

it("水位勾配が緩むと減速し、川幅が広がると加速し、岸では中央より遅くなる", () => {
  const { a, center, rivers, surface, sync } = setup();
  try {
    a.area = 0.012;
    a.waterVolume = center.waterVolume = 0;
    a.surfaceOutflow = { targetId: center.id, volume: (0.04 / 75) ** 2 };
    const points = sync();
    const edge = points.length / 2 - 3;
    const flow = rivers.mesh.geometry.attributes.riverFlow;
    const speed = (i = edge) => new Vector3().fromBufferAttribute(flow, i).length();
    const initial = speed();
    expect(speed(edge - 1) / initial).toBeCloseTo(0.65);
    expect(speed(edge + 1) / initial).toBeCloseTo(0.65);

    center.waterVolume = center.area * 0.06;
    expect(sync()).toEqual(points);
    const slower = speed();
    expect(slower).toBeLessThan(initial);
    a.surfaceOutflow.volume *= 4;
    sync();
    expect(speed()).toBeGreaterThan(slower);
    center.waterVolume = center.area * 0.16;
    sync();
    expect(speed()).toBeGreaterThan(0);
    expect(speed()).toBeLessThan(slower);
    a.waterVolume = a.area * 2;
    sync();
    expect(speed()).toBeCloseTo(0.036, 6);
  } finally {
    rivers.dispose();
    surface.dispose();
  }
});
