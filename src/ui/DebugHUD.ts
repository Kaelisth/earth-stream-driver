import type { TileStreamStats } from '../map/types';
import { ROAD_FLAG_BRIDGE, ROAD_FLAG_ONEWAY, ROAD_FLAG_TUNNEL } from '../map/types';
import type { VehicleRoadTelemetry } from '../vehicle/TestVehicle';
import type { AtmospherePreset } from '../visuals/Atmosphere';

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
  road: VehicleRoadTelemetry;
}

export class DebugHUD {
  private readonly button: HTMLButtonElement;
  private readonly debugButton: HTMLButtonElement;
  private readonly timeButton: HTMLButtonElement;
  private readonly wetButton: HTMLButtonElement;
  private readonly qualityButton: HTMLButtonElement;
  private readonly panel: HTMLElement;
  private readonly visibilityButton: HTMLButtonElement;
  private readonly fields = new Map<string, HTMLElement>();

  constructor() {
    this.button = this.required<HTMLButtonElement>('source-toggle');
    this.debugButton = this.required<HTMLButtonElement>('road-debug-toggle');
    this.timeButton = this.required<HTMLButtonElement>('time-toggle');
    this.wetButton = this.required<HTMLButtonElement>('wet-toggle');
    this.qualityButton = this.required<HTMLButtonElement>('quality-toggle');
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

  onRoadDebugToggle(handler: () => void): void {
    this.debugButton.addEventListener('click', () => {
      handler();
      this.debugButton.blur();
    });
  }

  onTimeToggle(handler: () => void): void {
    this.timeButton.addEventListener('click', () => handler());
  }

  onWetToggle(handler: () => void): void {
    this.wetButton.addEventListener('click', () => handler());
  }

  onQualityToggle(handler: () => void): void {
    this.qualityButton.addEventListener('click', () => handler());
  }

  setVisualState(state: { preset: AtmospherePreset; wetRoad: boolean; fast: boolean }): void {
    const presetName = state.preset === 'night' ? '深夜' : state.preset === 'dusk' ? '黄昏' : '白天';
    this.timeButton.textContent = `T ${presetName}`;
    this.wetButton.textContent = state.wetRoad ? '湿路 开' : '湿路 关';
    this.wetButton.setAttribute('aria-pressed', String(state.wetRoad));
    this.qualityButton.textContent = state.fast ? 'Fast 画质' : 'High 画质';
    this.qualityButton.setAttribute('aria-pressed', String(!state.fast));
  }

  setRoadDebugEnabled(enabled: boolean): void {
    this.debugButton.setAttribute('aria-pressed', String(enabled));
    this.debugButton.textContent = enabled ? 'B 隐藏道路边界' : 'B 道路边界';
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
    this.text('road-class', frame.road.className);
    this.text('road-layer', frame.road.layer === null ? '—' : String(frame.road.layer));
    const flags = [
      frame.road.flags & ROAD_FLAG_ONEWAY ? '单行' : '',
      frame.road.flags & ROAD_FLAG_BRIDGE ? '桥梁' : '',
      frame.road.flags & ROAD_FLAG_TUNNEL ? '隧道' : '',
    ].filter(Boolean).join(' · ');
    this.text('road-flags', flags || '普通');
    this.text('road-contact', frame.road.recovering ? '平滑回正中' : frame.road.scraping ? '贴边滑行' : '走廊内');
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
