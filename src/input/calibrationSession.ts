// "Point at each corner" calibration as a small time-driven state machine (UI-agnostic).

import { DEFAULT_QUAD, isValidQuad, medianPoint, type Quad } from './calibration';
import type { HandGesture, Vec2 } from './types';

export const CORNER_TIME = 2.5; // seconds per corner → 10 s total
const SETTLE = 0.55; // ignore samples while the player moves to the new corner
const EARLY_SAMPLES = 22; // ~0.75 s of steady pointing lets us move on early
const STEADY_SPREAD = 0.025;
/** Pull corners slightly inward so reaching the screen edge never needs a full stretch. */
const INSET = 0.92;

export class CalibrationSession {
  corner = 0;
  private cornerT = 0;
  private samples: Vec2[] = [];
  private captured: (Vec2 | null)[] = [null, null, null, null];
  done = false;
  /** 0..1 progress of the current corner's capture. */
  cornerProgress = 0;
  totalTime = 0;
  /** Final quad (valid once done). */
  quad: Quad = DEFAULT_QUAD;
  /** How many corners actually came from the player (vs defaults). */
  measured = 0;

  update(dt: number, hand: HandGesture): void {
    if (this.done) return;
    this.cornerT += dt;
    this.totalTime += dt;
    const usable = hand.present && (hand.pose === 'point' || hand.rawPose === 'point' || hand.extension[0] > 0.6);
    if (this.cornerT > SETTLE && usable) this.samples.push({ x: hand.aimRaw.x, y: hand.aimRaw.y });
    const recent = this.samples.slice(-EARLY_SAMPLES);
    const steady = recent.length >= EARLY_SAMPLES && spread(recent) < STEADY_SPREAD;
    this.cornerProgress = Math.min(1, Math.max(this.samples.length / EARLY_SAMPLES, (this.cornerT - SETTLE) / (CORNER_TIME - SETTLE)));
    if (steady || this.cornerT >= CORNER_TIME) this.capture(steady ? recent : this.samples.slice(-EARLY_SAMPLES * 2));
  }

  private capture(pts: Vec2[]): void {
    this.captured[this.corner] = pts.length >= 5 ? medianPoint(pts) : null;
    this.samples = [];
    this.cornerT = 0;
    this.cornerProgress = 0;
    this.corner++;
    if (this.corner >= 4) this.finish();
  }

  /** Skip whatever is left, keeping measured corners. */
  finish(): void {
    this.done = true;
    const got = this.captured.filter(Boolean).length;
    this.measured = got;
    let quad: Quad;
    if (got === 4) quad = this.captured as Quad;
    else if (got >= 2) {
      // Fill missing corners from the measured ones' bounding box.
      const pts = this.captured.filter(Boolean) as Vec2[];
      const minX = Math.min(...pts.map((p) => p.x)), maxX = Math.max(...pts.map((p) => p.x));
      const minY = Math.min(...pts.map((p) => p.y)), maxY = Math.max(...pts.map((p) => p.y));
      const box: Quad = [{ x: minX, y: minY }, { x: maxX, y: minY }, { x: maxX, y: maxY }, { x: minX, y: maxY }];
      quad = this.captured.map((c, i) => c ?? box[i]) as Quad;
    } else quad = DEFAULT_QUAD;
    const cx = (quad[0].x + quad[1].x + quad[2].x + quad[3].x) / 4;
    const cy = (quad[0].y + quad[1].y + quad[2].y + quad[3].y) / 4;
    const inset = quad.map((p) => ({ x: cx + (p.x - cx) * INSET, y: cy + (p.y - cy) * INSET })) as Quad;
    this.quad = isValidQuad(inset) ? inset : DEFAULT_QUAD;
    if (this.quad === DEFAULT_QUAD) this.measured = 0;
  }
}

function spread(pts: Vec2[]): number {
  let mx = 0, my = 0;
  for (const p of pts) {
    mx += p.x;
    my += p.y;
  }
  mx /= pts.length;
  my /= pts.length;
  let s = 0;
  for (const p of pts) s = Math.max(s, Math.hypot(p.x - mx, p.y - my));
  return s;
}
