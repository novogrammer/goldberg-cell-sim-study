import {
  BoxGeometry, Data3DTexture, LinearFilter, Mesh, MeshBasicNodeMaterial,
  RedFormat, Vector3, type Node, type DirectionalLight, type Scene
} from "three/webgpu";
import {
  Fn, Loop, cameraPosition, float, lightPosition, modelPosition, modelWorldMatrixInverse,
  positionGeometry, positionWorld, shadow, texture3D, vec3, vec4
} from "three/tsl";
import { ImprovedNoise } from "three/addons/math/ImprovedNoise.js";
import { SURFACE_RADIUS } from "./PlanetSurface";

// 高度は惑星半径に対する比率。size は接線方向の幅、半径方向の厚み、奥行き。
const clouds = [
  { direction: [-0.39, 0.86, 0.38], altitude: 0.123, angle: 0, size: [0.71, 0.17, 0.26], density: 0.94 },
  { direction: [0.90, 0.32, 0.29], altitude: 0.118, angle: 2.85, size: [0.48, 0.14, 0.23], density: 0.82 },
  { direction: [-0.40, -0.29, 0.86], altitude: 0.136, angle: -0.55, size: [0.35, 0.11, 0.18], density: 0.66 },
  { direction: [-0.91, 0.11, -0.41], altitude: 0.14, angle: 0.25, size: [0.52, 0.15, 0.23], density: 0.85 },
  { direction: [0.48, -0.79, -0.38], altitude: 0.13, angle: 3.52, size: [0.69, 0.16, 0.27], density: 0.88 },
  { direction: [0.26, 0.51, -0.82], altitude: 0.122, angle: 1.25, size: [0.45, 0.14, 0.21], density: 0.76 },
  { direction: [-0.47, -0.38, -0.8], altitude: 0.15, angle: -0.85, size: [0.38, 0.12, 0.19], density: 0.68 }
];

// 雲の塊と細かなちぎれを起動時に一度だけ生成し、全ての雲で共有する。
function createDensityTexture() {
  const noise = new ImprovedNoise();
  const data = new Uint8Array(128 * 40 * 64);
  let i = 0;
  for (let z = 0; z < 64; z++) {
    const w = (z + 0.5) / 32 - 1;
    for (let y = 0; y < 40; y++) {
      const v = (y + 0.5) / 20 - 1;
      for (let x = 0; x < 128; x++) {
        const u = (x + 0.5) / 64 - 1;
        const r = u * u + v * v + w * w;
        if (r < 1) {
          let d = 0.25 - r * 0.71;
          for (const f of [1, 2, 4, 8]) {
            d += noise.noise(u * 4 * f + 7.5, v * f + 2.2, w * 1.7 * f) / f;
          }
          data[i] = 255 * Math.max(0, Math.min(1, d * 2, (1 - r) * 5));
        }
        i++;
      }
    }
  }
  const volume = new Data3DTexture(data, 128, 40, 64);
  volume.format = RedFormat;
  volume.minFilter = volume.magFilter = LinearFilter;
  volume.needsUpdate = true;
  return volume;
}

export class Clouds {
  private readonly volume = createDensityTexture();
  private readonly geometry = new BoxGeometry();
  private readonly terrainShadow: Node;
  private readonly materials: MeshBasicNodeMaterial[] = [];

  constructor(scene: Scene, sun: DirectionalLight) {
    const light = lightPosition(sun).normalize();
    const samples = 32;
    const cloudColor = Fn(() => {
      // 箱の手前から奥の面まで、ローカル座標で密度を積分する。
      const origin = positionGeometry.add(0.5).toConst();
      const view = positionWorld.sub(cameraPosition).normalize();
      const ray = modelWorldMatrixInverse.mul(vec4(view, 0)).xyz.toConst();
      const towardSun = modelWorldMatrixInverse.mul(vec4(light, 0)).xyz.toConst();
      const far = vec3(0.5).sub(origin.sub(0.5).mul(ray.sign())).div(ray.abs().max(1e-6));
      const step = far.x.min(far.y).min(far.z).div(samples).toConst();
      const daylight = modelPosition.normalize().dot(light).smoothstep(-0.47, 0.2);
      const transmittance = float(1).toVar();
      const brightness = float(0).toVar();
      Loop(samples, ({ i }) => {
        const p = origin.add(ray.mul(step.mul(float(i).add(0.5)))).toConst();
        const d = texture3D(this.volume, p, 0).r;
        const alpha = d.mul(step).mul(-40).exp().oneMinus().toConst();
        const shade = texture3D(this.volume, p.add(towardSun.mul(0.025)), 0).r
          .add(texture3D(this.volume, p.add(towardSun.mul(0.065)), 0).r.mul(0.6));
        brightness.addAssign(transmittance.mul(alpha).mul(shade.mul(-1.8).exp()));
        transmittance.mulAssign(alpha.oneMinus());
      });
      const opacity = transmittance.oneMinus();
      const sky = vec3(0.23, 0.33, 0.47).mul(daylight.add(0.07));
      const direct = vec3(1.1, 0.76, 0.39).mul(daylight).mul(brightness.div(opacity.max(0.001)));
      return vec4(sky.add(direct), opacity.mul(cameraPosition.length().smoothstep(2.4, 3.9)));
    })();

    // 太陽に垂直な面に雲の中心と地表を投影し、柔らかな影を近似する。
    let sunlight: Node<"float"> = float(1);
    for (const { direction, altitude, angle, size, density } of clouds) {
      const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, opacity: density });
      material.colorNode = cloudColor;
      this.materials.push(material);
      const mesh = new Mesh(this.geometry, material);
      mesh.position.fromArray(direction).normalize().multiplyScalar(SURFACE_RADIUS * (1 + altitude));
      mesh.scale.fromArray(size);
      mesh.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), mesh.position.clone().normalize());
      mesh.rotateY(angle);
      scene.add(mesh);

      const delta = vec3(mesh.position).sub(positionWorld);
      const along = delta.dot(light);
      const offset = delta.sub(light.mul(along));
      const axis = new Vector3(1, 0, 0).applyQuaternion(mesh.quaternion);
      const across = offset.dot(vec3(axis));
      const radius = offset.dot(offset).sub(across.mul(across).mul(1 - (size[2] / size[0]) ** 2));
      const shade = radius.smoothstep(0, (size[2] * 0.65) ** 2).oneMinus().mul(along.smoothstep(0, 0.1));
      sunlight = sunlight.mul(shade.mul(density * 0.45).oneMinus());
    }
    this.terrainShadow = shadow(sun);
    sun.shadow.shadowNode = (this.terrainShadow as Node<"vec3">).mul(sunlight);
  }

  dispose() {
    this.geometry.dispose();
    this.volume.dispose();
    this.terrainShadow.dispose();
    for (const material of this.materials) material.dispose();
  }
}
