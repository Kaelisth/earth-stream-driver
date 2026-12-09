import * as THREE from 'three';
import {
  spawnLocalToTile,
  tileEdgeInSpawnMetres,
  tileKey,
  tileNorthWestInSpawnLocal,
} from '../core/coordinates';
import type { OriginManager } from '../core/OriginManager';
import { TileWorkerClient } from '../workers/tileWorkerClient';
import { createTileMaterials, type MaterialEffects, type TileMaterials } from './materials';
import { OpenFreeMapSource } from './OpenFreeMapSource';
import { StreetView, type StreetStats } from '../visuals/StreetView';
import {
  TILE_ZOOM,
  type BuiltTilePayload,
  type MeshKind,
  type RoadCenterlineBatch,
  type RoadCenterlineTile,
  type TileCoord,
  type TileSource,
  type TileStreamStats,
  type TileBuiltResponse,
  type TileErrorResponse,
  type RoadCenterlineListener,
} from './types';

interface TileRecord {
  key: string;
  tile: TileCoord;
  source: TileSource;
  group: THREE.Group;
  originInSpawn: { x: number; z: number };
  centerlines: RoadCenterlineBatch;
}

interface InFlightRequest {
  requestId: number;
  key: string;
  tile: TileCoord;
  controller: AbortController;
  buildingSource: TileSource;
}

interface FrameQuery {
  position: THREE.Vector3;
  forward: THREE.Vector3;
  speed: number;
}

const MESH_ORDER: MeshKind[] = ['parks', 'water', 'roads', 'buildings'];

export class TileStream {
  readonly root = new THREE.Group();
  readonly source = new OpenFreeMapSource();

  private readonly scene: THREE.Scene;
  private readonly origin: OriginManager;
  private readonly worker: TileWorkerClient;
  private readonly materials: TileMaterials;
  private readonly effects: MaterialEffects;
  private readonly street = new StreetView();
  private readonly sharedMaterials: Set<THREE.Material>;
  private readonly loaded = new Map<string, TileRecord>();
  private readonly inFlight = new Map<number, InFlightRequest>();
  private readonly failedUntil = new Map<string, number>();
  private readonly centerlineListeners = new Set<RoadCenterlineListener>();
  private readonly tileSize = tileEdgeInSpawnMetres(TILE_ZOOM);
  private readonly maxInFlight = 6;

  private mode: TileSource = 'live';
  private template: string | null = null;
  private ready = false;
  private generation = 0;
  private nextRequestId = 1;
  private initializationController: AbortController | null = null;
  private lastQuery: FrameQuery | null = null;
  private lastSignature = '';
  private lastDesired = new Set<string>();
  private lastRetention = new Set<string>();
  private currentTile: TileCoord = spawnLocalToTile({ x: 0, z: 0 }, TILE_ZOOM);
  private detail = '正在解析 OpenFreeMap TileJSON';

  constructor(scene: THREE.Scene, origin: OriginManager) {
    this.scene = scene;
    this.origin = origin;
    this.root.name = 'streamed-tiles';
    const createdMaterials = createTileMaterials();
    this.materials = createdMaterials.materials;
    this.effects = createdMaterials.effects;
    this.sharedMaterials = new Set(Object.values(this.materials));
    this.worker = new TileWorkerClient(
      (response) => this.handleBuilt(response),
      (response) => this.handleWorkerError(response),
    );
    this.scene.add(this.root);
  }

  async initialize(): Promise<void> {
    const generation = ++this.generation;
    for (const listener of this.centerlineListeners) listener({ type: 'source', mode: this.mode });
    this.ready = false;
    this.lastSignature = '';
    this.clearRequests();
    this.clearTiles();
    this.initializationController?.abort();
    const controller = new AbortController();
    this.initializationController = controller;

    if (this.mode === 'live') {
      this.detail = '正在解析 OpenFreeMap TileJSON';
      try {
        const resolved = await this.source.resolveTemplate(controller.signal);
        this.template = resolved.template;
      } catch (error) {
        if (generation !== this.generation) return;
        this.mode = 'mock';
        this.template = null;
        this.detail = `实时源不可用，已无缝降级 Mock：${error instanceof Error ? error.message : String(error)}`;
      }
    }

    if (generation !== this.generation) return;
    this.ready = true;
    if (this.mode === 'live') this.detail = 'OpenFreeMap · z15 · 公共机动车道';
    else if (!this.detail.startsWith('实时源不可用')) this.detail = '确定性本地城市 · 无需网络';
    this.refresh();
  }

