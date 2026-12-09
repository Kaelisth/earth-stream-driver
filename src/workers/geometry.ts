import earcut from 'earcut';
import type { MeshPayload, RoadCenterlineBatch } from '../map/types';

export interface PlanePoint {
  x: number;
  z: number;
}

export type PolygonWithHoles = PlanePoint[][];
export type Rgb = readonly [number, number, number];

const EPSILON = 1e-5;

export function hashNumbers(...values: number[]): number {
  let hash = 0x811c9dc5;
  for (const value of values) {
    const integer = Math.round(value * 1000) | 0;
    hash = Math.imul(hash ^ integer, 0x01000193);
    hash ^= hash >>> 13;
  }
  return hash >>> 0;
}

export function signedArea(ring: PlanePoint[]): number {
  let area = 0;
  for (let index = 0; index < ring.length; index += 1) {
    const next = (index + 1) % ring.length;
    area += ring[index].x * ring[next].z - ring[next].x * ring[index].z;
  }
  return area / 2;
}

function cleanRing(ring: PlanePoint[]): PlanePoint[] {
  const result: PlanePoint[] = [];
  for (const point of ring) {
    const previous = result[result.length - 1];
    if (previous && Math.hypot(previous.x - point.x, previous.z - point.z) < EPSILON) continue;
    result.push(point);
  }
  if (result.length > 1) {
    const first = result[0];
    const last = result[result.length - 1];
    if (Math.hypot(first.x - last.x, first.z - last.z) < EPSILON) result.pop();
  }
  return result;
}

function clipEdge(
  ring: PlanePoint[],
  axis: 'x' | 'z',
  boundary: number,
  keepGreater: boolean,
): PlanePoint[] {
  if (ring.length === 0) return [];
  const result: PlanePoint[] = [];
  const inside = (point: PlanePoint): boolean =>
    keepGreater ? point[axis] >= boundary : point[axis] <= boundary;

  for (let index = 0; index < ring.length; index += 1) {
    const current = ring[index];
    const previous = ring[(index + ring.length - 1) % ring.length];
    const currentInside = inside(current);
    const previousInside = inside(previous);
    if (currentInside === previousInside) {
      if (currentInside) result.push(current);
      continue;
    }

    const denominator = current[axis] - previous[axis];
    const t = Math.abs(denominator) < EPSILON ? 0 : (boundary - previous[axis]) / denominator;
    result.push({
      x: previous.x + (current.x - previous.x) * t,
      z: previous.z + (current.z - previous.z) * t,
    });
    if (currentInside) result.push(current);
  }
  return result;
}

export function clipPolygonRing(ring: PlanePoint[], tileSize: number): PlanePoint[] {
  let result = cleanRing(ring);
  result = clipEdge(result, 'x', 0, true);
  result = clipEdge(result, 'x', tileSize, false);
  result = clipEdge(result, 'z', 0, true);
  result = clipEdge(result, 'z', tileSize, false);
  return cleanRing(result);
}

function clipSegment(
  start: PlanePoint,
  end: PlanePoint,
  tileSize: number,
): [PlanePoint, PlanePoint] | null {
  let t0 = 0;
  let t1 = 1;
  const dx = end.x - start.x;
  const dz = end.z - start.z;
  const tests = [
    [-dx, start.x],
    [dx, tileSize - start.x],
    [-dz, start.z],
    [dz, tileSize - start.z],
  ] as const;

  for (const [p, q] of tests) {
    if (Math.abs(p) < EPSILON) {
      if (q < 0) return null;
      continue;
    }
    const ratio = q / p;
    if (p < 0) t0 = Math.max(t0, ratio);
    else t1 = Math.min(t1, ratio);
    if (t0 > t1) return null;
  }

  return [
    { x: start.x + dx * t0, z: start.z + dz * t0 },
    { x: start.x + dx * t1, z: start.z + dz * t1 },
  ];
}

