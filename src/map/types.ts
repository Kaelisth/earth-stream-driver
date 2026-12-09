export const TILE_ZOOM = 15;

export type TileSource = 'live' | 'mock';
export type MeshKind = 'buildings' | 'roads' | 'water' | 'parks';

export interface TileCoord {
  x: number;
  y: number;
  z: number;
}

export interface MeshPayload {
  positions: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
  indices: Uint32Array;
  uvs?: Float32Array;
}

export type TileMeshes = Partial<Record<MeshKind, MeshPayload>>;

/**
 * Stage-2 input contract. Geometry stays tile-local; TileStream exposes each
 * batch with its current floating-frame tile origin. ranges stores
 * [vertexStart, vertexCount] pairs into positions (xyz per vertex).
 */
export interface RoadCenterlineBatch {
  positions: Float32Array;
  ranges: Uint32Array;
  widths: Float32Array;
  layers: Int8Array;
  classIds: Uint8Array;
  flags: Uint8Array;
  featureIds: Uint32Array;
}

export interface RoadCenterlineTile {
  key: string;
  tile: TileCoord;
  source: TileSource;
  /** Tile north-west corner in the current floating-origin frame. */
  origin: { x: number; z: number };
  centerlines: RoadCenterlineBatch;
}

export type RoadCenterlineEvent =
  | { type: 'load'; road: RoadCenterlineTile }
  | { type: 'unload'; key: string }
  | { type: 'source'; mode: TileSource };

export type RoadCenterlineListener = (event: RoadCenterlineEvent) => void;

export interface StreetInstanceBatch {
  /** xyz position, xyz scale, Y rotation, rgb colour: 10 floats per instance. */
  data: Float32Array;
  count: number;
}

export interface StreetInstancePayload {
  lamps?: StreetInstanceBatch;
  trees?: StreetInstanceBatch;
  bushes?: StreetInstanceBatch;
}

export interface BuiltTilePayload {
  tile: TileCoord;
  source: TileSource;
  meshes: TileMeshes;
  instances: StreetInstancePayload;
  centerlines: RoadCenterlineBatch;
  stats: {
    decodeMs: number;
    buildings: number;
    roads: number;
    triangles: number;
  };
}

export interface BuildTileRequest {
  type: 'build';
  requestId: number;
  tile: TileCoord;
  source: TileSource;
  /** Ground-size of one tile edge at the spawn latitude, in metres. */
  tileSize: number;
  /** Actual PBF tile; differs from tile when an empty z15 is overzoomed to z14. */
  sourceTile?: TileCoord;
  pbf?: ArrayBuffer;
}

export interface CancelTileRequest {
  type: 'cancel';
  requestId: number;
}

export type TileWorkerRequest = BuildTileRequest | CancelTileRequest;

export interface TileBuiltResponse {
  type: 'built';
  requestId: number;
  payload: BuiltTilePayload;
}

export interface TileErrorResponse {
  type: 'error';
  requestId: number;
  message: string;
}

export type TileWorkerResponse = TileBuiltResponse | TileErrorResponse;

export interface TileStreamStats {
  loaded: number;
  visible: number;
  inFlight: number;
  mockTiles: number;
  currentTile: TileCoord;
}

export const ROAD_CLASS_IDS = {
  motorway: 1,
  trunk: 2,
  primary: 3,
  secondary: 4,
  tertiary: 5,
  minor: 6,
  service: 7,
} as const;

export type PublicRoadClass = keyof typeof ROAD_CLASS_IDS;

/** Centerline flags reserved for Stage 2: one-way, bridge, tunnel. */
export const ROAD_FLAG_ONEWAY = 1;
export const ROAD_FLAG_BRIDGE = 2;
export const ROAD_FLAG_TUNNEL = 4;
