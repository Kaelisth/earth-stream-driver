import * as THREE from 'three';
import type { MeshKind } from './types';

export type TileMaterials = Record<MeshKind, THREE.MeshStandardMaterial>;

export function createTileMaterials(): TileMaterials {
  return {
    buildings: new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.93,
      metalness: 0,
      side: THREE.DoubleSide,
    }),
    roads: new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.96,
      metalness: 0,
      side: THREE.DoubleSide,
    }),
    water: new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.72,
      metalness: 0.04,
      side: THREE.DoubleSide,
    }),
    parks: new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 1,
      metalness: 0,
      side: THREE.DoubleSide,
    }),
  };
}
