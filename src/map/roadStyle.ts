import { ROAD_CLASS_IDS, type PublicRoadClass } from './types';
import type { Rgb } from '../workers/geometry';

const DEFAULT_LANES: Record<PublicRoadClass, number> = {
  motorway: 4,
  trunk: 3,
  primary: 2,
  secondary: 2,
  tertiary: 2,
  minor: 2,
  service: 1,
};

const CLASS_ORDER: PublicRoadClass[] = [
  'motorway',
  'trunk',
  'primary',
  'secondary',
  'tertiary',
  'minor',
  'service',
];

export function isPublicRoadClass(value: unknown): value is PublicRoadClass {
  return typeof value === 'string' && Object.hasOwn(ROAD_CLASS_IDS, value);
}

export function roadWidth(roadClass: PublicRoadClass, lanesValue?: unknown): number {
  const parsed = typeof lanesValue === 'number'
    ? lanesValue
    : typeof lanesValue === 'string'
      ? Number.parseFloat(lanesValue)
      : Number.NaN;
  const lanes = Number.isFinite(parsed)
    ? Math.max(1, Math.min(8, Math.round(parsed)))
    : DEFAULT_LANES[roadClass];
  return lanes * 3.25;
}

export function roadElevation(roadClass: PublicRoadClass, layer = 0, axisBias = 0): number {
  const classBias = CLASS_ORDER.indexOf(roadClass) * 0.002;
  return Math.max(0.012, 0.04 + layer * 0.05 + classBias + axisBias);
}

export function roadColor(roadClass: PublicRoadClass): Rgb {
  const brightness = roadClass === 'motorway' || roadClass === 'trunk'
    ? 0.23
    : roadClass === 'service'
      ? 0.34
      : 0.28;
  return [brightness * 0.94, brightness * 0.98, brightness];
}
