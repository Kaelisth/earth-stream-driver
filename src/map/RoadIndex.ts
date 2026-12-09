import type { OriginManager } from '../core/OriginManager';
import type { TileStream } from './TileStream';
import {
  ROAD_CLASS_IDS,
  type RoadCenterlineEvent,
  type RoadCenterlineTile,
  type TileSource,
} from './types';

const CELL_SIZE = 128;
const ENDPOINT_CONNECTION_TOLERANCE = 3.5;

export interface RoadSegment {
  id: string;
  tileKey: string;
  lineIndex: number;
  segmentIndex: number;
  source: TileSource;
  classId: number;
  flags: number;
  width: number;
  layer: number;
  ax: number;
  az: number;
  ay: number;
  bx: number;
  bz: number;
  by: number;
  tx: number;
  tz: number;
  length: number;
  isLineStart: boolean;
  isLineEnd: boolean;
}

export interface RoadMatch {
  segment: RoadSegment;
  distance: number;
  signedDistance: number;
  projectionT: number;
  point: { x: number; y: number; z: number };
  allowedHalfWidth: number;
  endpoint: { x: number; z: number } | null;
}

export interface RoadQueryResult {
  match: RoadMatch | null;
  constraint: RoadMatch | null;
  inside: boolean;
  candidatesConsidered: number;
}

interface PointXZ {
  x: number;
  z: number;
}

const distance = (a: PointXZ, b: PointXZ): number => Math.hypot(a.x - b.x, a.z - b.z);

export function roadClassName(classId: number): string {
  return Object.entries(ROAD_CLASS_IDS).find(([, id]) => id === classId)?.[0] ?? 'unknown';
}

/** A global, origin-independent spatial index keyed by tile key + segment index. */
export class RoadIndex {
  private readonly origin: OriginManager;
  private readonly unsubscribe: () => void;
  private readonly onEvent?: (event: RoadCenterlineEvent) => void;
  private readonly segments = new Map<string, RoadSegment>();
  private readonly cells = new Map<string, Set<string>>();
  private readonly tileCounts = new Map<string, number>();

  constructor(
    stream: TileStream,
    origin: OriginManager,
    onEvent?: (event: RoadCenterlineEvent) => void,
  ) {
    this.origin = origin;
    this.onEvent = onEvent;
    this.unsubscribe = stream.subscribeRoadCenterlines((event) => this.handleEvent(event));
  }

  get stats(): { tiles: number; segments: number; cells: number } {
    return { tiles: this.tileCounts.size, segments: this.segments.size, cells: this.cells.size };
  }

  hasTile(key: string): boolean {
    return this.tileCounts.has(key);
  }

  query(
    position: PointXZ,
    radius: number,
    currentLayer: number | null,
    vehicleHalfWidth = 1,
  ): RoadQueryResult {
    const all = this.queryCandidates(position, radius, vehicleHalfWidth);
    const sameLayer = currentLayer === null
      ? all
      : all.filter((match) => match.segment.layer === currentLayer);
    const base = this.nearest(sameLayer);
    const allowed = [...sameLayer];

    // Layer changes are only exposed through real, nearby line-end connections.
    if (base?.endpoint) {
      for (const candidate of all) {
        if (candidate.segment.layer === currentLayer || !candidate.endpoint) continue;
        if (distance(base.endpoint, candidate.endpoint) <= ENDPOINT_CONNECTION_TOLERANCE) {
          allowed.push(candidate);
        }
      }
    }

    const match = this.nearest(allowed);
    let constraint: RoadMatch | null = null;
    let smallestOverflow = Number.POSITIVE_INFINITY;
    let inside = false;
    for (const candidate of allowed) {
      const overflow = candidate.distance - candidate.allowedHalfWidth;
      if (overflow <= 0.05) inside = true;
      if (
        overflow < smallestOverflow - 0.001 ||
        (Math.abs(overflow - smallestOverflow) < 0.001 && constraint && candidate.distance < constraint.distance)
      ) {
        smallestOverflow = overflow;
        constraint = candidate;
      }
    }
    return { match, constraint, inside, candidatesConsidered: all.length };
  }

