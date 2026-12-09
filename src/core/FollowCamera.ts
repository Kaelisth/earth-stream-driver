import * as THREE from 'three';

export class FollowCamera {
  private readonly camera: THREE.PerspectiveCamera;
  private readonly target = new THREE.Vector3();
  private readonly desiredPosition = new THREE.Vector3();
  private readonly desiredTarget = new THREE.Vector3();
  private speedRatio = 0;

  constructor(camera: THREE.PerspectiveCamera) {
    this.camera = camera;
  }

  snap(vehiclePosition: THREE.Vector3, forward: THREE.Vector3): void {
    this.computeGoals(vehiclePosition, forward);
    this.camera.position.copy(this.desiredPosition);
    this.target.copy(this.desiredTarget);
    this.camera.lookAt(this.target);
  }

  rebase(delta: THREE.Vector3): void {
    this.camera.position.sub(delta);
    this.target.sub(delta);
  }

  update(
    vehiclePosition: THREE.Vector3,
    forward: THREE.Vector3,
    deltaSeconds: number,
    speedMetresPerSecond = 0,
  ): void {
    this.speedRatio += (Math.min(1, speedMetresPerSecond / (120 / 3.6)) - this.speedRatio)
      * (1 - Math.exp(-deltaSeconds * 3.5));
    this.computeGoals(vehiclePosition, forward);
    const positionBlend = 1 - Math.exp(-deltaSeconds * 5.5);
    const targetBlend = 1 - Math.exp(-deltaSeconds * 8);
    this.camera.position.lerp(this.desiredPosition, positionBlend);
    this.target.lerp(this.desiredTarget, targetBlend);
    const targetFov = 54 + this.speedRatio * 6;
    this.camera.fov += (targetFov - this.camera.fov) * (1 - Math.exp(-deltaSeconds * 4));
    this.camera.updateProjectionMatrix();
    this.camera.lookAt(this.target);
  }

  private computeGoals(vehiclePosition: THREE.Vector3, forward: THREE.Vector3): void {
    this.desiredPosition.copy(vehiclePosition).addScaledVector(forward, -12 - this.speedRatio * 3);
    this.desiredPosition.y += 7 + this.speedRatio * 0.8;
    this.desiredTarget.copy(vehiclePosition).addScaledVector(forward, 8 + this.speedRatio * 4);
    this.desiredTarget.y += 1.1;
  }
}
