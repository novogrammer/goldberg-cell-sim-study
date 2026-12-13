import {
  Data3DTexture, DoubleSide, LinearFilter, Mesh, MeshBasicNodeMaterial,
  RedFormat, SphereGeometry, type DirectionalLight, type Node, type Scene
} from "three/webgpu";
import {
  Fn, If, Loop, cameraPosition, float, frontFacing, lightPosition,
  positionWorld, shadow, texture3D, vec3, vec4
} from "three/tsl";
import { ImprovedNoise } from "three/addons/math/ImprovedNoise.js";
import type { Cell, CellFaceGeometry } from "../types";
import { SURFACE_RADIUS } from "./PlanetSurface";

export const SIZE = 240;
const RADIUS = SURFACE_RADIUS * 1.13;
const HALF_HEIGHT = 0.059;
const OUTER = RADIUS + HALF_HEIGHT;
const INNER = RADIUS - HALF_HEIGHT;
const SPACING = (OUTER + 0.02) * 2 / SIZE;

// セル上空の密度を周囲へ滑らかに広げ、隣り合う雲を一つの体積にまとめる。
export function fillCloudDensity(data: Uint8Array, faces: CellFaceGeometry[], cells: Cell[]) {
  data.fill(0);
  const noise = new ImprovedNoise();
  const mid = (SIZE - 1) / 2;
  for (const { cellId, normal, inradius } of faces) {
    const cover = cells[cellId].cloudCover;
    if (!cover) continue;
    const width = inradius * 2.5;
    const height = HALF_HEIGHT * (0.45 + 0.55 * cover);
    const extent = Math.ceil(Math.hypot(width, height) / SPACING);
    const [cx, cy, cz] = normal.map(n => Math.round(mid + n * RADIUS / SPACING));
    for (let k = Math.max(0, cz - extent); k <= Math.min(SIZE - 1, cz + extent); k++) {
      const z = (k - mid) * SPACING;
      for (let j = Math.max(0, cy - extent); j <= Math.min(SIZE - 1, cy + extent); j++) {
        const y = (j - mid) * SPACING;
        for (let i = Math.max(0, cx - extent); i <= Math.min(SIZE - 1, cx + extent); i++) {
          const x = (i - mid) * SPACING;
          const r = Math.sqrt(x * x + y * y + z * z);
          if (Math.abs(r - RADIUS) >= height) continue;
          const dot = (x * normal[0] + y * normal[1] + z * normal[2]) / r;
          const distanceSq = 2 * RADIUS ** 2 * (1 - dot);
          const weight = 1 - distanceSq / (width * width) - ((r - RADIUS) / height) ** 2;
          if (weight <= 0) continue;
          const index = (k * SIZE + j) * SIZE + i;
          data[index] = Math.min(255, data[index] + Math.round(255 * cover * weight ** 2));
        }
      }
    }
  }
  // ワールド座標で細部を加える。雲量ゼロの領域にノイズだけで雲は作らない。
  for (let i = 0; i < data.length; i++) {
    if (!data[i]) continue;
    const x = i % SIZE * SPACING;
    const y = Math.floor(i / SIZE) % SIZE * SPACING;
    const z = Math.floor(i / SIZE ** 2) * SPACING;
    const detail = noise.noise(x * 17, y * 17, z * 17) + 0.5 * noise.noise(x * 41, y * 41, z * 41);
    data[i] = Math.min(255, Math.max(0, data[i] * (0.48 + detail * 3.5) - 11));
  }
}

export class Clouds {
  private readonly data = new Uint8Array(SIZE ** 3);
  private readonly volume = new Data3DTexture(this.data, SIZE, SIZE, SIZE);
  private readonly geometry = new SphereGeometry(OUTER, 96, 64);
  private readonly material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: DoubleSide });
  private readonly terrainShadow: Node;
  private readonly cover: Float64Array;
  private readonly faces: CellFaceGeometry[];

  constructor(scene: Scene, sun: DirectionalLight, faces: CellFaceGeometry[]) {
    this.faces = faces;
    this.cover = new Float64Array(faces.length).fill(NaN);
    this.volume.format = RedFormat;
    this.volume.minFilter = this.volume.magFilter = LinearFilter;
    const light = lightPosition(sun).normalize();
    const density = (p: Node<"vec3">) => texture3D(this.volume, p.div(SIZE * SPACING).add(0.5), 0).r;
    const samples = 24;
    this.material.colorNode = Fn(() => {
      // 球の表裏で雲層の手前と奥を分担し、地表の背後は深度テストで除く。
      const ray = positionWorld.sub(cameraPosition).normalize().toConst();
      const closest = cameraPosition.sub(ray.mul(cameraPosition.dot(ray))).toConst();
      const r2 = closest.dot(closest);
      const outer = float(OUTER ** 2).sub(r2).max(0).sqrt();
      const inner = float(INNER ** 2).sub(r2).max(0).sqrt();
      const step = outer.sub(inner).div(samples).toConst();
      const start = frontFacing.select(outer.negate(), inner).toConst();
      const transmittance = float(1).toVar();
      const radiance = vec3(0).toVar();
      Loop(samples, ({ i }) => {
        const p = closest.add(ray.mul(start.add(step.mul(float(i).add(0.5))))).toConst();
        const d = density(p).toConst();
        If(d.greaterThan(0), () => {
          const daylight = p.normalize().dot(light).smoothstep(-0.47, 0.2);
          const alpha = d.mul(step).mul(-40).exp().oneMinus().toConst();
          const shade = density(p.add(light.mul(0.025))).add(density(p.add(light.mul(0.065))).mul(0.6));
          const sky = vec3(0.23, 0.33, 0.47).mul(daylight.add(0.07));
          const direct = vec3(1.1, 0.76, 0.39).mul(daylight).mul(shade.mul(-1.8).exp());
          radiance.addAssign(sky.add(direct).mul(transmittance).mul(alpha));
          transmittance.mulAssign(alpha.oneMinus());
        });
      });
      const opacity = transmittance.oneMinus();
      return vec4(radiance.div(opacity.max(0.001)), opacity.mul(0.91).mul(cameraPosition.length().smoothstep(2.4, 3.9)));
    })();
    scene.add(new Mesh(this.geometry, this.material));

    // 地表から太陽方向に進み、雲層の中心付近を参照して影を落とす。
    const along = positionWorld.dot(light);
    const distance = along.mul(along).add(RADIUS ** 2).sub(positionWorld.dot(positionWorld)).max(0).sqrt().sub(along);
    const center = positionWorld.add(light.mul(distance));
    const shade = density(center).add(density(center.add(light.mul(0.03))))
      .add(density(center.sub(light.mul(0.03)))).mul(0.19).mul(distance.smoothstep(0, 0.06));
    this.terrainShadow = shadow(sun);
    sun.shadow.shadowNode = (this.terrainShadow as Node<"vec3">).mul(shade.oneMinus());
  }

  sync(cells: Cell[]) {
    if (cells.every(c => this.cover[c.id] === c.cloudCover)) return;
    fillCloudDensity(this.data, this.faces, cells);
    for (const c of cells) this.cover[c.id] = c.cloudCover;
    this.volume.needsUpdate = true;
  }

  dispose() {
    this.geometry.dispose();
    this.volume.dispose();
    this.terrainShadow.dispose();
    this.material.dispose();
  }
}
