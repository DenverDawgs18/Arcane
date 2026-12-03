// Synthetic hand landmark generator. Builds anatomically plausible 21-point hands from a
// high-level description (which fingers are curled, pinch gap, position, size). Used by unit
// tests, the demo recording generator and the replay pipeline smoke test.

import type { HandLabel, Landmark, RawHand } from './types';

export type FingerState = 'extended' | 'curled' | 'half' | number[];

export interface SynthHandSpec {
  index?: FingerState;
  middle?: FingerState;
  ring?: FingerState;
  pinky?: FingerState;
  thumb?: 'extended' | 'tucked';
  /** If set, the thumb tip is placed this far (palm units) from the index tip. */
  pinchGap?: number;
  /** Centre of the wrist in image coords (unmirrored). */
  x?: number;
  y?: number;
  /** Palm size (wrist → middle MCP) in image-height units. */
  scale?: number;
  /** In-plane rotation, radians (0 = fingers up). */
  roll?: number;
  /** Tilt the palm away from the camera, radians (0 = palm faces camera). */
  pitch?: number;
  aspect?: number;
  handedness?: HandLabel;
  /** Uniform noise amplitude in palm units. */
  noise?: number;
  seed?: number;
}

type V3 = [number, number, number];

const BENDS: Record<'extended' | 'curled' | 'half', number[]> = {
  extended: [0.05, 0.05, 0.03],
  half: [0.55, 0.75, 0.4],
  curled: [1.2, 1.7, 1.0],
};

// Palm-plane layout (palm units, x right, y down, z toward camera is negative).
const MCPS: V3[] = [
  [-0.32, -0.95, 0],
  [0, -1.0, 0],
  [0.28, -0.95, 0],
  [0.52, -0.85, 0],
];
const LENGTHS = [
  [0.45, 0.27, 0.2],
  [0.5, 0.3, 0.22],
  [0.46, 0.28, 0.2],
  [0.36, 0.22, 0.18],
];

function norm(v: V3): V3 {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

function add(a: V3, b: V3, s = 1): V3 {
  return [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
}

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function fingerChain(i: number, state: FingerState): V3[] {
  const bends = Array.isArray(state) ? state : BENDS[state];
  const mcp = MCPS[i];
  const d = norm(mcp); // straight direction: wrist → MCP
  const c: V3 = [0, 0, -1]; // toward the camera
  const pts: V3[] = [mcp];
  let ang = 0;
  let p = mcp;
  for (let s = 0; s < 3; s++) {
    ang += bends[s];
    const dir: V3 = [d[0] * Math.cos(ang) + c[0] * Math.sin(ang), d[1] * Math.cos(ang) + c[1] * Math.sin(ang), d[2] * Math.cos(ang) + c[2] * Math.sin(ang)];
    p = add(p, dir, LENGTHS[i][s]);
    pts.push(p);
  }
  return pts; // mcp, pip, dip, tip
}

/** Build hand landmarks in palm units (before placement in the image). */
export function buildHandLocal(spec: SynthHandSpec): V3[] {
  const out: V3[] = new Array(21);
  out[0] = [0, 0, 0];
  const states: FingerState[] = [
    spec.index ?? 'extended',
    spec.middle ?? 'extended',
    spec.ring ?? 'extended',
    spec.pinky ?? 'extended',
  ];
  for (let i = 0; i < 4; i++) {
    const chain = fingerChain(i, states[i]);
    for (let k = 0; k < 4; k++) out[5 + i * 4 + k] = chain[k];
  }
  const cmc: V3 = [-0.3, -0.18, -0.05];
  const tmcp: V3 = [-0.55, -0.42, -0.1];
  let tip: V3;
  if (spec.pinchGap !== undefined) {
    const indexTip = out[8];
    // Approach from the thumb side and slightly in front.
    const dir = norm([-1, 0.25, -0.2]);
    tip = add(indexTip, dir, spec.pinchGap);
  } else if ((spec.thumb ?? 'extended') === 'extended') {
    tip = [-0.88, -0.82, -0.1];
  } else {
    tip = [0.02, -0.68, -0.35];
  }
  const ip: V3 = [(tmcp[0] + tip[0]) / 2 - 0.04, (tmcp[1] + tip[1]) / 2, (tmcp[2] + tip[2]) / 2 - 0.05];
  out[1] = cmc;
  out[2] = tmcp;
  out[3] = ip;
  out[4] = tip;
  return out;
}

/** Place a local hand into normalized image coordinates. */
export function synthLandmarks(spec: SynthHandSpec = {}): Landmark[] {
  const local = buildHandLocal(spec);
  const aspect = spec.aspect ?? 16 / 9;
  const s = spec.scale ?? 0.15;
  const cx = spec.x ?? 0.5;
  const cy = spec.y ?? 0.7;
  const roll = spec.roll ?? 0;
  const pitch = spec.pitch ?? 0;
  const cr = Math.cos(roll), sr = Math.sin(roll);
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  const flip = (spec.handedness ?? 'Right') === 'Right' ? -1 : 1;
  const rnd = mulberry32(spec.seed ?? 1);
  const n = spec.noise ?? 0;
  return local.map(([x0, y0, z0]) => {
    let x = x0 * flip;
    // pitch: rotate around the x axis (top of the hand tilts away from camera)
    let y = y0 * cp - z0 * sp;
    let z = y0 * sp + z0 * cp;
    if (n > 0) {
      x += (rnd() * 2 - 1) * n;
      y += (rnd() * 2 - 1) * n;
      z += (rnd() * 2 - 1) * n;
    }
    const rx = x * cr - y * sr;
    const ry = x * sr + y * cr;
    return [cx + (rx * s) / aspect, cy + ry * s, (z * s) / aspect] as Landmark;
  });
}

export function synthHand(spec: SynthHandSpec = {}): RawHand {
  return { handedness: spec.handedness ?? 'Right', score: 0.95, landmarks: synthLandmarks(spec) };
}

export const POSES = {
  open: { thumb: 'extended' } as SynthHandSpec,
  fist: { index: 'curled', middle: 'curled', ring: 'curled', pinky: 'curled', thumb: 'tucked' } as SynthHandSpec,
  point: { index: 'extended', middle: 'curled', ring: 'curled', pinky: 'curled', thumb: 'tucked' } as SynthHandSpec,
  pinch: { index: [0.35, 0.5, 0.25], middle: 'curled', ring: 'curled', pinky: 'curled', pinchGap: 0.05 } as SynthHandSpec,
};
