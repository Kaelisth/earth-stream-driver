import './style.css';
import { FollowCamera } from './core/FollowCamera';
import { OriginManager } from './core/OriginManager';
import { WorldScene } from './core/Scene';
import { spawnLocalToLonLat, spawnLocalToTile, tileKey } from './core/coordinates';
import { RoadIndex } from './map/RoadIndex';
import { TILE_ZOOM } from './map/types';
import { TileStream } from './map/TileStream';
import { DebugHUD } from './ui/DebugHUD';
import { TouchControls } from './ui/TouchControls';
import { RoadDebugView } from './ui/RoadDebugView';
import type { AtmospherePreset } from './visuals/Atmosphere';
import { TestVehicle, type VehicleRoadTelemetry } from './vehicle/TestVehicle';
import { TrafficManager } from './vehicle/TrafficManager';

interface DebugSnapshot {
  fps: number;
  speedKmh: number;
  drawCalls: number;
  triangles: number;
  geometries: number;
  source: string;
  vehicleWorld: { x: number; z: number };
  vehicleLocal: { x: number; z: number };
  floatingOrigin: { x: number; z: number };
  originShifts: number;
  tiles: ReturnType<TileStream['getStats']>;
  roadBatches: number;
  roadCenterlines: number;
  roadIndex: RoadIndex['stats'];
  parentCache: TileStream['source']['cacheStats'];
  roadDebugEnabled: boolean;
  roadDebugSegments: number;
  vehicleRoad: VehicleRoadTelemetry;
  preset: AtmospherePreset;
  wetRoad: boolean;
  fast: boolean;
  street: TileStream['streetStats'];
  aiCount: number;
  textures: number;
  carReady: boolean;
}

declare global {
  interface Window {
    __STAGE1_READY__?: boolean;
    __STAGE1_DEBUG__?: { snapshot: () => DebugSnapshot };
    __STAGE2_DEBUG__?: {
      snapshot: () => DebugSnapshot;
      destroy: () => Promise<{ geometries: number; textures: number }>;
    };
    __STAGE3_DEBUG__?: {
      snapshot: () => DebugSnapshot;
      destroy: () => Promise<{ geometries: number; textures: number }>;
    };
  }
}

function requiredElement<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing #${id}`);
  return element as T;
}

