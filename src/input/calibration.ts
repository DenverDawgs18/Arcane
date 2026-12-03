// Maps a fingertip position (mirrored image coords) to screen NDC through a calibrated quad.
// The quad comes from the player pointing at the four screen corners; a projective
// homography maps it onto the full screen so small comfortable motions cover everything.

import type { Vec2 } from './types';

/** Corners in order: top-left, top-right, bottom-right, bottom-left (image coords, y down). */
export type Quad = [Vec2, Vec2, Vec2, Vec2];

/** 3x3 homography, row-major. */
export type Mat3 = number[];

export const DEFAULT_QUAD: Quad = [
  { x: 0.3, y: 0.25 },
  { x: 0.7, y: 0.25 },
  { x: 0.7, y: 0.65 },
  { x: 0.3, y: 0.65 },
];

/** Solve Ax=b with Gaussian elimination and partial pivoting. Returns null if singular. */
function solve(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    if (Math.abs(M[piv][c]) < 1e-12) return null;
    [M[c], M[piv]] = [M[piv], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

/** Homography H such that H * src[i] ~ dst[i]. */
export function computeHomography(src: Quad, dst: Quad): Mat3 | null {
  const A: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = src[i];
    const { x: u, y: v } = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }
  const h = solve(A, b);
  if (!h) return null;
  return [...h, 1];
}

export function applyHomography(H: Mat3, x: number, y: number, out: Vec2): Vec2 {
  const w = H[6] * x + H[7] * y + H[8];
  out.x = (H[0] * x + H[1] * y + H[2]) / w;
  out.y = (H[3] * x + H[4] * y + H[5]) / w;
  return out;
}

function cross(o: Vec2, a: Vec2, b: Vec2): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

/** A usable calibration quad is convex, non-degenerate and not absurdly small. */
export function isValidQuad(q: Quad): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const c = cross(q[i], q[(i + 1) % 4], q[(i + 2) % 4]);
    if (Math.abs(c) < 1e-5) return false;
    const s = Math.sign(c);
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  const w = Math.max(q[1].x - q[0].x, q[2].x - q[3].x);
  const h = Math.max(q[3].y - q[0].y, q[2].y - q[1].y);
  return w > 0.06 && h > 0.06;
}

const NDC_QUAD: Quad = [
  { x: -1, y: 1 },
  { x: 1, y: 1 },
  { x: 1, y: -1 },
  { x: -1, y: -1 },
];

export class Calibration {
  private H: Mat3;
  quad: Quad;
  private tmp: Vec2 = { x: 0, y: 0 };

  constructor(quad: Quad = DEFAULT_QUAD) {
    this.quad = DEFAULT_QUAD;
    this.H = computeHomography(DEFAULT_QUAD, NDC_QUAD)!;
    this.setQuad(quad);
  }

  /** Returns false (keeping the previous mapping) if the quad is unusable. */
  setQuad(quad: Quad): boolean {
    if (!isValidQuad(quad)) return false;
    const H = computeHomography(quad, NDC_QUAD);
    if (!H) return false;
    this.quad = quad.map((p) => ({ x: p.x, y: p.y })) as Quad;
    this.H = H;
    return true;
  }

  /**
   * Map a mirrored-image point to NDC.
   * @param sensitivity >1 expands motion around the screen centre, <1 dampens it.
   * @param margin allow this much overshoot past the edges before clamping.
   */
  map(x: number, y: number, out: Vec2, sensitivity = 1, margin = 0.04): Vec2 {
    applyHomography(this.H, x, y, this.tmp);
    const lim = 1 + margin;
    out.x = Math.max(-lim, Math.min(lim, this.tmp.x * sensitivity));
    out.y = Math.max(-lim, Math.min(lim, this.tmp.y * sensitivity));
    return out;
  }

  toJSON(): Quad {
    return this.quad;
  }
}

/** Robust centre of a cluster of samples (per-axis median). */
export function medianPoint(samples: Vec2[]): Vec2 | null {
  if (samples.length === 0) return null;
  const xs = samples.map((s) => s.x).sort((a, b) => a - b);
  const ys = samples.map((s) => s.y).sort((a, b) => a - b);
  const m = Math.floor(samples.length / 2);
  const med = (arr: number[]) => (arr.length % 2 ? arr[m] : (arr[m - 1] + arr[m]) / 2);
  return { x: med(xs), y: med(ys) };
}
