// Merges hand gestures and keyboard/mouse into one InputIntent stream.
// Tracking frames arrive asynchronously (~30 fps); the game polls once per render frame (60 fps).
// Edges (push, pause) are latched until consumed, and the reticle is extrapolated between
// tracking frames so aiming stays smooth.

import { Calibration, type Quad } from './calibration';
import { GestureRecognizer } from './gestures';
import type { FrameSource } from './handTracker';
import { LandmarkRecorder } from './replay';
import { SpellGestureDetector, type SpellGestureId } from './spellGestures';
import { emptyIntent, type GestureState, type InputIntent, type LandmarkFrame, type Vec2 } from './types';
import type { Settings } from '../settings';
import { storage } from '../settings';

/** Linear extrapolation between tracking samples + exponential smoothing at render rate. */
export class ReticlePredictor {
  private t0 = 0;
  private t1 = 0;
  private p0: Vec2 = { x: 0, y: 0 };
  private p1: Vec2 = { x: 0, y: 0 };
  private v: Vec2 = { x: 0, y: 0 };
  private hasSample = 0;
  readonly out: Vec2 = { x: 0, y: 0 };
  private lastNow = 0;

  push(x: number, y: number, t: number): void {
    this.p0.x = this.p1.x;
    this.p0.y = this.p1.y;
    this.t0 = this.t1;
    this.p1.x = x;
    this.p1.y = y;
    this.t1 = t;
    this.hasSample = Math.min(2, this.hasSample + 1);
    if (this.hasSample === 2 && this.t1 > this.t0) {
      const dt = (this.t1 - this.t0) / 1000;
      const vx = (this.p1.x - this.p0.x) / dt;
      const vy = (this.p1.y - this.p0.y) / dt;
      this.v.x += (vx - this.v.x) * 0.6;
      this.v.y += (vy - this.v.y) * 0.6;
    }
    if (this.hasSample === 1) {
      this.out.x = x;
      this.out.y = y;
    }
  }

  reset(): void {
    this.hasSample = 0;
    this.v.x = this.v.y = 0;
  }

  sample(now: number): Vec2 {
    if (!this.hasSample) return this.out;
    // Extrapolate at most ~2 tracking frames ahead, damped, so a dropped frame doesn't overshoot.
    const ahead = Math.min(Math.max(0, now - this.t1), 50) / 1000;
    const tx = this.p1.x + this.v.x * ahead * 0.85;
    const ty = this.p1.y + this.v.y * ahead * 0.85;
    const dt = this.lastNow ? Math.min(0.1, (now - this.lastNow) / 1000) : 0.016;
    this.lastNow = now;
    const k = 1 - Math.exp(-dt * 30);
    this.out.x += (tx - this.out.x) * k;
    this.out.y += (ty - this.out.y) * k;
    return this.out;
  }
}

const CAL_KEY = 'arcane.calibration.v1';

export class InputManager {
  readonly intent: InputIntent = emptyIntent();
  readonly recognizer = new GestureRecognizer();
  readonly calibration = new Calibration();
  readonly recorder = new LandmarkRecorder();
  readonly predictor = new ReticlePredictor();
  readonly spells = new SpellGestureDetector();
  source: FrameSource | null = null;
  /** Called for every raw tracking frame (calibration UI, preview). */
  frameListeners: ((frame: LandmarkFrame, g: GestureState) => void)[] = [];
  lastFrame: LandmarkFrame | null = null;
  /** True once any hand has been seen. Enables hand-lost slow-mo. */
  handsEverSeen = false;
  /** Hands mode can be suspended (e.g. keyboard-only play). */
  handsEnabled = true;

  // Mouse / keyboard state
  private mouse: Vec2 = { x: 0, y: 0 };
  private mouseDown = false;
  private mouseMovedAt = -Infinity;
  private keys = new Set<string>();
  private pendingGestures: SpellGestureId[] = [];
  private pendingSlot: number | null = null;
  private pendingPause = false;
  private prevFire = false;
  private aimNdc: Vec2 = { x: 0, y: 0 };
  /** Raw (unfiltered) fingertip mapped to NDC, for the debug overlay. */
  readonly rawAimNdc: Vec2 = { x: 0, y: 0 };
  readonly filteredAimNdc: Vec2 = { x: 0, y: 0 };
  private aimLostSince = 0;
  private offLostSince = 0;

  constructor(private settings: Settings, target: HTMLElement) {
    this.loadCalibration();
    this.applySettings();
    target.addEventListener('pointermove', (e) => {
      const r = target.getBoundingClientRect();
      this.mouse.x = ((e.clientX - r.left) / r.width) * 2 - 1;
      this.mouse.y = -(((e.clientY - r.top) / r.height) * 2 - 1);
      this.mouseMovedAt = performance.now();
    });
    target.addEventListener('pointerdown', (e) => {
      if (e.button === 0) {
        this.mouseDown = true;
        this.mouseMovedAt = performance.now();
      }
    });
    window.addEventListener('pointerup', (e) => {
      if (e.button === 0) this.mouseDown = false;
    });
    window.addEventListener('blur', () => {
      this.mouseDown = false;
      this.keys.clear();
    });
    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      this.keys.add(e.code);
      const m = /^(?:Digit|Numpad)([1-9])$/.exec(e.code);
      if (m) this.pendingSlot = Number(m[1]);
      if (e.code === 'Escape') this.pendingPause = true;
      if (e.code === 'Space') e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
  }

