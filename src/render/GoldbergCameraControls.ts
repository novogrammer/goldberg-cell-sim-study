import type { CameraFrame } from "../types";
import { Group, type Scene, Matrix4, Raycaster, type PerspectiveCamera, type Vector2 } from "three/webgpu";

const MIN_CAMERA_DISTANCE = 2.4;
const MAX_CAMERA_DISTANCE = 7.5;
const ROTATION_SENSITIVITY = 0.005;
const ZOOM_SENSITIVITY = 0.0012;
const CAMERA_DAMPING_SPEED = 10.5;
const POLAR_EPSILON = 0.32;

function clampPolar(value: number) {
  return Math.max(POLAR_EPSILON, Math.min(Math.PI - POLAR_EPSILON, value));
}

function clampRadius(value: number) {
  return Math.max(MIN_CAMERA_DISTANCE, Math.min(MAX_CAMERA_DISTANCE, value));
}

export class GoldbergCameraControls {
  enabled = true;

  private currentAzimuth = 0;
  private targetAzimuth = 0;
  private currentPolar = Math.PI / 2;
  private targetPolar = Math.PI / 2;
  private currentRadius = 4.4;
  private targetRadius = 4.4;
  private readonly rig = new Group();
  private readonly raycaster = new Raycaster();
  private readonly worldToPlanet = new Matrix4();

  constructor(private readonly camera: PerspectiveCamera, private readonly planet: Group) {
    this.rig.name = "CameraRig";
    planet.add(this.rig);
    this.rig.add(camera);
    this.applyCameraTransform();
  }

  get inSpace() {
    return this.rig.parent !== this.planet;
  }

  setCameraFrame(frame: CameraFrame, scene: Scene) {
    const space = frame === "space";
    if (space === this.inSpace) return;
    // 両基準は原点と北方向を共有する。慣性の残りも同じ角度だけ移す。
    const offset = space ? this.planet.rotation.y : -this.planet.rotation.y;
    this.currentAzimuth += offset;
    this.targetAzimuth += offset;
    (space ? scene : this.planet).add(this.rig);
    this.applyCameraTransform();
  }

  update(deltaSeconds: number) {
    if (!this.enabled) {
      return;
    }

    const damping = 1 - Math.exp(-CAMERA_DAMPING_SPEED * deltaSeconds);
    this.currentAzimuth += (this.targetAzimuth - this.currentAzimuth) * damping;
    this.currentPolar += (this.targetPolar - this.currentPolar) * damping;
    this.currentRadius += (this.targetRadius - this.currentRadius) * damping;

    this.applyCameraTransform();
  }

  syncCameraImmediately() {
    this.currentAzimuth = this.targetAzimuth;
    this.currentPolar = this.targetPolar;
    this.currentRadius = this.targetRadius;
    this.applyCameraTransform();
  }

  setEnabled(enabled: boolean) {
    this.enabled = enabled;
    if (!enabled) {
      this.syncTargetsToCurrentState();
    }
  }

  getCameraPosition(): [number, number, number] {
    return this.camera.position.clone().applyQuaternion(this.rig.quaternion).toArray();
  }

  getPlanetRay(pointer: Vector2) {
    if (this.inSpace) this.planet.updateWorldMatrix(true, false);
    this.camera.updateWorldMatrix(true, false);
    this.raycaster.setFromCamera(pointer, this.camera);
    this.worldToPlanet.copy(this.planet.matrixWorld).invert();
    return this.raycaster.ray.applyMatrix4(this.worldToPlanet);
  }

  rotateByPointerDelta(deltaX: number, deltaY: number) {
    this.targetAzimuth -= deltaX * ROTATION_SENSITIVITY;
    this.targetPolar = clampPolar(this.targetPolar - deltaY * ROTATION_SENSITIVITY);
  }

  zoomByWheelDelta(deltaY: number) {
    this.targetRadius = clampRadius(this.targetRadius * Math.exp(deltaY * ZOOM_SENSITIVITY));
  }

  private syncTargetsToCurrentState() {
    this.targetAzimuth = this.currentAzimuth;
    this.targetPolar = this.currentPolar;
    this.targetRadius = this.currentRadius;
  }

  private applyCameraTransform() {
    this.rig.rotation.set(this.currentPolar - Math.PI / 2, this.currentAzimuth, 0, "YXZ");
    this.camera.position.set(0, 0, this.currentRadius);
  }
}
