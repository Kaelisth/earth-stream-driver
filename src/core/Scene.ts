import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { Atmosphere, type AtmospherePreset } from '../visuals/Atmosphere';

export class WorldScene {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(54, 1, 0.2, 4_200);
  readonly renderer: THREE.WebGLRenderer;
  readonly ground: THREE.Mesh;
  readonly atmosphere: Atmosphere;

  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private outputPass: OutputPass | null = null;
  private bloomSupported = false;
  private bloomEnabled = false;

  constructor(container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.info.autoReset = false;
    this.renderer.domElement.tabIndex = 0;
    this.renderer.domElement.setAttribute('aria-label', '三维城市驾驶视图，使用 WASD 或方向键驾驶');
    container.appendChild(this.renderer.domElement);

    const hemisphere = new THREE.HemisphereLight(0xe5edf2, 0x65665f, 2.15);
    this.scene.add(hemisphere);
    const sun = new THREE.DirectionalLight(0xfff3df, 2.65);
    sun.position.set(-450, 900, 350);
    this.scene.add(sun);

    const groundGeometry = new THREE.PlaneGeometry(12_000, 12_000);
    groundGeometry.rotateX(-Math.PI / 2);
    const groundMaterial = new THREE.MeshStandardMaterial({ color: 0xb7bbb7, roughness: 1 });
    this.ground = new THREE.Mesh(groundGeometry, groundMaterial);
    this.ground.position.y = -0.1;
    this.ground.name = 'infinite-reference-ground';
    this.scene.add(this.ground);
    this.atmosphere = new Atmosphere(this.scene, this.renderer, hemisphere, sun, groundMaterial);

    this.bloomSupported = this.renderer.capabilities.isWebGL2
      && this.renderer.extensions.has('EXT_color_buffer_float');
    if (this.bloomSupported) {
      this.composer = new EffectComposer(this.renderer);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.bloomPass = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.32, 0.55, 1.05);
      this.composer.addPass(this.bloomPass);
      this.outputPass = new OutputPass();
      this.composer.addPass(this.outputPass);
      this.bloomEnabled = true;
    }
    this.setQuality(false);
  }

  setQuality(fast: boolean): void {
    this.bloomEnabled = this.bloomSupported && !fast;
    this.renderer.setPixelRatio(fast ? 1 : Math.min(window.devicePixelRatio, 1.5));
    this.resize();
  }

  setAtmosphere(preset: AtmospherePreset): void {
    this.atmosphere.setPreset(preset);
  }

  resize(): void {
    const width = window.innerWidth;
    const height = window.innerHeight;
    this.camera.aspect = width / Math.max(1, height);
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
    this.composer?.setSize(width, height);
  }

  render(): void {
    this.renderer.info.reset();
    if (this.bloomEnabled && this.composer) this.composer.render();
    else this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    this.atmosphere.dispose();
    this.bloomPass?.dispose();
    this.outputPass?.dispose();
    this.composer?.renderTarget1.dispose();
    this.composer?.renderTarget2.dispose();
    this.composer?.dispose();
    this.ground.geometry.dispose();
    (this.ground.material as THREE.Material).dispose();
    this.renderer.renderLists.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
