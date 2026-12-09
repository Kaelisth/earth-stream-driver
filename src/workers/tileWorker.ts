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
    cancelled.add(request.requestId);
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
    workerScope.postMessage(response, transferableBuffers(payload));
  } catch (error) {
    const response: TileErrorResponse = {
      type: 'error',
      requestId: request.requestId,
      message: error instanceof Error ? error.message : String(error),
    };
    workerScope.postMessage(response);
  }
};
