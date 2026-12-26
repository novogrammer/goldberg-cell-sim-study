import {
  DataTexture, DataUtils, HalfFloatType, LinearFilter, MathUtils, RGBAFormat,
  NodeMaterial, QuadMesh, RenderTarget, Vector2,
  type Vector3, type WebGPURenderer, type DirectionalLight, type Node, type Scene
} from "three/webgpu";
import {
  Fn, If, Loop, cameraPosition, color, float, lightPosition, mix, output,
  positionWorld, positionWorldDirection, texture, uniform, uv, vec2, vec3, vec4
} from "three/tsl";
import { SURFACE_RADIUS } from "./PlanetSurface";
import { createStarTexture, starlight } from "./stars";

const ATMOSPHERE_HEIGHT = 0.35;
const OUTER_RADIUS = SURFACE_RADIUS * (1 + ATMOSPHERE_HEIGHT);
const VIEW_STEPS = 16;

const RAYLEIGH = [0.19, 0.77, 2.1] as const;
const MIE = 0.32;
const FALLOFF = 15;
const FADE_START = 0.2;
const LUT_WIDTH = 256;
const LUT_HEIGHT = 64;
// 地平線の背景や海底までの視線には基準半径より内側の点も含まれる。
const INNER_RADIUS = SURFACE_RADIUS * 0.9;

// 視直径 1.5 度。単位方向どうしの弦長で測ると、小さな角度でも精度を保てる。
const SUN_RADIUS = MathUtils.degToRad(0.75);
const SUN_CHORD = 2 * Math.sin(SUN_RADIUS / 2);

function solarDisc(ray: Node<"vec3">, toSun: Node<"vec3">) {
  const radius = ray.sub(toSun).length().div(SUN_CHORD).toConst();
  const edge = radius.fwidth().mul(0.5).max(0.0001).toConst();
  const disc = radius.sub(1).smoothstep(edge.negate(), edge).oneMinus();
  const core = mix(vec3(1.7, 1.5, 1.18), vec3(1.2, 0.91, 0.58), radius.mul(radius).clamp());

  // 円盤の遮蔽は地形の深度に任せ、周囲の光芒は惑星の背後に入るときに弱める。
  const impact = cameraPosition.cross(toSun).length();
  const width = cameraPosition.length().mul(SUN_CHORD);
  const visibility = impact.sub(SURFACE_RADIUS).smoothstep(width.negate(), width);
  const outside = radius.sub(1).max(0);
  const glow = outside.mul(-1.6).exp().mul(0.42).add(outside.mul(-0.32).exp().mul(0.09));
  return core.mul(disc).add(vec3(1, 0.59, 0.24).mul(glow).mul(visibility));
}

// 横軸は太陽天頂角の余弦、縦軸は惑星中心からの距離。従来と同じ中点 3 点で積分する。
export function createSunTransmittanceLut() {
  const data = new Uint16Array(LUT_WIDTH * LUT_HEIGHT * 4);
  for (let y = 0; y < LUT_HEIGHT; y++) {
    const radius = MathUtils.lerp(INNER_RADIUS, OUTER_RADIUS, y / (LUT_HEIGHT - 1));
    for (let x = 0; x < LUT_WIDTH; x++) {
      const along = radius * (2 * x / (LUT_WIDTH - 1) - 1);
      const exit = Math.sqrt(Math.max(0, along ** 2 + OUTER_RADIUS ** 2 - radius ** 2)) - along;
      const step = exit / 3;
      let air = 0;
      let aerosols = 0;
      for (let i = 0; i < 3; i++) {
        const t = (i + 0.5) * step;
        const r = Math.sqrt(Math.max(0, radius ** 2 + t * (2 * along + t)));
        const altitude = Math.max(0, r / SURFACE_RADIUS - 1);
        const density = Math.exp(-FALLOFF * altitude) *
          (1 - MathUtils.smoothstep(altitude, FADE_START, ATMOSPHERE_HEIGHT));
        air += density;
        aerosols += density ** 2;
      }
      const index = (y * LUT_WIDTH + x) * 4;
      for (let c = 0; c < 3; c++) {
        const depth = (RAYLEIGH[c] * air + MIE * aerosols) * step;
        data[index + c] = DataUtils.toHalfFloat(Math.exp(-depth));
      }
      data[index + 3] = DataUtils.toHalfFloat(1);
    }
  }
  const lut = new DataTexture(data, LUT_WIDTH, LUT_HEIGHT, RGBAFormat, HalfFloatType);
  lut.minFilter = lut.magFilter = LinearFilter;
  lut.needsUpdate = true;
  return lut;
}

