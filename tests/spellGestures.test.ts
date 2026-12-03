import { describe, expect, it } from 'vitest';
import { GestureRecognizer } from '../src/input/gestures';
import { SpellGestureDetector, type SpellGestureId } from '../src/input/spellGestures';
import { POSES, synthHand, type SynthHandSpec } from '../src/input/synthHand';
import type { RawHand } from '../src/input/types';

const ASPECT = 4 / 3;
const FPS = 30;

/** Drive recognizer + detector with a per-frame hand generator; returns gesture ids emitted. */
function simulate(seconds: number, hands: (t: number) => RawHand[], start = 0) {
  const rec = new GestureRecognizer({ aimHand: 'Right' });
  const det = new SpellGestureDetector();
  const out: SpellGestureId[] = [];
  const wards: boolean[] = [];
  const n = Math.round(seconds * FPS);
  for (let i = 0; i < n; i++) {
    const t = start + i / FPS;
    const g = rec.update({ t: t * 1000, hands: hands(t) }, ASPECT);
    det.update(g);
    for (const e of det.events) out.push(e.id);
    det.events.length = 0;
    wards.push(det.ward);
  }
  return { out, wards, det };
}

const R = (spec: SynthHandSpec, x: number, y: number, scale = 0.13) => synthHand({ ...spec, handedness: 'Right', x, y, scale, aspect: ASPECT });
const L = (spec: SynthHandSpec, x = 0.75, y = 0.72, scale = 0.13) => synthHand({ ...spec, handedness: 'Left', x, y, scale, aspect: ASPECT });
const IDLE: SynthHandSpec = { index: 'half', middle: 'half', ring: 'half', pinky: 'half', thumb: 'tucked' };

