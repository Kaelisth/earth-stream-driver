import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import type {
  BuiltTilePayload,
  PublicRoadClass,
  TileCoord,
  TileMeshes,
} from '../map/types';
import {
  ROAD_CLASS_IDS,
  ROAD_FLAG_BRIDGE,
  ROAD_FLAG_ONEWAY,
  ROAD_FLAG_TUNNEL,
} from '../map/types';
import { isPublicRoadClass, roadColor, roadElevation, roadWidth } from '../map/roadStyle';
import { StreetInstanceCollector } from './streetInstances';
import {
  appendExtrudedPolygon,
  appendRoadRibbon,
  appendTopPolygon,
  hashNumbers,
  MeshBuilder,
  prepareLines,
  preparePolygons,
  RoadCenterlineCollector,
  signedArea,
  type Rgb,
} from './geometry';

function finiteNumber(value: unknown): number | null {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : null;
}

function buildingColor(seed: number): Rgb {
  const unit = (seed % 1000) / 1000;
  return unit > 0.52
    ? [0.76 + unit * 0.05, 0.735 + unit * 0.05, 0.69 + unit * 0.05]
    : [0.67 + unit * 0.07, 0.71 + unit * 0.07, 0.75 + unit * 0.06];
}

function landColor(className: unknown, subclass: unknown): Rgb {
  const key = `${String(subclass ?? className ?? '')}`;
  if (/sand|beach|dune/.test(key)) return [0.62, 0.59, 0.46];
  if (/rock|bare|scree/.test(key)) return [0.48, 0.48, 0.45];
  if (/ice|snow|glacier/.test(key)) return [0.72, 0.79, 0.81];
  if (/wetland|marsh|mud/.test(key)) return [0.37, 0.46, 0.43];
  if (/farm|meadow|grass/.test(key)) return [0.46, 0.52, 0.39];
  return [0.36, 0.46, 0.38];
}

export function decodeVectorTile(
  pbf: ArrayBuffer,
  tile: TileCoord,
  tileSize: number,
  sourceTile: TileCoord = tile,
): BuiltTilePayload {
  const started = performance.now();
  const zoomDelta = tile.z - sourceTile.z;
  if (zoomDelta < 0) throw new Error('Source tile zoom cannot exceed target tile zoom');
  const sourceScale = 2 ** zoomDelta;
  const transform = {
    sourceScale,
    offsetX: (tile.x - sourceTile.x * sourceScale) * tileSize,
    offsetZ: (tile.y - sourceTile.y * sourceScale) * tileSize,
  };
  const vectorTile = new VectorTile(new PbfReader(new Uint8Array(pbf)));
  const buildings = new MeshBuilder();
  const roads = new MeshBuilder(true);
  const water = new MeshBuilder();
  const parks = new MeshBuilder();
  const centerlines = new RoadCenterlineCollector();
  const street = new StreetInstanceCollector();
  let buildingCount = 0;

  const buildingLayer = vectorTile.layers.building;
  if (buildingLayer) {
    for (let index = 0; index < buildingLayer.length; index += 1) {
      const feature = buildingLayer.feature(index);
      if (feature.type !== 3 || feature.properties.hide_3d === true) continue;
      const rawGeometry = feature.loadGeometry();
      const rawArea = Math.abs(rawGeometry.reduce(
        (sum, ring) => sum + signedArea(ring.map((point) => ({ x: point.x, z: point.y }))),
        0,
      )) * ((tileSize * sourceScale / buildingLayer.extent) ** 2);
      const polygons = preparePolygons(rawGeometry, buildingLayer.extent, tileSize, transform);
      for (const polygon of polygons) {
        const seed = hashNumbers(feature.id ?? hashNumbers(sourceTile.x, sourceTile.y, index), 0x424c4447);
        const area = rawArea;
        const fallbackHeight = Math.max(
          6,
          Math.min(45, 6 + ((seed >>> 8) % 1000) / 1000 * 27 + Math.min(12, Math.sqrt(area) * 0.09)),
        );
        const bottom = Math.max(0, finiteNumber(feature.properties.render_min_height) ?? 0);
        const declaredTop = finiteNumber(feature.properties.render_height)
          ?? finiteNumber(feature.properties.height);
        const top = declaredTop === null
          ? bottom + fallbackHeight
          : Math.max(bottom + 3, Math.min(600, declaredTop));
        appendExtrudedPolygon(buildings, polygon, bottom, top, buildingColor(seed));
        buildingCount += 1;
      }
    }
  }

  const transportation = vectorTile.layers.transportation;
  if (transportation) {
    for (let index = 0; index < transportation.length; index += 1) {
      const feature = transportation.feature(index);
      if (feature.type !== 2) continue;
      const properties = feature.properties;
      const access = String(properties.access ?? '');
      if (access === 'private' || access === 'no' || access === 'restricted') continue;
      if (!isPublicRoadClass(properties.class)) continue;
      const roadClass: PublicRoadClass = properties.class;
      const layer = finiteNumber(properties.layer) ?? 0;
      const brunnel = String(properties.brunnel ?? '');
      const flags = (properties.oneway === 1 || properties.oneway === -1 || properties.oneway === 'yes'
        ? ROAD_FLAG_ONEWAY
        : 0)
        | (brunnel === 'bridge' ? ROAD_FLAG_BRIDGE : 0)
        | (brunnel === 'tunnel' ? ROAD_FLAG_TUNNEL : 0);
      const width = roadWidth(roadClass, properties.lanes);
      const y = roadElevation(roadClass, layer);
      const featureId = feature.id === undefined
        ? hashNumbers(tile.x, tile.y, index, ROAD_CLASS_IDS[roadClass])
        : feature.id >>> 0;
      const lines = prepareLines(feature.loadGeometry(), transportation.extent, tileSize, transform);
      for (const line of lines) {
        street.addRoad(line, width, ROAD_CLASS_IDS[roadClass], layer, y);
        appendRoadRibbon(roads, centerlines, line, width, y, roadColor(roadClass), tileSize, {
          width,
          layer,
          classId: ROAD_CLASS_IDS[roadClass],
          flags,
          featureId,
        });
      }
    }
  }

  const waterLayer = vectorTile.layers.water;
  if (waterLayer) {
    for (let index = 0; index < waterLayer.length; index += 1) {
      const feature = waterLayer.feature(index);
      if (feature.type !== 3) continue;
      for (const polygon of preparePolygons(feature.loadGeometry(), waterLayer.extent, tileSize, transform)) {
        appendTopPolygon(water, polygon, -0.06, [0.24, 0.42, 0.56]);
      }
    }
  }

  const addLandLayer = (layerName: 'park' | 'landcover'): void => {
    const layer = vectorTile.layers[layerName];
    if (!layer) return;
    for (let index = 0; index < layer.length; index += 1) {
      const feature = layer.feature(index);
      if (feature.type !== 3) continue;
      const color = landColor(feature.properties.class, feature.properties.subclass);
      const y = layerName === 'park' ? -0.025 : -0.05;
      for (const polygon of preparePolygons(feature.loadGeometry(), layer.extent, tileSize, transform)) {
        appendTopPolygon(parks, polygon, y, color);
        const className = String(feature.properties.class ?? feature.properties.subclass ?? '');
        if (layerName === 'park' || /wood|grass|forest/.test(className)) {
          street.addPark(polygon, hashNumbers(feature.id ?? index, layerName === 'park' ? 17 : 31));
        }
      }
    }
  };
  addLandLayer('landcover');
  addLandLayer('park');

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
    source: 'live',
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
