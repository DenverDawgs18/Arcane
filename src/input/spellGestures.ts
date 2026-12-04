// Spell gestures: turns the per-frame GestureState stream into discrete spell gestures
// (pinch taps, swipes, flicks, slams, circles, two-hand holds) plus continuous ward state.
// Pure and timestamp-driven so it can be unit-tested with synthetic trajectories.

import type { GestureState, HandGesture, Pose } from './types';
import type { GestureThresholds } from '../settings';
import { DEFAULT_THRESHOLDS } from '../settings';

export type SpellGestureId =
  | 'pinchTap' // Firebolt
  | 'pinchPull' // Leech Life
  | 'swipe' // Wave of Flame (open palm, sideways)
  | 'flickUp' // Frost Lance (pointing, upward flick)
  | 'slamDown' // Thunderclap (fist, downward slam)
  | 'circle' // Sigil of Warding (draw a circle with the index finger)
  | 'palmsTogether' // Mending Light
  | 'fistsTogether' // Ironbark
  | 'push' // Gale (both palms pushed at the camera)
  | 'palmsRaised' // Starfall
  | 'meditate'; // off-hand fist raised and held

export type HoldId = 'palmsTogether' | 'fistsTogether' | 'palmsRaised' | 'meditate';

export const HOLD_TIME: Record<HoldId, number> = {
  palmsTogether: 0.8,
  fistsTogether: 0.8,
  palmsRaised: 1.0,
  meditate: 1.5,
};

export interface SpellGestureEvent {
  id: SpellGestureId;
  t: number;
}

interface Sample {
  t: number;
  tipX: number;
  tipY: number;
  wristX: number;
  wristY: number;
  pose: Pose;
  raw: Pose;
  ext0: number;
}

const HIST = 90; // ~3 s at 30 fps
const MOTION_COOLDOWN = 0.55;
/** Seconds a two-hand hold survives one hand dropping out of tracking. */
const HOLD_GRACE = 0.3;
/** Starfall needs the hands apart (palms together up high is still Mending Light). */
const STARFALL_APART = 0.2;
const MEDITATE_Y = 0.5; // off-hand fist must be raised above mid-frame (shoulder height)

class Track {
  buf: Sample[] = [];
  push(g: HandGesture, t: number): void {
    this.buf.push({
      t,
      tipX: g.fingertip.x,
      tipY: g.fingertip.y,
      wristX: g.wrist.x,
      wristY: g.wrist.y,
      pose: g.pose,
      raw: g.rawPose,
      ext0: g.extension[0],
    });
    if (this.buf.length > HIST) this.buf.shift();
  }
  clear(): void {
    this.buf.length = 0;
  }
  /** Samples within the last `win` seconds (oldest first). */
  window(now: number, win: number): Sample[] {
    let i = this.buf.length;
    while (i > 0 && now - this.buf[i - 1].t <= win + 1e-6) i--;
    return this.buf.slice(i);
  }
}

function fraction(s: Sample[], ok: (x: Sample) => boolean): number {
  if (!s.length) return 0;
  let n = 0;
  for (const x of s) if (ok(x)) n++;
  return n / s.length;
}

function pathLength(s: Sample[], key: 'tip' | 'wrist'): number {
  let L = 0;
  for (let i = 1; i < s.length; i++) {
    const a = s[i - 1], b = s[i];
    L += key === 'tip' ? Math.hypot(b.tipX - a.tipX, b.tipY - a.tipY) : Math.hypot(b.wristX - a.wristX, b.wristY - a.wristY);
  }
  return L;
}

export class SpellGestureDetector {
  /** Gestures recognized since the consumer last drained them. */
  events: SpellGestureEvent[] = [];
  /** 0..1 progress of each hold gesture (for UI rings). */
  readonly holds: Record<HoldId, number> = { palmsTogether: 0, fistsTogether: 0, palmsRaised: 0, meditate: 0 };
  /** 0..1 while a pinch is held (Firebolt "charge" feedback). */
  pinchHold = 0;
  ward = false;
  holyWard = false;
  /** Palms held together right now (Mending Light channels while this is true). */
  channel = false;
  /** Seconds the current ward has been up (resets on lowering). */
  wardSince = -1;

