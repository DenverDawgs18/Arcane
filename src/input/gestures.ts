// Gesture recognition: landmarks in → GestureState out.
// Pure feature extraction + a small deterministic state machine (hysteresis, hold times,
// push / pause detection). No DOM, no globals: everything is driven by the frame timestamps,
// so it can be unit-tested with synthetic fixtures and replayed from recordings.

import { OneEuroFilter2D } from './oneEuro';
import {
  LM,
  type GestureState,
  type HandGesture,
  type HandLabel,
  type Landmark,
  type LandmarkFrame,
  type Pose,
  type RawHand,
} from './types';
import type { GestureThresholds } from '../settings';
import { DEFAULT_THRESHOLDS } from '../settings';

// ---------------------------------------------------------------------------------------------
// Feature extraction (pure)
// ---------------------------------------------------------------------------------------------

export interface HandFeatures {
  /** wrist→middle-MCP distance in 3D (aspect-corrected); the normalization unit. */
  palm: number;
  /** Apparent 2D hand size in image-height units (for push detection). */
  apparentSize: number;
  extension: [number, number, number, number];
  thumbExtension: number;
  /** Thumb tip ↔ index tip, palm units. */
  pinchDistance: number;
  /** Index tip ↔ wrist, palm units. */
  indexReach: number;
  palmFacing: boolean;
}

const FINGERS: [number, number, number, number][] = [
  [LM.INDEX_MCP, LM.INDEX_PIP, LM.INDEX_DIP, LM.INDEX_TIP],
  [LM.MIDDLE_MCP, LM.MIDDLE_PIP, LM.MIDDLE_DIP, LM.MIDDLE_TIP],
  [LM.RING_MCP, LM.RING_PIP, LM.RING_DIP, LM.RING_TIP],
  [LM.PINKY_MCP, LM.PINKY_PIP, LM.PINKY_DIP, LM.PINKY_TIP],
];

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

// Scratch buffer: 21 points * xyz, aspect-corrected. Avoids per-frame allocation.
const P = new Float64Array(63);

function load(lm: Landmark[], aspect: number): void {
  for (let i = 0; i < 21; i++) {
    const l = lm[i];
    P[i * 3] = l[0] * aspect;
    P[i * 3 + 1] = l[1];
    P[i * 3 + 2] = (l[2] ?? 0) * aspect;
  }
}

