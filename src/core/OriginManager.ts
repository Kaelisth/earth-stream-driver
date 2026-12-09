import * as THREE from 'three';
import type { PlanarPoint } from './coordinates';

export class OriginManager {
  readonly current = new THREE.Vector3();
  readonly threshold: number;
  shiftCount = 0;

  constructor(threshold = 2_000) {
    this.threshold = threshold;
  }

  /** Returns the atomic frame delta only when a rebase is required. */
  update(worldPosition: THREE.Vector3): THREE.Vector3 | null {
    const dx = worldPosition.x - this.current.x;
    const dz = worldPosition.z - this.current.z;
    if (Math.hypot(dx, dz) <= this.threshold) return null;

    const delta = new THREE.Vector3(
      worldPosition.x - this.current.x,
      0,
      worldPosition.z - this.current.z,
    );
    this.current.set(worldPosition.x, 0, worldPosition.z);
    this.shiftCount += 1;
    return delta;
  }

  writeLocal(worldPosition: THREE.Vector3, target: THREE.Vector3): THREE.Vector3 {
    return target.set(
      worldPosition.x - this.current.x,
      0,
      worldPosition.z - this.current.z,
    );
  }

  toLocalPoint(point: PlanarPoint): PlanarPoint {
    return { x: point.x - this.current.x, z: point.z - this.current.z };
  }
}