export function clipPolyline(line: PlanePoint[], tileSize: number): PlanePoint[][] {
  const output: PlanePoint[][] = [];
  let current: PlanePoint[] = [];
  const flush = (): void => {
    if (current.length >= 2) output.push(current);
    current = [];
  };

  for (let index = 0; index < line.length - 1; index += 1) {
    const clipped = clipSegment(line[index], line[index + 1], tileSize);
    if (!clipped) {
      flush();
      continue;
    }
    const [start, end] = clipped;
    const last = current[current.length - 1];
    if (!last || Math.hypot(last.x - start.x, last.z - start.z) > 0.001) {
      flush();
      current = [start];
    }
    const currentLast = current[current.length - 1];
    if (Math.hypot(currentLast.x - end.x, currentLast.z - end.z) > 0.001) current.push(end);
  }
  flush();
  return output;
}

export interface GeometryTransform {
  sourceScale: number;
  offsetX: number;
  offsetZ: number;
}

const IDENTITY_TRANSFORM: GeometryTransform = { sourceScale: 1, offsetX: 0, offsetZ: 0 };

/** Converts, clips and groups MVT rings into outer rings followed by holes. */
export function preparePolygons(
  rawRings: Array<Array<{ x: number; y: number }>>,
  extent: number,
  tileSize: number,
  transform: GeometryTransform = IDENTITY_TRANSFORM,
): PolygonWithHoles[] {
  const polygons: PolygonWithHoles[] = [];
  for (const rawRing of rawRings) {
    const ring = clipPolygonRing(
      rawRing.map((point) => ({
        x: (point.x / extent) * tileSize * transform.sourceScale - transform.offsetX,
        z: (point.y / extent) * tileSize * transform.sourceScale - transform.offsetZ,
      })),
      tileSize,
    );
    if (ring.length < 3 || Math.abs(signedArea(ring)) < 0.01) continue;
    if (signedArea(ring) > 0 || polygons.length === 0) {
      if (signedArea(ring) < 0) ring.reverse();
      polygons.push([ring]);
    } else {
      if (signedArea(ring) > 0) ring.reverse();
      polygons[polygons.length - 1].push(ring);
    }
  }
  return polygons;
}

export function prepareLines(
  rawLines: Array<Array<{ x: number; y: number }>>,
  extent: number,
  tileSize: number,
  transform: GeometryTransform = IDENTITY_TRANSFORM,
): PlanePoint[][] {
  const output: PlanePoint[][] = [];
  for (const rawLine of rawLines) {
    const local = rawLine.map((point) => ({
      x: (point.x / extent) * tileSize * transform.sourceScale - transform.offsetX,
      z: (point.y / extent) * tileSize * transform.sourceScale - transform.offsetZ,
    }));
    output.push(...clipPolyline(local, tileSize));
  }
  return output;
}

export class MeshBuilder {
  readonly positions: number[] = [];
  readonly normals: number[] = [];
  readonly colors: number[] = [];
  readonly indices: number[] = [];
  readonly uvs: number[] = [];

  constructor(private readonly withUvs = false) {}

  get empty(): boolean {
    return this.indices.length === 0;
  }

  addVertex(point: PlanePoint, y: number, normal: Rgb, color: Rgb, uv?: readonly [number, number]): number {
    const index = this.positions.length / 3;
    this.positions.push(point.x, y, point.z);
    this.normals.push(...normal);
    this.colors.push(...color);
    if (this.withUvs) this.uvs.push(...(uv ?? [0, 0]));
    return index;
  }

  addTriangle(a: number, b: number, c: number): void {
    this.indices.push(a, b, c);
  }

  toPayload(): MeshPayload {
    return {
      positions: new Float32Array(this.positions),
      normals: new Float32Array(this.normals),
      colors: new Float32Array(this.colors),
      indices: new Uint32Array(this.indices),
      uvs: this.withUvs ? new Float32Array(this.uvs) : undefined,
    };
  }
}

