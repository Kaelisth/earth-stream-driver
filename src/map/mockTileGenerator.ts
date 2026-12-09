import type {
  BuiltTilePayload,
  PublicRoadClass,
  TileCoord,
  TileMeshes,
} from './types';
import { ROAD_CLASS_IDS } from './types';
import { tileNorthWestInSpawnLocal } from '../core/coordinates';
import { roadColor, roadElevation, roadWidth } from './roadStyle';
import { StreetInstanceCollector } from '../workers/streetInstances';
import {
  appendExtrudedPolygon,
  appendRoadRibbon,
  appendTopPolygon,
  hashNumbers,
  MeshBuilder,
  RoadCenterlineCollector,
  type PlanePoint,
  type Rgb,
} from '../workers/geometry';

function randomGenerator(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function rectangle(minX: number, minZ: number, maxX: number, maxZ: number): PlanePoint[] {
  return [
    { x: minX, z: minZ },
    { x: maxX, z: minZ },
    { x: maxX, z: maxZ },
    { x: minX, z: maxZ },
  ];
}

function mockRoadClass(index: number): PublicRoadClass {
  if (index % 4 === 0) return 'primary';
  if (index % 2 === 0) return 'secondary';
  return 'tertiary';
}

export function buildMockTile(tile: TileCoord, tileSize: number): BuiltTilePayload {
  const started = performance.now();
  const buildings = new MeshBuilder();
  const roads = new MeshBuilder(true);
  const water = new MeshBuilder();
  const parks = new MeshBuilder();
  const centerlines = new RoadCenterlineCollector();
  const street = new StreetInstanceCollector();
  const spacing = 128;
  const tileNorthWest = tileNorthWestInSpawnLocal(tile);
  // Align the deterministic grid to the spawn origin, so (0, 0) is an intersection.
  const globalX = tileNorthWest.x;
  const globalZ = tileNorthWest.z;
  let buildingCount = 0;

  const addGridRoad = (index: number, vertical: boolean): void => {
    const roadClass = mockRoadClass(index);
    const coordinate = index * spacing;
    const points = vertical
      ? [{ x: coordinate - globalX, z: 0 }, { x: coordinate - globalX, z: tileSize }]
      : [{ x: 0, z: coordinate - globalZ }, { x: tileSize, z: coordinate - globalZ }];
    const y = roadElevation(roadClass, 0, vertical ? 0.001 : 0);
    street.addRoad(points, roadWidth(roadClass), ROAD_CLASS_IDS[roadClass], 0, y);
    appendRoadRibbon(
      roads,
      centerlines,
      points,
      roadWidth(roadClass),
      y,
      roadColor(roadClass),
      tileSize,
      {
        width: roadWidth(roadClass),
        layer: 0,
        classId: ROAD_CLASS_IDS[roadClass],
        flags: 0,
        featureId: hashNumbers(index, vertical ? 1 : 2, 0x4d4f434b),
      },
    );
  };

  for (let index = Math.ceil(globalX / spacing); index <= Math.floor((globalX + tileSize) / spacing); index += 1) {
    addGridRoad(index, true);
  }
  for (let index = Math.ceil(globalZ / spacing); index <= Math.floor((globalZ + tileSize) / spacing); index += 1) {
    addGridRoad(index, false);
  }

  const minCellX = Math.floor(globalX / spacing) - 1;
  const maxCellX = Math.floor((globalX + tileSize) / spacing) + 1;
  const minCellZ = Math.floor(globalZ / spacing) - 1;
  const maxCellZ = Math.floor((globalZ + tileSize) / spacing) + 1;

  for (let cellX = minCellX; cellX <= maxCellX; cellX += 1) {
    for (let cellZ = minCellZ; cellZ <= maxCellZ; cellZ += 1) {
      const seed = hashNumbers(cellX, cellZ, tile.z, 0x43495459);
      const random = randomGenerator(seed);
      const inset = 14 + random() * 5;
      const rawMinX = cellX * spacing + inset;
      const rawMaxX = (cellX + 1) * spacing - inset;
      const rawMinZ = cellZ * spacing + inset;
      const rawMaxZ = (cellZ + 1) * spacing - inset;
      const minX = Math.max(0, rawMinX - globalX);
      const maxX = Math.min(tileSize, rawMaxX - globalX);
      const minZ = Math.max(0, rawMinZ - globalZ);
      const maxZ = Math.min(tileSize, rawMaxZ - globalZ);
      if (maxX - minX < 2 || maxZ - minZ < 2) continue;
      const clipped = rectangle(minX, minZ, maxX, maxZ);

      const surfaceType = hashNumbers(cellX, cellZ, 0x504c4159) % 37;
      if (surfaceType === 0) {
        appendTopPolygon(water, [clipped], -0.06, [0.24, 0.43, 0.57]);
        continue;
      }
      if (surfaceType === 4 || surfaceType === 9) {
        appendTopPolygon(parks, [clipped], -0.025, [0.37, 0.48, 0.39]);
        street.addPark([clipped], seed);
        continue;
      }

      const height = 6 + random() * 39;
      const warmth = random();
      const color: Rgb = warmth > 0.5
        ? [0.73 + warmth * 0.08, 0.71 + warmth * 0.07, 0.66 + warmth * 0.07]
        : [0.65 + warmth * 0.1, 0.69 + warmth * 0.1, 0.73 + warmth * 0.1];
      appendExtrudedPolygon(buildings, [clipped], 0, height, color);
      buildingCount += 1;
    }
  }

  const meshes: TileMeshes = {};
  if (!buildings.empty) meshes.buildings = buildings.toPayload();
  if (!roads.empty) meshes.roads = roads.toPayload();
  if (!water.empty) meshes.water = water.toPayload();
  if (!parks.empty) meshes.parks = parks.toPayload();
  const triangles = Object.values(meshes).reduce(
    (sum, mesh) => sum + (mesh?.indices.length ?? 0) / 3,
    0,
  );

  return {
    tile,
    source: 'mock',
    meshes,
    instances: street.toPayload(),
    centerlines: centerlines.toPayload(),
    stats: {
      decodeMs: performance.now() - started,
      buildings: buildingCount,
      roads: centerlines.lineCount,
      triangles,
    },
  };
}
