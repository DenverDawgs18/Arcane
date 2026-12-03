// The spellbook: every spell, the gesture that casts it, and what it does.

import type { SpellGestureId } from '../input/spellGestures';

export type SpellId =
  | 'firebolt'
  | 'meditate'
  | 'flameWave'
  | 'frostLance'
  | 'thunder'
  | 'sigil'
  | 'mend'
  | 'ironbark'
  | 'gale'
  | 'leech'
  | 'starfall'
  | 'holyWard';

export type School = 'fire' | 'frost' | 'storm' | 'ward' | 'life' | 'nature' | 'wind' | 'blood' | 'star' | 'holy' | 'mind';

export interface SpellDef {
  id: SpellId;
  name: string;
  /** null for passives (Holy Ward). */
  gesture: SpellGestureId | null;
  /** Short human description of the gesture. */
  how: string;
  /** Emoji-ish glyph for the gesture. */
  glyph: string;
  mana: number;
  school: School;
  /** Base numbers; scaled by level. */
  damage?: number;
  burn?: number;
  heal?: number;
  barrier?: number;
  thorns?: number;
  weak?: number;
  chill?: boolean;
  interrupt?: boolean;
  /** Seconds from cast to impact (animation pacing). */
  flight: number;
  desc: (lvl: number) => string;
  /** Can appear as a reward. */
  draftable: boolean;
}

export const LEVEL_SCALE = 0.35;
export const scale = (base: number, lvl: number) => Math.round(base * (1 + LEVEL_SCALE * (lvl - 1)));

export const SPELLS: Record<SpellId, SpellDef> = {
  firebolt: {
    id: 'firebolt', name: 'Firebolt', gesture: 'pinchTap', how: 'Pinch thumb and finger, then release', glyph: '🤏',
    mana: 0, school: 'fire', damage: 6, flight: 0.55, draftable: true,
    desc: (l) => `Hurl a bolt of flame for ${scale(6, l)} damage.`,
  },
  meditate: {
    id: 'meditate', name: 'Meditate', gesture: 'meditate', how: 'Raise your off-hand fist to shoulder height and hold it', glyph: '✊',
    mana: 0, school: 'mind', flight: 0.5, draftable: false,
    desc: () => 'Gather your will: regain 3 mana. Ends your turn.',
  },
  flameWave: {
    id: 'flameWave', name: 'Wave of Flame', gesture: 'swipe', how: 'Sweep your open palm sideways', glyph: '✋↔',
    mana: 1, school: 'fire', damage: 4, burn: 4, flight: 0.7, draftable: true,
    desc: (l) => `A sheet of fire: ${scale(4, l)} damage and Burn ${scale(4, l)} (burn deals its value each turn, then fades).`,
  },
  frostLance: {
    id: 'frostLance', name: 'Frost Lance', gesture: 'flickUp', how: 'Point, then flick your finger upward', glyph: '☝️↑',
    mana: 1, school: 'frost', damage: 8, chill: true, flight: 0.5, draftable: true,
    desc: (l) => `${scale(8, l)} damage and Chill: the foe's next attack deals half damage.`,
  },
  thunder: {
    id: 'thunder', name: 'Thunderclap', gesture: 'slamDown', how: 'Slam your fist downward', glyph: '✊↓',
    mana: 2, school: 'storm', damage: 13, interrupt: true, flight: 0.35, draftable: true,
    desc: (l) => `Call lightning for ${scale(13, l)} damage. Stuns a foe that is gathering power.`,
  },
  sigil: {
    id: 'sigil', name: 'Sigil of Warding', gesture: 'circle', how: 'Draw a circle with your index finger', glyph: '☝️⟳',
    mana: 1, school: 'ward', barrier: 10, flight: 0.6, draftable: true,
    desc: (l) => `Inscribe a sigil: gain ${scale(10, l)} Barrier until your next turn.`,
  },
  mend: {
    id: 'mend', name: 'Mending Light', gesture: 'palmsTogether', how: 'Hold both palms together', glyph: '🙏',
    mana: 2, school: 'life', heal: 12, flight: 0.8, draftable: true,
    desc: (l) => `Heal ${scale(12, l)} and cleanse burns, weakness and hexes.`,
  },
  ironbark: {
    id: 'ironbark', name: 'Ironbark', gesture: 'fistsTogether', how: 'Hold both fists together', glyph: '✊✊',
    mana: 2, school: 'nature', barrier: 8, thorns: 3, flight: 0.7, draftable: true,
    desc: (l) => `Bark armour: ${scale(8, l)} Barrier and Thorns ${scale(3, l)} for 2 turns (strike back when hit).`,
  },
  gale: {
    id: 'gale', name: 'Gale', gesture: 'push', how: 'Push both palms toward the screen', glyph: '🤲⇢',
    mana: 1, school: 'wind', damage: 4, weak: 2, interrupt: true, flight: 0.45, draftable: true,
    desc: (l) => `A howling gust: ${scale(4, l)} damage, Weak for 2 turns, and breaks a foe's gathering power.`,
  },
  leech: {
    id: 'leech', name: 'Leech Life', gesture: 'pinchPull', how: 'Pinch, then pull your hand back toward you', glyph: '🤏↩',
    mana: 2, school: 'blood', damage: 7, heal: 7, flight: 0.8, draftable: true,
    desc: (l) => `Draw out ${scale(7, l)} life: deal it as damage and heal the same.`,
  },
  starfall: {
    id: 'starfall', name: 'Starfall', gesture: 'palmsRaised', how: 'Raise both open palms up high, beside your head', glyph: '🙌',
    mana: 3, school: 'star', damage: 24, flight: 1.0, draftable: true,
    desc: (l) => `Call down the stars for ${scale(24, l)} damage.`,
  },
  holyWard: {
    id: 'holyWard', name: 'Holy Ward', gesture: null, how: 'Ward with BOTH palms', glyph: '✋✋',
    mana: 0, school: 'holy', flight: 0, draftable: true,
    desc: () => 'Passive. Warding with both palms also blocks curses, and perfect wards strike back twice as hard.',
  },
};

/** The gesture that triggers each spell, as a lookup. */
export function spellForGesture(g: SpellGestureId, known: Partial<Record<SpellId, number>>): SpellId | null {
  for (const s of Object.values(SPELLS)) if (s.gesture === g && known[s.id]) return s.id;
  return null;
}

export function anySpellForGesture(g: SpellGestureId): SpellId | null {
  for (const s of Object.values(SPELLS)) if (s.gesture === g) return s.id;
  return null;
}
