import type { StreetInstanceBatch, StreetInstancePayload } from '../map/types';
import type { PlanePoint, PolygonWithHoles } from './geometry';

interface RoadLine {
  points: PlanePoint[];
  width: number;
}

const CAPS = { lamps: 48, trees: 56, bushes: 96 } as const;

function hash(value: number): number {
  let x = value | 0;
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
  return (x ^ (x >>> 16)) >>> 0;
}

function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function pointSegmentDistance(point: PlanePoint, a: PlanePoint, b: PlanePoint): number {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const lengthSquared = Math.max(0.0001, dx * dx + dz * dz);
  const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.z - a.z) * dz) / lengthSquared));
  return Math.hypot(point.x - (a.x + dx * t), point.z - (a.z + dz * t));
}

function pointInRing(point: PlanePoint, ring: PlanePoint[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    if ((ring[i].z > point.z) !== (ring[j].z > point.z)
      && point.x < (ring[j].x - ring[i].x) * (point.z - ring[i].z) / (ring[j].z - ring[i].z) + ring[i].x) {
      inside = !inside;
    }
  }
  return inside;
}

export class StreetInstanceCollector {
  private readonly lamps: number[] = [];
  private readonly trees: number[] = [];
  private readonly bushes: number[] = [];
  private readonly roads: RoadLine[] = [];

  addRoad(points: PlanePoint[], width: number, classId: number, layer: number, y: number): void {
    if (classId > 4 || layer !== 0) return;
    this.roads.push({ points, width });
    for (let index = 0; index < points.length - 1; index += 1) {
      const a = points[index];
      const b = points[index + 1];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const length = Math.hypot(dx, dz);
      if (length < 0.01) continue;
      const nx = -dz / length;
      const nz = dx / length;
      const rotation = Math.atan2(dx, -dz);

      if (classId <= 3) {
        for (let d = 18; d < length; d += 52) {
          const side = ((index + Math.floor(d / 52)) % 2 === 0) ? 1 : -1;
          const offset = side * (width / 2 + 3.1);
          this.push(this.lamps, CAPS.lamps, {
            x: a.x + dx * d / length + nx * offset,
            y,
            z: a.z + dz * d / length + nz * offset,
            sx: 1, sy: 1, sz: 1, rotation,
            color: [0.92, 0.86, 0.68],
          });
        }
      }
      for (let d = 28; d < length; d += 66) {
        const side = ((index + Math.floor(d / 66)) % 2 === 0) ? -1 : 1;
        const offset = side * (width / 2 + 5.2);
        const x = a.x + dx * d / length + nx * offset;
        const z = a.z + dz * d / length + nz * offset;
        const seed = hash(Math.round(x * 31 + z * 47));
        const scale = 0.8 + (seed % 100) / 240;
        this.push(this.trees, CAPS.trees, {
          x, y, z,
          sx: scale, sy: scale * (0.9 + (seed % 17) / 100), sz: scale,
          rotation: (seed % 628) / 100,
          color: [0.25 + (seed % 30) / 300, 0.42 + (seed % 35) / 200, 0.26 + (seed % 20) / 250],
        });
        if (this.roads.length % 2 === 0) {
          this.push(this.bushes, CAPS.bushes, {
            x: x + nx * 1.2, y, z: z + nz * 1.2,
            sx: scale * 0.55, sy: scale * 0.45, sz: scale * 0.55,
            rotation: (seed % 314) / 100,
            color: [0.28, 0.43 + (seed % 20) / 200, 0.25],
          });
        }
      }
    }
  }

  addPark(polygon: PolygonWithHoles, seedBase: number): void {
    const outer = polygon[0];
    if (!outer || outer.length < 3) return;
    let minX = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let minZ = Number.POSITIVE_INFINITY;
    let maxZ = Number.NEGATIVE_INFINITY;
    let area = 0;
    for (let index = 0; index < outer.length; index += 1) {
      const next = (index + 1) % outer.length;
      area += outer[index].x * outer[next].z - outer[next].x * outer[index].z;
      minX = Math.min(minX, outer[index].x);
      maxX = Math.max(maxX, outer[index].x);
      minZ = Math.min(minZ, outer[index].z);
      maxZ = Math.max(maxZ, outer[index].z);
    }
    area = Math.abs(area) / 2;
    const count = Math.min(8, Math.floor(area / 900));
    const rand = random(hash(seedBase + Math.round(area)));
    let attempts = 0;
    let added = 0;
    while (added < count && attempts < count * 10 + 4) {
      attempts += 1;
      const point = { x: minX + rand() * (maxX - minX), z: minZ + rand() * (maxZ - minZ) };
      if (!pointInRing(point, outer) || polygon.slice(1).some((hole) => pointInRing(point, hole))) continue;
      if (!this.clearOfRoads(point, 4)) continue;
      const scale = 0.85 + rand() * 0.55;
      this.push(this.trees, CAPS.trees, {
        x: point.x, y: -0.025, z: point.z,
        sx: scale, sy: scale * (0.9 + rand() * 0.25), sz: scale,
        rotation: rand() * Math.PI * 2,
        color: [0.22 + rand() * 0.08, 0.4 + rand() * 0.16, 0.24 + rand() * 0.07],
      });
      if (rand() > 0.45) {
        this.push(this.bushes, CAPS.bushes, {
          x: point.x + (rand() - 0.5) * 4, y: -0.025, z: point.z + (rand() - 0.5) * 4,
          sx: scale * 0.55, sy: scale * 0.4, sz: scale * 0.55,
          rotation: rand() * Math.PI * 2,
          color: [0.25, 0.4 + rand() * 0.12, 0.24],
        });
      }
      added += 1;
    }
  }

  toPayload(): StreetInstancePayload {
    const payload: StreetInstancePayload = {};
    const lamps = this.batch(this.lamps);
    const trees = this.batch(this.trees);
    const bushes = this.batch(this.bushes);
    if (lamps) payload.lamps = lamps;
    if (trees) payload.trees = trees;
    if (bushes) payload.bushes = bushes;
    return payload;
  }

  private clearOfRoads(point: PlanePoint, margin: number): boolean {
    return this.roads.every((road) => {
      for (let index = 0; index < road.points.length - 1; index += 1) {
        if (pointSegmentDistance(point, road.points[index], road.points[index + 1]) < road.width / 2 + margin) return false;
      }
      return true;
    });
  }

  private push(
    target: number[],
    cap: number,
    instance: {
      x: number; y: number; z: number;
      sx: number; sy: number; sz: number;
      rotation: number;
      color: readonly [number, number, number];
    },
  ): void {
    if (target.length / 10 >= cap) return;
    target.push(
      instance.x, instance.y, instance.z,
      instance.sx, instance.sy, instance.sz,
      instance.rotation,
      instance.color[0], instance.color[1], instance.color[2],
    );
  }

  private batch(values: number[]): StreetInstanceBatch | null {
    return values.length === 0 ? null : { data: new Float32Array(values), count: values.length / 10 };
  }
}
