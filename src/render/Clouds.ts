import {
  BackSide, Color, Data3DTexture, DoubleSide, Float32BufferAttribute, HalfFloatType, InstancedBufferGeometry,
  LineBasicNodeMaterial, LineSegments, LinearFilter, Matrix3, Mesh, MeshBasicNodeMaterial,
  NodeMaterial, RedFormat, RenderTarget, RGFormat, SphereGeometry,
  type Camera, type DirectionalLight, type Node, type Group, type WebGPURenderer
} from "three/webgpu";
import {
  Fn, If, Loop, cameraPosition, float, frontFacing, hash, instanceIndex, lightPosition,
  positionGeometry, positionWorld, screenUV, shadow, texture, texture3D, time, uniform, varying, vec3, vec4
} from "three/tsl";
import { ImprovedNoise } from "three/addons/math/ImprovedNoise.js";
import type { Cell, CellFaceGeometry } from "../types";
import { SURFACE_RADIUS } from "./PlanetSurface";

export const SIZE = 96;
const DETAIL_SIZE = 240;
const RADIUS = SURFACE_RADIUS * 1.13;
const HALF_HEIGHT = 0.059;
const OUTER = RADIUS + HALF_HEIGHT;
const INNER = RADIUS - HALF_HEIGHT;
const CLOUD_FADE_END = 2.4;
const DROP_DISTANCE = 3.9;
const DROP_COUNT = 64000;
const RAIN_THRESHOLD = 0.004;
const DIAMETER = (OUTER + 0.02) * 2;
const SPACING = DIAMETER / SIZE;

// 固定メッシュで各セルの雲が最大まで広がる範囲と、各点の距離を一度だけ求める。
export function createCloudSamples(faces: CellFaceGeometry[]) {
  const mid = (SIZE - 1) / 2;
  return faces.map(({ cellId, normal, inradius }) => {
    const samples: number[] = [];
    const width = inradius * 2.5;
    const extent = Math.ceil(Math.hypot(width, HALF_HEIGHT) / SPACING);
    const [cx, cy, cz] = normal.map(n => Math.round(mid + n * RADIUS / SPACING));
    for (let k = Math.max(0, cz - extent); k <= Math.min(SIZE - 1, cz + extent); k++) {
      const z = (k - mid) * SPACING;
      for (let j = Math.max(0, cy - extent); j <= Math.min(SIZE - 1, cy + extent); j++) {
        const y = (j - mid) * SPACING;
        for (let i = Math.max(0, cx - extent); i <= Math.min(SIZE - 1, cx + extent); i++) {
          const x = (i - mid) * SPACING;
          const r = Math.sqrt(x * x + y * y + z * z);
          if (Math.abs(r - RADIUS) >= HALF_HEIGHT) continue;
          const dot = (x * normal[0] + y * normal[1] + z * normal[2]) / r;
          const distanceSq = 2 * RADIUS ** 2 * (1 - dot);
          const horizontal = 1 - distanceSq / (width * width);
          const offset = r - RADIUS;
          if (horizontal <= (offset / HALF_HEIGHT) ** 2) continue;
          const index = ((k * SIZE + j) * SIZE + i) * 2;
          samples.push(index, horizontal, offset);
        }
      }
    }
    return { cellId, samples: new Float64Array(samples) };
  });
}

export function fillCloudDensity(data: Uint8Array, points: ReturnType<typeof createCloudSamples>, cells: Cell[]) {
  data.fill(0);
  for (const { cellId, samples } of points) {
    const { cloudCover: cover, rainfall } = cells[cellId];
    if (cover * 255 < 0.5) continue;
    const rain = Math.max(0, Math.min(1, (rainfall - RAIN_THRESHOLD) / 0.013));
    const height = HALF_HEIGHT * (0.45 + 0.55 * cover);
    for (let i = 0; i < samples.length; i += 3) {
      const weight = samples[i + 1] - (samples[i + 2] / height) ** 2;
      if (weight <= 0) continue;
      // R は雲密度、G は同じ位置で補間した雨脚の強さ。
      const index = samples[i];
      const scale = 255 * weight ** 2;
      data[index] = Math.min(255, data[index] + Math.round(scale * cover));
      data[index + 1] = Math.min(255, data[index + 1] + Math.round(scale * rain ** 2));
    }
  }
}