  private aim = new Track();
  private off = new Track();
  private lastT = -1;
  private cooldownUntil = -Infinity;
  private holdLatched: Record<HoldId, boolean> = { palmsTogether: false, fistsTogether: false, palmsRaised: false, meditate: false };
  private pinchStart = -1;
  private bothSeenAt = -Infinity;
  private pinchMaxSize = 0;
  private pinchPulled = false;

  reset(): void {
    this.events.length = 0;
    this.aim.clear();
    this.off.clear();
    this.pinchStart = -1;
    this.pinchPulled = false;
    for (const k of Object.keys(this.holds) as HoldId[]) {
      this.holds[k] = 0;
      this.holdLatched[k] = false;
    }
  }

  private emit(id: SpellGestureId, t: number): void {
    this.events.push({ id, t });
  }

  /** Feed one tracking frame. `g.t` is in ms. */
  update(g: GestureState, th: GestureThresholds = DEFAULT_THRESHOLDS): void {
    const t = g.t / 1000;
    const dt = this.lastT < 0 ? 0 : Math.min(0.2, Math.max(0, t - this.lastT));
    this.lastT = t;
    const A = g.aim, O = g.off;

    if (A.present) this.aim.push(A, t);
    else this.aim.clear();
    if (O.present) this.off.push(O, t);
    else this.off.clear();

    // --- wards (continuous) ------------------------------------------------------------------
    const palm = (h: HandGesture) => h.present && h.pose === 'open' && h.palmFacing;
    const ward = palm(A) || palm(O);
    if (ward && !this.ward) this.wardSince = t;
    if (!ward) this.wardSince = -1;
    this.ward = ward;
    this.holyWard = palm(A) && palm(O);

    // --- pinch: tap (release) or pull (hand drawn back toward the body) -----------------------
    if (A.present && A.pose === 'pinch') {
      if (this.pinchStart < 0) {
        this.pinchStart = t;
        this.pinchMaxSize = A.palmSize;
        this.pinchPulled = false;
      }
      this.pinchMaxSize = Math.max(this.pinchMaxSize, A.palmSize);
      this.pinchHold = Math.min(1, (t - this.pinchStart) / 0.25);
      if (!this.pinchPulled && t - this.pinchStart > 0.12 && A.palmSize < this.pinchMaxSize * 0.8) {
        this.pinchPulled = true;
        this.emit('pinchPull', t);
        this.cooldownUntil = t + MOTION_COOLDOWN;
      }
    } else if (this.pinchStart >= 0) {
      const held = t - this.pinchStart;
      if (!this.pinchPulled && held >= 0.1 && held < 4) this.emit('pinchTap', t);
      this.pinchStart = -1;
      this.pinchHold = 0;
    }

    // --- motion gestures on the aiming hand ---------------------------------------------------
    if (A.present && t >= this.cooldownUntil && this.pinchStart < 0) this.detectMotion(t);

    // --- two-hand push (Gale) -----------------------------------------------------------------
    if (g.push) {
      this.emit('push', t);
      this.cooldownUntil = t + MOTION_COOLDOWN;
    }

    // --- holds ----------------------------------------------------------------------------------
    const both = A.present && O.present;
    // Two-hand holds ride out brief tracking dropouts (common near the frame edge): while a
    // hand has been missing for less than HOLD_GRACE, progress is frozen instead of decaying.
    if (both) this.bothSeenAt = t;
    const graced = !both && t - this.bothSeenAt < HOLD_GRACE;
    const dist = both ? Math.hypot(A.wrist.x - O.wrist.x, A.wrist.y - O.wrist.y) : 9;
    const isOpen = (h: HandGesture) => h.pose === 'open' || h.rawPose === 'open';
    // Raised hands are often clipped by the top of the frame: 3 of 4 fingers straight will do.
    const isOpenish = (h: HandGesture) => isOpen(h) || (h.pose !== 'fist' && h.extension.filter((e) => e > 0.55).length >= 3);
    const isFist = (h: HandGesture) => h.pose === 'fist';
    // "Raised" = both wrists in the upper part of the frame. Above the head is out of shot on most
    // laptop webcams, so beside the head counts.
    const high = th.raisedY + 0.18;
    const raised = both && A.wrist.y < high && O.wrist.y < high;
    const apart = dist >= STARFALL_APART;
    this.twoHand('palmsRaised', both && isOpenish(A) && isOpenish(O) && raised && apart, graced, dt, t);
    const together = both && isOpen(A) && isOpen(O) && dist < 0.3 && !(raised && apart);
    this.channel = together || (graced && this.channel);
    this.twoHand('palmsTogether', together, graced, dt, t);
    this.twoHand('fistsTogether', both && isFist(A) && isFist(O) && dist < 0.3 && !raised, graced, dt, t);
    // Meditate ends your turn, so it must be deliberate: a resting or half-curled off hand reads
    // as a fist all the time. Require the fist raised to shoulder height, and drop progress fast.
    const fistUp = O.present && isFist(O) && O.wrist.y < MEDITATE_Y && !(A.present && isFist(A));
    this.hold('meditate', fistUp, dt, t, 6);
  }

