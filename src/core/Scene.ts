import * as THREE from 'three';

export class WorldScene {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(54, 1, 0.2, 4_200);
  readonly renderer: THREE.WebGLRenderer;
  readonly ground: THREE.Mesh;

  constructor(container: HTMLElement) {
    this.scene.background = new THREE.Color(0xcbd2d5);
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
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

    this.resize();
  }

  resize(): void {
    const width = window.innerWidth;
    const height = window.innerHeight;
    this.camera.aspect = width / Math.max(1, height);
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
  }

  render(): void {
    this.renderer.render(this.scene, this.camera);
  }
}
