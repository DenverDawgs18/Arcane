// The spellbook: every spell, how your hands cast it, and what it does. The battle is real time:
// Firebolt and the Ward are driven continuously by your hands; the others are triggered by a
// gesture (or, for Lightning, Grasp and Mending Light, held and shaped by your hands).

import type { SpellGestureId } from '../input/spellGestures';

export type SpellId =
  | 'firebolt'
  | 'frostLance'
  | 'flameWave'
  | 'sigil'
  | 'lightning'
  | 'grasp'
  | 'gale'
  | 'leech'
  | 'mend'
  | 'ironbark'
  | 'starfall'
  | 'holyWard';

export type School = 'fire' | 'frost' | 'storm' | 'ward' | 'life' | 'nature' | 'wind' | 'blood' | 'star' | 'holy' | 'mind';

export interface SpellDef {
  id: SpellId;
  name: string;
  /** The discrete gesture that triggers it, or null when it is driven continuously (or passive). */
  gesture: SpellGestureId | null;
  /** Short human description of the gesture. */
  how: string;
  /** Emoji-ish glyph for the gesture. */
  glyph: string;
  /** Mana cost (per second for channelled spells). */
  mana: number;
  school: School;
  desc: (lvl: number) => string;
  /** Can appear as a reward. */
  draftable: boolean;
}

export const LEVEL_SCALE = 0.35;
export const scale = (base: number, lvl: number) => Math.round(base * (1 + LEVEL_SCALE * (lvl - 1)));
export const scaleF = (base: number, lvl: number) => base * (1 + LEVEL_SCALE * (lvl - 1));

export const SPELLS: Record<SpellId, SpellDef> = {
  firebolt: {
    id: 'firebolt', name: 'Firebolt', gesture: null, how: 'Pinch to conjure, release to throw', glyph: '🤏',
    mana: 0, school: 'fire', draftable: true,
    desc: (l) => `Pinch and a flame gathers at your fingertips; hold to let it grow, then let go (or fling) and it flies straight at the foe. No aiming needed. ${scale(4, l)} to ${scale(10, l)} damage. It can knock enemy bolts out of the air.`,
  },
  frostLance: {
    id: 'frostLance', name: 'Frost Lance', gesture: 'flickUp', how: 'Flick your pointing finger up', glyph: '☝️↑',
    mana: 1, school: 'frost', draftable: true,
    desc: (l) => `A lance of ice flies straight at the foe: ${scale(8, l)} damage, shatters every bolt in its path, and Chills the foe (slower for 4 s).`,
  },
  flameWave: {
    id: 'flameWave', name: 'Wave of Flame', gesture: 'swipe', how: 'Sweep your open palm sideways', glyph: '✋↔',
    mana: 2, school: 'fire', draftable: true,
    desc: (l) => `A wall of fire rolls across the whole field, burning up every bolt in flight, then the foe: ${scale(5, l)} damage and Burn ${scale(6, l)}.`,
  },
  sigil: {
    id: 'sigil', name: 'Sigil of Warding', gesture: 'circle', how: 'Draw a circle in the air', glyph: '☝️⟳',
    mana: 1, school: 'ward', draftable: true,
    desc: (l) => `Draw a circle anywhere and a burning sigil appears. For ${5 + (l - 1) * 2} s it places itself in the path of each incoming bolt or curse and stops it.`,
  },
  lightning: {
    id: 'lightning', name: 'Chain Lightning', gesture: null, how: 'Pinch with both hands, pull apart, let go', glyph: '🤏⚡🤏',
    mana: 2, school: 'storm', draftable: true,
    desc: (l) => `Lightning crackles between your hands; the further apart you stretch it, the harder it strikes (up to ${scale(20, l)}). Always interrupts and stuns.`,
  },
  grasp: {
    id: 'grasp', name: 'Grasp', gesture: null, how: 'Off-hand pinch to seize a bolt, let go to hurl it', glyph: '🤏↺',
    mana: 1, school: 'mind', draftable: true,
    desc: (l) => `Pinch with your off hand (or pinch near a bolt) to seize the next enemy bolt in mid-air. It follows your hand until you let go, then flies back at its owner for ${Math.round((1.5 + 0.35 * (l - 1)) * 100)}% damage.`,
  },
  gale: {
    id: 'gale', name: 'Gale', gesture: 'push', how: 'Push both palms toward the screen', glyph: '🤲⇢',
    mana: 2, school: 'wind', draftable: true,
    desc: (l) => `A howling gust blows every bolt out of the air, staggers the foe (interrupts) and leaves it Weak: ${scale(4, l)} damage.`,
  },
  leech: {
    id: 'leech', name: 'Leech Life', gesture: 'pinchPull', how: 'Pinch, then pull your hand back toward you', glyph: '🤏↩',
    mana: 2, school: 'blood', draftable: true,
    desc: (l) => `A blood tether: for 3 s drain ${scale(3, l)} life a second from the foe into yourself.`,
  },
  mend: {
    id: 'mend', name: 'Mending Light', gesture: null, how: 'Hold both palms together', glyph: '🙏',
    mana: 1, school: 'life', draftable: true,
    desc: (l) => `Light gathers between your palms for as long as you hold them together: heal ${scale(6, l)} a second for 1 mana a second. Cleanses burns, weakness and hexes.`,
  },
  ironbark: {
    id: 'ironbark', name: 'Ironbark', gesture: 'fistsTogether', how: 'Hold both fists together', glyph: '✊✊',
    mana: 2, school: 'nature', draftable: true,
    desc: (l) => `Bark armour for 10 s: ${scale(12, l)} Barrier and Thorns ${scale(3, l)} (melee attackers are hurt).`,
  },
  starfall: {
    id: 'starfall', name: 'Starfall', gesture: 'palmsRaised', how: 'Raise both open palms beside your head', glyph: '🙌',
    mana: 4, school: 'star', draftable: true,
    desc: (l) => `Call down eight falling stars on the foe: ${scale(28, l)} damage in all.`,
  },
  holyWard: {
    id: 'holyWard', name: 'Holy Ward', gesture: null, how: 'Passive: your ward is blessed', glyph: '✋✨',
    mana: 0, school: 'holy', draftable: true,
    desc: () => 'Passive. Your ward also stops curses, and bolts you reflect strike back twice as hard.',
  },
};

/** The spell a discrete gesture casts, if known. */
export function spellForGesture(g: SpellGestureId, known: Partial<Record<SpellId, number>>): SpellId | null {
  for (const s of Object.values(SPELLS)) if (s.gesture === g && known[s.id]) return s.id;
  return null;
}

export function anySpellForGesture(g: SpellGestureId): SpellId | null {
  for (const s of Object.values(SPELLS)) if (s.gesture === g) return s.id;
  return null;
}
