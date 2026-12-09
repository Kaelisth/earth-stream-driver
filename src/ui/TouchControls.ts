import type { TestVehicle } from '../vehicle/TestVehicle';

function required<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing touch control #${id}`);
  return element as T;
}

export class TouchControls {
  private readonly vehicle: TestVehicle;
  private readonly joystick = required<HTMLDivElement>('drive-joystick');
  private readonly knob = required<HTMLSpanElement>('drive-knob');
  private readonly boostButton = required<HTMLButtonElement>('boost-button');
  private readonly handbrakeButton = required<HTMLButtonElement>('handbrake-button');
  private joystickPointer: number | null = null;
  private joystickRect: DOMRect | null = null;
  private readonly boostPointers = new Set<number>();
  private readonly handbrakePointers = new Set<number>();
  private boostKeyActive = false;

  constructor(vehicle: TestVehicle) {
    this.vehicle = vehicle;
    this.joystick.addEventListener('pointerdown', this.onJoystickDown);
    this.joystick.addEventListener('pointermove', this.onJoystickMove);
    this.joystick.addEventListener('pointerup', this.onJoystickUp);
    this.joystick.addEventListener('pointercancel', this.onJoystickUp);
    this.joystick.addEventListener('lostpointercapture', this.onJoystickUp);
    this.boostButton.addEventListener('pointerdown', this.onBoostDown);
    this.boostButton.addEventListener('pointerup', this.onBoostUp);
    this.boostButton.addEventListener('pointercancel', this.onBoostUp);
    this.boostButton.addEventListener('lostpointercapture', this.onBoostUp);
    this.boostButton.addEventListener('keydown', this.onBoostKeyDown);
    this.boostButton.addEventListener('keyup', this.onBoostKeyUp);
    this.boostButton.addEventListener('blur', this.onBoostBlur);
    this.boostButton.addEventListener('contextmenu', this.preventContextMenu);
    this.handbrakeButton.addEventListener('pointerdown', this.onHandbrakeDown);
    this.handbrakeButton.addEventListener('pointerup', this.onHandbrakeUp);
    this.handbrakeButton.addEventListener('pointercancel', this.onHandbrakeUp);
    this.handbrakeButton.addEventListener('lostpointercapture', this.onHandbrakeUp);
    this.handbrakeButton.addEventListener('contextmenu', this.preventContextMenu);
    this.joystick.addEventListener('contextmenu', this.preventContextMenu);
    window.addEventListener('blur', this.onWindowBlur);
  }

  dispose(): void {
    this.joystick.removeEventListener('pointerdown', this.onJoystickDown);
    this.joystick.removeEventListener('pointermove', this.onJoystickMove);
    this.joystick.removeEventListener('pointerup', this.onJoystickUp);
    this.joystick.removeEventListener('pointercancel', this.onJoystickUp);
    this.joystick.removeEventListener('lostpointercapture', this.onJoystickUp);
    this.boostButton.removeEventListener('pointerdown', this.onBoostDown);
    this.boostButton.removeEventListener('pointerup', this.onBoostUp);
    this.boostButton.removeEventListener('pointercancel', this.onBoostUp);
    this.boostButton.removeEventListener('lostpointercapture', this.onBoostUp);
    this.boostButton.removeEventListener('keydown', this.onBoostKeyDown);
    this.boostButton.removeEventListener('keyup', this.onBoostKeyUp);
    this.boostButton.removeEventListener('blur', this.onBoostBlur);
    this.boostButton.removeEventListener('contextmenu', this.preventContextMenu);
    this.handbrakeButton.removeEventListener('pointerdown', this.onHandbrakeDown);
    this.handbrakeButton.removeEventListener('pointerup', this.onHandbrakeUp);
    this.handbrakeButton.removeEventListener('pointercancel', this.onHandbrakeUp);
    this.handbrakeButton.removeEventListener('lostpointercapture', this.onHandbrakeUp);
    this.handbrakeButton.removeEventListener('contextmenu', this.preventContextMenu);
    this.joystick.removeEventListener('contextmenu', this.preventContextMenu);
    window.removeEventListener('blur', this.onWindowBlur);
    this.reset();
  }

