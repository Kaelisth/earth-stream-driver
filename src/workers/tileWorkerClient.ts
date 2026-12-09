import type {
  BuildTileRequest,
  TileBuiltResponse,
  TileErrorResponse,
  TileWorkerResponse,
} from '../map/types';

export class TileWorkerClient {
  private readonly worker: Worker;

  constructor(
    onBuilt: (response: TileBuiltResponse) => void,
    onError: (response: TileErrorResponse) => void,
  ) {
    this.worker = new Worker(new URL('./tileWorker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (event: MessageEvent<TileWorkerResponse>): void => {
      if (event.data.type === 'built') onBuilt(event.data);
      else onError(event.data);
    };
    this.worker.onerror = (event): void => {
      onError({ type: 'error', requestId: -1, message: event.message || 'Tile Worker failed' });
    };
  }

  build(request: BuildTileRequest): void {
    this.worker.postMessage(request, request.pbf ? [request.pbf] : []);
  }

  cancel(requestId: number): void {
    this.worker.postMessage({ type: 'cancel', requestId });
  }

  dispose(): void {
    this.worker.terminate();
  }
}
