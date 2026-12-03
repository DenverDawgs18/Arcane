import { describe, expect, it } from 'vitest';
import { classifyFeatures, classifyLandmarks, extractFeatures, GestureRecognizer } from '../src/input/gestures';
import { POSES, synthHand, synthLandmarks, type SynthHandSpec } from '../src/input/synthHand';
import { DEFAULT_THRESHOLDS } from '../src/settings';
import type { LandmarkFrame, RawHand } from '../src/input/types';

const ASPECT = 16 / 9;
const th = DEFAULT_THRESHOLDS;

function pose(spec: SynthHandSpec) {
  return classifyLandmarks(synthLandmarks({ aspect: ASPECT, ...spec }), ASPECT).pose;
}

describe('pose classification (static fixtures)', () => {
  it('recognizes an open palm', () => {
    expect(pose(POSES.open)).toBe('open');
  });
  it('recognizes a fist', () => {
    expect(pose(POSES.fist)).toBe('fist');
  });
  it('recognizes pointing', () => {
    expect(pose(POSES.point)).toBe('point');
  });
  it('recognizes a pinch', () => {
    expect(pose(POSES.pinch)).toBe('pinch');
  });
  it('a pinch with the other fingers open is still a pinch', () => {
    expect(pose({ ...POSES.pinch, middle: 'extended', ring: 'extended', pinky: 'extended' })).toBe('pinch');
  });
  it('a fist whose thumb rests on the index finger is not a pinch', () => {
    const lm = synthLandmarks({ ...POSES.fist, aspect: ASPECT });
    const f = extractFeatures(lm, ASPECT);
    expect(f.pinchDistance).toBeLessThan(th.pinchOn); // thumb really is close to the index tip
    expect(classifyFeatures(f, th).pose).toBe('fist');
  });

  it('is invariant to hand size and position (normalized by palm size)', () => {
    for (const scale of [0.07, 0.15, 0.3]) {
      for (const [x, y] of [[0.2, 0.3], [0.8, 0.8], [0.5, 0.5]]) {
        expect(pose({ ...POSES.open, scale, x, y })).toBe('open');
        expect(pose({ ...POSES.fist, scale, x, y })).toBe('fist');
        expect(pose({ ...POSES.point, scale, x, y })).toBe('point');
        expect(pose({ ...POSES.pinch, scale, x, y })).toBe('pinch');
      }
    }
  });

  it('is invariant to in-plane rotation', () => {
    for (const roll of [-0.6, -0.3, 0.3, 0.6]) {
      expect(pose({ ...POSES.open, roll })).toBe('open');
      expect(pose({ ...POSES.fist, roll })).toBe('fist');
      expect(pose({ ...POSES.point, roll })).toBe('point');
    }
  });

  it('works for both handedness labels and survives mild noise', () => {
    for (const handedness of ['Left', 'Right'] as const) {
      for (let seed = 1; seed <= 5; seed++) {
        expect(pose({ ...POSES.open, handedness, noise: 0.03, seed })).toBe('open');
        expect(pose({ ...POSES.fist, handedness, noise: 0.03, seed })).toBe('fist');
        expect(pose({ ...POSES.point, handedness, noise: 0.03, seed })).toBe('point');
      }
    }
  });

  it('reports palm facing the camera vs edge-on', () => {
    expect(extractFeatures(synthLandmarks({ ...POSES.open, aspect: ASPECT }), ASPECT).palmFacing).toBe(true);
    expect(extractFeatures(synthLandmarks({ ...POSES.open, pitch: 1.3, aspect: ASPECT }), ASPECT).palmFacing).toBe(false);
  });

  it('extension scores are ordered: extended > half > curled', () => {
    const e = (s: SynthHandSpec) => extractFeatures(synthLandmarks({ aspect: ASPECT, ...s }), ASPECT).extension[1];
    const ext = e({ middle: 'extended' });
    const half = e({ middle: 'half' });
    const cur = e({ middle: 'curled' });
    expect(ext).toBeGreaterThan(0.9);
    expect(cur).toBeLessThan(0.1);
    expect(half).toBeGreaterThan(cur);
    expect(half).toBeLessThan(ext);
  });
});

