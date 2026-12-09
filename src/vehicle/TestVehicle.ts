import * as THREE from 'three';
import type { OriginManager } from '../core/OriginManager';
import type { RoadIndex, RoadMatch } from '../map/RoadIndex';
import { roadClassName } from '../map/RoadIndex';
import type { RoadCenterlineEvent } from '../map/types';
import { CarModel } from './CarModel';

const DRIVE_KEYS = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD',
  'ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight',
  'ShiftLeft', 'ShiftRight', 'Space', 'KeyR',
]);
const VEHICLE_HALF_WIDTH = 1.02;

function moveTowards(value: number, target: number, amount: number): number {
  if (value < target) return Math.min(target, value + amount);
  return Math.max(target, value - amount);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function damp(value: number, target: number, rate: number, dt: number): number {
  return value + (target - value) * (1 - Math.exp(-rate * dt));
}

function lerpAngle(from: number, to: number, amount: number): number {
  const delta = Math.atan2(Math.sin(to - from), Math.cos(to - from));
  return from + delta * amount;
}

function smoothstep(min: number, max: number, value: number): number {
  const t = clamp((value - min) / (max - min), 0, 1);
  return t * t * (3 - 2 * t);
}

interface RecoveryState {
  elapsed: number;
  duration: number;
  startX: number;
  startZ: number;
  startHeading: number;
  target: RoadMatch;
  targetHeading: number;
}

export interface VehicleRoadTelemetry {
  className: string;
  layer: number | null;
  flags: number;
  scraping: boolean;
  offRoadDistance: number;
  recovering: boolean;
}

export class TestVehicle {
  readonly object = new THREE.Group();
  readonly visual = new THREE.Group();
  readonly worldPosition = new THREE.Vector3();
  readonly forward = new THREE.Vector3(0, 0, -1);
  readonly velocity = new THREE.Vector3();
  speed = 0;
  heading = 0;
  steering = 0;
  braking = false;
  handbrake = false;
  currentLayer: number | null = null;
  currentRoad: RoadMatch | null = null;
  scraping = false;
  offRoadDistance = Number.POSITIVE_INFINITY;

  private readonly car = new CarModel();
  private readonly keys = new Set<string>();
  private touchForward = 0;
  private touchSteering = 0;
  private touchHighSpeed = false;
  private touchHandbrake = false;
  private roadHeight = 0.04;
  private roll = 0;
  private pitch = 0;
  private acceleration = 0;
  private offRoadTime = 0;
  private recoveryRequested = false;
  private roadDisrupted = false;
  private recovery: RecoveryState | null = null;
  private nightFactor = 1;

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (!DRIVE_KEYS.has(event.code)) return;
    event.preventDefault();
    if (event.code === 'KeyR' && !event.repeat) this.recoveryRequested = true;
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
    this.touchHandbrake = false;
  };

  constructor() {
    this.object.name = 'stage-2-test-vehicle';
    this.visual.name = 'vehicle-visual-suspension';
    this.object.add(this.visual);
    this.visual.add(this.car.group);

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

  setTouchHandbrake(active: boolean): void {
    this.touchHandbrake = active;
  }

  setNightFactor(factor: number): void {
    this.nightFactor = factor;
  }

  handleRoadEvent(event: RoadCenterlineEvent): void {
    if (event.type === 'source') {
      this.recoveryRequested = true;
      this.currentLayer = null;
      this.currentRoad = null;
      return;
    }
    if (event.type === 'load' && event.road.source === 'mock') this.roadDisrupted = true;
  }

  snapToNearestRoad(roadIndex: RoadIndex): boolean {
    const match = roadIndex.nearestAnywhere(this.worldPosition, VEHICLE_HALF_WIDTH, 200);
    if (!match || match.distance > 200) return false;
    this.worldPosition.set(match.point.x, match.point.y, match.point.z);
    this.heading = this.headingForMatch(match);
    this.forward.set(Math.sin(this.heading), 0, -Math.cos(this.heading));
    this.currentLayer = match.segment.layer;
    this.currentRoad = match;
    this.roadHeight = match.point.y + 0.04;
    this.offRoadDistance = match.distance;
    this.speed = 0;
    this.velocity.set(0, 0, 0);
    this.recovery = null;
    this.recoveryRequested = false;
    this.roadDisrupted = false;
    this.offRoadTime = 0;
    return true;
  }

  update(deltaSeconds: number, roadIndex: RoadIndex): void {
    const dt = Math.min(0.05, Math.max(0, deltaSeconds));
    if (this.recovery) {
      this.updateRecovery(dt);
      this.updateVisuals(dt, 0, false);
      return;
    }

    const estimatedTravel = Math.max(4, Math.abs(this.speed)) * dt;
    const steps = Math.min(8, Math.max(1, Math.ceil(estimatedTravel / 1.25)));
    const substep = dt / steps;
    for (let step = 0; step < steps; step += 1) {
      const controls = this.updateControl(substep);
      const query = roadIndex.query(
        this.worldPosition,
        55,
        this.currentLayer,
        VEHICLE_HALF_WIDTH,
      );
      this.currentRoad = query.match ?? this.currentRoad;
      this.scraping = false;

      if (query.inside) {
        if (query.match && query.match.distance <= query.match.allowedHalfWidth + 1) {
          this.currentLayer = query.match.segment.layer;
        }
      } else if (query.constraint) {
        this.applyCorridorConstraint(query.constraint);
      }

      if (query.match) {
        this.offRoadDistance = query.match.distance;
        this.roadHeight = damp(this.roadHeight, query.match.point.y + 0.04, 7, substep);
      } else {
        this.offRoadDistance = Number.POSITIVE_INFINITY;
      }
      this.offRoadTime = this.offRoadDistance > 25 ? this.offRoadTime + substep : 0;

      if (this.recoveryRequested || this.roadDisrupted || this.offRoadTime > 1) {
        this.tryStartRecovery(roadIndex, !this.recoveryRequested);
      }
      if (this.recovery) break;
      this.updateVisuals(substep, controls.steering, controls.handbrake);
      this.worldPosition.y = this.roadHeight;
    }
  }

  syncLocal(origin: OriginManager): void {
    origin.writeLocal(this.worldPosition, this.object.position);
    this.object.position.y = this.roadHeight;
  }

  get speedKmh(): number {
    return this.velocity.length() * 3.6;
  }

  get roadTelemetry(): VehicleRoadTelemetry {
    return {
      className: this.currentRoad ? roadClassName(this.currentRoad.segment.classId) : '未匹配',
      layer: this.currentLayer,
      flags: this.currentRoad?.segment.flags ?? 0,
      scraping: this.scraping,
      offRoadDistance: this.offRoadDistance,
      recovering: this.recovery !== null,
    };
  }

  get isRecovering(): boolean {
    return this.recovery !== null;
  }

  get assetReady(): boolean {
    return this.car.ready;
  }

  async dispose(): Promise<void> {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    await this.car.dispose();
  }

  private updateControl(dt: number): { steering: number; handbrake: boolean } {
    const keyboardForward = this.down('KeyW', 'ArrowUp') ? 1 : this.down('KeyS', 'ArrowDown') ? -1 : 0;
    const keyboardSteering = this.down('KeyA', 'ArrowLeft') ? -1 : this.down('KeyD', 'ArrowRight') ? 1 : 0;
    const forwardInput = clamp(keyboardForward + this.touchForward, -1, 1);
    const steering = clamp(keyboardSteering + this.touchSteering, -1, 1);
    const handbrake = this.down('Space') || this.touchHandbrake;
    this.steering = steering;
    this.handbrake = handbrake;
    this.braking = handbrake || (forwardInput < 0 && this.speed > 0.5);
    const highSpeed = this.down('ShiftLeft', 'ShiftRight') || this.touchHighSpeed;
    const maximumForward = highSpeed ? 120 / 3.6 : 60 / 3.6;
    let targetSpeed = forwardInput >= 0 ? maximumForward * forwardInput : 6 * forwardInput;
    if (handbrake) targetSpeed = 0;
    const previousSpeed = this.speed;
    const acceleration = handbrake ? 15 : Math.abs(forwardInput) < 0.05 ? 6 : 9;
    this.speed = moveTowards(this.speed, targetSpeed, acceleration * dt);
    this.acceleration = damp(this.acceleration, (this.speed - previousSpeed) / Math.max(dt, 0.001), 8, dt);

    if (Math.abs(steering) > 0.02) {
      const direction = this.speed < -0.05 ? -1 : 1;
      const lowSpeedFactor = smoothstep(0.25, 4, Math.abs(this.speed));
      const highSpeedFactor = 1 / (1 + Math.abs(this.speed) / 45);
      const steeringRate = 1.12 * lowSpeedFactor * highSpeedFactor * (handbrake ? 1.55 : 1);
      this.heading += steering * steeringRate * direction * dt;
    }
    this.forward.set(Math.sin(this.heading), 0, -Math.cos(this.heading));

    if (handbrake) {
      const targetVelocity = this.forward.clone().multiplyScalar(this.speed);
      this.velocity.lerp(targetVelocity, 1 - Math.exp(-dt * 1.35));
    } else {
      this.velocity.copy(this.forward).multiplyScalar(this.speed);
    }
    this.worldPosition.addScaledVector(this.velocity, dt);
    return { steering, handbrake };
  }

  private applyCorridorConstraint(match: RoadMatch): void {
    const segment = match.segment;
    const clampedLateral = clamp(match.signedDistance, -match.allowedHalfWidth, match.allowedHalfWidth);
    const leftX = -segment.tz;
    const leftZ = segment.tx;
    this.worldPosition.x = match.point.x + leftX * clampedLateral;
    this.worldPosition.z = match.point.z + leftZ * clampedLateral;

    const tangentialSpeed = this.velocity.x * segment.tx + this.velocity.z * segment.tz;
    this.velocity.set(segment.tx * tangentialSpeed * 0.985, 0, segment.tz * tangentialSpeed * 0.985);
    if (this.velocity.lengthSq() > 0.04) {
      const targetHeading = Math.atan2(this.velocity.x, -this.velocity.z);
      this.heading = lerpAngle(this.heading, targetHeading, 0.22);
      this.forward.set(Math.sin(this.heading), 0, -Math.cos(this.heading));
    }
    this.speed = this.velocity.dot(this.forward);
    this.roadHeight = damp(this.roadHeight, match.point.y + 0.04, 10, 0.016);
    this.worldPosition.y = this.roadHeight;
    this.currentLayer = segment.layer;
    this.currentRoad = match;
    this.scraping = true;
  }

  private tryStartRecovery(roadIndex: RoadIndex, onlyWhenFar: boolean): void {
    const match = roadIndex.nearestAnywhere(this.worldPosition, VEHICLE_HALF_WIDTH, 140);
    if (!match || match.distance > 250 || (onlyWhenFar && match.distance <= 25)) return;
    this.recovery = {
      elapsed: 0,
      duration: 0.7,
      startX: this.worldPosition.x,
      startZ: this.worldPosition.z,
      startHeading: this.heading,
      target: match,
      targetHeading: this.headingForMatch(match),
    };
    this.recoveryRequested = false;
    this.roadDisrupted = false;
    this.offRoadTime = 0;
    this.speed = 0;
    this.velocity.set(0, 0, 0);
  }

  private updateRecovery(dt: number): void {
    if (!this.recovery) return;
    this.recovery.elapsed += dt;
    const linear = clamp(this.recovery.elapsed / this.recovery.duration, 0, 1);
    const t = linear * linear * (3 - 2 * linear);
    this.worldPosition.x = this.recovery.startX + (this.recovery.target.point.x - this.recovery.startX) * t;
    this.worldPosition.z = this.recovery.startZ + (this.recovery.target.point.z - this.recovery.startZ) * t;
    this.heading = lerpAngle(this.recovery.startHeading, this.recovery.targetHeading, t);
    this.forward.set(Math.sin(this.heading), 0, -Math.cos(this.heading));
    this.roadHeight = damp(this.roadHeight, this.recovery.target.point.y + 0.04, 8, dt);
    this.worldPosition.y = this.roadHeight;
    this.currentRoad = this.recovery.target;
    this.offRoadDistance = this.recovery.target.distance * (1 - t);
    if (linear >= 1) {
      this.currentLayer = this.recovery.target.segment.layer;
      this.offRoadDistance = 0;
      this.recovery = null;
    }
  }

  private updateVisuals(dt: number, steering: number, handbrake: boolean): void {
    const speedRatio = clamp(this.velocity.length() / (120 / 3.6), 0, 1);
    const rollTarget = -steering * speedRatio * (handbrake ? 0.17 : 0.09);
    const pitchTarget = clamp(this.acceleration / 9, -1, 1) * 0.045;
    this.roll = damp(this.roll, rollTarget, 8, dt);
    this.pitch = damp(this.pitch, pitchTarget, 7, dt);
    this.visual.rotation.z = this.roll;
    this.visual.rotation.x = this.pitch;
    this.object.rotation.y = -this.heading;
    this.car.update(dt, {
      steering,
      braking: this.braking,
      handbrake,
      speed: this.velocity.length(),
      nightFactor: this.nightFactor,
    });
  }

  private headingForMatch(match: RoadMatch): number {
    const segment = match.segment;
    const forwardDot = this.forward.x * segment.tx + this.forward.z * segment.tz;
    const direction = forwardDot < 0 ? -1 : 1;
    return Math.atan2(segment.tx * direction, -segment.tz * direction);
  }

  private down(...codes: string[]): boolean {
    return codes.some((code) => this.keys.has(code));
  }
}