  nearestAnywhere(position: PointXZ, vehicleHalfWidth = 1, searchRadius = 120): RoadMatch | null {
    const nearby = this.nearest(this.queryCandidates(position, searchRadius, vehicleHalfWidth));
    if (nearby) return nearby;
    let nearest: RoadMatch | null = null;
    for (const segment of this.segments.values()) {
      const match = this.project(segment, position, vehicleHalfWidth);
      if (!nearest || match.distance < nearest.distance) nearest = match;
    }
    return nearest;
  }

  getSegmentsNear(position: PointXZ, radius: number): RoadSegment[] {
    const ids = this.candidateIds(position, radius);
    const output: RoadSegment[] = [];
    for (const id of ids) {
      const segment = this.segments.get(id);
      if (!segment) continue;
      const nearestX = Math.max(Math.min(segment.ax, segment.bx), Math.min(position.x, Math.max(segment.ax, segment.bx)));
      const nearestZ = Math.max(Math.min(segment.az, segment.bz), Math.min(position.z, Math.max(segment.az, segment.bz)));
      if (Math.hypot(nearestX - position.x, nearestZ - position.z) <= radius) output.push(segment);
    }
    return output;
  }

  dispose(): void {
    this.unsubscribe();
    this.segments.clear();
    this.cells.clear();
    this.tileCounts.clear();
  }

  private handleEvent(event: RoadCenterlineEvent): void {
    if (event.type === 'source') {
      this.segments.clear();
      this.cells.clear();
      this.tileCounts.clear();
    } else if (event.type === 'unload') {
      this.removeTile(event.key);
    } else {
      this.addTile(event.road);
    }
    this.onEvent?.(event);
  }

  private addTile(road: RoadCenterlineTile): void {
    this.removeTile(road.key);
    const offsetX = road.origin.x + this.origin.current.x;
    const offsetZ = road.origin.z + this.origin.current.z;
    const batch = road.centerlines;
    let added = 0;
    let segmentIndex = 0;

    for (let lineIndex = 0; lineIndex < batch.widths.length; lineIndex += 1) {
      const start = batch.ranges[lineIndex * 2];
      const count = batch.ranges[lineIndex * 2 + 1];
      if (count < 2) continue;
      for (let index = start; index < start + count - 1; index += 1) {
        const ax = batch.positions[index * 3] + offsetX;
        const ay = batch.positions[index * 3 + 1];
        const az = batch.positions[index * 3 + 2] + offsetZ;
        const bx = batch.positions[(index + 1) * 3] + offsetX;
        const by = batch.positions[(index + 1) * 3 + 1];
        const bz = batch.positions[(index + 1) * 3 + 2] + offsetZ;
        const length = Math.hypot(bx - ax, bz - az);
        if (length < 0.001) continue;
        const segment: RoadSegment = {
          id: `${road.key}#${segmentIndex}`,
          tileKey: road.key,
          lineIndex,
          segmentIndex,
          source: road.source,
          classId: batch.classIds[lineIndex],
          flags: batch.flags[lineIndex],
          width: batch.widths[lineIndex],
          layer: batch.layers[lineIndex],
          ax, az, ay, bx, bz, by,
          tx: (bx - ax) / length,
          tz: (bz - az) / length,
          length,
          isLineStart: index === start,
          isLineEnd: index === start + count - 2,
        };
        this.segments.set(segment.id, segment);
        this.indexSegment(segment);
        segmentIndex += 1;
        added += 1;
      }
    }
    this.tileCounts.set(road.key, added);
  }

  private removeTile(key: string): void {
    if (!this.tileCounts.has(key)) return;
    for (const [id, segment] of this.segments) {
      if (segment.tileKey !== key) continue;
      this.removeFromCells(segment);
      this.segments.delete(id);
    }
    this.tileCounts.delete(key);
  }