function start(): void {
  const world = new WorldScene(requiredElement('scene'));
  const origin = new OriginManager(2_000);
  const vehicle = new TestVehicle();
  const followCamera = new FollowCamera(world.camera);
  const stream = new TileStream(world.scene, origin);
  let traffic: TrafficManager | undefined;
  const roadIndex = new RoadIndex(stream, origin, (event) => {
    vehicle.handleRoadEvent(event);
    traffic?.handleRoadEvent(event);
  });
  const roadDebug = new RoadDebugView(world.scene, roadIndex, origin);
  traffic = new TrafficManager(world.scene, roadIndex, origin);
  const hud = new DebugHUD();
  const touchControls = new TouchControls(vehicle);

  world.scene.add(vehicle.object);
  vehicle.syncLocal(origin);
  followCamera.snap(vehicle.object.position, vehicle.forward);
  stream.update(vehicle.worldPosition, vehicle.forward, 0);
  hud.onSourceToggle(() => stream.toggleMode());
  hud.onRoadDebugToggle(() => roadDebug.toggle());
  roadDebug.onChange((enabled) => hud.setRoadDebugEnabled(enabled));

  let preset: AtmospherePreset = 'night';
  let wetRoad = true;
  let fast = false;
  const syncVisualState = (): void => {
    world.setAtmosphere(preset);
    world.setQuality(fast);
    stream.setQuality(fast);
    stream.setWetRoad(wetRoad);
    stream.setNightFactor(world.atmosphere.nightFactor.value);
    vehicle.setNightFactor(world.atmosphere.nightFactor.value);
    traffic.setQuality(fast);
    traffic.setNightFactor(world.atmosphere.nightFactor.value);
    hud.setVisualState({ preset, wetRoad, fast });
  };
  const cyclePreset = (): void => {
    preset = preset === 'night' ? 'dusk' : preset === 'dusk' ? 'day' : 'night';
    syncVisualState();
  };
  hud.onTimeToggle(cyclePreset);
  hud.onWetToggle(() => {
    wetRoad = !wetRoad;
    syncVisualState();
  });
  hud.onQualityToggle(() => {
    fast = !fast;
    syncVisualState();
  });
  window.addEventListener('keydown', (event) => {
    if (event.code === 'KeyT' && !event.repeat) cyclePreset();
  });
  syncVisualState();
  void stream.initialize();

  const spawnTileKey = tileKey(spawnLocalToTile({ x: 0, z: 0 }, TILE_ZOOM));
  let spawnSnapped = false;

  let previousTime = performance.now();
  let fpsWindowStart = previousTime;
  let fpsFrames = 0;
  let fps = 0;
  let lastHudUpdate = 0;

  const updateHud = (now: number): void => {
    if (now - lastHudUpdate < 200) return;
    lastHudUpdate = now;
    const lonLat = spawnLocalToLonLat(vehicle.worldPosition);
    hud.update({
      fps,
      drawCalls: world.renderer.info.render.calls,
      triangles: world.renderer.info.render.triangles,
      geometries: world.renderer.info.memory.geometries,
      tiles: stream.getStats(),
      lon: lonLat.lon,
      lat: lonLat.lat,
      speedKmh: vehicle.speedKmh,
      sourceLabel: stream.dataSourceLabel,
      detail: stream.statusDetail,
      mode: stream.currentMode,
      originShifts: origin.shiftCount,
      road: vehicle.roadTelemetry,
    });
  };

  window.__STAGE1_DEBUG__ = {
    snapshot: () => ({
      fps,
      speedKmh: vehicle.speedKmh,
      drawCalls: world.renderer.info.render.calls,
      triangles: world.renderer.info.render.triangles,
      geometries: world.renderer.info.memory.geometries,
      source: stream.dataSourceLabel,
      vehicleWorld: { x: vehicle.worldPosition.x, z: vehicle.worldPosition.z },
      vehicleLocal: { x: vehicle.object.position.x, z: vehicle.object.position.z },
      floatingOrigin: { x: origin.current.x, z: origin.current.z },
      originShifts: origin.shiftCount,
      tiles: stream.getStats(),
      roadBatches: stream.getRoadCenterlineBatches().length,
      roadCenterlines: stream.getRoadCenterlineBatches().reduce(
        (sum, batch) => sum + batch.centerlines.widths.length,
        0,
      ),
      roadIndex: roadIndex.stats,
      parentCache: stream.source.cacheStats,
      preset,
      wetRoad,
      fast,
      street: stream.streetStats,
      aiCount: traffic.activeCount,
      textures: world.renderer.info.memory.textures,
      carReady: vehicle.assetReady,
      roadDebugEnabled: roadDebug.isEnabled,
      roadDebugSegments: roadDebug.visibleSegmentCount,
      vehicleRoad: vehicle.roadTelemetry,
    }),
  };
  const destroy = async (): Promise<{ geometries: number; textures: number }> => {
    disposed = true;
    cancelAnimationFrame(animationId);
    touchControls.dispose();
    roadDebug.dispose();
    traffic.dispose();
    await vehicle.dispose();
    roadIndex.dispose();
    stream.dispose();
    world.dispose();
    return {
      geometries: world.renderer.info.memory.geometries,
      textures: world.renderer.info.memory.textures,
    };
  };
  const debugApi = { snapshot: window.__STAGE1_DEBUG__.snapshot, destroy };
  window.__STAGE2_DEBUG__ = debugApi;
  window.__STAGE3_DEBUG__ = debugApi;
  window.__STAGE1_DEBUG__ = debugApi;
  let disposed = false;
  let animationId = 0;

  const animate = (now: number): void => {
    const deltaSeconds = Math.min(0.05, Math.max(0, (now - previousTime) / 1000));
    previousTime = now;
    if (!spawnSnapped && roadIndex.hasTile(spawnTileKey)) {
      spawnSnapped = vehicle.snapToNearestRoad(roadIndex);
      if (spawnSnapped) {
        vehicle.syncLocal(origin);
        followCamera.snap(vehicle.object.position, vehicle.forward);
      }
    }
    vehicle.update(deltaSeconds, roadIndex);

    const originDelta = origin.update(vehicle.worldPosition);
    if (originDelta) {
      stream.applyOrigin();
      followCamera.rebase(originDelta);
    }
    vehicle.syncLocal(origin);
    followCamera.update(vehicle.object.position, vehicle.forward, deltaSeconds, vehicle.velocity.length());
    world.ground.position.x = vehicle.object.position.x;
    world.ground.position.z = vehicle.object.position.z;
    stream.update(vehicle.worldPosition, vehicle.forward, vehicle.velocity.length());
    roadDebug.update(vehicle.worldPosition, vehicle.currentLayer, now, originDelta !== null);
    traffic.update(deltaSeconds, vehicle.worldPosition);
    world.render();

    fpsFrames += 1;
    if (now - fpsWindowStart >= 500) {
      fps = fpsFrames * 1000 / (now - fpsWindowStart);
      fpsFrames = 0;
      fpsWindowStart = now;
    }
    updateHud(now);
    window.__STAGE1_READY__ = true;
    if (!disposed) animationId = requestAnimationFrame(animate);
  };

  window.addEventListener('resize', () => world.resize());
  document.addEventListener('visibilitychange', () => {
    previousTime = performance.now();
  });
  requestAnimationFrame(animate);
}

try {
  start();
} catch (error) {
  const fatal = document.getElementById('fatal');
  if (fatal) {
    fatal.hidden = false;
    fatal.textContent = `WebGL 初始化失败：${error instanceof Error ? error.message : String(error)}`;
  }
  console.error(error);
}
