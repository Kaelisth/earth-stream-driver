import { canonicalTileX, tileKey } from '../core/coordinates';
import type { TileCoord } from './types';

const TILE_JSON_URL = 'https://tiles.openfreemap.org/planet';

export interface FetchedPbf {
  pbf: ArrayBuffer;
  sourceTile: TileCoord;
}

async function fetchWithTimeout(
  url: string,
  externalSignal: AbortSignal | undefined,
  timeoutMs: number,
  cache: RequestCache = 'no-cache',
): Promise<Response> {
  const controller = new AbortController();
  const abort = (): void => controller.abort(externalSignal?.reason);
  externalSignal?.addEventListener('abort', abort, { once: true });
  const timer = window.setTimeout(
    () => controller.abort(new DOMException('Request timed out', 'TimeoutError')),
    timeoutMs,
  );

  try {
    return await fetch(url, { signal: controller.signal, cache });
  } finally {
    window.clearTimeout(timer);
    externalSignal?.removeEventListener('abort', abort);
  }
}

export class OpenFreeMapSource {
  private template: string | null = null;

  async resolveTemplate(signal?: AbortSignal): Promise<string> {
    if (this.template) return this.template;
    const response = await fetchWithTimeout(TILE_JSON_URL, signal, 10_000);
    if (!response.ok) throw new Error(`TileJSON HTTP ${response.status}`);
    const data: unknown = await response.json();
    if (
      typeof data !== 'object' ||
      data === null ||
      !('tiles' in data) ||
      !Array.isArray(data.tiles) ||
      typeof data.tiles[0] !== 'string'
    ) {
      throw new Error('TileJSON has no usable tiles[0] URL template');
    }
    this.template = data.tiles[0];
    return this.template;
  }

  async fetchPbf(template: string, tile: TileCoord, signal?: AbortSignal): Promise<FetchedPbf> {
    let sourceTile = tile;
    while (true) {
      const url = template
        .replaceAll('{z}', String(sourceTile.z))
        .replaceAll('{x}', String(canonicalTileX(sourceTile.x, sourceTile.z)))
        .replaceAll('{y}', String(sourceTile.y));
      const response = await fetchWithTimeout(url, signal, 12_000, 'force-cache');
      if (!response.ok) throw new Error(`${tileKey(sourceTile)} PBF HTTP ${response.status}`);
      const pbf = await response.arrayBuffer();
      // OpenFreeMap currently serves HTTP 200 with a zero-byte body at z15.
      // Keep z15 as the logical stream grid and overzoom its real z14 parent.
      if (pbf.byteLength > 0 || sourceTile.z <= 14) return { pbf, sourceTile };
      sourceTile = {
        x: Math.floor(sourceTile.x / 2),
        y: Math.floor(sourceTile.y / 2),
        z: sourceTile.z - 1,
      };
    }
  }
}