export function appendTopPolygon(
  builder: MeshBuilder,
  polygon: PolygonWithHoles,
  y: number,
  color: Rgb,
  uvMapper?: (point: PlanePoint) => readonly [number, number],
): void {
  const flat: number[] = [];
  const holes: number[] = [];
  const points: PlanePoint[] = [];
  for (let ringIndex = 0; ringIndex < polygon.length; ringIndex += 1) {
    const ring = polygon[ringIndex];
    if (ring.length < 3) continue;
    if (ringIndex > 0) holes.push(points.length);
    for (const point of ring) {
      points.push(point);
      flat.push(point.x, point.z);
    }
  }
  if (points.length < 3) return;

  const triangles = earcut(flat, holes.length > 0 ? holes : undefined, 2);
  const base = builder.positions.length / 3;
  for (const point of points) builder.addVertex(point, y, [0, 1, 0], color, uvMapper?.(point));
  for (let index = 0; index < triangles.length; index += 3) {
    const ia = triangles[index];
    const ib = triangles[index + 1];
    const ic = triangles[index + 2];
    const a = points[ia];
    const b = points[ib];
    const c = points[ic];
    const crossY = (b.z - a.z) * (c.x - a.x) - (b.x - a.x) * (c.z - a.z);
    if (crossY >= 0) builder.addTriangle(base + ia, base + ib, base + ic);
    else builder.addTriangle(base + ia, base + ic, base + ib);
  }
}

export function appendExtrudedPolygon(
  builder: MeshBuilder,
  polygon: PolygonWithHoles,
  bottomY: number,
  topY: number,
  baseColor: Rgb,
  uvMapper?: (point: PlanePoint) => readonly [number, number],
): void {
  if (topY <= bottomY + 0.1) return;
  appendTopPolygon(builder, polygon, topY, baseColor, uvMapper);

  const bottomColor: Rgb = [baseColor[0] * 0.46, baseColor[1] * 0.46, baseColor[2] * 0.46];
  const topColor: Rgb = [baseColor[0] * 0.94, baseColor[1] * 0.94, baseColor[2] * 0.94];
  for (const ring of polygon) {
    for (let index = 0; index < ring.length; index += 1) {
      const a = ring[index];
      const b = ring[(index + 1) % ring.length];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const length = Math.hypot(dx, dz);
      if (length < EPSILON) continue;
      const normal: Rgb = [dz / length, 0, -dx / length];
      const bottomA = builder.addVertex(a, bottomY, normal, bottomColor, uvMapper?.(a));
      const bottomB = builder.addVertex(b, bottomY, normal, bottomColor, uvMapper?.(b));
      const topB = builder.addVertex(b, topY, normal, topColor, uvMapper?.(b));
      const topA = builder.addVertex(a, topY, normal, topColor, uvMapper?.(a));
      builder.addTriangle(bottomA, topB, bottomB);
      builder.addTriangle(bottomA, topA, topB);
    }
  }
}

export interface CenterlineOptions {
  width: number;
  layer: number;
  classId: number;
  flags: number;
  featureId: number;
}

export class RoadCenterlineCollector {
  private readonly positions: number[] = [];
  private readonly ranges: number[] = [];
  private readonly widths: number[] = [];
  private readonly layers: number[] = [];
  private readonly classIds: number[] = [];
  private readonly flags: number[] = [];
  private readonly featureIds: number[] = [];

  get lineCount(): number {
    return this.widths.length;
  }

  addLine(points: PlanePoint[], y: number, options: CenterlineOptions): void {
    if (points.length < 2) return;
    const start = this.positions.length / 3;
    for (const point of points) this.positions.push(point.x, y, point.z);
    this.ranges.push(start, points.length);
    this.widths.push(options.width);
    this.layers.push(Math.max(-8, Math.min(8, Math.round(options.layer))));
    this.classIds.push(options.classId);
    this.flags.push(options.flags);
    this.featureIds.push(options.featureId >>> 0);
  }

  toPayload(): RoadCenterlineBatch {
    return {
      positions: new Float32Array(this.positions),
      ranges: new Uint32Array(this.ranges),
      widths: new Float32Array(this.widths),
      layers: new Int8Array(this.layers),
      classIds: new Uint8Array(this.classIds),
      flags: new Uint8Array(this.flags),
      featureIds: new Uint32Array(this.featureIds),
    };
  }
}

