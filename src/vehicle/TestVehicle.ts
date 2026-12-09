import * as THREE from 'three';
import type { OriginManager } from '../core/OriginManager';

const DRIVE_KEYS = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD',
  'ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight',
  'ShiftLeft', 'ShiftRight',
]);

function moveTowards(value: number, target: number, amount: number): number {
  if (value < target) return Math.min(target, value + amount);
  return Math.max(target, value - amount);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export class TestVehicle {
  readonly object = new THREE.Group();
  readonly worldPosition = new THREE.Vector3();
  readonly forward = new THREE.Vector3(0, 0, -1);
  speed = 0;
  heading = 0;

  private readonly keys = new Set<string>();
  private touchForward = 0;
  private touchSteering = 0;
  private touchHighSpeed = false;
  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (!DRIVE_KEYS.has(event.code)) return;
    event.preventDefault();
    this.keys.add(event.code);
  };
  private readonly onKeyUp = (event: KeyboardEvent): void => {
    if (!DRIVE_KEYS.has(event.code)) return;
    event.preventDefault();
    this.keys.delete(event.code);
  };
  private readonly onBlur = (): void => {
    this.keys.clear();
    this.touchForward = 0;
    this.touchSteering = 0;
    this.touchHighSpeed = false;
  };

  constructor() {
    this.object.name = 'stage-1-test-vehicle';
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(1.85, 0.72, 4.1),
      new THREE.MeshStandardMaterial({ color: 0x33414b, roughness: 0.62, metalness: 0.08 }),
    );
    body.position.y = 0.52;
    this.object.add(body);

    const noseGeometry = new THREE.ConeGeometry(0.52, 1.15, 3);
    noseGeometry.rotateX(-Math.PI / 2);
    const nose = new THREE.Mesh(
      noseGeometry,
      new THREE.MeshStandardMaterial({ color: 0xe89b52, roughness: 0.58 }),
    );
    nose.position.set(0, 0.9, -1.7);
    this.object.add(nose);

    window.addEventListener('keydown', this.onKeyDown, { passive: false });
    window.addEventListener('keyup', this.onKeyUp, { passive: false });
    window.addEventListener('blur', this.onBlur);
  }

  setTouchInput(forward: number, steering: number): void {
    this.touchForward = clamp(forward, -1, 1);
    this.touchSteering = clamp(steering, -1, 1);
  }

  setTouchHighSpeed(active: boolean): void {
    this.touchHighSpeed = active;
  }

  update(deltaSeconds: number): void {
    const keyboardForward = this.down('KeyW', 'ArrowUp') ? 1 : this.down('KeyS', 'ArrowDown') ? -1 : 0;
    const keyboardSteering = this.down('KeyA', 'ArrowLeft') ? -1 : this.down('KeyD', 'ArrowRight') ? 1 : 0;
    const forwardInput = clamp(keyboardForward + this.touchForward, -1, 1);
    const steerInput = clamp(keyboardSteering + this.touchSteering, -1, 1);
    const highSpeed = this.down('ShiftLeft', 'ShiftRight') || this.touchHighSpeed;
    const maximumForward = highSpeed ? 120 / 3.6 : 60 / 3.6;
    const targetSpeed = forwardInput >= 0 ? maximumForward * forwardInput : 6 * forwardInput;
    const acceleration = Math.abs(forwardInput) < 0.05 ? 6 : 9;
    this.speed = moveTowards(this.speed, targetSpeed, acceleration * deltaSeconds);

    if (Math.abs(steerInput) > 0.02) {
      const direction = this.speed < -0.05 ? -1 : 1;
      const steeringRate = 0.28 + Math.min(1, Math.abs(this.speed) / 12) * 0.85;
      this.heading += steerInput * steeringRate * direction * deltaSeconds;
    }
    this.forward.set(Math.sin(this.heading), 0, -Math.cos(this.heading));
    this.worldPosition.addScaledVector(this.forward, this.speed * deltaSeconds);
    this.object.rotation.y = -this.heading;
  }

  syncLocal(origin: OriginManager): void {
    origin.writeLocal(this.worldPosition, this.object.position);
    this.object.position.y = 0.04;
  }

  get speedKmh(): number {
    return Math.abs(this.speed) * 3.6;
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    this.object.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      child.geometry.dispose();
      const materials = Array.isArray(child.material) ? child.material : [child.material];
      for (const material of materials) material.dispose();
    });
  }

  private down(...codes: string[]): boolean {
    return codes.some((code) => this.keys.has(code));
  }
}