// 細部は雲層の範囲に一度だけ生成し、風とともにサンプリング座標を回す。
function createCloudDetail() {
  const noise = new ImprovedNoise();
  const data = new Uint8Array(DETAIL_SIZE ** 3);
  const spacing = DIAMETER / DETAIL_SIZE;
  const mid = (DETAIL_SIZE - 1) / 2;
  for (let k = 0; k < DETAIL_SIZE; k++) {
    const z = k * spacing;
    for (let j = 0; j < DETAIL_SIZE; j++) {
      const y = j * spacing;
      const yz = (j - mid) ** 2 + (k - mid) ** 2;
      for (let i = 0; i < DETAIL_SIZE; i++) {
        const r = Math.sqrt((i - mid) ** 2 + yz) * spacing;
        if (Math.abs(r - RADIUS) > HALF_HEIGHT + 2 * spacing) continue;
        const x = i * spacing;
        // 薄い雲が広域に続くときにも、大きな切れ間と細かい雲の縁を残す。
        const detail = noise.noise(x * 4, y * 4, z * 4)
          + 0.65 * noise.noise(x * 17, y * 17, z * 17)
          + 0.32 * noise.noise(x * 41, y * 41, z * 41);
        data[(k * DETAIL_SIZE + j) * DETAIL_SIZE + i] = Math.min(255, Math.max(0, 128 + detail * 96));
      }
    }
  }
  return new Data3DTexture(data, DETAIL_SIZE, DETAIL_SIZE, DETAIL_SIZE);
}

function createRaindrops(
  light: Node<"vec3">,
  distant: Node<"float">,
  rainStrength: (above: Node<"vec3">) => Node<"float">
) {
  // 雨粒の先端と尾。落下ごとに球面上の出発点を選び、雨脚と同じ雲の下だけに描く。
  const drops = new LineSegments(
    new InstancedBufferGeometry(),
    new LineBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false })
  );
  drops.geometry.setAttribute("position", new Float32BufferAttribute([0, 0, 0, 1, 0, 0], 3));
  drops.geometry.instanceCount = DROP_COUNT;
  drops.frustumCulled = false;
  const tail = positionGeometry.x;
  const speed = hash(instanceIndex).mul(0.8).add(1.8);
  const cycle = time.mul(speed).add(hash(instanceIndex.add(DROP_COUNT)));
  const seed = instanceIndex.add(cycle.floor().toUint().mul(DROP_COUNT));
  const longitude = hash(seed.mul(3)).mul(2 * Math.PI);
  const y = hash(seed.mul(3).add(1)).mul(2).sub(1);
  const width = y.mul(y).oneMinus().sqrt();
  const direction = vec3(width.mul(longitude.sin()), y, width.mul(longitude.cos()));
  const rain = rainStrength(direction.mul(RADIUS)).sqrt();
  const visible = rain.sub(hash(seed.mul(3).add(2))).smoothstep(-0.04, 0.04);
  const progress = cycle.fract();
  const fall = progress.sub(tail.mul(speed).mul(0.058)).max(0);
  const east = vec3(direction.z, 0, direction.x.negate());
  drops.material.positionNode = direction.mul(float(RADIUS).sub(fall.mul(RADIUS - SURFACE_RADIUS)))
    .add(east.mul(fall).mul(0.023));
  const lit = direction.dot(light).smoothstep(-0.25, 0.65);
  const alpha = visible.mul(rain).mul(distant.oneMinus())
    .mul(progress.smoothstep(0, 0.12)).mul(progress.smoothstep(0.88, 1).oneMinus())
    .mul(tail.mul(-0.66).add(0.78));
  drops.material.colorNode = varying(vec4(vec3(0.58, 0.81, 1).mul(lit.add(0.15)), alpha));
  return drops;
}

