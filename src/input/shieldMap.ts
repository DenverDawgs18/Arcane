// Where a raised palm puts its shield on screen.
//
// The pointer maps the whole camera frame onto the screen, so reaching a landing mark on the far
// side would drag your hand across your face. Shields instead work like a high-gain joystick
// anchored on each hand's own side: wherever that hand naturally hovers (its "home") is the
// middle of the battlefield, and small movements from there sweep the shield across all of it.
// The home slowly follows where you actually hold that palm, so it fits how you sit.

import type { Vec2 } from './types';

/** Shield NDC per unit of (mirrored) camera-image movement, at sensitivity 1. */
export const SHIELD_GAIN = { x: 8, y: 7 };
/** The screen point a palm at its home maps to: the middle of where blows land. */
export const SHIELD_CENTRE: Vec2 = { x: 0, y: -0.1 };
/** Default homes in mirrored image space (x grows to the player's right, y down). */
export const HOME_RIGHT: Vec2 = { x: 0.7, y: 0.6 };
export const HOME_LEFT: Vec2 = { x: 0.3, y: 0.6 };
/** How far the home may drift from its default while adapting. */
export const HOME_DRIFT = 0.12;
/** Time constant (s) of the home's drift toward where you hold your palm. */
export const HOME_TAU = 15;
const LIM = 1.08;

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

export class ShieldMapper {
  readonly home: Vec2;

  constructor(private readonly base: Vec2) {
    this.home = { ...base };
  }

  /** Map a palm (mirrored image coords) to shield NDC; while `raised`, nudge the home toward it. */
  map(palm: Vec2, sensitivity: number, raised: boolean, dt: number, out: Vec2 = { x: 0, y: 0 }): Vec2 {
    if (raised && dt > 0) {
      const k = 1 - Math.exp(-dt / HOME_TAU);
      this.home.x = clamp(this.home.x + (palm.x - this.home.x) * k, this.base.x - HOME_DRIFT, this.base.x + HOME_DRIFT);
      this.home.y = clamp(this.home.y + (palm.y - this.home.y) * k, this.base.y - HOME_DRIFT, this.base.y + HOME_DRIFT);
    }
    out.x = clamp(SHIELD_CENTRE.x + (palm.x - this.home.x) * SHIELD_GAIN.x * sensitivity, -LIM, LIM);
    out.y = clamp(SHIELD_CENTRE.y - (palm.y - this.home.y) * SHIELD_GAIN.y * sensitivity, -LIM, LIM);
    return out;
  }

  reset(): void {
    this.home.x = this.base.x;
    this.home.y = this.base.y;
  }
}