describe('spell gestures', () => {
  it('pinch then release = pinchTap (Firebolt)', () => {
    const { out } = simulate(1.5, (t) => [R(t > 0.4 && t < 0.8 ? POSES.pinch : POSES.point, 0.35, 0.65)]);
    expect(out).toEqual(['pinchTap']);
  });

  it('pinch and pull the hand back = pinchPull (Leech), not a tap', () => {
    const { out } = simulate(1.6, (t) => {
      const pinching = t > 0.3 && t < 1.1;
      const k = Math.min(1, Math.max(0, (t - 0.5) / 0.3));
      return [R(pinching ? POSES.pinch : POSES.point, 0.35, 0.65, 0.14 * (1 - 0.3 * k))];
    });
    expect(out).toEqual(['pinchPull']);
  });

  it('open palm swept sideways = swipe (Wave of Flame)', () => {
    const { out } = simulate(1.4, (t) => {
      const k = Math.min(1, Math.max(0, (t - 0.4) / 0.25));
      return [R(POSES.open, 0.55 - 0.3 * k, 0.65)];
    });
    expect(out).toEqual(['swipe']);
  });

  it('pointing finger flicked upward = flickUp (Frost Lance)', () => {
    const { out } = simulate(1.4, (t) => {
      const k = Math.min(1, Math.max(0, (t - 0.4) / 0.2));
      return [R(POSES.point, 0.35, 0.8 - 0.22 * k)];
    });
    expect(out).toEqual(['flickUp']);
  });

  it('fist slammed down = slamDown (Thunderclap)', () => {
    const { out } = simulate(1.4, (t) => {
      const k = Math.min(1, Math.max(0, (t - 0.4) / 0.2));
      return [R(POSES.fist, 0.35, 0.45 + 0.25 * k)];
    });
    expect(out).toEqual(['slamDown']);
  });

  it('drawing a circle with the index finger = circle (Sigil), with no stray flicks', () => {
    const { out } = simulate(2.6, (t) => {
      const a = Math.max(0, t - 0.3) * Math.PI * 2 * 0.75; // 0.75 rev/s
      return [R(POSES.point, 0.36 + Math.cos(a) * 0.08, 0.66 + Math.sin(a) * 0.08)];
    });
    expect(out).toContain('circle');
    expect(out.filter((g) => g !== 'circle')).toEqual([]);
  });

  it('slow drift does not trigger motion gestures', () => {
    const { out } = simulate(3, (t) => [R(t % 1 < 0.5 ? POSES.point : POSES.open, 0.3 + t * 0.03, 0.6 + t * 0.02), L(IDLE)]);
    expect(out).toEqual([]);
  });

  it('palms together held = palmsTogether (Mending Light), once per hold', () => {
    const { out } = simulate(2.5, () => [R(POSES.open, 0.44, 0.65), L(POSES.open, 0.56, 0.65)]);
    expect(out).toEqual(['palmsTogether']);
  });

  it('fists together held = fistsTogether (Ironbark)', () => {
    const { out } = simulate(1.5, () => [R(POSES.fist, 0.44, 0.65), L(POSES.fist, 0.56, 0.65)]);
    expect(out).toEqual(['fistsTogether']);
  });

  it('both palms raised high = palmsRaised (Starfall), not palmsTogether', () => {
    const { out } = simulate(1.6, () => [R(POSES.open, 0.35, 0.2), L(POSES.open, 0.65, 0.2)]);
    expect(out).toEqual(['palmsRaised']);
  });

  // Realistic Starfall: on a laptop webcam, hands raised "above your head" leave the frame, so
  // players raise them beside the head: wrists only in the upper half of the frame.
  it('Starfall works with palms raised beside the head (wrists in the upper half)', () => {
    const { out } = simulate(1.8, () => [R(POSES.open, 0.32, 0.42), L(POSES.open, 0.68, 0.42)]);
    expect(out).toEqual(['palmsRaised']);
  });

  it('Starfall survives brief tracking dropouts of one hand', () => {
    const { out } = simulate(2.0, (t) => {
      const drop = Math.floor(t * 30) % 10 < 2; // one hand missing 2 frames in every 10
      return drop ? [R(POSES.open, 0.32, 0.3)] : [R(POSES.open, 0.32, 0.3), L(POSES.open, 0.68, 0.3)];
    });
    expect(out).toEqual(['palmsRaised']);
  });

  it('Starfall accepts raised hands with fingers partly cut off by the frame edge', () => {
    const cut: SynthHandSpec = { index: 'extended', middle: 'extended', ring: 'half', pinky: 'extended', thumb: 'extended' };
    const { out } = simulate(1.8, () => [R(cut, 0.32, 0.3), L(cut, 0.68, 0.3)]);
    expect(out).toEqual(['palmsRaised']);
  });

  it('palms together at chest height is still Mending Light, not Starfall', () => {
    const { out } = simulate(1.8, () => [R(POSES.open, 0.45, 0.62), L(POSES.open, 0.55, 0.62)]);
    expect(out).toEqual(['palmsTogether']);
  });

  it('off-hand fist raised to shoulder height and held = meditate', () => {
    const { out } = simulate(2.2, () => [R(POSES.point, 0.3, 0.65), L(POSES.fist, 0.75, 0.42)]);
    expect(out).toEqual(['meditate']);
  });

  it('a resting off-hand fist at desk height does not meditate', () => {
    const { out } = simulate(4, () => [R(POSES.point, 0.3, 0.65), L(POSES.fist)]);
    expect(out).toEqual([]);
  });

  it('a raised fist held too briefly, or flickering, does not meditate', () => {
    const brief = simulate(1.2, () => [R(POSES.point, 0.3, 0.65), L(POSES.fist, 0.75, 0.42)]);
    expect(brief.out).toEqual([]);
    // fist on 0.4 s, relaxed 0.2 s, repeatedly: progress must not creep up across the gaps
    const flicker = simulate(5, (t) => [R(POSES.point, 0.3, 0.65), L(t % 0.6 < 0.4 ? POSES.fist : POSES.open, 0.75, 0.42)]);
    expect(flicker.out).toEqual([]);
  });

  it('both palms pushed at the camera = push (Gale)', () => {
    const { out } = simulate(1.2, (t) => {
      const k = Math.min(1, Math.max(0, (t - 0.6) / 0.3));
      const s = 0.12 * (1 + 0.35 * k);
      return [R(POSES.open, 0.36, 0.62, s), L(POSES.open, 0.66, 0.62, s)];
    });
    expect(out).toContain('push');
  });

  it('ward is up while an open palm faces the camera; holy ward needs both', () => {
    const one = simulate(0.6, () => [R(POSES.point, 0.3, 0.65), L(POSES.open)]);
    expect(one.wards.at(-1)).toBe(true);
    expect(one.det.holyWard).toBe(false);
    const both = simulate(0.6, () => [R(POSES.open, 0.25, 0.65), L(POSES.open, 0.75)]);
    expect(both.det.holyWard).toBe(true);
    const none = simulate(0.6, () => [R(POSES.point, 0.3, 0.65), L(IDLE)]);
    expect(none.wards.at(-1)).toBe(false);
  });
});