function dist(a: number, b: number): number {
  const dx = P[a * 3] - P[b * 3];
  const dy = P[a * 3 + 1] - P[b * 3 + 1];
  const dz = P[a * 3 + 2] - P[b * 3 + 2];
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

function dist2D(a: number, b: number): number {
  return Math.hypot(P[a * 3] - P[b * 3], P[a * 3 + 1] - P[b * 3 + 1]);
}

/** Angle (radians) between vectors (b - a) and (c - b): 0 when a, b, c are collinear. */
function bend(a: number, b: number, c: number): number {
  const ux = P[b * 3] - P[a * 3], uy = P[b * 3 + 1] - P[a * 3 + 1], uz = P[b * 3 + 2] - P[a * 3 + 2];
  const vx = P[c * 3] - P[b * 3], vy = P[c * 3 + 1] - P[b * 3 + 1], vz = P[c * 3 + 2] - P[b * 3 + 2];
  const lu = Math.sqrt(ux * ux + uy * uy + uz * uz);
  const lv = Math.sqrt(vx * vx + vy * vy + vz * vz);
  if (lu < 1e-9 || lv < 1e-9) return 0;
  const cos = (ux * vx + uy * vy + uz * vz) / (lu * lv);
  return Math.acos(cos < -1 ? -1 : cos > 1 ? 1 : cos);
}

/**
 * Extension score of one finger: 1 = straight, 0 = fully curled.
 * Combines joint angles (rotation-invariant) with a tip-reach ratio (robust to noisy z).
 */
function fingerExtension(mcp: number, pip: number, dip: number, tip: number): number {
  const angleSum = 0.5 * bend(LM.WRIST, mcp, pip) + bend(mcp, pip, dip) + bend(pip, dip, tip);
  const angleScore = clamp01(1 - (angleSum - 0.35) / (2.2 - 0.35));
  const dPip = dist(LM.WRIST, pip);
  const reach = dPip > 1e-9 ? dist(LM.WRIST, tip) / dPip : 1;
  const reachScore = clamp01((reach - 0.95) / (1.25 - 0.95));
  return 0.6 * angleScore + 0.4 * reachScore;
}

export function extractFeatures(lm: Landmark[], aspect: number, out?: HandFeatures): HandFeatures {
  load(lm, aspect);
  const palm = Math.max(1e-6, dist(LM.WRIST, LM.MIDDLE_MCP));
  const apparentSize =
    (dist2D(LM.WRIST, LM.INDEX_MCP) +
      dist2D(LM.WRIST, LM.PINKY_MCP) +
      dist2D(LM.INDEX_MCP, LM.PINKY_MCP) +
      dist2D(LM.WRIST, LM.MIDDLE_MCP)) /
    4;
  const f = out ?? {
    palm: 0,
    apparentSize: 0,
    extension: [0, 0, 0, 0],
    thumbExtension: 0,
    pinchDistance: 0,
    indexReach: 0,
    palmFacing: false,
  };
  f.palm = palm;
  f.apparentSize = apparentSize;
  for (let i = 0; i < 4; i++) {
    const [a, b, c, d] = FINGERS[i];
    f.extension[i] = fingerExtension(a, b, c, d);
  }
  f.thumbExtension = clamp01((dist(LM.THUMB_TIP, LM.INDEX_MCP) / palm - 0.45) / (0.85 - 0.45));
  f.pinchDistance = dist(LM.THUMB_TIP, LM.INDEX_TIP) / palm;
  f.indexReach = dist(LM.INDEX_TIP, LM.WRIST) / palm;

  // Palm normal from wrist→index MCP × wrist→pinky MCP. "Facing" = plane roughly parallel to
  // the image plane. We deliberately ignore the sign (front vs back) to stay forgiving.
  const ax = P[LM.INDEX_MCP * 3] - P[0], ay = P[LM.INDEX_MCP * 3 + 1] - P[1], az = P[LM.INDEX_MCP * 3 + 2] - P[2];
  const bx = P[LM.PINKY_MCP * 3] - P[0], by = P[LM.PINKY_MCP * 3 + 1] - P[1], bz = P[LM.PINKY_MCP * 3 + 2] - P[2];
  const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
  const nl = Math.sqrt(nx * nx + ny * ny + nz * nz);
  f.palmFacing = nl > 1e-12 && Math.abs(nz) / nl > 0.5;
  return f;
}

export interface RawClassification {
  pose: Pose;
  confidence: number;
  pinchStrength: number;
}

/** Stateless pose decision. `wasPinching` selects the release threshold (hysteresis). */
export function classifyFeatures(
  f: HandFeatures,
  th: GestureThresholds = DEFAULT_THRESHOLDS,
  wasPinching = false,
  out?: RawClassification,
): RawClassification {
  const r = out ?? { pose: 'none' as Pose, confidence: 0, pinchStrength: 0 };
  const [ix, md, rg, pk] = f.extension;
  const d = f.pinchDistance;
  const full = th.pinchOn * 0.5;
  const empty = th.pinchOff + 0.3;
  r.pinchStrength = clamp01(1 - (d - full) / (empty - full));

  const allCurled = ix < th.curl && md < th.curl && rg < th.curl && pk < th.curl;
  const pinchThresh = wasPinching ? th.pinchOff : th.pinchOn;
  // Index must still reach away from the palm: in a fist the thumb can rest on the index finger.
  if (d < pinchThresh && f.indexReach > 1.05 && !allCurled) {
    r.pose = 'pinch';
    r.confidence = 0.5 + 0.5 * clamp01((pinchThresh - d) / pinchThresh + 0.2);
    return r;
  }

  const mid = (th.curl + th.extend) / 2;
  const ext = f.extension;
  let nExt = 0;
  let nCurl = 0;
  for (let i = 0; i < 4; i++) {
    if (ext[i] > th.extend) nExt++;
    if (ext[i] < th.curl) nCurl++;
  }

  if (nExt === 4 || (nExt === 3 && nCurl === 0)) {
    let m = 1;
    for (let i = 0; i < 4; i++) m = Math.min(m, (ext[i] - th.curl) / (1 - th.curl));
    r.pose = 'open';
    r.confidence = clamp01(0.45 + 0.55 * m) * (nExt === 4 ? 1 : 0.8);
    return r;
  }

  if (ix > th.extend && md < th.curl && rg < mid && pk < mid) {
    const m = Math.min((ix - th.extend) / (1 - th.extend), (th.curl - md) / th.curl, (mid - Math.max(rg, pk)) / mid);
    r.pose = 'point';
    r.confidence = clamp01(0.5 + 0.5 * m);
    return r;
  }

  if (allCurled) {
    const m = Math.min(th.curl - ix, th.curl - md, th.curl - rg, th.curl - pk) / th.curl;
    r.pose = 'fist';
    r.confidence = clamp01(0.5 + 0.5 * m);
    return r;
  }

  r.pose = 'none';
  r.confidence = 0;
  return r;
}

/** Convenience for tests and tools: landmarks → pose in one call. */
export function classifyLandmarks(lm: Landmark[], aspect = 1, th: GestureThresholds = DEFAULT_THRESHOLDS): RawClassification {
  return classifyFeatures(extractFeatures(lm, aspect), th, false);
}

// ---------------------------------------------------------------------------------------------
// Stateful recognizer
// ---------------------------------------------------------------------------------------------

export function emptyHandGesture(): HandGesture {
  return {
    present: false,
    handedness: null,
    pose: 'none',
    rawPose: 'none',
    confidence: 0,
    pinchStrength: 0,
    pinchDistance: 1,
    fingertip: { x: 0.5, y: 0.5 },
    aimRaw: { x: 0.5, y: 0.5 },
    aimFiltered: { x: 0.5, y: 0.5 },
    wrist: { x: 0.5, y: 0.5 },
    palmSize: 0,
    sizeRate: 0,
    growth: 1,
    velocity: { x: 0, y: 0 },
    extension: [0, 0, 0, 0],
    thumbExtension: 0,
    palmFacing: false,
    lastSeen: -Infinity,
    poseSince: 0,
  };
}

const SIZE_WINDOW_MS = 350;
const SIZE_SLOTS = 32;
const LOST_RESET_MS = 400;

class HandTrack {
  readonly g: HandGesture = emptyHandGesture();
  private features: HandFeatures = extractFeatures(neutralHand(), 1);
  private raw: RawClassification = { pose: 'none', confidence: 0, pinchStrength: 0 };
  private candidate: Pose = 'none';
  private candidateSince = 0;
  private filter = new OneEuroFilter2D(1.0, 4.0, 1.0);
  // Aim anchor offset (index tip − index MCP) in palm-size units, frozen while pinching.
  private offX = 0;
  private offY = -0.9;
  private sizeT = new Float64Array(SIZE_SLOTS);
  private sizeV = new Float64Array(SIZE_SLOTS);
  private sizeHead = 0;
  private sizeCount = 0;
  private prevT = -1;
  private prevTip = { x: 0, y: 0 };
  private prevLnSize = 0;
  /** Last time the stable/raw pose was 'open' (push needs a recently open palm). */
  lastOpenT = -Infinity;

  setFilterParams(minCutoff: number, beta: number): void {
    this.filter.setParams(minCutoff, beta);
  }

  markMissing(t: number): void {
    const g = this.g;
    g.present = false;
    g.rawPose = 'none';
    g.velocity.x = g.velocity.y = 0;
    g.sizeRate = 0;
    g.growth = 1;
    if (t - g.lastSeen > LOST_RESET_MS) {
      // Long loss: forget the pose so we don't resume mid-pinch, and restart filters.
      if (g.pose !== 'none') {
        g.pose = 'none';
        g.poseSince = t;
      }
      this.candidate = 'none';
      this.filter.reset();
      this.sizeCount = 0;
      this.prevT = -1;
    }
  }

  update(hand: RawHand, t: number, aspect: number, th: GestureThresholds): void {
    const g = this.g;
    const lm = hand.landmarks;
    const f = extractFeatures(lm, aspect, this.features);
    const wasPinching = g.pose === 'pinch';
    classifyFeatures(f, th, wasPinching, this.raw);

    g.present = true;
    g.handedness = hand.handedness;
    g.lastSeen = t;
    g.rawPose = this.raw.pose;
    g.pinchStrength = this.raw.pinchStrength;
    g.pinchDistance = f.pinchDistance;
    g.extension[0] = f.extension[0];
    g.extension[1] = f.extension[1];
    g.extension[2] = f.extension[2];
    g.extension[3] = f.extension[3];
    g.thumbExtension = f.thumbExtension;
    g.palmFacing = f.palmFacing;
    g.palmSize = f.apparentSize;

    // --- pose debouncing -------------------------------------------------------------------
    const rawPose = this.raw.pose;
    if (rawPose !== this.candidate) {
      this.candidate = rawPose;
      this.candidateSince = t;
    }
    if (rawPose !== g.pose) {
      let hold = th.holdMs;
      if (rawPose === 'pinch') hold *= 0.5; // firing should feel instant
      else if (rawPose === 'none') hold *= 1.5; // dropping to "nothing" is the most common flicker
      if (t - this.candidateSince >= hold - 1e-6) {
        g.pose = rawPose;
        g.poseSince = t;
      }
    }
    g.confidence = g.pose === rawPose ? this.raw.confidence * hand.score : Math.max(0, this.raw.confidence * hand.score * 0.5);
    if (g.pose === 'open' || rawPose === 'open') this.lastOpenT = t;

    // --- positions (mirrored image space: x grows to the player's right) ---------------------
    const tip = lm[LM.INDEX_TIP];
    const mcp = lm[LM.INDEX_MCP];
    const tipX = 1 - tip[0];
    const tipY = tip[1];
    g.fingertip.x = tipX;
    g.fingertip.y = tipY;
    g.wrist.x = 1 - lm[LM.WRIST][0];
    g.wrist.y = lm[LM.WRIST][1];

    // Aim anchor: the fingertip, except while pinching (the tip travels toward the thumb,
    // which would yank the reticle). Then we use the knuckle plus the last known offset.
    const s = Math.max(1e-4, f.apparentSize);
    const curOffX = (tipX - (1 - mcp[0])) / s;
    const curOffY = (tipY - mcp[1]) / s;
    const indexUsable = g.pose !== 'pinch' && rawPose !== 'pinch' && f.extension[0] > th.curl;
    if (indexUsable) {
      // Ease rather than snap so pinch → point doesn't jump.
      this.offX += (curOffX - this.offX) * 0.5;
      this.offY += (curOffY - this.offY) * 0.5;
    }
    g.aimRaw.x = 1 - mcp[0] + this.offX * s;
    g.aimRaw.y = mcp[1] + this.offY * s;
    this.filter.filter(g.aimRaw.x, g.aimRaw.y, t / 1000, g.aimFiltered);

    // --- velocity and apparent size dynamics -------------------------------------------------
    const lnSize = Math.log(s);
    if (this.prevT >= 0 && t > this.prevT) {
      const dt = (t - this.prevT) / 1000;
      const k = Math.min(1, dt * 15);
      g.velocity.x += ((tipX - this.prevTip.x) / dt - g.velocity.x) * k;
      g.velocity.y += ((tipY - this.prevTip.y) / dt - g.velocity.y) * k;
      g.sizeRate += ((lnSize - this.prevLnSize) / dt - g.sizeRate) * k;
    }
    this.prevT = t;
    this.prevTip.x = tipX;
    this.prevTip.y = tipY;
    this.prevLnSize = lnSize;

    this.sizeT[this.sizeHead] = t;
    this.sizeV[this.sizeHead] = s;
    this.sizeHead = (this.sizeHead + 1) % SIZE_SLOTS;
    this.sizeCount = Math.min(SIZE_SLOTS, this.sizeCount + 1);
    let minSize = s;
    for (let i = 0; i < this.sizeCount; i++) {
      const idx = (this.sizeHead - 1 - i + SIZE_SLOTS) % SIZE_SLOTS;
      if (t - this.sizeT[idx] > SIZE_WINDOW_MS) break;
      if (this.sizeV[idx] < minSize) minSize = this.sizeV[idx];
    }
    g.growth = s / minSize;
  }

  /** Forget the push history so one push can't trigger twice. */
  resetGrowth(): void {
    this.sizeCount = 0;
    this.g.growth = 1;
  }
}

export interface RecognizerOptions {
  /** Which subject hand aims. */
  aimHand: HandLabel;
}

export class GestureRecognizer {
  private aimTrack = new HandTrack();
  private offTrack = new HandTrack();
  readonly state: GestureState;
  private pushCooldownUntil = -Infinity;
  private pauseStart = -1;
  private pauseLatched = false;
  /** Votes on whether the landmarker's handedness labels are mirrored relative to reality. */
  private labelVote = 0;
  aimHand: HandLabel;

  constructor(opts: RecognizerOptions = { aimHand: 'Right' }) {
    this.aimHand = opts.aimHand;
    this.state = { t: 0, aim: this.aimTrack.g, off: this.offTrack.g, push: false, pauseProgress: 0, pause: false };
  }

  setFilterParams(minCutoff: number, beta: number): void {
    this.aimTrack.setFilterParams(minCutoff, beta);
    this.offTrack.setFilterParams(minCutoff, beta);
  }

  /** True when the label vote says the landmarker reports mirrored handedness. */
  get labelsSwapped(): boolean {
    return this.labelVote < -8;
  }

  /** Decide which raw hand is the aiming hand. Exposed for tests. */
  assign(hands: RawHand[]): { aim: RawHand | null; off: RawHand | null } {
    if (hands.length === 0) return { aim: null, off: null };
    const swapped = this.labelsSwapped;
    const label = (h: RawHand): HandLabel => (swapped ? (h.handedness === 'Left' ? 'Right' : 'Left') : h.handedness);
    if (hands.length === 1) {
      return label(hands[0]) === this.aimHand ? { aim: hands[0], off: null } : { aim: null, off: hands[0] };
    }
    const [a, b] = hands;
    // Player's right side = larger mirrored x = smaller raw x.
    const aOnRight = a.landmarks[0][0] < b.landmarks[0][0];
    if (a.handedness !== b.handedness) {
      // Accumulate evidence about label orientation (clamped so it can recover).
      const rightIsOnRight = (a.handedness === 'Right') === aOnRight;
      this.labelVote = Math.max(-20, Math.min(20, this.labelVote + (rightIsOnRight ? 1 : -1)));
      return label(a) === this.aimHand ? { aim: a, off: b } : { aim: b, off: a };
    }
    // Same label on both: fall back to screen position.
    const aimIsRight = this.aimHand === 'Right';
    return aOnRight === aimIsRight ? { aim: a, off: b } : { aim: b, off: a };
  }

  update(frame: LandmarkFrame, aspect: number, th: GestureThresholds = DEFAULT_THRESHOLDS): GestureState {
    const t = frame.t;
    const st = this.state;
    st.t = t;
    st.push = false;
    st.pause = false;

    const { aim, off } = this.assign(frame.hands.slice(0, 2));
    if (aim) this.aimTrack.update(aim, t, aspect, th);
    else this.aimTrack.markMissing(t);
    if (off) this.offTrack.update(off, t, aspect, th);
    else this.offTrack.markMissing(t);

    const A = st.aim;
    const O = st.off;

    // --- two-palm push → shockwave -----------------------------------------------------------
    if (A.present && O.present && t >= this.pushCooldownUntil) {
      const openRecently = t - this.aimTrack.lastOpenT < 300 && t - this.offTrack.lastOpenT < 300;
      if (openRecently && A.growth >= th.pushGrowth && O.growth >= th.pushGrowth && A.sizeRate > 0 && O.sizeRate > 0) {
        st.push = true;
        this.pushCooldownUntil = t + 1000;
        this.aimTrack.resetGrowth();
        this.offTrack.resetGrowth();
      }
    }

    // --- both fists raised for 1 s → pause --------------------------------------------------
    const raised =
      A.present && O.present && A.pose === 'fist' && O.pose === 'fist' && A.wrist.y < th.raisedY && O.wrist.y < th.raisedY;
    if (raised) {
      if (this.pauseStart < 0) this.pauseStart = t;
      st.pauseProgress = Math.min(1, (t - this.pauseStart) / 1000);
      if (st.pauseProgress >= 1 && !this.pauseLatched) {
        st.pause = true;
        this.pauseLatched = true;
      }
    } else {
      this.pauseStart = -1;
      st.pauseProgress = 0;
      this.pauseLatched = false;
    }
    return st;
  }
}

/** A plausible open hand, used to seed feature buffers. */
function neutralHand(): Landmark[] {
  const out: Landmark[] = [];
  for (let i = 0; i < 21; i++) out.push([0.5, 0.5 - i * 0.01, 0]);
  return out;
}