  private readonly onJoystickDown = (event: PointerEvent): void => {
    if (this.joystickPointer !== null) return;
    event.preventDefault();
    this.joystickPointer = event.pointerId;
    this.joystickRect = this.joystick.getBoundingClientRect();
    this.joystick.setPointerCapture(event.pointerId);
    this.joystick.classList.add('is-active');
    this.updateJoystick(event);
  };

  private readonly onJoystickMove = (event: PointerEvent): void => {
    if (event.pointerId !== this.joystickPointer) return;
    event.preventDefault();
    this.updateJoystick(event);
  };

  private readonly onJoystickUp = (event: PointerEvent): void => {
    if (event.pointerId !== this.joystickPointer) return;
    this.joystickPointer = null;
    this.joystickRect = null;
    this.joystick.classList.remove('is-active');
    this.knob.style.transform = 'translate3d(0, 0, 0)';
    this.vehicle.setTouchInput(0, 0);
  };

  private updateJoystick(event: PointerEvent): void {
    if (!this.joystickRect) return;
    const rect = this.joystickRect;
    const radius = rect.width * 0.34;
    let x = (event.clientX - (rect.left + rect.width / 2)) / radius;
    let y = (event.clientY - (rect.top + rect.height / 2)) / radius;
    const rawLength = Math.hypot(x, y);
    if (rawLength > 1) {
      x /= rawLength;
      y /= rawLength;
    }
    const length = Math.min(1, Math.hypot(x, y));
    if (length < 0.1) {
      this.knob.style.transform = 'translate3d(0, 0, 0)';
      this.vehicle.setTouchInput(0, 0);
      return;
    }
    const scaledLength = (length - 0.1) / 0.9;
    const scale = scaledLength / Math.max(length, 0.0001);
    x *= scale;
    y *= scale;
    this.knob.style.transform = `translate3d(${x * radius}px, ${y * radius}px, 0)`;
    this.vehicle.setTouchInput(-y, x);
  }

  private readonly onBoostDown = (event: PointerEvent): void => {
    event.preventDefault();
    this.boostPointers.add(event.pointerId);
    this.boostButton.setPointerCapture(event.pointerId);
    this.boostButton.focus({ preventScroll: true });
    this.syncBoost();
  };

  private readonly onBoostUp = (event: PointerEvent): void => {
    this.boostPointers.delete(event.pointerId);
    this.syncBoost();
  };

  private readonly onBoostKeyDown = (event: KeyboardEvent): void => {
    if (event.code !== 'Space' && event.code !== 'Enter') return;
    event.preventDefault();
    this.boostKeyActive = true;
    this.syncBoost();
  };

  private readonly onBoostKeyUp = (event: KeyboardEvent): void => {
    if (event.code !== 'Space' && event.code !== 'Enter') return;
    event.preventDefault();
    this.boostKeyActive = false;
    this.syncBoost();
  };

  private readonly onBoostBlur = (): void => {
    this.boostKeyActive = false;
    this.syncBoost();
  };

  private readonly onWindowBlur = (): void => this.reset();
  private readonly preventContextMenu = (event: Event): void => event.preventDefault();

  private readonly onHandbrakeDown = (event: PointerEvent): void => {
    event.preventDefault();
    this.handbrakePointers.add(event.pointerId);
    this.handbrakeButton.setPointerCapture(event.pointerId);
    this.syncHandbrake();
  };

  private readonly onHandbrakeUp = (event: PointerEvent): void => {
    this.handbrakePointers.delete(event.pointerId);
    this.syncHandbrake();
  };

  private syncHandbrake(): void {
    const active = this.handbrakePointers.size > 0;
    this.vehicle.setTouchHandbrake(active);
    this.handbrakeButton.classList.toggle('is-active', active);
    this.handbrakeButton.setAttribute('aria-pressed', String(active));
  }

  private syncBoost(): void {
    const active = this.boostPointers.size > 0 || this.boostKeyActive;
    this.vehicle.setTouchHighSpeed(active);
    this.boostButton.classList.toggle('is-active', active);
    this.boostButton.setAttribute('aria-pressed', String(active));
  }

  private reset(): void {
    this.joystickPointer = null;
    this.joystickRect = null;
    this.boostPointers.clear();
    this.handbrakePointers.clear();
    this.boostKeyActive = false;
    this.joystick.classList.remove('is-active');
    this.knob.style.transform = 'translate3d(0, 0, 0)';
    this.vehicle.setTouchInput(0, 0);
    this.syncBoost();
    this.syncHandbrake();
  }
}
