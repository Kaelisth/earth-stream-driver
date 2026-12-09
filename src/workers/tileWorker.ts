import { buildMockTile } from '../map/mockTileGenerator';
import type {
  BuiltTilePayload,
  TileBuiltResponse,
  TileErrorResponse,
  TileWorkerRequest,
  TileWorkerResponse,
} from '../map/types';
import { decodeVectorTile } from './decodeVectorTile';

const workerScope = self as unknown as {
  onmessage: ((event: MessageEvent<TileWorkerRequest>) => void) | null;
  postMessage: (message: TileWorkerResponse, transfer?: Transferable[]) => void;
};

const cancelled = new Set<number>();
const completed = new Set<number>();
const MAX_TRACKED_REQUESTS = 128;

function trimSet(values: Set<number>): void {
  while (values.size > MAX_TRACKED_REQUESTS) {
    const oldest = values.values().next().value as number | undefined;
    if (oldest === undefined) break;
    values.delete(oldest);
  }
}

function finishRequest(requestId: number): void {
  cancelled.delete(requestId);
  completed.add(requestId);
  trimSet(completed);
}

function transferableBuffers(payload: BuiltTilePayload): ArrayBuffer[] {
  const buffers = new Set<ArrayBuffer>();
  const add = (array: ArrayBufferView): void => {
    if (array.buffer instanceof ArrayBuffer) buffers.add(array.buffer);
  };
  for (const mesh of Object.values(payload.meshes)) {
    if (!mesh) continue;
    add(mesh.positions);
    add(mesh.normals);
    add(mesh.colors);
    add(mesh.indices);
    if (mesh.uvs) add(mesh.uvs);
  }
  for (const batch of Object.values(payload.instances)) {
    if (batch) add(batch.data);
  }
  add(payload.centerlines.positions);
  add(payload.centerlines.ranges);
  add(payload.centerlines.widths);
  add(payload.centerlines.layers);
  add(payload.centerlines.classIds);
  add(payload.centerlines.flags);
  add(payload.centerlines.featureIds);
  return [...buffers];
}

workerScope.onmessage = (event): void => {
  const request = event.data;
  if (request.type === 'cancel') {
    // A cancel can arrive after a synchronous build has already completed.
    // Tracking completions prevents those IDs from becoming permanent garbage.
    if (!completed.has(request.requestId)) {
      cancelled.add(request.requestId);
      trimSet(cancelled);
    }
    return;
  }

  if (cancelled.has(request.requestId)) {
    cancelled.delete(request.requestId);
    return;
  }

  try {
    const payload = request.source === 'mock'
      ? buildMockTile(request.tile, request.tileSize)
      : (() => {
          if (!request.pbf) throw new Error('Live tile build is missing its PBF payload');
          return decodeVectorTile(request.pbf, request.tile, request.tileSize, request.sourceTile);
        })();
    if (cancelled.has(request.requestId)) {
      cancelled.delete(request.requestId);
      return;
    }
    const response: TileBuiltResponse = { type: 'built', requestId: request.requestId, payload };
    finishRequest(request.requestId);
    workerScope.postMessage(response, transferableBuffers(payload));
  } catch (error) {
    const response: TileErrorResponse = {
      type: 'error',
      requestId: request.requestId,
      message: error instanceof Error ? error.message : String(error),
    };
    finishRequest(request.requestId);
    workerScope.postMessage(response);
  }
};