/** Builds clipped segment quads so neighbouring tiles never duplicate ribbons. */
export function appendRoadRibbon(
  builder: MeshBuilder,
  centerlines: RoadCenterlineCollector,
  points: PlanePoint[],
  width: number,
  y: number,
  color: Rgb,
  tileSize: number,
  metadata: CenterlineOptions,
): void {
  if (points.length < 2) return;
  centerlines.addLine(points, y, metadata);

  const halfWidth = width / 2;
  const left: PlanePoint[] = [];
  const right: PlanePoint[] = [];
  const segmentNormals: PlanePoint[] = [];
  const cumulative = [0];
  for (let index = 0; index < points.length - 1; index += 1) {
    const dx = points[index + 1].x - points[index].x;
    const dz = points[index + 1].z - points[index].z;
    const length = Math.max(EPSILON, Math.hypot(dx, dz));
    segmentNormals.push({ x: -dz / length, z: dx / length });
    cumulative.push(cumulative[index] + length);
  }

  for (let index = 0; index < points.length; index += 1) {
    const previous = segmentNormals[Math.max(0, index - 1)];
    const next = segmentNormals[Math.min(segmentNormals.length - 1, index)];
    let mx = previous.x + next.x;
    let mz = previous.z + next.z;
    const miterLength = Math.hypot(mx, mz);
    if (miterLength < 0.01) {
      mx = next.x;
      mz = next.z;
    } else {
      mx /= miterLength;
      mz /= miterLength;
    }
    const alignment = Math.max(0.35, mx * next.x + mz * next.z);
    const scale = Math.min(halfWidth * 2.5, halfWidth / alignment);
    left.push({ x: points[index].x + mx * scale, z: points[index].z + mz * scale });
    right.push({ x: points[index].x - mx * scale, z: points[index].z - mz * scale });
  }

  for (let index = 0; index < points.length - 1; index += 1) {
    const quad = clipPolygonRing([left[index], left[index + 1], right[index + 1], right[index]], tileSize);
    const start = points[index];
    const dx = points[index + 1].x - start.x;
    const dz = points[index + 1].z - start.z;
    const lengthSquared = Math.max(EPSILON, dx * dx + dz * dz);
    const segmentLength = Math.sqrt(lengthSquared);
    const normal = segmentNormals[index];
    if (quad.length >= 3) {
      appendTopPolygon(builder, [quad], y, color, (point) => {
        const along = ((point.x - start.x) * dx + (point.z - start.z) * dz) / lengthSquared;
        const lateral = ((point.x - start.x) * normal.x + (point.z - start.z) * normal.z) / width + 0.5;
        return [lateral, (cumulative[index] + along * segmentLength) / 4];
      });
    }

    const guardrail = metadata.classId <= 2 || (metadata.flags & 2) !== 0;
    if (metadata.classId <= 5) {
      const detailWidth = guardrail ? 0.24 : 0.18;
      const detailHeight = guardrail ? 0.58 : 0.15;
      const detailColor: Rgb = guardrail ? [0.48, 0.52, 0.55] : [0.52, 0.52, 0.49];
      for (const side of [-1, 1]) {
        const offset = side * (halfWidth + detailWidth * 0.65);
        const ax = start.x + normal.x * offset;
        const az = start.z + normal.z * offset;
        const bx = points[index + 1].x + normal.x * offset;
        const bz = points[index + 1].z + normal.z * offset;
        const tx = dx / segmentLength * detailWidth / 2;
        const tz = dz / segmentLength * detailWidth / 2;
        const detailQuad = clipPolygonRing([
          { x: ax - tx, z: az - tz },
          { x: bx - tx, z: bz - tz },
          { x: bx + tx, z: bz + tz },
          { x: ax + tx, z: az + tz },
        ], tileSize);
        if (detailQuad.length >= 3) {
          appendExtrudedPolygon(builder, [detailQuad], y, y + detailHeight, detailColor, () => [-2, -2]);
        }
      }
    }
  }
}