// 各タイルの横軸は視線と惑星中心の最短距離、縦軸は大気内の通過割合。
// 先頭タイルは視線の透過率、残りは太陽に対する方位角の余弦ごとの散乱光。
const IMPACT_SAMPLES = 256;
const DEPTHS = 56;
const AZIMUTHS = 64;
const TILES = AZIMUTHS + 1;

function integrateView(lut: DataTexture, view: Node<"vec2">) {
  const rayleigh = vec3(...RAYLEIGH);
  const g = 0.8;
  return Fn(() => {
    const tile = uv().y.mul(TILES).floor().toConst();
    const b = uv().x.mul(IMPACT_SAMPLES).sub(0.5).mul(OUTER_RADIUS / (IMPACT_SAMPLES - 1)).toConst();
    const fraction = uv().y.mul(TILES).sub(tile).mul(DEPTHS).sub(0.5).div(DEPTHS - 1).clamp().toConst();
    const azimuth = tile.sub(1).mul(2 / (AZIMUTHS - 1)).sub(1).clamp(-1, 1);
    // カメラを +Z 軸に置き、視線を XZ 平面内に回した座標系で積分する。
    const sin = b.div(view.x).toConst();
    const cos = sin.mul(sin).oneMinus().sqrt().toConst();
    const ray = vec3(sin, 0, cos.negate()).toConst();
    const tangent = vec3(cos, 0, sin).mul(b).toConst();
    const lateral = view.y.mul(view.y).oneMinus().max(0).sqrt();
    const toSun = vec3(azimuth.mul(lateral), azimuth.mul(azimuth).oneMinus().sqrt().mul(lateral), view.y).toConst();
    const half = float(OUTER_RADIUS ** 2).sub(b.mul(b)).max(0).sqrt().toConst();
    const step = half.mul(fraction).mul(2 / VIEW_STEPS).toConst();
    const mu = ray.dot(toSun).clamp(-1, 1);
    const molecularPhase = mu.mul(mu).add(1).mul(3 / (16 * Math.PI)).toConst();
    const aerosolPhase = float(1 + g * g).sub(mu.mul(2 * g)).pow(-1.5)
      .mul((1 - g * g) / (4 * Math.PI)).toConst();
    const viewDepth = vec3(0).toVar();
    const radiance = vec3(0).toVar();
    Loop(VIEW_STEPS, ({ i }) => {
      const t = float(i).add(0.5).mul(step).sub(half);
      const point = tangent.add(ray.mul(t)).toConst();
      const radius = point.length().toConst();
      const altitude = radius.div(SURFACE_RADIUS).sub(1).max(0).toConst();
      const air = altitude.mul(-FALLOFF).exp()
        .mul(altitude.smoothstep(FADE_START, ATMOSPHERE_HEIGHT).oneMinus()).toConst();
      const aerosols = air.mul(air).mul(MIE);
      const extinction = rayleigh.mul(air).add(aerosols).mul(step).toConst();

      const along = point.dot(toSun).toConst();
      // 積分区間が影の境界をまたぐとき、区間幅に応じて日照を補間し縞を抑える。
      const axisOffset = point.sub(toSun.mul(along)).toConst();
      const width = axisOffset.dot(ray).abs().mul(step).mul(0.6 / SURFACE_RADIUS).add(0.006);
      const visible = along.greaterThanEqual(0).select(
        float(1), axisOffset.length().sub(SURFACE_RADIUS).div(width).smoothstep(-1, 1)
      );
      // 両端の値がテクセル中心を指すように補正する。
      const u = along.div(radius).mul(0.5).add(0.5);
      const v = radius.sub(INNER_RADIUS).div(OUTER_RADIUS - INNER_RADIUS);
      const sunUv = vec2(u, v).mul(vec2(LUT_WIDTH - 1, LUT_HEIGHT - 1)).add(0.5)
        .div(vec2(LUT_WIDTH, LUT_HEIGHT));
      const transmittance = texture(lut, sunUv, 0).rgb;
      const incoming = viewDepth.add(extinction.mul(0.5)).negate().exp().mul(transmittance).mul(visible);
      const source = rayleigh.mul(air).mul(molecularPhase).add(aerosolPhase.mul(aerosols));
      radiance.addAssign(incoming.mul(source).mul(step));
      viewDepth.addAssign(extinction);
    });
    return vec4(tile.equal(0).select(viewDepth.negate().exp(), radiance), 1);
  })();
}

