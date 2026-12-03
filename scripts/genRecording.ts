// Generates public/recordings/demo.json: a synthetic landmark stream that plays through the
// training duel (Firebolt pinch-taps, open-palm wards, an off-hand fist to Meditate) and shows
// off a few other spell gestures (a sweep, an upward flick, a drawn circle).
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

// Timeline (seconds). The duel paces itself, so wards are long enough to catch each blow.
const TAPS = [4.6, 11.8, 17.6, 23.4, 29.2];
const WARDS: [number, number][] = [[6.6, 8.6], [13.6, 15.6], [19.4, 21.4], [25.2, 27.2], [31, 33]];
const MEDITATE: [number, number] = [9.4, 11.5];
const SWIPE = 16.4;
const FLICK = 22.2;
const CIRCLE: [number, number] = [34, 35.6];

for (let i = 0; i < DURATION * FPS; i++) {
  const t = i / FPS;
  let rx = 0.36 + Math.sin(t * 0.7) * 0.04;
  let ry = 0.66 + Math.sin(t * 1.1) * 0.03;
  let right: SynthHandSpec = { ...POSES.point };
  let left: SynthHandSpec = { ...IDLE };
  const lx = 0.74;
  let ly = 0.7;

  for (const tap of TAPS) if (within(t, tap, tap + 0.3)) right = { ...POSES.pinch };
  for (const [a, b] of WARDS) if (within(t, a, b)) left = { ...POSES.open };
  if (within(t, ...MEDITATE)) {
    left = { ...POSES.fist };
    ly = 0.42;
  }
  if (within(t, SWIPE - 0.3, SWIPE + 0.5)) {
    right = { ...POSES.open };
    rx = 0.55 - 0.3 * ramp(t, SWIPE, SWIPE + 0.25);
  }
  if (within(t, FLICK - 0.4, FLICK + 0.4)) {
    ry = 0.8 - 0.22 * ramp(t, FLICK, FLICK + 0.2);
    rx = 0.36;
  }
  if (within(t, ...CIRCLE)) {
    const a = (t - CIRCLE[0]) * Math.PI * 2 * 0.75;
    rx = 0.36 + Math.cos(a) * 0.08;
    ry = 0.66 + Math.sin(a) * 0.08;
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
