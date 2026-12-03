// Generates public/recordings/demo.json: a synthetic landmark stream that exercises every
// gesture (aim sweep, taps, a charged pinch, shield, focus, two-palm push). Useful for
// `?replay=recordings/demo.json&autostart` and as a smoke test of the whole gesture pipeline.

import { mkdirSync, writeFileSync } from 'node:fs';
import { POSES, synthHand, type SynthHandSpec } from '../src/input/synthHand';
import type { LandmarkFrame, Recording } from '../src/input/types';

const ASPECT = 4 / 3;
const FPS = 30;
const DURATION = 14;
const frames: LandmarkFrame[] = [];

for (let i = 0; i < DURATION * FPS; i++) {
  const t = i / FPS;
  // --- right (aiming) hand: sweep a figure-eight, tap-pinch every ~1.1 s, one long charge ---
  const ax = 0.44 + Math.sin(t * 0.9) * 0.13;
  const ay = 0.68 + Math.sin(t * 1.8) * 0.12;
  const phase = t % 1.1;
  const charging = t > 6.2 && t < 7.8;
  const pinching = charging || (t > 2 && phase > 0.8 && phase < 1.05);
  const right: SynthHandSpec = pinching ? { ...POSES.pinch } : { ...POSES.point };

  // --- left hand: idle (half-curled), shield 3–4.6 s, focus 8.5–9.8 s, push at ~11.5 s ---
  let left: SynthHandSpec = { index: 'half', middle: 'half', ring: 'half', pinky: 'half', thumb: 'tucked' };
  if (t > 3 && t < 4.6) left = { ...POSES.open };
  if (t > 8.5 && t < 9.8) left = { ...POSES.fist };
  let scale = 0.13;
  let pushRight = false;
  if (t > 10.6 && t < 12) {
    left = { ...POSES.open };
    pushRight = true;
    // fast 35% growth over 0.3 s
    const k = Math.min(1, Math.max(0, (t - 11.3) / 0.3));
    scale = 0.13 * (1 + 0.35 * k);
  }
  const rightSpec = pushRight ? { ...POSES.open } : right;
  const hands = [
    synthHand({ ...rightSpec, handedness: 'Right', x: pushRight ? 0.36 : ax, y: pushRight ? 0.62 : ay, scale, aspect: ASPECT, noise: 0.012, seed: i * 2 + 1 }),
    synthHand({ ...left, handedness: 'Left', x: 0.74, y: 0.68, scale, aspect: ASPECT, noise: 0.012, seed: i * 2 + 2 }),
  ];
  for (const h of hands) h.landmarks = h.landmarks.map((l) => l.map((v) => Math.round(v * 1e5) / 1e5) as [number, number, number]);
  frames.push({ t: Math.round((i * 1000) / FPS), hands });
}

const rec: Recording = { version: 1, aspect: ASPECT, createdAt: new Date(0).toISOString(), frames };
mkdirSync('public/recordings', { recursive: true });
writeFileSync('public/recordings/demo.json', JSON.stringify(rec));
console.log(`wrote public/recordings/demo.json (${frames.length} frames)`);
