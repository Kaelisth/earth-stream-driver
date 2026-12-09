import * as THREE from 'three';
import type { StreetInstanceBatch, StreetInstancePayload } from '../map/types';

export interface StreetStats {
  lamps: number;
  trees: number;
  bushes: number;
}

function leafTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas 2D is required for foliage');
  context.clearRect(0, 0, 256, 256);
  let seed = 17;
  const random = (): number => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let index = 0; index < 90; index += 1) {
    const x = 32 + random() * 192;
    const y = 32 + random() * 192;
    const rx = 8 + random() * 18;
    const ry = 5 + random() * 13;
    context.fillStyle = `rgba(${45 + index % 35}, ${90 + index % 60}, ${35 + index % 25}, ${0.72 + random() * 0.28})`;
    context.beginPath();
    context.ellipse(x, y, rx, ry, random() * Math.PI, 0, Math.PI * 2);
    context.fill();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function canopyGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const center = new THREE.Vector3(0, 2.7, 0);
  for (let plane = 0; plane < 3; plane += 1) {
    const angle = plane / 3 * Math.PI;
    const rotation = new THREE.Euler(plane % 2 ? 0.18 : -0.18, angle, plane % 2 ? 0.12 : -0.12);
    const corners = [
      new THREE.Vector3(-1.65, 1.35, 0),
      new THREE.Vector3(1.65, 1.35, 0),
      new THREE.Vector3(1.65, -1.35, 0),
      new THREE.Vector3(-1.65, -1.35, 0),
    ].map((point) => point.applyEuler(rotation).add(center));
    const base = plane * 4;
    for (let index = 0; index < 4; index += 1) {
      const point = corners[index];
      positions.push(point.x, point.y, point.z);
      const normal = point.clone().sub(center).normalize();
      normals.push(normal.x, normal.y, normal.z);
      uvs.push(index === 0 || index === 3 ? 0 : 1, index < 2 ? 1 : 0);
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  return geometry;
}

export class StreetView {
  private readonly poleGeometry = new THREE.CylinderGeometry(0.055, 0.085, 4.2, 6).translate(0, 2.1, 0);
  private readonly headGeometry = new THREE.BoxGeometry(0.36, 0.15, 0.58).translate(0, 4.22, 0);
  private readonly glowGeometry = new THREE.CircleGeometry(3.8, 20).rotateX(-Math.PI / 2).translate(0, 0.025, 0);
  private readonly trunkGeometry = new THREE.CylinderGeometry(0.11, 0.18, 2.2, 5).translate(0, 1.1, 0);
  private readonly highCanopyGeometry = canopyGeometry();
  private readonly lowCanopyGeometry = new THREE.IcosahedronGeometry(1.55, 0).translate(0, 2.7, 0);
  private readonly bushGeometry = new THREE.IcosahedronGeometry(0.72, 0).translate(0, 0.5, 0);

  private readonly poleMaterial = new THREE.MeshStandardMaterial({ color: 0x34383d, metalness: 0.75, roughness: 0.34 });
  private readonly headMaterial = new THREE.MeshStandardMaterial({
    color: 0xffe4ad, emissive: 0xffd18a, emissiveIntensity: 3.2, roughness: 0.3,
  });
  private readonly glowMaterial = new THREE.MeshBasicMaterial({
    color: 0xffc477, transparent: true, opacity: 0.16, depthWrite: false,
  });
  private readonly trunkMaterial = new THREE.MeshStandardMaterial({ color: 0x4d3d31, roughness: 1 });
  private readonly leafMap = leafTexture();
  private readonly canopyMaterial = new THREE.MeshStandardMaterial({
    map: this.leafMap, alphaTest: 0.42, side: THREE.DoubleSide, roughness: 0.9, vertexColors: true,
  });
  private readonly fastCanopyMaterial = new THREE.MeshStandardMaterial({ roughness: 0.92, vertexColors: true });
  private readonly bushMaterial = new THREE.MeshStandardMaterial({ roughness: 1, vertexColors: true });
  private readonly instances = new Set<THREE.InstancedMesh>();
  private fast = false;

  attach(group: THREE.Group, payload: StreetInstancePayload): void {
    const counts: StreetStats = { lamps: 0, trees: 0, bushes: 0 };
    if (payload.lamps) {
      counts.lamps = payload.lamps.count;
      this.addInstances(group, this.poleGeometry, this.poleMaterial, payload.lamps);
      this.addInstances(group, this.headGeometry, this.headMaterial, payload.lamps);
      this.addInstances(group, this.glowGeometry, this.glowMaterial, payload.lamps);
    }
    if (payload.trees) {
      counts.trees = payload.trees.count;
      this.addInstances(group, this.trunkGeometry, this.trunkMaterial, payload.trees);
      const canopy = this.addInstances(
        group,
        this.fast ? this.lowCanopyGeometry : this.highCanopyGeometry,
        this.fast ? this.fastCanopyMaterial : this.canopyMaterial,
        payload.trees,
      );
      canopy.userData.canopy = true;
    }
    if (payload.bushes) {
      counts.bushes = payload.bushes.count;
      const bushes = this.addInstances(group, this.bushGeometry, this.bushMaterial, payload.bushes);
      bushes.userData.bushes = true;
      bushes.visible = !this.fast;
    }
    group.userData.streetCounts = counts;
  }

  releaseGroup(group: THREE.Group): void {
    group.traverse((object) => {
      if (object instanceof THREE.InstancedMesh) {
        object.dispose();
        this.instances.delete(object);
      }
    });
    delete group.userData.streetCounts;
  }

  setQuality(fast: boolean): void {
    this.fast = fast;
    for (const mesh of this.instances) {
      if (mesh.userData.canopy) {
        mesh.geometry = fast ? this.lowCanopyGeometry : this.highCanopyGeometry;
        mesh.material = fast ? this.fastCanopyMaterial : this.canopyMaterial;
      }
      if (mesh.userData.bushes) mesh.visible = !fast;
    }
  }

  setNightFactor(factor: number): void {
    this.headMaterial.emissiveIntensity = 0.25 + factor * 3;
    this.glowMaterial.opacity = factor * 0.16;
  }

  dispose(): void {
    for (const mesh of this.instances) mesh.dispose();
    this.instances.clear();
    const geometries = [
      this.poleGeometry, this.headGeometry, this.glowGeometry, this.trunkGeometry,
      this.highCanopyGeometry, this.lowCanopyGeometry, this.bushGeometry,
    ];
    for (const geometry of geometries) geometry.dispose();
    const materials = [
      this.poleMaterial, this.headMaterial, this.glowMaterial, this.trunkMaterial,
      this.canopyMaterial, this.fastCanopyMaterial, this.bushMaterial,
    ];
    for (const material of materials) material.dispose();
    this.leafMap.dispose();
  }

  private addInstances(
    group: THREE.Group,
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    batch: StreetInstanceBatch,
  ): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(geometry, material, batch.count);
    mesh.userData.sharedResource = true;
    const dummy = new THREE.Object3D();
    for (let index = 0; index < batch.count; index += 1) {
      const offset = index * 10;
      dummy.position.set(batch.data[offset], batch.data[offset + 1], batch.data[offset + 2]);
      dummy.scale.set(batch.data[offset + 3], batch.data[offset + 4], batch.data[offset + 5]);
      dummy.rotation.set(0, batch.data[offset + 6], 0);
      dummy.updateMatrix();
      mesh.setMatrixAt(index, dummy.matrix);
      mesh.setColorAt(index, new THREE.Color(
        batch.data[offset + 7], batch.data[offset + 8], batch.data[offset + 9],
      ));
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    group.add(mesh);
    this.instances.add(mesh);
    return mesh;
  }
}