describe('partial pinch near the threshold (hysteresis)', () => {
  const at = (gap: number, wasPinching: boolean) =>
    classifyFeatures(extractFeatures(synthLandmarks({ ...POSES.pinch, pinchGap: gap, aspect: ASPECT }), ASPECT), th, wasPinching);

  it('pinch strength increases as the gap closes', () => {
    expect(at(0.05, false).pinchStrength).toBeGreaterThan(at(0.3, false).pinchStrength);
    expect(at(0.3, false).pinchStrength).toBeGreaterThan(at(0.6, false).pinchStrength);
  });

  it('a gap between pinchOn and pinchOff does not start a pinch, but keeps one going', () => {
    // Gap is measured from tip to tip; choose the gap whose measured distance lies mid-band.
    const mid = (th.pinchOn + th.pinchOff) / 2;
    let gap = mid;
    for (let i = 0; i < 20; i++) {
      const d = extractFeatures(synthLandmarks({ ...POSES.pinch, pinchGap: gap, aspect: ASPECT }), ASPECT).pinchDistance;
      gap += mid - d;
    }
    expect(at(gap, false).pose).not.toBe('pinch');
    expect(at(gap, true).pose).toBe('pinch');
  });

  it('just under pinchOn engages, just over pinchOff releases', () => {
    const measured = (gap: number) =>
      extractFeatures(synthLandmarks({ ...POSES.pinch, pinchGap: gap, aspect: ASPECT }), ASPECT).pinchDistance;
    // Find gaps just around the thresholds.
    let lo = 0, hi = 1;
    for (let i = 0; i < 40; i++) {
      const m = (lo + hi) / 2;
      if (measured(m) < th.pinchOn - 0.01) lo = m;
      else hi = m;
    }
    expect(at(lo, false).pose).toBe('pinch');
    lo = 0; hi = 1;
    for (let i = 0; i < 40; i++) {
      const m = (lo + hi) / 2;
      if (measured(m) < th.pinchOff + 0.01) lo = m;
      else hi = m;
    }
    expect(at(hi, true).pose).not.toBe('pinch');
  });
});

// ---------------------------------------------------------------------------------------------

function frame(t: number, hands: RawHand[]): LandmarkFrame {
  return { t, hands };
}

