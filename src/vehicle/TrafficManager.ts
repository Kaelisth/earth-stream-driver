import * as THREE from 'three';
import type { OriginManager } from '../core/OriginManager';
import type { RoadIndex, RoadSegment } from '../map/RoadIndex';
import { ROAD_FLAG_ONEWAY, type RoadCenterlineEvent } from '../map/types';

interface TrafficCar {
  segment: RoadSegment;
  progress: number;
  direction: 1 | -1;
  speed: number;
  color: THREE.Color;
}

const MAX_CARS = 20;

export class TrafficManager {
  private readonly scene: THREE.Scene;
  private readonly roadIndex: RoadIndex;
  private readonly origin: OriginManager;
  private readonly bodyGeometry = new THREE.BoxGeometry(1.65, 0.58, 3.5).translate(0, 0.46, 0);
  private readonly frontGeometry = new THREE.BoxGeometry(1.15, 0.13, 0.08).translate(0, 0.52, -1.76);
  private readonly rearGeometry = new THREE.BoxGeometry(1.2, 0.13, 0.08).translate(0, 0.52, 1.76);
  private readonly bodyMaterial = new THREE.MeshStandardMaterial({ metalness: 0.55, roughness: 0.34, vertexColors: true });
  private readonly frontMaterial = new THREE.MeshStandardMaterial({ color: 0xe8f2ff, emissive: 0xddeeff, emissiveIntensity: 2.5 });
  private readonly rearMaterial = new THREE.MeshStandardMaterial({ color: 0xff3245, emissive: 0xff1830, emissiveIntensity: 2 });
  private readonly body: THREE.InstancedMesh;
  private readonly front: THREE.InstancedMesh;
  private readonly rear: THREE.InstancedMesh;
  private readonly dummy = new THREE.Object3D();
  private cars: TrafficCar[] = [];
  private resetRequested = true;
  private seed = 137;
  private fast = false;

  constructor(scene: THREE.Scene, roadIndex: RoadIndex, origin: OriginManager) {
    this.scene = scene;
    this.roadIndex = roadIndex;
    this.origin = origin;
    this.body = new THREE.InstancedMesh(this.bodyGeometry, this.bodyMaterial, MAX_CARS);
    this.front = new THREE.InstancedMesh(this.frontGeometry, this.frontMaterial, MAX_CARS);
    this.rear = new THREE.InstancedMesh(this.rearGeometry, this.rearMaterial, MAX_CARS);
    for (const mesh of [this.body, this.front, this.rear]) {
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      this.scene.add(mesh);
    }
  }

  get activeCount(): number {
    return this.cars.length;
  }

  handleRoadEvent(event: RoadCenterlineEvent): void {
    if (event.type === 'source' || (event.type === 'load' && this.cars.length === 0)) {
      this.resetRequested = true;
    }
  }

  setQuality(fast: boolean): void {
    if (this.fast === fast) return;
    this.fast = fast;
    this.resetRequested = true;
  }

  setNightFactor(factor: number): void {
    this.frontMaterial.emissiveIntensity = 0.4 + factor * 2.4;
    this.rearMaterial.emissiveIntensity = 0.5 + factor * 1.8;
  }

  update(dt: number, playerPosition: THREE.Vector3): void {
    if (this.resetRequested) {
      this.spawn(playerPosition);
      this.resetRequested = false;
    }
    for (let index = 0; index < this.cars.length; index += 1) {
      const car = this.cars[index];
      car.progress += car.speed * car.direction * dt;
      if (car.progress < 0 || car.progress > car.segment.length) this.advance(car);
      const segment = car.segment;
      const t = Math.max(0, Math.min(1, car.progress / segment.length));
      const travelX = segment.tx * car.direction;
      const travelZ = segment.tz * car.direction;
      const laneOffset = Math.min(2.2, segment.width * 0.22);
      const x = segment.ax + (segment.bx - segment.ax) * t - travelZ * laneOffset;
      const z = segment.az + (segment.bz - segment.az) * t + travelX * laneOffset;
      const y = segment.ay + (segment.by - segment.ay) * t + 0.04;
      const heading = Math.atan2(travelX, -travelZ);
      this.writeMatrix(index, x - this.origin.current.x, y, z - this.origin.current.z, heading, car.color);
    }
    this.body.count = this.front.count = this.rear.count = this.cars.length;
    this.body.instanceMatrix.needsUpdate = true;
    this.front.instanceMatrix.needsUpdate = true;
    this.rear.instanceMatrix.needsUpdate = true;
    if (this.body.instanceColor) this.body.instanceColor.needsUpdate = true;
  }