export class Atmosphere {
  private readonly stars = createStarTexture();
  private readonly sunLut = createSunTransmittanceLut();
  // x はカメラ距離、y は惑星中心から見たカメラと太陽の方向の内積。
  private readonly view = uniform(new Vector2());
  private readonly target = new RenderTarget(IMPACT_SAMPLES, DEPTHS * TILES, { type: HalfFloatType, depthBuffer: false });
  private readonly material = new NodeMaterial();
  private readonly quad = new QuadMesh(this.material);

  constructor(scene: Scene, private readonly sun: DirectionalLight) {
    this.material.fragmentNode = integrateView(this.sunLut, this.view);
    this.quad.name = "Atmosphere LUT";
    const table = this.target.texture;
    const sunlight = sun.intensity * 1.55;
    const toSun = lightPosition(sun).normalize();

    function scatter(ray: Node<"vec3">, base: Node<"vec3">, distance?: Node<"float">) {
      const closest = cameraPosition.dot(ray).negate().toConst();
      const b = cameraPosition.add(ray.mul(closest)).length().toConst();
      const half = float(OUTER_RADIUS ** 2).sub(b.mul(b)).max(0).sqrt().toConst();
      const result = base.toVar();
      const visible = distance ? output.a.greaterThan(0) : b.greaterThan(INNER_RADIUS);
      If(visible.and(half.greaterThan(0)), () => {
        // カメラは常に大気圏外。地表や雲に当たったら、その点までの散乱を参照する。
        const fraction = distance ? distance.sub(closest).div(half).mul(0.5).add(0.5).clamp() : float(1);
        const axis = cameraPosition.normalize().toConst();
        const lateral = ray.sub(axis.mul(ray.dot(axis))).toConst();
        const light = toSun.sub(axis.mul(toSun.dot(axis))).toConst();
        const azimuth = lateral.dot(light).div(lateral.length().mul(light.length()).max(1e-7)).clamp(-1, 1);
        const slice = azimuth.add(1).mul((AZIMUTHS - 1) / 2).toConst();
        const lower = slice.floor().toConst();
        const x = b.mul((IMPACT_SAMPLES - 1) / OUTER_RADIUS).add(0.5).div(IMPACT_SAMPLES);
        const y = fraction.mul(DEPTHS - 1).add(0.5).div(DEPTHS);
        const sample = (tile: Node<"float">) => texture(table, vec2(x, y.add(tile).div(TILES)), 0).rgb;
        const transmission = sample(float(0));
        const radiance = mix(sample(lower.add(1)), sample(lower.add(2).min(AZIMUTHS)), slice.fract());
        result.assign(base.mul(transmission).add(radiance.mul(sunlight)));
      });
      return result;
    }

    scene.backgroundNode = Fn(() => {
      const ray = positionWorldDirection;
      const sky = color("#06131f").rgb.add(starlight(this.stars, ray)).add(solarDisc(ray, toSun)).toConst();
      return scatter(ray, sky);
    })();
    scene.fogNode = Fn(() => {
      const view = positionWorld.sub(cameraPosition);
      return vec4(scatter(view.normalize(), output.rgb, view.length()), output.a);
    })();
  }

  update(renderer: WebGPURenderer, position: Vector3) {
    const distance = position.length();
    const light = this.sun.position;
    const cosine = position.dot(light) / (distance * light.length());
    const previous = this.view.value;
    if (Math.abs(distance - previous.x) < 1e-6 && Math.abs(cosine - previous.y) < 1e-6) return;
    previous.set(distance, cosine);
    const target = renderer.getRenderTarget();
    renderer.setRenderTarget(this.target);
    try {
      this.quad.render(renderer);
    } finally {
      renderer.setRenderTarget(target);
    }
  }

  dispose() {
    this.target.dispose();
    this.material.dispose();
    this.stars.dispose();
    this.sunLut.dispose();
  }
}
