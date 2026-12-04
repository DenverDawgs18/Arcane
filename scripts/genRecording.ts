// Generates public/recordings/demo.json: a synthetic landmark stream for the real-time training
// bout. The right hand points at the effigy and pinch-throws firebolts (pinch, hold to grow,
// release); the left hand raises an open palm beside you as a shield, steering it with small
// movements; between volleys it shows off a few spell gestures (a sweep, a flick, a circle).
// Use with `?replay=recordings/demo.json&autostart`; also a smoke test of the gesture pipeline.

import { mkdirSync, writeFileSync } from 'node:fs';
import { POSES, synthHand, type SynthHandSpec } from '../src/input/synthHand';
import type { LandmarkFrame, Recording } from '../src/input/types';

const ASPECT = 4 / 3;
const FPS = 30;
const DURATION = 40;
const frames: LandmarkFrame[] = [];
const IDLE: SynthHandSpec = { index: 'half', middle: 'half', ring: 'half', pinky: 'half', thumb: 'tucked' };
const ramp = (t: number, a: number, b: number) => Math.min(1, Math.max(0, (t - a) / (b - a)));
const within = (t: number, a: number, b: number) => t >= a && t < b;

// Timeline (seconds). The bout runs in real time, so the shield is simply held up for long
// stretches while the right hand keeps throwing.
const THROWS = [2.6, 5.4, 8.2, 11, 13.8, 16.6, 28, 30.8, 33.6, 36.4];
const HOLD = 0.6; // pinch held this long before the release throws
const SHIELD: [number, number][] = [[6, 18.4], [27, 38]];
const SWIPE = 19.6;
const FLICK = 22.2;
const CIRCLE: [number, number] = [24, 25.6];

for (let i = 0; i < DURATION * FPS; i++) {
  const t = i / FPS;
  // Cursor hovers over the effigy (≈ NDC 0, 0) with a little drift.
  let rx = 0.4 + Math.sin(t * 0.7) * 0.03;
  let ry = 0.67 + Math.sin(t * 1.1) * 0.025;
  let right: SynthHandSpec = { ...POSES.point };
  let left: SynthHandSpec = { ...IDLE };
  // The off hand stays on its own side, near its shield home, and sweeps the shield with small
  // movements (see src/input/shieldMap.ts).
  const lx = 0.737 + Math.sin(t * 0.9) * 0.05;
  const ly = 0.75 + Math.sin(t * 1.3) * 0.03;

  for (const th of THROWS) if (within(t, th, th + HOLD)) right = { ...POSES.pinch };
  for (const [a, b] of SHIELD) if (within(t, a, b)) left = { ...POSES.open };
  if (within(t, SWIPE - 0.3, SWIPE + 0.5)) {
    right = { ...POSES.open };
    rx = 0.55 - 0.3 * ramp(t, SWIPE, SWIPE + 0.25);
  }
  if (within(t, FLICK - 0.4, FLICK + 0.4)) {
    ry = 0.8 - 0.22 * ramp(t, FLICK, FLICK + 0.2);
    rx = 0.4;
  }
  if (within(t, ...CIRCLE)) {
    const a = (t - CIRCLE[0]) * Math.PI * 2 * 0.75;
    rx = 0.4 + Math.cos(a) * 0.08;
    ry = 0.67 + Math.sin(a) * 0.08;
  }
  const hands = [
    synthHand({ ...right, handedness: 'Right', x: rx, y: ry, scale: 0.13, aspect: ASPECT, noise: 0.008, seed: i * 2 + 1 }),
    synthHand({ ...left, handedness: 'Left', x: lx, y: ly, scale: 0.13, aspect: ASPECT, noise: 0.008, seed: i * 2 + 2 }),
  ];
  for (const h of hands) h.landmarks = h.landmarks.map((l) => l.map((v) => Math.round(v * 1e5) / 1e5) as [number, number, number]);
  frames.push({ t: Math.round((i * 1000) / FPS), hands });
}

const rec: Recording = { version: 1, aspect: ASPECT, createdAt: new Date(0).toISOString(), frames };
mkdirSync('public/recordings', { recursive: true });
writeFileSync('public/recordings/demo.json', JSON.stringify(rec));
console.log(`wrote public/recordings/demo.json (${frames.length} frames)`);