  async setMode(mode: TileSource): Promise<void> {
    if (mode === this.mode && this.ready) return;
    this.mode = mode;
    this.detail = mode === 'mock' ? '手动切换 · 确定性本地城市' : '正在重新连接 OpenFreeMap';
    await this.initialize();
  }

  async toggleMode(): Promise<void> {
    await this.setMode(this.mode === 'live' ? 'mock' : 'live');
  }

  update(position: THREE.Vector3, forward: THREE.Vector3, speed: number): void {
    if (!this.lastQuery) {
      this.lastQuery = { position: position.clone(), forward: forward.clone(), speed };
    } else {
      this.lastQuery.position.copy(position);
      this.lastQuery.forward.copy(forward);
      this.lastQuery.speed = speed;
    }
    this.currentTile = spawnLocalToTile(position, TILE_ZOOM);
    const predicted = this.predictedTile();
    const signature = `${tileKey(this.currentTile)}|${predicted ? tileKey(predicted) : 'none'}|${this.mode}`;
    if (signature !== this.lastSignature) {
      this.lastSignature = signature;
      this.refresh();
    }
  }

  applyOrigin(): void {
    for (const record of this.loaded.values()) this.positionRecord(record);
  }

  getStats(): TileStreamStats {
    let visible = 0;
    let mockTiles = 0;
    for (const record of this.loaded.values()) {
      if (record.group.visible) visible += 1;
      if (record.source === 'mock') mockTiles += 1;
    }
    return {
      loaded: this.loaded.size,
      visible,
      inFlight: this.inFlight.size,
      mockTiles,
      currentTile: this.currentTile,
    };
  }

  get dataSourceLabel(): string {
    if (!this.ready && this.mode === 'live') return 'OSM Connecting';
    if (this.mode === 'mock') return 'Mock Fallback';
    return this.getStats().mockTiles > 0 ? 'OSM Live · 局部 Mock' : 'OSM Live';
  }

  get statusDetail(): string {
    return this.detail;
  }

  get currentMode(): TileSource {
    return this.mode;
  }

  setWetRoad(enabled: boolean): void {
    this.effects.roadUniforms.uWet.value = enabled ? 1 : 0;
  }

  setQuality(fast: boolean): void {
    this.effects.roadUniforms.uFast.value = fast ? 1 : 0;
    this.materials.roads.normalScale.setScalar(fast ? 0 : 0.62);
    this.street.setQuality(fast);
  }

  setNightFactor(factor: number): void {
    this.effects.buildingUniforms.uNightFactor.value = factor;
    this.street.setNightFactor(factor);
  }

  get streetStats(): StreetStats {
    const stats: StreetStats = { lamps: 0, trees: 0, bushes: 0 };
    for (const record of this.loaded.values()) {
      const counts = record.group.userData.streetCounts as StreetStats | undefined;
      if (counts) {
        stats.lamps += counts.lamps;
        stats.trees += counts.trees;
        stats.bushes += counts.bushes;
      }
    }
    return stats;
  }

  getRoadCenterlineBatches(): RoadCenterlineTile[] {
    return [...this.loaded.values()].map((record) => this.toRoadCenterlineTile(record));
  }

  subscribeRoadCenterlines(listener: RoadCenterlineListener): () => void {
    this.centerlineListeners.add(listener);
    listener({ type: 'source', mode: this.mode });
    for (const record of this.loaded.values()) {
      listener({ type: 'load', road: this.toRoadCenterlineTile(record) });
    }
    return () => this.centerlineListeners.delete(listener);
  }

  dispose(): void {
    this.generation += 1;
    this.initializationController?.abort();
    this.clearRequests();
    this.worker.dispose();
    this.clearTiles();
    this.root.removeFromParent();
    this.street.dispose();
    for (const material of this.sharedMaterials) material.dispose();
    for (const texture of this.effects.textures) texture.dispose();
  }

  private predictedTile(): TileCoord | null {
    if (!this.lastQuery || this.lastQuery.speed < 4) return null;
    const { position, forward, speed } = this.lastQuery;
    const ratio = Math.min(1, speed / (120 / 3.6));
    const lookAhead = this.tileSize * (0.75 + ratio);
    const predicted = position.clone().addScaledVector(forward, lookAhead);
    return spawnLocalToTile(predicted, TILE_ZOOM);
  }