  private twoHand(id: HoldId, active: boolean, graced: boolean, dt: number, t: number): void {
    if (graced && this.holds[id] > 0) return; // freeze through a short dropout
    this.hold(id, active, dt, t);
  }

  private hold(id: HoldId, active: boolean, dt: number, t: number, decay = 1.5): void {
    if (!active) {
      // Decay rather than snap to zero so one dropped frame doesn't reset progress.
      this.holds[id] = Math.max(0, this.holds[id] - dt * decay);
      if (this.holds[id] === 0) this.holdLatched[id] = false;
      return;
    }
    if (this.holdLatched[id]) return;
    this.holds[id] = Math.min(1, this.holds[id] + dt / HOLD_TIME[id]);
    if (this.holds[id] >= 1) {
      this.holdLatched[id] = true;
      this.holds[id] = 0;
      this.emit(id, t);
    }
  }

  private detectMotion(t: number): void {
    const track = this.aim;
    const fast = track.window(t, 0.3);
    if (fast.length >= 3) {
      const a = fast[0], b = fast[fast.length - 1];
      const wdx = b.wristX - a.wristX, wdy = b.wristY - a.wristY;
      const tdy = b.tipY - a.tipY, tdx = b.tipX - a.tipX;
      // Swipe: open palm moving sideways.
      if (Math.abs(wdx) >= 0.17 && Math.abs(wdy) <= 0.6 * Math.abs(wdx) && fraction(fast, (s) => s.raw === 'open' || s.pose === 'open') >= 0.6) {
        return this.motion('swipe', t);
      }
      // Flick up: pointing finger snapped upward, in a fairly straight line.
      if (
        tdy <= -0.14 &&
        Math.abs(tdx) <= 0.7 * Math.abs(tdy) &&
        Math.abs(tdy) / Math.max(1e-6, pathLength(fast, 'tip')) > 0.85 &&
        fraction(fast, (s) => s.pose === 'point' || s.raw === 'point') >= 0.6
      ) {
        return this.motion('flickUp', t);
      }
      // Slam: fist driven downward.
      if (wdy >= 0.15 && Math.abs(wdx) <= 0.7 * wdy && fraction(fast, (s) => s.pose === 'fist' || s.raw === 'fist') >= 0.6) {
        return this.motion('slamDown', t);
      }
    }
    // Circle: index fingertip sweeping ≥ ~300° around its centroid.
    const slow = track.window(t, 2.2);
    if (slow.length >= 12 && fraction(slow, (s) => s.pose === 'point' || s.raw === 'point' || s.ext0 > 0.7) >= 0.7) {
      let cx = 0, cy = 0;
      for (const s of slow) {
        cx += s.tipX;
        cy += s.tipY;
      }
      cx /= slow.length;
      cy /= slow.length;
      let sum = 0, rSum = 0, rMin = Infinity, rMax = 0;
      let prev = Math.atan2(slow[0].tipY - cy, slow[0].tipX - cx);
      for (const s of slow) {
        const r = Math.hypot(s.tipX - cx, s.tipY - cy);
        rSum += r;
        rMin = Math.min(rMin, r);
        rMax = Math.max(rMax, r);
        const a = Math.atan2(s.tipY - cy, s.tipX - cx);
        let d = a - prev;
        if (d > Math.PI) d -= 2 * Math.PI;
        if (d < -Math.PI) d += 2 * Math.PI;
        sum += d;
        prev = a;
      }
      const rMean = rSum / slow.length;
      if (Math.abs(sum) >= 5.0 && rMean >= 0.03 && rMin > rMean * 0.25 && rMax < rMean * 2.6) return this.motion('circle', t);
    }
  }

  private motion(id: SpellGestureId, t: number): void {
    this.emit(id, t);
    this.cooldownUntil = t + MOTION_COOLDOWN;
    this.aim.clear();
  }
}
