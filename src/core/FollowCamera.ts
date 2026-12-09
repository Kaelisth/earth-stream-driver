import * as THREE from 'three';

export class FollowCamera {
  private readonly camera: THREE.PerspectiveCamera;
  private readonly target = new THREE.Vector3();
  private readonly desiredPosition = new THREE.Vector3();
  private readonly desiredTarget = new THREE.Vector3();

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

  update(vehiclePosition: THREE.Vector3, forward: THREE.Vector3, deltaSeconds: number): void {
    this.computeGoals(vehiclePosition, forward);
    const positionBlend = 1 - Math.exp(-deltaSeconds * 5.5);
    const targetBlend = 1 - Math.exp(-deltaSeconds * 8);
    this.camera.position.lerp(this.desiredPosition, positionBlend);
    this.target.lerp(this.desiredTarget, targetBlend);
    this.camera.lookAt(this.target);
  }

  private computeGoals(vehiclePosition: THREE.Vector3, forward: THREE.Vector3): void {
    this.desiredPosition.copy(vehiclePosition).addScaledVector(forward, -12);
    this.desiredPosition.y += 7;
    this.desiredTarget.copy(vehiclePosition).addScaledVector(forward, 8);
    this.desiredTarget.y += 1.1;
  }
}