  private square(center: TileCoord, radius: number): Map<string, TileCoord> {
    const output = new Map<string, TileCoord>();
    const maxY = 2 ** center.z - 1;
    for (let dx = -radius; dx <= radius; dx += 1) {
      for (let dy = -radius; dy <= radius; dy += 1) {
        const y = center.y + dy;
        if (y < 0 || y > maxY) continue;
        const tile = { x: center.x + dx, y, z: center.z };
        output.set(tileKey(tile), tile);
      }
    }
    return output;
  }

  private refresh(): void {
    if (!this.ready || !this.lastQuery) return;
    const active = this.square(this.currentTile, 1);
    const retention = this.square(this.currentTile, 2);
    const desired = new Map<string, { tile: TileCoord; priority: number }>();
    for (const [key, tile] of active) desired.set(key, { tile, priority: 0 });

    const predicted = this.predictedTile();
    if (predicted && tileKey(predicted) !== tileKey(this.currentTile)) {
      for (const [key, tile] of this.square(predicted, 1)) {
        if (!desired.has(key)) desired.set(key, { tile, priority: 1 });
        retention.set(key, tile);
      }
    }

    this.lastDesired = new Set(desired.keys());
    this.lastRetention = new Set(retention.keys());

    for (const [key, record] of this.loaded) {
      if (!retention.has(key)) this.disposeRecord(record);
      else record.group.visible = active.has(key);
    }

    for (const [requestId, request] of this.inFlight) {
      if (desired.has(request.key)) continue;
      request.controller.abort();
      this.worker.cancel(requestId);
      this.inFlight.delete(requestId);
    }

    const now = performance.now();
    const candidates = [...desired.values()]
      .filter(({ tile }) => {
        const key = tileKey(tile);
        return !this.loaded.has(key)
          && ![...this.inFlight.values()].some((request) => request.key === key)
          && (this.failedUntil.get(key) ?? 0) <= now;
      })
      .sort((a, b) => {
        if (a.priority !== b.priority) return a.priority - b.priority;
        const distanceA = (a.tile.x - this.currentTile.x) ** 2 + (a.tile.y - this.currentTile.y) ** 2;
        const distanceB = (b.tile.x - this.currentTile.x) ** 2 + (b.tile.y - this.currentTile.y) ** 2;
        return distanceA - distanceB;
      });

    for (const candidate of candidates) {
      if (this.inFlight.size >= this.maxInFlight) break;
      this.startRequest(candidate.tile);
    }
  }

  private startRequest(tile: TileCoord): void {
    const requestId = this.nextRequestId++;
    const key = tileKey(tile);
    const request: InFlightRequest = {
      requestId,
      key,
      tile,
      controller: new AbortController(),
      buildingSource: this.mode,
    };
    this.inFlight.set(requestId, request);

    if (this.mode === 'mock' || !this.template) {
      this.worker.build({ type: 'build', requestId, tile, source: 'mock', tileSize: this.tileSize });
      return;
    }
    void this.fetchAndBuild(request, this.template);
  }

  private async fetchAndBuild(request: InFlightRequest, template: string): Promise<void> {
    try {
      const fetched = await this.source.fetchPbf(template, request.tile, request.controller.signal);
      if (this.inFlight.get(request.requestId) !== request) return;
      if (fetched.sourceTile.z !== request.tile.z) {
        this.detail = `逻辑 z${request.tile.z} · 共享 z${fetched.sourceTile.z} 父瓦片过度缩放`;
      }
      this.worker.build({
        type: 'build',
        requestId: request.requestId,
        tile: request.tile,
        source: 'live',
        tileSize: this.tileSize,
        sourceTile: fetched.sourceTile,
        pbf: fetched.pbf,
      });
    } catch (error) {
      if (this.inFlight.get(request.requestId) !== request) return;
      request.buildingSource = 'mock';
      this.detail = `${request.key} 实时瓦片失败，已使用 Mock 兜底`;
      this.worker.build({
        type: 'build',
        requestId: request.requestId,
        tile: request.tile,
        source: 'mock',
        tileSize: this.tileSize,
      });
    }
  }

  private handleBuilt(response: TileBuiltResponse): void {
    const request = this.inFlight.get(response.requestId);
    if (!request) return;
    this.inFlight.delete(response.requestId);
    const payload = response.payload;
    const key = tileKey(payload.tile);
    if (key !== request.key || !this.lastRetention.has(key)) {
      this.refresh();
      return;
    }
    this.failedUntil.delete(key);
    this.attachTile(payload);
    this.refresh();
  }