  dispose(): void {
    this.body.dispose();
    this.front.dispose();
    this.rear.dispose();
    for (const mesh of [this.body, this.front, this.rear]) mesh.removeFromParent();
    this.bodyGeometry.dispose();
    this.frontGeometry.dispose();
    this.rearGeometry.dispose();
    this.bodyMaterial.dispose();
    this.frontMaterial.dispose();
    this.rearMaterial.dispose();
    this.cars = [];
  }

  private spawn(playerPosition: THREE.Vector3): void {
    const targetCount = this.fast ? 16 : MAX_CARS;
    const segments = this.roadIndex.getSegmentsNear(playerPosition, 700)
      .filter((segment) => segment.classId <= 4 && segment.length > 15);
    this.cars = [];
    for (let index = 0; index < Math.min(targetCount, segments.length); index += 1) {
      const segment = segments[Math.floor(this.random() * segments.length)];
      const direction = (segment.flags & ROAD_FLAG_ONEWAY) !== 0
        ? 1
        : this.random() > 0.5 ? 1 : -1;
      this.cars.push({
        segment,
        progress: this.random() * segment.length,
        direction,
        speed: 7 + this.random() * 6,
        color: new THREE.Color().setHSL(this.random(), 0.25 + this.random() * 0.25, 0.35 + this.random() * 0.35),
      });
    }
  }

  private advance(car: TrafficCar): void {
    const segment = car.segment;
    const forward = car.direction === 1;
    const endpoint = { x: forward ? segment.bx : segment.ax, z: forward ? segment.bz : segment.az };
    const candidates = this.roadIndex.getSegmentsNear(endpoint, 14)
      .filter((candidate) => candidate.id !== segment.id && candidate.layer === segment.layer);
    if (candidates.length > 0) {
      const next = candidates[Math.floor(this.random() * candidates.length)];
      const startDistance = Math.hypot(next.ax - endpoint.x, next.az - endpoint.z);
      const endDistance = Math.hypot(next.bx - endpoint.x, next.bz - endpoint.z);
      const nextDirection = startDistance <= endDistance ? 1 : -1;
      if ((next.flags & ROAD_FLAG_ONEWAY) === 0 || nextDirection === 1) {
        car.segment = next;
        car.direction = nextDirection;
        car.progress = nextDirection === 1 ? 0 : next.length;
        return;
      }
    }
    if ((segment.flags & ROAD_FLAG_ONEWAY) !== 0) {
      car.progress = car.direction === 1 ? 0 : segment.length;
    } else {
      car.direction = car.direction === 1 ? -1 : 1;
      car.progress = car.direction === 1 ? 0 : segment.length;
    }
  }

  private writeMatrix(index: number, x: number, y: number, z: number, heading: number, color: THREE.Color): void {
    this.dummy.position.set(x, y, z);
    this.dummy.rotation.set(0, -heading, 0);
    this.dummy.scale.set(1, 1, 1);
    this.dummy.updateMatrix();
    this.body.setMatrixAt(index, this.dummy.matrix);
    this.front.setMatrixAt(index, this.dummy.matrix);
    this.rear.setMatrixAt(index, this.dummy.matrix);
    this.body.setColorAt(index, color);
  }

  private random(): number {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }
}