  applySettings(): void {
    this.recognizer.aimHand = this.settings.handedness === 'right' ? 'Right' : 'Left';
  }

  setSource(src: FrameSource): void {
    this.source?.stop();
    this.source = src;
    src.onFrame = (f) => this.onTrackingFrame(f);
  }

  get gesture(): GestureState {
    return this.recognizer.state;
  }

  get handsTracking(): boolean {
    return this.handsEnabled && this.source !== null;
  }

  private onTrackingFrame(frame: LandmarkFrame): void {
    this.lastFrame = frame;
    this.recorder.push(frame);
    const aspect = this.source?.aspect ?? 4 / 3;
    const g = this.recognizer.update(frame, aspect, this.settings.thresholds);
    if (frame.hands.length) this.handsEverSeen = true;
    this.spells.update(g, this.settings.thresholds);
    for (const ev of this.spells.events) this.pendingGestures.push(ev.id);
    this.spells.events.length = 0;
    if (g.pause) this.pendingPause = true;
    const a = g.aim;
    if (a.present) {
      const sens = this.settings.aimSensitivity;
      this.calibration.map(a.aimFiltered.x, a.aimFiltered.y, this.filteredAimNdc, sens);
      this.calibration.map(a.aimRaw.x, a.aimRaw.y, this.rawAimNdc, sens);
      this.predictor.push(this.filteredAimNdc.x, this.filteredAimNdc.y, frame.t);
    }
    for (const l of this.frameListeners) l(frame, g);
  }

  saveCalibration(quad: Quad): boolean {
    const ok = this.calibration.setQuad(quad);
    if (ok) {
      storage.set(CAL_KEY, JSON.stringify(quad));
      this.predictor.reset();
    }
    return ok;
  }

  private loadCalibration(): void {
    const raw = storage.get(CAL_KEY);
    if (!raw) return;
    try {
      this.calibration.setQuad(JSON.parse(raw) as Quad);
    } catch {
      /* ignore */
    }
  }

  get hasSavedCalibration(): boolean {
    return storage.get(CAL_KEY) !== null;
  }

  /** Build this frame's intent. Call once per render frame. */
  poll(now: number): InputIntent {
    const it = this.intent;
    const g = this.recognizer.state;
    const handsOn = this.handsTracking && this.handsEverSeen;
    const mouseRecent = now - this.mouseMovedAt < 1500 || this.mouseDown;
    const aimHand = handsOn && g.aim.present;

    if (aimHand && !mouseRecent) {
      const p = this.predictor.sample(now);
      this.aimNdc.x = p.x;
      this.aimNdc.y = p.y;
      it.source = 'hands';
      it.aimActive = true;
    } else if (mouseRecent || !handsOn) {
      this.aimNdc.x = this.mouse.x;
      this.aimNdc.y = this.mouse.y;
      it.source = this.mouseMovedAt > -Infinity ? 'mouse' : 'none';
      it.aimActive = this.mouseMovedAt > -Infinity;
    } else {
      // Hand lost: hold the reticle where it was.
      it.source = 'hands';
      it.aimActive = false;
    }
    it.aim.x = this.aimNdc.x;
    it.aim.y = this.aimNdc.y;

    const handFire = handsOn && g.aim.present && g.aim.pose === 'pinch';
    const fire = this.mouseDown || handFire;
    it.firePressed = fire && !this.prevFire;
    it.fireReleased = !fire && this.prevFire;
    it.fireHeld = fire;
    this.prevFire = fire;

    const hw = handsOn && this.spells.holyWard;
    it.holyWard = this.keys.has('KeyQ') || hw;
    it.ward = it.holyWard || this.keys.has('Space') || (handsOn && this.spells.ward);
    it.gestures.length = 0;
    it.gestures.push(...this.pendingGestures);
    this.pendingGestures.length = 0;
    it.castSlot = this.pendingSlot;
    this.pendingSlot = null;
    it.pause = this.pendingPause;
    this.pendingPause = false;
    it.pauseProgress = handsOn ? g.pauseProgress : 0;

    // Hand loss (only meaningful when playing with hands and not currently using the mouse).
    if (handsOn && !mouseRecent) {
      if (g.aim.present) this.aimLostSince = 0;
      else if (!this.aimLostSince) this.aimLostSince = now;
      if (g.off.present) this.offLostSince = 0;
      else if (!this.offLostSince) this.offLostSince = now;
      it.aimHandLost = this.aimLostSince > 0 && now - this.aimLostSince > 150;
      it.offHandLost = this.offLostSince > 0 && now - this.offLostSince > 250;
      it.handLost = (it.aimHandLost ? 0.65 : 0) + (it.offHandLost ? 0.35 : 0);
    } else {
      it.aimHandLost = it.offHandLost = false;
      it.handLost = 0;
    }
    return it;
  }

  /** Clear latched edges (e.g. when switching screens). */
  flushEdges(): void {
    this.pendingPause = false;
    this.pendingGestures.length = 0;
    this.pendingSlot = null;
    this.spells.reset();
  }
}
