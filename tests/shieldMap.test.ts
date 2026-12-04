import { describe, expect, it } from 'vitest';
import { HOME_DRIFT, HOME_LEFT, HOME_RIGHT, SHIELD_CENTRE, ShieldMapper } from '../src/input/shieldMap';

describe('shield mapping', () => {
  it('a palm at its home puts the shield in the middle of the battlefield', () => {
    for (const home of [HOME_LEFT, HOME_RIGHT]) {
      const m = new ShieldMapper(home).map(home, 1, false, 0);
      expect(m.x).toBeCloseTo(SHIELD_CENTRE.x);
      expect(m.y).toBeCloseTo(SHIELD_CENTRE.y);
    }
  });

  it('small movements on your own side reach both edges (no crossing your face)', () => {
    const left = new ShieldMapper(HOME_LEFT);
    // The off hand never leaves the left ~40% of the frame, yet covers the whole screen.
    expect(left.map({ x: HOME_LEFT.x + 0.1, y: HOME_LEFT.y }, 1, false, 0).x).toBeGreaterThan(0.75);
    expect(left.map({ x: HOME_LEFT.x - 0.1, y: HOME_LEFT.y }, 1, false, 0).x).toBeLessThan(-0.75);
    expect(HOME_LEFT.x + 0.1).toBeLessThan(0.5);
    // up in the image is up on screen
    expect(left.map({ x: HOME_LEFT.x, y: HOME_LEFT.y - 0.06 }, 1, false, 0).y).toBeGreaterThan(0.25);
  });

  it('sensitivity scales the sweep, and the output is clamped', () => {
    const m = new ShieldMapper(HOME_RIGHT);
    const a = m.map({ x: HOME_RIGHT.x + 0.05, y: HOME_RIGHT.y }, 1, false, 0).x;
    const b = m.map({ x: HOME_RIGHT.x + 0.05, y: HOME_RIGHT.y }, 2, false, 0).x;
    expect(b).toBeCloseTo(a * 2);
    expect(m.map({ x: 1, y: 1 }, 2, false, 0).x).toBeLessThanOrEqual(1.08);
  });

  it('the home slowly adapts to where you hold your palm, within limits', () => {
    const m = new ShieldMapper(HOME_LEFT);
    const held = { x: HOME_LEFT.x + 0.06, y: HOME_LEFT.y + 0.05 };
    m.map(held, 1, true, 0.5);
    expect(m.home.x - HOME_LEFT.x).toBeLessThan(0.01); // barely moves at first
    for (let i = 0; i < 120 * 60; i++) m.map(held, 1, true, 1 / 60);
    expect(m.home.x).toBeCloseTo(held.x, 2);
    for (let i = 0; i < 120 * 60; i++) m.map({ x: 0.9, y: 0.1 }, 1, true, 1 / 60);
    expect(m.home.x).toBeCloseTo(HOME_LEFT.x + HOME_DRIFT, 5);
    expect(m.home.y).toBeCloseTo(HOME_LEFT.y - HOME_DRIFT, 5);
  });
});
