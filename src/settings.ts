// Persistent player settings. localStorage access is always wrapped: private modes / sandboxed
// iframes throw on access, and the game must still run.

export type Quality = 'low' | 'medium' | 'high';

export interface GestureThresholds {
  /** Finger counts as extended above this extension score. */
  extend: number;
  /** Finger counts as curled below this extension score. */
  curl: number;
  /** Pinch engages when thumb–index distance (palm units) falls below this. */
  pinchOn: number;
  /** Pinch releases when the distance rises above this (hysteresis). */
  pinchOff: number;
  /** A new pose must persist this long (ms) before it becomes the stable pose. */
  holdMs: number;
  /** Required apparent-size growth for the two-palm push (e.g. 1.22 = 22% bigger). */
  pushGrowth: number;
  /** Wrist height (0 = top of camera image) above which raised fists count for pause. */
  raisedY: number;
}

export interface Settings {
  /** Which of the player's hands aims and fires. */
  handedness: 'right' | 'left';
  aimSensitivity: number;
  /** How far a small palm movement sweeps the shield (gain multiplier). */
  shieldSensitivity: number;
  /** 0..1 */
  aimAssist: number;
  quality: Quality;
  volume: number;
  showCamera: boolean;
  thresholds: GestureThresholds;
}

export const DEFAULT_THRESHOLDS: GestureThresholds = {
  extend: 0.6,
  curl: 0.42,
  pinchOn: 0.32,
  pinchOff: 0.48,
  holdMs: 70,
  pushGrowth: 1.22,
  raisedY: 0.3,
};

export const DEFAULT_SETTINGS: Settings = {
  handedness: 'right',
  aimSensitivity: 1,
  shieldSensitivity: 1,
  aimAssist: 0.7,
  quality: 'high',
  volume: 0.8,
  showCamera: true,
  thresholds: { ...DEFAULT_THRESHOLDS },
};

export const storage = {
  get(key: string): string | null {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key: string, value: string): void {
    try {
      window.localStorage.setItem(key, value);
    } catch {
      /* storage unavailable: settings just won't persist */
    }
  },
};

const KEY = 'arcane.settings.v1';

export function loadSettings(): Settings {
  const s: Settings = structuredClone(DEFAULT_SETTINGS);
  const raw = storage.get(KEY);
  if (!raw) return s;
  try {
    const parsed = JSON.parse(raw) as Partial<Settings>;
    Object.assign(s, parsed, { thresholds: { ...DEFAULT_THRESHOLDS, ...(parsed.thresholds ?? {}) } });
  } catch {
    /* corrupted: fall back to defaults */
  }
  return s;
}

export function saveSettings(s: Settings): void {
  storage.set(KEY, JSON.stringify(s));
}

export function loadHighScore(): number {
  const v = Number(storage.get('arcane.highscore'));
  return Number.isFinite(v) ? v : 0;
}

export function saveHighScore(score: number): void {
  storage.set('arcane.highscore', String(Math.floor(score)));
}
