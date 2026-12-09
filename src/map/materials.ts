import * as THREE from 'three';
import type { MeshKind } from './types';

export type TileMaterials = Record<MeshKind, THREE.MeshStandardMaterial>;

export interface MaterialEffects {
  buildingUniforms: { uNightFactor: { value: number } };
  roadUniforms: { uWet: { value: number }; uFast: { value: number } };
  textures: THREE.Texture[];
}

function asphaltTextures(): { map: THREE.CanvasTexture; normalMap: THREE.CanvasTexture } {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas 2D is required for asphalt textures');
  const image = context.createImageData(size, size);
  const heights = new Float32Array(size * size);
  const tau = Math.PI * 2;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const index = y * size + x;
      const u = x / size;
      const v = y / size;
      const grain = Math.sin(u * tau * 47 + Math.sin(v * tau * 13))
        + Math.sin(v * tau * 61 + Math.cos(u * tau * 29));
      const broad = Math.sin(u * tau * 4) * Math.cos(v * tau * 3);
      const value = 42 + grain * 5 + broad * 3 + ((x * 17 + y * 31) % 7);
      heights[index] = grain + broad * 0.5;
      image.data[index * 4] = value * 0.9;
      image.data[index * 4 + 1] = value * 0.96;
      image.data[index * 4 + 2] = value;
      image.data[index * 4 + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = 4;

  const normalCanvas = document.createElement('canvas');
  normalCanvas.width = normalCanvas.height = size;
  const normalContext = normalCanvas.getContext('2d');
  if (!normalContext) throw new Error('Canvas 2D is required for asphalt normals');
  const normalImage = normalContext.createImageData(size, size);
  const at = (x: number, y: number): number => heights[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const index = y * size + x;
      const dx = (at(x + 1, y) - at(x - 1, y)) * 0.8;
      const dy = (at(x, y + 1) - at(x, y - 1)) * 0.8;
      const normal = new THREE.Vector3(-dx, -dy, 1).normalize();
      normalImage.data[index * 4] = (normal.x * 0.5 + 0.5) * 255;
      normalImage.data[index * 4 + 1] = (normal.y * 0.5 + 0.5) * 255;
      normalImage.data[index * 4 + 2] = (normal.z * 0.5 + 0.5) * 255;
      normalImage.data[index * 4 + 3] = 255;
    }
  }
  normalContext.putImageData(normalImage, 0, 0);
  const normalMap = new THREE.CanvasTexture(normalCanvas);
  normalMap.wrapS = normalMap.wrapT = THREE.RepeatWrapping;
  normalMap.anisotropy = 4;
  return { map, normalMap };
}

function buildingShader(material: THREE.MeshStandardMaterial, uniforms: { uNightFactor: { value: number } }): void {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uNightFactor = uniforms.uNightFactor;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vFacadePosition;\nvarying vec3 vFacadeNormal;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFacadePosition = position;\nvFacadeNormal = normal;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vFacadePosition;
        varying vec3 vFacadeNormal;
        uniform float uNightFactor;
        float facadeHash(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }
      `)
      .replace('#include <color_fragment>', `#include <color_fragment>
        if (abs(vFacadeNormal.y) > 0.5) {
          diffuseColor.rgb *= 0.56;
        } else {
          vec2 facadeCoord = abs(vFacadeNormal.x) > abs(vFacadeNormal.z)
            ? vec2(vFacadePosition.z, vFacadePosition.y)
            : vec2(vFacadePosition.x, vFacadePosition.y);
          vec2 cell = facadeCoord / vec2(2.8, 3.4);
          vec2 edge = abs(fract(cell) - 0.5);
          vec2 fw = fwidth(cell) * 1.4;
          vec2 pane = 1.0 - smoothstep(vec2(0.23), vec2(0.33) + fw, edge);
          float windowMask = pane.x * pane.y;
          float randomValue = facadeHash(floor(cell));
          float lit = step(randomValue, uNightFactor * 0.46 + 0.015);
          vec3 glass = mix(vec3(0.07, 0.1, 0.13), vec3(0.2, 0.27, 0.32), windowMask * 0.55);
          diffuseColor.rgb = mix(diffuseColor.rgb, glass, windowMask * 0.72);
          vec3 warmCool = mix(vec3(1.0, 0.68, 0.36), vec3(0.55, 0.78, 1.0), step(0.82, fract(randomValue * 7.0)));
          float emissionMask = windowMask * lit;
          diffuseColor.rgb += warmCool * emissionMask * 0.12;
          totalEmissiveRadiance += warmCool * emissionMask * 1.9;
        }
      `);
  };
  material.customProgramCacheKey = () => 'building-facade-v3';
}

function roadShader(
  material: THREE.MeshStandardMaterial,
  uniforms: { uWet: { value: number }; uFast: { value: number } },
): void {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uWet = uniforms.uWet;
    shader.uniforms.uFast = uniforms.uFast;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vRoadUv;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRoadUv = uv;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec2 vRoadUv;
        uniform float uWet;
        uniform float uFast;
        float roadHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float roadNoise(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(roadHash(i), roadHash(i + vec2(1, 0)), f.x),
                     mix(roadHash(i + vec2(0, 1)), roadHash(i + vec2(1, 1)), f.x), f.y);
        }
      `)
      .replace('#include <map_fragment>', `#include <map_fragment>
        float puddleMask = 0.0;
        if (vRoadUv.x >= 0.0) {
          float edge = smoothstep(0.36, 0.5, abs(vRoadUv.x - 0.5));
          float ruts = exp(-pow((vRoadUv.x - 0.28) * 12.0, 2.0))
            + exp(-pow((vRoadUv.x - 0.72) * 12.0, 2.0));
          diffuseColor.rgb *= 1.0 - edge * 0.2 - ruts * 0.09;
          float noiseValue = roadNoise(vRoadUv * vec2(0.32, 0.13));
          puddleMask = smoothstep(0.54, 0.68, noiseValue) * uWet * (1.0 - uFast);
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.52, 0.66, 0.78), puddleMask * 0.65);
        }
      `)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, 0.08, puddleMask);
      `)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        normal = normalize(mix(normal, normalize(vNormal), puddleMask));
      `);
  };
  material.customProgramCacheKey = () => 'wet-asphalt-v3';
}

export function createTileMaterials(): { materials: TileMaterials; effects: MaterialEffects } {
  const textures = asphaltTextures();
  const buildingUniforms = { uNightFactor: { value: 1 } };
  const roadUniforms = { uWet: { value: 1 }, uFast: { value: 0 } };
  const buildings = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.74,
    metalness: 0.08,
    side: THREE.FrontSide,
  });
  buildingShader(buildings, buildingUniforms);
  const roads = new THREE.MeshStandardMaterial({
    map: textures.map,
    normalMap: textures.normalMap,
    normalScale: new THREE.Vector2(0.62, 0.62),
    vertexColors: true,
    roughness: 0.88,
    metalness: 0.02,
    side: THREE.FrontSide,
  });
  roadShader(roads, roadUniforms);
  return {
    materials: {
      buildings,
      roads,
      water: new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.16,
        metalness: 0.08,
        side: THREE.FrontSide,
      }),
      parks: new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 1,
        metalness: 0,
        side: THREE.FrontSide,
      }),
    },
    effects: {
      buildingUniforms,
      roadUniforms,
      textures: [textures.map, textures.normalMap],
    },
  };
}
