import * as THREE from 'three';
import type { OriginManager } from '../core/OriginManager';
import type { RoadIndex } from '../map/RoadIndex';

const DEBUG_RADIUS = 130;

export class RoadDebugView {
  private readonly scene: THREE.Scene;
  private readonly roadIndex: RoadIndex;
  private readonly origin: OriginManager;
  private readonly material = new THREE.LineBasicMaterial({ vertexColors: true });
  private lines: THREE.LineSegments | null = null;
  private enabled = false;
  private lastBuild = 0;
  private lastListener: ((enabled: boolean) => void) | null = null;
  private segmentCount = 0;

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (event.code !== 'KeyB' || event.repeat) return;
    event.preventDefault();
    this.setEnabled(!this.enabled);
  };

  constructor(scene: THREE.Scene, roadIndex: RoadIndex, origin: OriginManager) {
    this.scene = scene;
    this.roadIndex = roadIndex;
    this.origin = origin;
    window.addEventListener('keydown', this.onKeyDown);
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  get visibleSegmentCount(): number {
    return this.segmentCount;
  }

  onChange(listener: (enabled: boolean) => void): void {
    this.lastListener = listener;
    listener(this.enabled);
  }

  toggle(): void {
    this.setEnabled(!this.enabled);
  }

  setEnabled(enabled: boolean): void {
    if (this.enabled === enabled) return;
    this.enabled = enabled;
    if (enabled) this.rebuild({ x: this.origin.current.x, z: this.origin.current.z }, null);
    else this.clearLines();
    this.lastListener?.(enabled);
  }

  update(position: THREE.Vector3, currentLayer: number | null, now: number, force = false): void {
    if (!this.enabled) return;
    if (!force && now - this.lastBuild < 250) return;
    this.rebuild(position, currentLayer);
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    this.clearLines();
    this.material.dispose();
    this.lastListener = null;
  }

  private rebuild(position: { x: number; z: number }, currentLayer: number | null): void {
    this.lastBuild = performance.now();
    const segments = this.roadIndex.getSegmentsNear(position, DEBUG_RADIUS);
    const positions = new Float32Array(segments.length * 6 * 3);
    const colors = new Float32Array(segments.length * 6 * 3);
    let vertex = 0;

    const write = (x: number, y: number, z: number, color: readonly [number, number, number]): void => {
      positions[vertex * 3] = x - this.origin.current.x;
      positions[vertex * 3 + 1] = y + 0.1;
      positions[vertex * 3 + 2] = z - this.origin.current.z;
      colors[vertex * 3] = color[0];
      colors[vertex * 3 + 1] = color[1];
      colors[vertex * 3 + 2] = color[2];
      vertex += 1;
    };

    for (const segment of segments) {
      const sameLayer = currentLayer === null || segment.layer === currentLayer;
      const centerColor: readonly [number, number, number] = sameLayer ? [0.95, 0.65, 0.31] : [0.5, 0.52, 0.53];
      const edgeColor: readonly [number, number, number] = sameLayer ? [0.31, 0.75, 0.84] : [0.42, 0.46, 0.47];
      const halfWidth = Math.max(0.2, segment.width / 2 - 1.02);
      const leftX = -segment.tz * halfWidth;
      const leftZ = segment.tx * halfWidth;
      write(segment.ax, segment.ay, segment.az, centerColor);
      write(segment.bx, segment.by, segment.bz, centerColor);
      write(segment.ax + leftX, segment.ay, segment.az + leftZ, edgeColor);
      write(segment.bx + leftX, segment.by, segment.bz + leftZ, edgeColor);
      write(segment.ax - leftX, segment.ay, segment.az - leftZ, edgeColor);
      write(segment.bx - leftX, segment.by, segment.bz - leftZ, edgeColor);
    }

    this.clearLines();
    this.segmentCount = segments.length;
    if (vertex === 0) return;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geometry.computeBoundingSphere();
    this.lines = new THREE.LineSegments(geometry, this.material);
    this.lines.name = 'road-corridor-debug-lines';
    this.lines.frustumCulled = false;
    this.scene.add(this.lines);
  }

  private clearLines(): void {
    if (!this.lines) return;
    this.lines.removeFromParent();
    this.lines.geometry.dispose();
    this.lines = null;
    this.segmentCount = 0;
  }
}
