import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GestureRecognizer } from '../src/input/gestures';
import { SpellGestureDetector, type SpellGestureId } from '../src/input/spellGestures';
import type { Recording } from '../src/input/types';

const PATH = 'public/recordings/demo.json';

describe('demo recording through the gesture pipeline', () => {
  it.skipIf(!existsSync(PATH))('performs the spell gestures the training bout needs (and a few more)', () => {
    const rec = JSON.parse(readFileSync(PATH, 'utf8')) as Recording;
    const r = new GestureRecognizer({ aimHand: 'Right' });
    const det = new SpellGestureDetector();
    const count: Partial<Record<SpellGestureId, number>> = {};
    let wardFrames = 0;
    for (const f of rec.frames) {
      const g = r.update(f, rec.aspect);
      det.update(g);
      for (const e of det.events) count[e.id] = (count[e.id] ?? 0) + 1;
      det.events.length = 0;
      if (det.ward) wardFrames++;
    }
    expect(count.pinchTap).toBe(10);
    expect(count.meditate ?? 0).toBe(0);
    expect(count.swipe).toBe(1);
    expect(count.flickUp).toBe(1);
    expect(count.circle).toBeGreaterThanOrEqual(1);
    expect(count.pinchPull ?? 0).toBe(0);
    expect(count.slamDown ?? 0).toBe(0);
    expect(wardFrames).toBeGreaterThan(20 * 30);
  });
});