  private handleWorkerError(response: TileErrorResponse): void {
    if (response.requestId < 0) {
      this.detail = `Worker 错误：${response.message}`;
      return;
    }
    const request = this.inFlight.get(response.requestId);
    if (!request) return;
    if (request.buildingSource === 'live') {
      request.buildingSource = 'mock';
      this.detail = `${request.key} 解码失败，已使用 Mock 兜底`;
      this.worker.build({
        type: 'build',
        requestId: request.requestId,
        tile: request.tile,
        source: 'mock',
        tileSize: this.tileSize,
      });
      return;
    }
    this.inFlight.delete(response.requestId);
    this.failedUntil.set(request.key, performance.now() + 30_000);
    this.detail = `${request.key} 构建失败：${response.message}`;
    this.refresh();
  }

  private attachTile(payload: BuiltTilePayload): void {
    const key = tileKey(payload.tile);
    const previous = this.loaded.get(key);
    if (previous) this.disposeRecord(previous);

    const originInSpawn = tileNorthWestInSpawnLocal(payload.tile);
    const group = new THREE.Group();
    group.name = `tile-${key}-${payload.source}`;
    for (const kind of MESH_ORDER) {
      const meshPayload = payload.meshes[kind];
      if (!meshPayload || meshPayload.indices.length === 0) continue;
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(meshPayload.positions, 3));
      geometry.setAttribute('normal', new THREE.BufferAttribute(meshPayload.normals, 3));
      geometry.setAttribute('color', new THREE.BufferAttribute(meshPayload.colors, 3));
      if (meshPayload.uvs) geometry.setAttribute('uv', new THREE.BufferAttribute(meshPayload.uvs, 2));
      geometry.setIndex(new THREE.BufferAttribute(meshPayload.indices, 1));
      geometry.boundingSphere = new THREE.Sphere(
        new THREE.Vector3(this.tileSize / 2, 120, this.tileSize / 2),
        this.tileSize * 0.72 + 500,
      );
      const mesh = new THREE.Mesh(geometry, this.materials[kind]);
      mesh.name = `${key}-${kind}`;
      mesh.updateMatrix();
      mesh.matrixAutoUpdate = false;
      group.add(mesh);
    }

    const record: TileRecord = {
      key,
      tile: payload.tile,
      source: payload.source,
      group,
      originInSpawn,
      centerlines: payload.centerlines,
    };
    this.street.attach(group, payload.instances);
    this.positionRecord(record);
    this.root.add(group);
    this.loaded.set(key, record);
    const road = this.toRoadCenterlineTile(record);
    for (const listener of this.centerlineListeners) listener({ type: 'load', road });
  }

  private toRoadCenterlineTile(record: TileRecord): RoadCenterlineTile {
    return {
      key: record.key,
      tile: record.tile,
      source: record.source,
      origin: { x: record.group.position.x, z: record.group.position.z },
      centerlines: record.centerlines,
    };
  }

  private positionRecord(record: TileRecord): void {
    record.group.position.set(
      record.originInSpawn.x - this.origin.current.x,
      0,
      record.originInSpawn.z - this.origin.current.z,
    );
  }

  private disposeRecord(record: TileRecord): void {
    this.loaded.delete(record.key);
    for (const listener of this.centerlineListeners) listener({ type: 'unload', key: record.key });
    this.street.releaseGroup(record.group);
    record.group.removeFromParent();
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    record.group.traverse((object) => {
      if (!(object instanceof THREE.Mesh) || object.userData.sharedResource) return;
      geometries.add(object.geometry);
      const meshMaterials = Array.isArray(object.material) ? object.material : [object.material];
      for (const material of meshMaterials) {
        if (!this.sharedMaterials.has(material)) materials.add(material);
      }
    });
    for (const geometry of geometries) geometry.dispose();
    for (const material of materials) material.dispose();
  }

  private clearRequests(): void {
    for (const [requestId, request] of this.inFlight) {
      request.controller.abort();
      this.worker.cancel(requestId);
    }
    this.inFlight.clear();
    this.lastDesired.clear();
  }

  private clearTiles(): void {
    for (const record of [...this.loaded.values()]) this.disposeRecord(record);
    this.lastRetention.clear();
  }
}
