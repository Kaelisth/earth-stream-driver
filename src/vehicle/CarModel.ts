import * as THREE from 'three';

interface CoupeRoot extends THREE.Group {
  dispose: () => Promise<void>;
}

interface CoupeModule {
  createAsset: (namespace: typeof THREE, options: Record<string, unknown>) => Promise<CoupeRoot>;
}

export interface CarModelFrame {
  steering: number;
  braking: boolean;
  handbrake: boolean;
  speed: number;
  nightFactor: number;
}

function shadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas 2D is required for contact shadow');
  const gradient = context.createRadialGradient(64, 64, 6, 64, 64, 62);
  gradient.addColorStop(0, 'rgba(0,0,0,0.48)');
  gradient.addColorStop(0.6, 'rgba(0,0,0,0.22)');
  gradient.addColorStop(1, 'rgba(0,0,0,0)');
  context.fillStyle = gradient;
  context.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(canvas);
}

export class CarModel {
  readonly group = new THREE.Group();
  ready = false;

  private readonly placement = new THREE.Group();
  private readonly tailMaterial = new THREE.MeshStandardMaterial({
    color: 0xff1c32, emissive: 0xff1028, emissiveIntensity: 1.4, roughness: 0.32,
  });
  private readonly headlight: THREE.SpotLight;
  private readonly wheelPivots: { pivot: THREE.Group; front: boolean }[] = [];
  private readonly addedGeometries = new Set<THREE.BufferGeometry>();
  private readonly addedMaterials = new Set<THREE.Material>();
  private readonly shadowMap = shadowTexture();
  private assetRoot: CoupeRoot | null = null;
  private disposed = false;

  constructor() {
    this.group.name = 'hero-sports-coupe';
    this.placement.rotation.y = Math.PI;
    this.placement.scale.setScalar(0.85);
    this.group.add(this.placement);

    const fallbackGeometry = new THREE.BoxGeometry(1.85, 0.65, 4.1);
    const fallbackMaterial = new THREE.MeshStandardMaterial({ color: 0x273c56, metalness: 0.55, roughness: 0.3 });
    const fallback = new THREE.Mesh(fallbackGeometry, fallbackMaterial);
    fallback.position.y = 0.55;
    fallback.name = 'coupe-loading-fallback';
    this.placement.add(fallback);
    this.addedGeometries.add(fallbackGeometry);
    this.addedMaterials.add(fallbackMaterial);

    const headGeometry = new THREE.BoxGeometry(1.25, 0.14, 0.08);
    const headMaterial = new THREE.MeshStandardMaterial({
      color: 0xe9f5ff, emissive: 0xddeeff, emissiveIntensity: 3.5, roughness: 0.2,
    });
    const headlights = new THREE.Mesh(headGeometry, headMaterial);
    headlights.position.set(0, 0.65, -1.98);
    this.placement.add(headlights);
    this.addedGeometries.add(headGeometry);
    this.addedMaterials.add(headMaterial);

    const tailGeometry = new THREE.BoxGeometry(1.35, 0.14, 0.08);
    const tail = new THREE.Mesh(tailGeometry, this.tailMaterial);
    tail.position.set(0, 0.68, 1.98);
    this.placement.add(tail);
    this.addedGeometries.add(tailGeometry);
    this.addedMaterials.add(this.tailMaterial);

    this.headlight = new THREE.SpotLight(0xe6f1ff, 42, 48, 0.38, 0.58, 1.2);
    this.headlight.position.set(0, 0.8, -1.65);
    this.headlight.target.position.set(0, 0.1, -18);
    this.placement.add(this.headlight, this.headlight.target);

    const shadowGeometry = new THREE.PlaneGeometry(2.6, 4.8);
    const shadowMaterial = new THREE.MeshBasicMaterial({
      map: this.shadowMap, transparent: true, depthWrite: false,
    });
    const shadow = new THREE.Mesh(shadowGeometry, shadowMaterial);
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.025;
    this.placement.add(shadow);
    this.addedGeometries.add(shadowGeometry);
    this.addedMaterials.add(shadowMaterial);
    void this.load(fallback);
  }

  update(dt: number, frame: CarModelFrame): void {
    for (const wheel of this.wheelPivots) {
      if (wheel.front) wheel.pivot.rotation.y = frame.steering * 0.42;
      wheel.pivot.rotation.x -= frame.speed * dt / 0.34;
    }
    const brakingBoost = frame.braking || frame.handbrake ? 4.8 : 1.1;
    this.tailMaterial.emissiveIntensity = brakingBoost * (0.45 + frame.nightFactor * 0.75);
    this.headlight.intensity = 8 + frame.nightFactor * 42;
    this.headlight.visible = frame.nightFactor > 0.04;
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    this.group.removeFromParent();
    for (const geometry of this.addedGeometries) geometry.dispose();
    for (const material of this.addedMaterials) material.dispose();
    this.shadowMap.dispose();
    await this.assetRoot?.dispose();
  }

  private async load(fallback: THREE.Mesh): Promise<void> {
    try {
      const href = new URL('assets/coupe/asset.mjs', document.baseURI).href;
      const module = await import(/* @vite-ignore */ href) as CoupeModule;
      const root = await module.createAsset(THREE, { states: 'lazy', sharedResources: false });
      if (this.disposed) {
        void root.dispose();
        return;
      }
      this.assetRoot = root;
      root.traverse((object) => {
        if (!(object instanceof THREE.Mesh)) return;
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        for (const material of materials) {
          if (material instanceof THREE.MeshPhysicalMaterial) {
            material.transmission = 0;
            material.transparent = false;
            material.opacity = 1;
          }
        }
      });
      this.placement.add(root);
      this.prepareWheels(root);
      fallback.removeFromParent();
      this.ready = true;
    } catch (error) {
      console.warn('Coupe asset could not be loaded; using the fallback vehicle.', error);
    }
  }

  private prepareWheels(root: CoupeRoot): void {
    root.updateMatrixWorld(true);
    const hubs: { object: THREE.Object3D; center: THREE.Vector3 }[] = [];
    const wheelMeshes: THREE.Object3D[] = [];
    root.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      if (/^Wheel hub/i.test(object.name)) {
        hubs.push({ object, center: object.getWorldPosition(new THREE.Vector3()) });
      }
      if (/^(Wheel hub|Alloy spoke|Tyre|Tire|Rim)/i.test(object.name)) wheelMeshes.push(object);
    });

    for (const hub of hubs) {
      const pivot = new THREE.Group();
      pivot.position.copy(hub.center);
      pivot.name = hub.center.z > 0 ? 'front-wheel-pivot' : 'rear-wheel-pivot';
      root.add(pivot);
      this.wheelPivots.push({ pivot, front: hub.center.z > 0 });
      for (const object of wheelMeshes) {
        if (object === hub.object) continue;
        const position = object.getWorldPosition(new THREE.Vector3());
        if (position.distanceTo(hub.center) < 0.55) pivot.attach(object);
      }
      pivot.attach(hub.object);
    }
  }
}
