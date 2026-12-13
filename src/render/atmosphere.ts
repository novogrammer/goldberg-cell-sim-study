import type { DirectionalLight, Node, Scene } from "three/webgpu";
import {
  Fn, If, Loop, cameraPosition, color, float, lightPosition, output,
  positionWorld, positionWorldDirection, vec3, vec4
} from "three/tsl";
import { SURFACE_RADIUS } from "./PlanetSurface";

const ATMOSPHERE_HEIGHT = 0.35;
const OUTER_RADIUS = SURFACE_RADIUS * (1 + ATMOSPHERE_HEIGHT);
const VIEW_STEPS = 16;

// 高度は惑星半径を単位とする。外縁で密度がゼロになるように減衰させる。
function density(point: Node<"vec3">) {
  const altitude = point.length().div(SURFACE_RADIUS).sub(1).max(0);
  return altitude.mul(-15).exp().mul(altitude.smoothstep(0.2, ATMOSPHERE_HEIGHT).oneMinus());
}

export function setupAtmosphere(scene: Scene, sun: DirectionalLight) {
  const toSun = lightPosition(sun).normalize();
  // 直射光の暖色は地表用。大気の外で入射する光は白色として扱う。
  const sunlight = sun.intensity * 1.55;
  const rayleigh = vec3(0.19, 0.77, 2.1);
  const mie = 0.32;
  const g = 0.8;

  function scatter(ray: Node<"vec3">, base: Node<"vec3">, distance?: Node<"float">) {
    // 視線と大気球の交点。地表がある画素では手前の物体までだけ積分する。
    const closest = cameraPosition.dot(ray).negate().toConst();
    const tangent = cameraPosition.add(ray.mul(closest)).toConst();
    const half = float(OUTER_RADIUS ** 2).sub(tangent.dot(tangent)).max(0).sqrt().toConst();
    const start = closest.sub(half).max(0).toConst();
    const end = closest.add(half);
    const step = (distance ? end.min(distance) : end).sub(start).div(VIEW_STEPS).toConst();
    const result = base.toVar();

    If(step.greaterThan(0), () => {
      const mu = ray.dot(toSun).clamp(-1, 1);
      const molecularPhase = mu.mul(mu).add(1).mul(3 / (16 * Math.PI)).toConst();
      const aerosolPhase = float(1 + g * g).sub(mu.mul(2 * g)).pow(-1.5)
        .mul((1 - g * g) / (4 * Math.PI)).toConst();
      const transmission = vec3(1).toVar();
      const radiance = vec3(0).toVar();
      Loop(VIEW_STEPS, ({ i }) => {
        const t = start.add(float(i).add(0.5).mul(step));
        const point = cameraPosition.add(ray.mul(t)).toConst();
        const air = density(point).toConst();
        const aerosols = air.mul(air).mul(mie);
        const extinction = rayleigh.mul(air).add(aerosols).mul(step).toConst();

        // 太陽方向の光路長と惑星本体の影。地平線近くでは赤い光が残る。
        const along = point.dot(toSun).toConst();
        const radialSq = point.dot(point);
        // 積分区間が影の境界をまたぐとき、区間幅に応じて日照を補間し縞を抑える。
        const axisOffset = point.sub(toSun.mul(along)).toConst();
        const width = axisOffset.dot(ray).abs().mul(step).mul(0.6 / SURFACE_RADIUS).add(0.006);
        const visible = along.greaterThanEqual(0).select(
          float(1), axisOffset.length().sub(SURFACE_RADIUS).div(width).smoothstep(-1, 1)
        );
        const exit = along.mul(along).add(OUTER_RADIUS ** 2).sub(radialSq).max(0).sqrt().sub(along);
        const sunStep = exit.div(3).toConst();
        const sunDepth = vec3(0).toVar();
        for (const offset of [0.5, 1.5, 2.5]) {
          const d = density(point.add(toSun.mul(sunStep.mul(offset)))).toConst();
          sunDepth.addAssign(rayleigh.mul(d).add(d.mul(d).mul(mie)).mul(sunStep));
        }
        const incoming = sunDepth.negate().sub(extinction.mul(0.5)).exp().mul(visible);
        const source = rayleigh.mul(air).mul(molecularPhase).add(aerosolPhase.mul(aerosols));
        radiance.addAssign(transmission.mul(incoming).mul(source).mul(step));
        transmission.mulAssign(extinction.negate().exp());
      });
      result.assign(base.mul(transmission).add(radiance.mul(sunlight)));
    });
    return result;
  }

  scene.backgroundNode = Fn(() => scatter(positionWorldDirection, color("#06131f").rgb))();
  scene.fogNode = Fn(() => {
    const view = positionWorld.sub(cameraPosition);
    return vec4(scatter(view.normalize(), output.rgb, view.length()), output.a);
  })();
}