  private indexSegment(segment: RoadSegment): void {
    const minCellX = Math.floor(Math.min(segment.ax, segment.bx) / CELL_SIZE);
    const maxCellX = Math.floor(Math.max(segment.ax, segment.bx) / CELL_SIZE);
    const minCellZ = Math.floor(Math.min(segment.az, segment.bz) / CELL_SIZE);
    const maxCellZ = Math.floor(Math.max(segment.az, segment.bz) / CELL_SIZE);
    for (let x = minCellX; x <= maxCellX; x += 1) {
      for (let z = minCellZ; z <= maxCellZ; z += 1) {
        const key = `${x},${z}`;
        let cell = this.cells.get(key);
        if (!cell) {
          cell = new Set<string>();
          this.cells.set(key, cell);
        }
        cell.add(segment.id);
      }
    }
  }

  private removeFromCells(segment: RoadSegment): void {
    const minCellX = Math.floor(Math.min(segment.ax, segment.bx) / CELL_SIZE);
    const maxCellX = Math.floor(Math.max(segment.ax, segment.bx) / CELL_SIZE);
    const minCellZ = Math.floor(Math.min(segment.az, segment.bz) / CELL_SIZE);
    const maxCellZ = Math.floor(Math.max(segment.az, segment.bz) / CELL_SIZE);
    for (let x = minCellX; x <= maxCellX; x += 1) {
      for (let z = minCellZ; z <= maxCellZ; z += 1) {
        const key = `${x},${z}`;
        const cell = this.cells.get(key);
        cell?.delete(segment.id);
        if (cell?.size === 0) this.cells.delete(key);
      }
    }
  }

  private candidateIds(position: PointXZ, radius: number): Set<string> {
    const ids = new Set<string>();
    const minCellX = Math.floor((position.x - radius) / CELL_SIZE);
    const maxCellX = Math.floor((position.x + radius) / CELL_SIZE);
    const minCellZ = Math.floor((position.z - radius) / CELL_SIZE);
    const maxCellZ = Math.floor((position.z + radius) / CELL_SIZE);
    for (let x = minCellX; x <= maxCellX; x += 1) {
      for (let z = minCellZ; z <= maxCellZ; z += 1) {
        const cell = this.cells.get(`${x},${z}`);
        if (cell) for (const id of cell) ids.add(id);
      }
    }
    return ids;
  }

  private queryCandidates(position: PointXZ, radius: number, vehicleHalfWidth: number): RoadMatch[] {
    const matches: RoadMatch[] = [];
    for (const id of this.candidateIds(position, radius)) {
      const segment = this.segments.get(id);
      if (!segment) continue;
      const match = this.project(segment, position, vehicleHalfWidth);
      if (match.distance <= radius) matches.push(match);
    }
    return matches;
  }

  private project(segment: RoadSegment, position: PointXZ, vehicleHalfWidth: number): RoadMatch {
    const dx = segment.bx - segment.ax;
    const dz = segment.bz - segment.az;
    const rawT = ((position.x - segment.ax) * dx + (position.z - segment.az) * dz)
      / (segment.length * segment.length);
    const t = Math.max(0, Math.min(1, rawT));
    const x = segment.ax + dx * t;
    const z = segment.az + dz * t;
    const y = segment.ay + (segment.by - segment.ay) * t;
    const offsetX = position.x - x;
    const offsetZ = position.z - z;
    const leftX = -segment.tz;
    const leftZ = segment.tx;
    const signedDistance = offsetX * leftX + offsetZ * leftZ;
    const nearStart = segment.isLineStart
      && Math.hypot(position.x - segment.ax, position.z - segment.az) <= ENDPOINT_CONNECTION_TOLERANCE;
    const nearEnd = segment.isLineEnd
      && Math.hypot(position.x - segment.bx, position.z - segment.bz) <= ENDPOINT_CONNECTION_TOLERANCE;
    return {
      segment,
      distance: Math.hypot(offsetX, offsetZ),
      signedDistance,
      projectionT: t,
      point: { x, y, z },
      allowedHalfWidth: Math.max(0.2, segment.width / 2 - vehicleHalfWidth),
      endpoint: nearStart
        ? { x: segment.ax, z: segment.az }
        : nearEnd
          ? { x: segment.bx, z: segment.bz }
          : null,
    };
  }

  private nearest(matches: RoadMatch[]): RoadMatch | null {
    let nearest: RoadMatch | null = null;
    for (const match of matches) {
      if (!nearest || match.distance < nearest.distance) nearest = match;
    }
    return nearest;
  }
}