describe('GestureRecognizer (temporal behaviour)', () => {
  it('requires a pose to persist for holdMs before switching (no flicker)', () => {
    const r = new GestureRecognizer({ aimHand: 'Right' });
    let t = 0;
    for (let i = 0; i < 5; i++) r.update(frame((t += 33), [synthHand(POSES.point)]), ASPECT);
    expect(r.state.aim.pose).toBe('point');
    // One stray "open" frame must not change the stable pose.
    r.update(frame((t += 33), [synthHand(POSES.open)]), ASPECT);
    expect(r.state.aim.rawPose).toBe('open');
    expect(r.state.aim.pose).toBe('point');
    r.update(frame((t += 33), [synthHand(POSES.point)]), ASPECT);
    expect(r.state.aim.pose).toBe('point');
    // A sustained change switches.
    for (let i = 0; i < 4; i++) r.update(frame((t += 33), [synthHand(POSES.open)]), ASPECT);
    expect(r.state.aim.pose).toBe('open');
  });

  it('pinch engages fast (half hold time)', () => {
    const r = new GestureRecognizer();
    let t = 0;
    for (let i = 0; i < 4; i++) r.update(frame((t += 33), [synthHand(POSES.point)]), ASPECT);
    r.update(frame((t += 20), [synthHand(POSES.pinch)]), ASPECT);
    r.update(frame((t += 36), [synthHand(POSES.pinch)]), ASPECT);
    expect(r.state.aim.pose).toBe('pinch');
  });

  it('assigns hands to aim/off by handedness, with configurable aim hand', () => {
    const right = synthHand({ ...POSES.point, handedness: 'Right', x: 0.3 });
    const left = synthHand({ ...POSES.open, handedness: 'Left', x: 0.7 });
    const r = new GestureRecognizer({ aimHand: 'Right' });
    for (let t = 0; t < 300; t += 33) r.update(frame(t, [left, right]), ASPECT);
    expect(r.state.aim.handedness).toBe('Right');
    expect(r.state.aim.pose).toBe('point');
    expect(r.state.off.pose).toBe('open');

    const l = new GestureRecognizer({ aimHand: 'Left' });
    for (let t = 0; t < 300; t += 33) l.update(frame(t, [left, right]), ASPECT);
    expect(l.state.aim.pose).toBe('open');
  });

  it('marks a hand as lost and keeps the off hand', () => {
    const r = new GestureRecognizer();
    let t = 0;
    for (let i = 0; i < 5; i++)
      r.update(frame((t += 33), [synthHand({ ...POSES.point, x: 0.3 }), synthHand({ ...POSES.fist, handedness: 'Left', x: 0.7 })]), ASPECT);
    r.update(frame((t += 33), [synthHand({ ...POSES.fist, handedness: 'Left', x: 0.7 })]), ASPECT);
    expect(r.state.aim.present).toBe(false);
    expect(r.state.off.present).toBe(true);
    expect(r.state.off.pose).toBe('fist');
  });

  it('pinch keeps a steady aim anchor while the fingertip moves to the thumb', () => {
    const r = new GestureRecognizer();
    let t = 0;
    for (let i = 0; i < 6; i++) r.update(frame((t += 33), [synthHand({ ...POSES.point, scale: 0.15 })]), ASPECT);
    const before = { ...r.state.aim.aimRaw };
    const tipBefore = { ...r.state.aim.fingertip };
    for (let i = 0; i < 4; i++) r.update(frame((t += 33), [synthHand({ ...POSES.pinch, scale: 0.15 })]), ASPECT);
    const tipMove = Math.hypot(r.state.aim.fingertip.x - tipBefore.x, r.state.aim.fingertip.y - tipBefore.y);
    const anchorMove = Math.hypot(r.state.aim.aimRaw.x - before.x, r.state.aim.aimRaw.y - before.y);
    expect(tipMove).toBeGreaterThan(0.01);
    expect(anchorMove).toBeLessThan(tipMove * 0.35);
  });

  it('detects a two-palm push from a fast increase in apparent size', () => {
    const r = new GestureRecognizer();
    let t = 0;
    const hands = (scale: number) => [
      synthHand({ ...POSES.open, handedness: 'Right', x: 0.35, y: 0.6, scale }),
      synthHand({ ...POSES.open, handedness: 'Left', x: 0.65, y: 0.6, scale }),
    ];
    for (let i = 0; i < 10; i++) {
      r.update(frame((t += 33), hands(0.12)), ASPECT);
      expect(r.state.push).toBe(false);
    }
    let pushed = 0;
    for (let i = 0; i < 6; i++) {
      r.update(frame((t += 33), hands(0.12 * (1 + 0.08 * (i + 1)))), ASPECT);
      if (r.state.push) pushed++;
    }
    expect(pushed).toBe(1); // exactly one edge, then cooldown
  });

  it('does not push on slow approach or with fists', () => {
    const slow = new GestureRecognizer();
    let t = 0;
    for (let i = 0; i < 60; i++) {
      const s = 0.12 * (1 + 0.006 * i);
      slow.update(frame((t += 33), [synthHand({ ...POSES.open, x: 0.35, scale: s }), synthHand({ ...POSES.open, handedness: 'Left', x: 0.65, scale: s })]), ASPECT);
      expect(slow.state.push).toBe(false);
    }
    const fists = new GestureRecognizer();
    t = 0;
    for (let i = 0; i < 16; i++) {
      const s = i < 10 ? 0.12 : 0.12 * (1 + 0.1 * (i - 9));
      fists.update(frame((t += 33), [synthHand({ ...POSES.fist, x: 0.35, scale: s }), synthHand({ ...POSES.fist, handedness: 'Left', x: 0.65, scale: s })]), ASPECT);
      expect(fists.state.push).toBe(false);
    }
  });

  it('pauses after both fists are held above head height for 1 s', () => {
    const r = new GestureRecognizer();
    let t = 0;
    const up = [synthHand({ ...POSES.fist, x: 0.35, y: 0.2 }), synthHand({ ...POSES.fist, handedness: 'Left', x: 0.65, y: 0.2 })];
    let pauses = 0;
    for (let i = 0; i < 45; i++) {
      r.update(frame((t += 33), up), ASPECT);
      if (r.state.pause) pauses++;
    }
    expect(pauses).toBe(1);
    expect(r.state.pauseProgress).toBe(1);
    // Fists held low never pause.
    const low = new GestureRecognizer();
    t = 0;
    for (let i = 0; i < 45; i++) {
      low.update(frame((t += 33), [synthHand({ ...POSES.fist, x: 0.35, y: 0.75 }), synthHand({ ...POSES.fist, handedness: 'Left', x: 0.65, y: 0.75 })]), ASPECT);
      expect(low.state.pause).toBe(false);
    }
  });
});
