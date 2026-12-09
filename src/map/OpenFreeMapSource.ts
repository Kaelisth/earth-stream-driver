import { canonicalTileX, tileKey } from '../core/coordinates';
import type { TileCoord } from './types';

const TILE_JSON_URL = 'https://tiles.openfreemap.org/planet';
const MAX_PARENT_CACHE_ENTRIES = 12;

export interface FetchedPbf {
  pbf: ArrayBuffer;
  sourceTile: TileCoord;
}

export interface ResolvedTileSource {
  template: string;
  maxzoom: number;
}

interface ParentCacheEntry {
  references: number;
  lastUsed: number;
  pending: boolean;
  controller: AbortController;
  promise: Promise<ArrayBuffer>;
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
  private resolved: ResolvedTileSource | null = null;
  private maxzoom = 14;
  private readonly parentCache = new Map<string, ParentCacheEntry>();

  async resolveTemplate(signal?: AbortSignal): Promise<ResolvedTileSource> {
    if (this.resolved) return this.resolved;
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
    const rawMaxzoom = 'maxzoom' in data ? Number(data.maxzoom) : Number.NaN;
    this.maxzoom = Number.isFinite(rawMaxzoom) ? Math.max(0, Math.floor(rawMaxzoom)) : 14;
    this.resolved = { template: data.tiles[0], maxzoom: this.maxzoom };
    return this.resolved;
  }

  async fetchPbf(template: string, tile: TileCoord, signal?: AbortSignal): Promise<FetchedPbf> {
    const sourceZoom = Math.min(tile.z, this.maxzoom);
    const zoomDelta = tile.z - sourceZoom;
    const divisor = 2 ** zoomDelta;
    const sourceTile: TileCoord = {
      x: Math.floor(tile.x / divisor),
      y: Math.floor(tile.y / divisor),
      z: sourceZoom,
    };
    const url = template
      .replaceAll('{z}', String(sourceTile.z))
      .replaceAll('{x}', String(canonicalTileX(sourceTile.x, sourceTile.z)))
      .replaceAll('{y}', String(sourceTile.y));
    const pbf = await this.fetchSharedParent(url, tileKey(sourceTile), signal);
    // Each worker receives an independent buffer; transferring it cannot detach the cache.
    return { pbf: pbf.slice(0), sourceTile };
  }

  get cacheStats(): { entries: number; pending: number; references: number } {
    let pending = 0;
    let references = 0;
    for (const entry of this.parentCache.values()) {
      if (entry.pending) pending += 1;
      references += entry.references;
    }
    return { entries: this.parentCache.size, pending, references };
  }

  private fetchSharedParent(url: string, key: string, signal?: AbortSignal): Promise<ArrayBuffer> {
    let entry = this.parentCache.get(key);
    if (!entry) {
      const controller = new AbortController();
      const newEntry = {} as ParentCacheEntry;
      newEntry.controller = controller;
      newEntry.references = 0;
      newEntry.pending = true;
      newEntry.lastUsed = performance.now();
      newEntry.promise = (async () => {
        try {
          const response = await fetchWithTimeout(url, controller.signal, 12_000, 'force-cache');
          if (!response.ok) throw new Error(`${key} PBF HTTP ${response.status}`);
          return await response.arrayBuffer();
        } finally {
          newEntry.pending = false;
        }
      })();
      newEntry.promise.catch(() => {
        if (this.parentCache.get(key) === newEntry) this.parentCache.delete(key);
      });
      entry = newEntry;
      this.parentCache.set(key, entry);
    }

    entry.references += 1;
    entry.lastUsed = performance.now();
    return this.consumeParent(key, entry, signal);
  }

  private async consumeParent(
    key: string,
    entry: ParentCacheEntry,
    signal?: AbortSignal,
  ): Promise<ArrayBuffer> {
    let abortListener: (() => void) | undefined;
    try {
      const abortPromise = new Promise<never>((_, reject) => {
        abortListener = (): void => reject(signal?.reason ?? new DOMException('Aborted', 'AbortError'));
        if (signal?.aborted) abortListener();
        else signal?.addEventListener('abort', abortListener, { once: true });
      });
      return await Promise.race([entry.promise, abortPromise]);
    } finally {
      if (abortListener) signal?.removeEventListener('abort', abortListener);
      entry.references = Math.max(0, entry.references - 1);
      entry.lastUsed = performance.now();
      if (entry.references === 0 && entry.pending) {
        entry.controller.abort();
        this.parentCache.delete(key);
      }
      this.pruneParentCache();
    }
  }

  private pruneParentCache(): void {
    if (this.parentCache.size <= MAX_PARENT_CACHE_ENTRIES) return;
    const removable = [...this.parentCache.entries()]
      .filter(([, entry]) => entry.references === 0 && !entry.pending)
      .sort((a, b) => a[1].lastUsed - b[1].lastUsed);
    for (const [key] of removable) {
      if (this.parentCache.size <= MAX_PARENT_CACHE_ENTRIES) break;
      this.parentCache.delete(key);
    }
  }
}
