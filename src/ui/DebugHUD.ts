import type { TileStreamStats } from '../map/types';

export interface HUDFrame {
  fps: number;
  drawCalls: number;
  triangles: number;
  geometries: number;
  tiles: TileStreamStats;
  lon: number;
  lat: number;
  speedKmh: number;
  sourceLabel: string;
  detail: string;
  mode: 'live' | 'mock';
  originShifts: number;
}

export class DebugHUD {
  private readonly button: HTMLButtonElement;
  private readonly panel: HTMLElement;
  private readonly visibilityButton: HTMLButtonElement;
  private readonly fields = new Map<string, HTMLElement>();

  constructor() {
    this.button = this.required<HTMLButtonElement>('source-toggle');
    this.panel = this.required<HTMLElement>('debug-panel');
    this.visibilityButton = this.required<HTMLButtonElement>('hud-toggle');
    this.visibilityButton.addEventListener('click', () => {
      this.setPanelOpen(Boolean(this.panel.hidden));
    });
    const compactByDefault = window.matchMedia('(max-width: 700px), (pointer: coarse)').matches;
    this.setPanelOpen(!compactByDefault);
    document.querySelectorAll<HTMLElement>('[data-hud]').forEach((element) => {
      this.fields.set(element.dataset.hud ?? '', element);
    });
  }

  onSourceToggle(handler: () => Promise<void>): void {
    this.button.addEventListener('click', () => {
      this.button.disabled = true;
      void handler().finally(() => {
        this.button.disabled = false;
        this.button.blur();
      });
    });
  }

  update(frame: HUDFrame): void {
    this.text('fps', frame.fps.toFixed(0));
    this.text('calls', String(frame.drawCalls));
    this.text('triangles', frame.triangles.toLocaleString('en-US'));
    this.text('geometries', String(frame.geometries));
    this.text('tiles', `${frame.tiles.visible} 可见 / ${frame.tiles.loaded} 缓存 / ${frame.tiles.inFlight} 请求`);
    const tile = frame.tiles.currentTile;
    this.text('tile-coordinate', `${tile.z}/${tile.x}/${tile.y}`);
    this.text('coordinates', `${frame.lat.toFixed(5)}, ${frame.lon.toFixed(5)}`);
    this.text('speed', `${frame.speedKmh.toFixed(1)} km/h`);
    this.text('source', frame.sourceLabel);
    this.text('origin', `${frame.originShifts} 次`);
    this.text('detail', frame.detail);
    this.button.textContent = frame.mode === 'live' ? '切换 Mock' : '切换 OSM';
    const status = document.getElementById('source-status');
    status?.classList.toggle('is-mock', frame.mode === 'mock');
  }

  private setPanelOpen(open: boolean): void {
    this.panel.hidden = !open;
    this.visibilityButton.setAttribute('aria-expanded', String(open));
    this.visibilityButton.textContent = open ? 'HUD −' : 'HUD +';
  }

  private text(key: string, value: string): void {
    const element = this.fields.get(key);
    if (element && element.textContent !== value) element.textContent = value;
  }

  private required<T extends HTMLElement>(id: string): T {
    const element = document.getElementById(id);
    if (!element) throw new Error(`Missing HUD element #${id}`);
    return element as T;
  }
}
