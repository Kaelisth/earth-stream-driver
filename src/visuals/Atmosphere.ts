import * as THREE from 'three';

export type AtmospherePreset = 'night' | 'dusk' | 'day';

interface PresetDefinition {
  background: number;
  skyTop: number;
  skyHorizon: number;
  ground: number;
  hemisphereSky: number;
  hemisphereGround: number;
  hemisphereIntensity: number;
  sunColor: number;
  sunIntensity: number;
  environmentIntensity: number;
  exposure: number;
  fogDensity: number;
  nightFactor: number;
}

const PRESETS: Record<AtmospherePreset, PresetDefinition> = {
  night: {
    background: 0x060a12, skyTop: 0x07101f, skyHorizon: 0x283044, ground: 0x1a2430,
    hemisphereSky: 0x8298bc, hemisphereGround: 0x1b202b, hemisphereIntensity: 1.45,
    sunColor: 0x8fa7ff, sunIntensity: 0.7, environmentIntensity: 0.6,
    exposure: 1.12, fogDensity: 0.0038, nightFactor: 1,
  },
  dusk: {
    background: 0x5e4b55, skyTop: 0x394966, skyHorizon: 0xd08468, ground: 0x4a4140,
    hemisphereSky: 0xffc49a, hemisphereGround: 0x3a3030, hemisphereIntensity: 1.25,
    sunColor: 0xffa35c, sunIntensity: 1.65, environmentIntensity: 0.56,
    exposure: 1, fogDensity: 0.0032, nightFactor: 0.38,
  },
  day: {
    background: 0xb8cfdb, skyTop: 0x78a9d0, skyHorizon: 0xdde6e8, ground: 0xa6ada7,
    hemisphereSky: 0xddeeff, hemisphereGround: 0x737a70, hemisphereIntensity: 2.05,
    sunColor: 0xfff2dd, sunIntensity: 2.75, environmentIntensity: 0.78,
    exposure: 1.06, fogDensity: 0.0026, nightFactor: 0,
  },
};

export class Atmosphere {
  readonly nightFactor = { value: 1 };
  preset: AtmospherePreset = 'night';

  private readonly scene: THREE.Scene;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly hemisphere: THREE.HemisphereLight;
  private readonly sun: THREE.DirectionalLight;
  private readonly groundMaterial: THREE.MeshStandardMaterial;
  private readonly environmentScene = new THREE.Scene();
  private readonly skyMaterial: THREE.ShaderMaterial;
  private readonly pmrem: THREE.PMREMGenerator;
  private environmentTarget: THREE.WebGLRenderTarget | null = null;

  constructor(
    scene: THREE.Scene,
    renderer: THREE.WebGLRenderer,
    hemisphere: THREE.HemisphereLight,
    sun: THREE.DirectionalLight,
    groundMaterial: THREE.MeshStandardMaterial,
  ) {
    this.scene = scene;
    this.renderer = renderer;
    this.hemisphere = hemisphere;
    this.sun = sun;
    this.groundMaterial = groundMaterial;
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.pmrem.compileCubemapShader();
    this.skyMaterial = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        topColor: { value: new THREE.Color() },
        horizonColor: { value: new THREE.Color() },
      },
      vertexShader: `varying vec3 vDirection;
        void main() {
          vDirection = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `uniform vec3 topColor;
        uniform vec3 horizonColor;
        varying vec3 vDirection;
        void main() {
          float h = smoothstep(-0.12, 0.75, vDirection.y);
          gl_FragColor = vec4(mix(horizonColor, topColor, h), 1.0);
        }`,
    });
    const sky = new THREE.Mesh(new THREE.SphereGeometry(500, 24, 12), this.skyMaterial);
    this.environmentScene.add(sky);
    const cityMaterial = new THREE.MeshBasicMaterial({ color: 0x10131b });
    for (let index = 0; index < 18; index += 1) {
      const angle = index / 18 * Math.PI * 2;
      const height = 8 + (index % 5) * 5;
      const building = new THREE.Mesh(new THREE.BoxGeometry(9, height, 9), cityMaterial);
      building.position.set(Math.cos(angle) * 75, height / 2 - 4, Math.sin(angle) * 75);
      this.environmentScene.add(building);
    }
    this.setPreset('night');
  }

  setPreset(preset: AtmospherePreset): void {
    this.preset = preset;
    const definition = PRESETS[preset];
    this.nightFactor.value = definition.nightFactor;
    this.scene.background = new THREE.Color(definition.background);
    this.scene.fog = new THREE.FogExp2(definition.background, definition.fogDensity);
    this.scene.environmentIntensity = definition.environmentIntensity;
    this.renderer.toneMappingExposure = definition.exposure;
    this.hemisphere.color.setHex(definition.hemisphereSky);
    this.hemisphere.groundColor.setHex(definition.hemisphereGround);
    this.hemisphere.intensity = definition.hemisphereIntensity;
    this.sun.color.setHex(definition.sunColor);
    this.sun.intensity = definition.sunIntensity;
    this.groundMaterial.color.setHex(definition.ground);
    this.skyMaterial.uniforms.topColor.value.setHex(definition.skyTop);
    this.skyMaterial.uniforms.horizonColor.value.setHex(definition.skyHorizon);
    this.environmentScene.background = new THREE.Color(definition.background);
    this.environmentTarget?.dispose();
    this.environmentTarget = this.pmrem.fromScene(this.environmentScene, 0.025, 0.1, 600);
    this.scene.environment = this.environmentTarget.texture;
  }

  dispose(): void {
    this.environmentTarget?.dispose();
    this.environmentTarget = null;
    this.scene.environment = null;
    this.pmrem.dispose();
    this.environmentScene.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      object.geometry.dispose();
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      for (const material of materials) material.dispose();
    });
  }
}
