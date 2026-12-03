import { describe, expect, it } from 'vitest';
import { OneEuroFilter } from '../src/input/oneEuro';
import { Calibration, computeHomography, applyHomography, isValidQuad, medianPoint, DEFAULT_QUAD, type Quad } from '../src/input/calibration';

function rng(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

describe('OneEuroFilter', () => {
  it('passes a constant signal through unchanged', () => {
    const f = new OneEuroFilter(1, 0.5);
    for (let i = 0; i < 100; i++) expect(f.filter(0.42, i / 30)).toBeCloseTo(0.42, 10);
  });

  it('reduces jitter on a stationary noisy signal', () => {
    const f = new OneEuroFilter(1, 4);
    const r = rng(7);
    let rawVar = 0, filtVar = 0;
    for (let i = 0; i < 300; i++) {
      const noise = (r() - 0.5) * 0.02;
      const y = f.filter(0.5 + noise, i / 30);
      if (i > 30) {
        rawVar += noise * noise;
        filtVar += (y - 0.5) ** 2;
      }
    }
    expect(filtVar).toBeLessThan(rawVar * 0.25);
  });

  it('tracks a fast move with little lag (speed-adaptive cutoff)', () => {
    const adaptive = new OneEuroFilter(1, 4);
    const fixed = new OneEuroFilter(1, 0);
    let a = 0, b = 0;
    for (let i = 0; i <= 10; i++) {
      const x = i * 0.05; // 1.5 units/s ramp
      a = adaptive.filter(x, i / 30);
      b = fixed.filter(x, i / 30);
    }
    expect(Math.abs(0.5 - a)).toBeLessThan(Math.abs(0.5 - b));
    expect(Math.abs(0.5 - a)).toBeLessThan(0.08);
  });

  it('handles duplicate timestamps without NaN', () => {
    const f = new OneEuroFilter();
    f.filter(1, 0);
    expect(Number.isFinite(f.filter(2, 0))).toBe(true);
  });
});

describe('calibration mapping', () => {
  const quad: Quad = [
    { x: 0.35, y: 0.3 },
    { x: 0.65, y: 0.28 },
    { x: 0.68, y: 0.62 },
    { x: 0.33, y: 0.6 },
  ];

  it('maps the four calibrated corners onto the four screen corners', () => {
    const c = new Calibration(quad);
    const out = { x: 0, y: 0 };
    const expected = [[-1, 1], [1, 1], [1, -1], [-1, -1]];
    quad.forEach((p, i) => {
      c.map(p.x, p.y, out, 1, 0);
      expect(out.x).toBeCloseTo(expected[i][0], 6);
      expect(out.y).toBeCloseTo(expected[i][1], 6);
    });
  });

  it('maps the centre of a rectangle to the screen centre and is monotonic', () => {
    const c = new Calibration(DEFAULT_QUAD);
    const out = { x: 0, y: 0 };
    c.map(0.5, 0.45, out);
    expect(out.x).toBeCloseTo(0, 6);
    expect(out.y).toBeCloseTo(0, 6);
    c.map(0.6, 0.45, out);
    expect(out.x).toBeGreaterThan(0);
    c.map(0.5, 0.3, out);
    expect(out.y).toBeGreaterThan(0); // image y down → screen y up
  });

  it('clamps beyond the box and applies sensitivity around the centre', () => {
    const c = new Calibration(DEFAULT_QUAD);
    const out = { x: 0, y: 0 };
    c.map(0.0, 0.0, out, 1, 0.04);
    expect(out.x).toBe(-1.04);
    expect(out.y).toBe(1.04);
    c.map(0.6, 0.45, out, 1);
    const base = out.x;
    c.map(0.6, 0.45, out, 1.5);
    expect(out.x).toBeCloseTo(base * 1.5, 6);
  });

  it('rejects degenerate or self-intersecting quads and keeps the previous mapping', () => {
    const c = new Calibration(quad);
    const bow: Quad = [quad[0], quad[2], quad[1], quad[3]];
    expect(isValidQuad(bow)).toBe(false);
    expect(c.setQuad(bow)).toBe(false);
    const tiny: Quad = [{ x: 0.5, y: 0.5 }, { x: 0.51, y: 0.5 }, { x: 0.51, y: 0.51 }, { x: 0.5, y: 0.51 }];
    expect(c.setQuad(tiny)).toBe(false);
    expect(c.quad[0].x).toBeCloseTo(0.35);
  });

  it('homography round-trips arbitrary points', () => {
    const H = computeHomography(quad, DEFAULT_QUAD)!;
    const Hi = computeHomography(DEFAULT_QUAD, quad)!;
    const p = { x: 0, y: 0 };
    applyHomography(H, 0.5, 0.45, p);
    applyHomography(Hi, p.x, p.y, p);
    expect(p.x).toBeCloseTo(0.5, 6);
    expect(p.y).toBeCloseTo(0.45, 6);
  });

  it('medianPoint ignores outliers', () => {
    const m = medianPoint([{ x: 0.5, y: 0.5 }, { x: 0.51, y: 0.49 }, { x: 0.49, y: 0.5 }, { x: 0.95, y: 0.05 }, { x: 0.5, y: 0.51 }])!;
    expect(m.x).toBeCloseTo(0.5, 2);
    expect(m.y).toBeCloseTo(0.5, 2);
  });
});
