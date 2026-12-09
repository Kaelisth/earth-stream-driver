import type { TileCoord } from '../map/types';

export const EARTH_RADIUS = 6_378_137;
export const WEB_MERCATOR_SIZE = 2 * Math.PI * EARTH_RADIUS;
export const MAX_MERCATOR_LATITUDE = 85.05112878;
export const SPAWN = { lat: 35.6595, lon: 139.7004 } as const;

export interface LonLat {
  lon: number;
  lat: number;
}

export interface PlanarPoint {
  x: number;
  z: number;
}

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

export function lonLatToWebMercator({ lon, lat }: LonLat): { x: number; y: number } {
  const latitude = clamp(lat, -MAX_MERCATOR_LATITUDE, MAX_MERCATOR_LATITUDE);
  const lambda = (lon * Math.PI) / 180;
  const phi = (latitude * Math.PI) / 180;
  return {
    x: EARTH_RADIUS * lambda,
    y: EARTH_RADIUS * Math.log(Math.tan(Math.PI / 4 + phi / 2)),
  };
}

export function webMercatorToLonLat(x: number, y: number): LonLat {
  const lon = (x / EARTH_RADIUS) * (180 / Math.PI);
  const lat = (2 * Math.atan(Math.exp(y / EARTH_RADIUS)) - Math.PI / 2) * (180 / Math.PI);
  return {
    lon: ((((lon + 180) % 360) + 360) % 360) - 180,
    lat,
  };
}

/**
 * A single city-region tangent scale is shared by every tile. Using a different
 * cosine per tile would create gaps at tile seams; Origin Shifting changes only
 * the floating frame, never this stable projection datum.
 */
export const SPAWN_LATITUDE_SCALE = Math.cos((SPAWN.lat * Math.PI) / 180);
export const SPAWN_MERCATOR = lonLatToWebMercator(SPAWN);

export function webMercatorToSpawnLocal(x: number, y: number): PlanarPoint {
  return {
    x: (x - SPAWN_MERCATOR.x) * SPAWN_LATITUDE_SCALE,
    z: -(y - SPAWN_MERCATOR.y) * SPAWN_LATITUDE_SCALE,
  };
}

export function spawnLocalToWebMercator(point: PlanarPoint): { x: number; y: number } {
  return {
    x: SPAWN_MERCATOR.x + point.x / SPAWN_LATITUDE_SCALE,
    y: SPAWN_MERCATOR.y - point.z / SPAWN_LATITUDE_SCALE,
  };
}

export function lonLatToSpawnLocal(lonLat: LonLat): PlanarPoint {
  const mercator = lonLatToWebMercator(lonLat);
  return webMercatorToSpawnLocal(mercator.x, mercator.y);
}

export function spawnLocalToLonLat(point: PlanarPoint): LonLat {
  const mercator = spawnLocalToWebMercator(point);
  return webMercatorToLonLat(mercator.x, mercator.y);
}

export function tileEdgeInSpawnMetres(zoom: number): number {
  return (WEB_MERCATOR_SIZE / 2 ** zoom) * SPAWN_LATITUDE_SCALE;
}

/** x may be unwrapped internally; URL generation canonicalises it separately. */
export function tileNorthWestInSpawnLocal(tile: TileCoord): PlanarPoint {
  const projectedTileSize = WEB_MERCATOR_SIZE / 2 ** tile.z;
  const mercatorX = -WEB_MERCATOR_SIZE / 2 + tile.x * projectedTileSize;
  const mercatorY = WEB_MERCATOR_SIZE / 2 - tile.y * projectedTileSize;
  return webMercatorToSpawnLocal(mercatorX, mercatorY);
}

export function spawnLocalToTile(point: PlanarPoint, zoom: number): TileCoord {
  const mercator = spawnLocalToWebMercator(point);
  const count = 2 ** zoom;
  const unitX = (mercator.x + WEB_MERCATOR_SIZE / 2) / WEB_MERCATOR_SIZE;
  const unitY = (WEB_MERCATOR_SIZE / 2 - mercator.y) / WEB_MERCATOR_SIZE;
  return {
    x: Math.floor(unitX * count),
    y: clamp(Math.floor(unitY * count), 0, count - 1),
    z: zoom,
  };
}

export function canonicalTileX(x: number, zoom: number): number {
  const count = 2 ** zoom;
  return ((x % count) + count) % count;
}

export function tileKey(tile: TileCoord): string {
  return `${tile.z}/${tile.x}/${tile.y}`;
}