export class Clouds {
  private readonly data = new Uint8Array(SIZE ** 3 * 2);
  private readonly volume = new Data3DTexture(this.data, SIZE, SIZE, SIZE);
  private readonly detail = createCloudDetail();
  private readonly angle = uniform(0);
  private readonly worldToPlanet = uniform(new Matrix3());
  private readonly geometry = new SphereGeometry(OUTER, 96, 64);
  private readonly material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: DoubleSide });
  private readonly drops: ReturnType<typeof createRaindrops>;
  private readonly hasRain = uniform(false);
  private readonly layer = new Mesh(this.geometry, this.material);
  private readonly front = new Mesh(this.geometry, new NodeMaterial());
  private readonly back = new Mesh(this.geometry, new NodeMaterial());
  private readonly frontTarget = new RenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false });
  private readonly backTarget = new RenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false });
  private readonly clearColor = new Color();
  private readonly terrainShadow: Node;
  private readonly cover: Float64Array;
  private readonly rainfall: Float64Array;
  private readonly points: ReturnType<typeof createCloudSamples>;

  constructor(private readonly planet: Group, sun: DirectionalLight, faces: CellFaceGeometry[]) {
    this.points = createCloudSamples(faces);
    this.cover = new Float64Array(faces.length).fill(NaN);
    this.rainfall = new Float64Array(faces.length);
    this.volume.format = RGFormat;
    this.detail.format = RedFormat;
    for (const volume of [this.volume, this.detail]) {
      volume.minFilter = volume.magFilter = LinearFilter;
      volume.needsUpdate = true;
    }
    // 雲量・風・雨粒は惑星ローカル座標で扱う。太陽と視線はワールドから変換する。
    const light = this.worldToPlanet.mul(lightPosition(sun)).normalize();
    const cos = this.angle.cos(), sin = this.angle.sin();
    const weather = (p: Node<"vec3">) => texture3D(this.volume, p.div(DIAMETER).add(0.5), 0);
    const density = (p: Node<"vec3">, cover = weather(p).r) => {
      const q = vec3(p.x.mul(cos).sub(p.z.mul(sin)), p.y, p.x.mul(sin).add(p.z.mul(cos)));
      const detail = texture3D(this.detail, q.div(DIAMETER).add(0.5), 0).r;
      const gaps = cover.smoothstep(0.15, 0.40).oneMinus().mul(0.17).add(0.035);
      return cover.mul(detail.mul(10).sub(4.62)).sub(gaps).clamp(0, 1);
    };
    const rainStrength = (above: Node<"vec3">, column: Node<"vec4"> = weather(above)) => {
      return column.g.mul(density(above, column.r).smoothstep(0.01, 0.26));
    };
    const distant = cameraPosition.length().smoothstep(CLOUD_FADE_END, DROP_DISTANCE);
    const samples = 24;
    const rainSamples = 20;
    const march = Fn(() => {
      // 球の表裏で雲層の手前と奥を分担する。
      const eye = this.worldToPlanet.mul(cameraPosition).toConst();
      const point = this.worldToPlanet.mul(positionWorld).toConst();
      const ray = point.sub(eye).normalize().toConst();
      const closest = eye.sub(ray.mul(eye.dot(ray))).toConst();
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
      // 雲から地表までの視線を積分する。各点の真上の雲を参照して放射状の筋を作る。
      const ground = float(SURFACE_RADIUS ** 2).sub(r2).max(0).sqrt();
      const cloudLevel = float(RADIUS ** 2).sub(r2).max(0).sqrt();
      const rainStep = cloudLevel.sub(ground).div(rainSamples).toConst();
      const rainStart = frontFacing.select(cloudLevel.negate(), ground).toConst();
      const depth = float(0).toVar();
      If(this.hasRain.and(rainStep.greaterThan(0)), () => {
        Loop(rainSamples, ({ i }) => {
          const p = closest.add(ray.mul(rainStart.add(rainStep.mul(float(i).add(0.5))))).toConst();
          const above = p.normalize().mul(RADIUS).toConst();
          const column = weather(above).toConst();
          If(column.g.greaterThan(0), () => {
            const strength = rainStrength(above, column);
            const height = p.length().sub(SURFACE_RADIUS).div(RADIUS - SURFACE_RADIUS);
            const fade = height.smoothstep(0, 0.75).mul(height.smoothstep(0.82, 1).oneMinus());
            depth.addAssign(strength.mul(fade).mul(rainStep));
          });
        });
      });
      const daylight = point.normalize().dot(light).smoothstep(-0.25, 0.65);
      const rainColor = vec3(0.26, 0.44, 0.63).mul(daylight.add(0.1));
      const throughRain = depth.mul(-11).exp().toConst();
      const mist = rainColor.mul(throughRain.oneMinus());
      // 手前側では雲の下、裏側では雲の手前に雨を重ねる。
      radiance.assign(frontFacing.select(
        radiance.add(mist.mul(transmittance)), mist.add(radiance.mul(throughRain))
      ));
      transmittance.mulAssign(throughRain);
      const opacity = transmittance.oneMinus();
      // 透明な部分との補間で黒い縁が出ないように、乗算済みの色を保存する。
      return vec4(radiance, opacity);
    });
    this.front.name = "Clouds and rain (front)";
    this.back.name = "Clouds and rain (back)";
    this.back.material.side = BackSide;
    this.front.material.fragmentNode = march();
    this.back.material.fragmentNode = march();

    // 元の解像度で球の表裏を深度テストし、地形・植生の後ろの雲を隠す。
    const sample = frontFacing.select(
      texture(this.frontTarget.texture, screenUV), texture(this.backTarget.texture, screenUV)
    ).toConst();
    this.material.colorNode = vec4(sample.rgb.div(sample.a.max(0.001)), sample.a.mul(0.91).mul(distant));
    this.drops = createRaindrops(light, distant, rainStrength);
    planet.add(this.layer, this.drops);

    // 地表から太陽方向に進み、雲層の中心付近を参照して影を落とす。
    const surface = this.worldToPlanet.mul(positionWorld);
    const along = surface.dot(light);
    const distance = along.mul(along).add(RADIUS ** 2).sub(surface.dot(surface)).max(0).sqrt().sub(along);
    const center = surface.add(light.mul(distance));
    const shade = density(center).add(density(center.add(light.mul(0.03))))
      .add(density(center.sub(light.mul(0.03)))).mul(0.19).mul(distance.smoothstep(0, 0.06));
    this.terrainShadow = shadow(sun);
    sun.shadow.shadowNode = (this.terrainShadow as Node<"vec3">).mul(shade.oneMinus());
  }

  renderHalfResolution(renderer: WebGPURenderer, camera: Camera) {
    // 原点を共有し、親には回転のみを適用する。雨粒と雲影は近景でも更新する。
    this.worldToPlanet.value.setFromMatrix4(this.planet.matrixWorld).transpose();
    if (!this.layer.visible) return;
    const width = Math.ceil(renderer.domElement.width / 2);
    const height = Math.ceil(renderer.domElement.height / 2);
    this.frontTarget.setSize(width, height);
    this.backTarget.setSize(width, height);

    const target = renderer.getRenderTarget();
    const alpha = renderer.getClearAlpha();
    renderer.getClearColor(this.clearColor);
    renderer.setClearColor(0, 0);
    try {
      renderer.setRenderTarget(this.backTarget);
      renderer.render(this.back, camera);
      renderer.setRenderTarget(this.frontTarget);
      renderer.render(this.front, camera);
    } finally {
      renderer.setRenderTarget(target);
      renderer.setClearColor(this.clearColor, alpha);
    }
  }

  updateDistance(distance: number) {
    this.layer.visible = distance > CLOUD_FADE_END + 1e-6;
    this.drops.visible = this.hasRain.value && distance < DROP_DISTANCE;
  }

  sync(cells: Cell[], windAngle: number) {
    this.angle.value = windAngle;
    if (cells.every(c => this.cover[c.id] === c.cloudCover && this.rainfall[c.id] === c.rainfall)) return;
    this.hasRain.value = cells.some(c => c.rainfall > RAIN_THRESHOLD && c.cloudCover > 0);
    fillCloudDensity(this.data, this.points, cells);
    for (const c of cells) {
      this.cover[c.id] = c.cloudCover;
      this.rainfall[c.id] = c.rainfall;
    }
    this.volume.needsUpdate = true;
  }

  dispose() {
    this.drops.geometry.dispose();
    this.drops.material.dispose();
    this.front.material.dispose();
    this.back.material.dispose();
    this.frontTarget.dispose();
    this.backTarget.dispose();
    this.geometry.dispose();
    this.volume.dispose();
    this.detail.dispose();
    this.terrainShadow.dispose();
    this.material.dispose();
  }
}
