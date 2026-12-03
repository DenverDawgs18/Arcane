import { readFileSync, existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GestureRecognizer } from '../src/input/gestures';
import type { Recording } from '../src/input/types';

const PATH = 'public/recordings/demo.json';

describe('demo recording through the gesture pipeline', () => {
  it.skipIf(!existsSync(PATH))('produces every gesture the game needs', () => {
    const rec = JSON.parse(readFileSync(PATH, 'utf8')) as Recording;
    const r = new GestureRecognizer({ aimHand: 'Right' });
    const seen = { point: 0, pinch: 0, shield: 0, fist: 0, push: 0, pinchStarts: 0 };
    let wasPinch = false;
    for (const f of rec.frames) {
      const g = r.update(f, rec.aspect);
      if (g.aim.pose === 'point') seen.point++;
      if (g.aim.pose === 'pinch') seen.pinch++;
      if (g.aim.pose === 'pinch' && !wasPinch) seen.pinchStarts++;
      wasPinch = g.aim.pose === 'pinch';
      if (g.off.pose === 'open') seen.shield++;
      if (g.off.pose === 'fist') seen.fist++;
      if (g.push) seen.push++;
    }
    expect(seen.point).toBeGreaterThan(100);
    expect(seen.pinchStarts).toBeGreaterThanOrEqual(5);
    expect(seen.pinch).toBeGreaterThan(40); // includes the long charge
    expect(seen.shield).toBeGreaterThan(30);
    expect(seen.fist).toBeGreaterThan(25);
    expect(seen.push).toBe(1);
  });
});
