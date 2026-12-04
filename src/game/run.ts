// A roguelike run: three acts of battles, a reward draft after each win, the run ends when you fall.

import type { PlayerState } from './battle';
import { ACTS, TRAINING_FOE, type FoeDef } from './foes';
import { SPELLS, type SpellId } from './spells';

export const START_HP = 50;
export const START_MAX_MANA = 5;
export const START_REGEN = 0.55;
export const FOCUS_REGEN = 0.1;
export const MAX_SPELL_LEVEL = 3;
export const BOSS_HEAL = 0.4;
export const DUEL_HEAL = 0.1;

export type Reward =
  | { kind: 'learn'; spell: SpellId }
  | { kind: 'upgrade'; spell: SpellId; level: number }
  | { kind: 'vigor'; amount: number }
  | { kind: 'focus' };

export interface Encounter {
  act: number;
  index: number; // 0, 1 = foes, 2 = boss
  foe: FoeDef;
}

export function newPlayer(): PlayerState {
  return {
    hp: START_HP,
    maxHp: START_HP,
    mana: START_MAX_MANA,
    maxMana: START_MAX_MANA,
    regen: START_REGEN,
    spells: { firebolt: 1 },
    barrier: 0,
    barrierTime: 0,
    thorns: 0,
    thornsTime: 0,
    burn: 0,
    weak: 0,
    hex: 0,
  };
}

export function makeRng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export class Run {
  player: PlayerState = newPlayer();
  /** Planned encounters for the whole run. */
  path: Encounter[] = [];
  step = 0;
  wins = 0;
  readonly rand: () => number;
  /** Seconds spent in duels (for the end screen). */
  time = 0;

  constructor(public seed = Date.now()) {
    this.rand = makeRng(seed);
    ACTS.forEach((act, a) => {
      const pool = [...act.foes];
      for (let i = 0; i < 2; i++) {
        const k = Math.floor(this.rand() * pool.length);
        this.path.push({ act: a, index: i, foe: pool.splice(k, 1)[0] });
      }
      this.path.push({ act: a, index: 2, foe: act.boss });
    });
  }

  get current(): Encounter | null {
    return this.path[this.step] ?? null;
  }

  get finished(): boolean {
    return this.step >= this.path.length;
  }

  /** Damage multiplier: second foe of an act hits slightly harder. */
  power(e: Encounter): number {
    return e.index === 1 ? 1.1 : 1;
  }

  /** Reset per-duel state on the player. */
  prepareDuel(): void {
    const p = this.player;
    p.mana = p.maxMana;
    p.barrier = 0;
    p.barrierTime = 0;
    p.thorns = 0;
    p.thornsTime = 0;
    p.burn = 0;
    p.weak = 0;
    p.hex = 0;
  }

  /** Called after a won duel; returns the reward choices (empty after the final boss). */
  winDuel(): Reward[] {
    const e = this.current!;
    this.wins++;
    const p = this.player;
    p.hp = Math.min(p.maxHp, p.hp + Math.round(p.maxHp * (e.foe.boss ? BOSS_HEAL : DUEL_HEAL)));
    this.step++;
    if (this.finished) return [];
    return this.offerRewards();
  }

  offerRewards(): Reward[] {
    const p = this.player;
    const unknown = (Object.keys(SPELLS) as SpellId[]).filter((s) => SPELLS[s].draftable && !p.spells[s]);
    const upgradable = (Object.keys(SPELLS) as SpellId[]).filter(
      (s) => p.spells[s] && p.spells[s]! < MAX_SPELL_LEVEL && s !== 'holyWard',
    );
    const pick = <T>(arr: T[]): T | undefined => (arr.length ? arr.splice(Math.floor(this.rand() * arr.length), 1)[0] : undefined);
    const out: Reward[] = [];
    // Two new spells when possible: learning new gestures is the heart of the run.
    for (let i = 0; i < 2; i++) {
      const s = pick(unknown);
      if (s) out.push({ kind: 'learn', spell: s });
    }
    const u = pick(upgradable);
    if (u) out.push({ kind: 'upgrade', spell: u, level: p.spells[u]! + 1 });
    while (out.length < 3) {
      const extra = pick(unknown) ?? pick(upgradable);
      if (extra && !out.some((r) => 'spell' in r && r.spell === extra)) {
        out.push(p.spells[extra] ? { kind: 'upgrade', spell: extra, level: p.spells[extra]! + 1 } : { kind: 'learn', spell: extra });
      } else if (!out.some((r) => r.kind === 'vigor')) out.push({ kind: 'vigor', amount: 8 });
      else out.push({ kind: 'focus' });
    }
    return out;
  }

  applyReward(r: Reward): void {
    const p = this.player;
    switch (r.kind) {
      case 'learn':
        p.spells[r.spell] = 1;
        break;
      case 'upgrade':
        p.spells[r.spell] = Math.min(MAX_SPELL_LEVEL, r.level);
        break;
      case 'vigor':
        p.maxHp += r.amount;
        p.hp += r.amount;
        break;
      case 'focus':
        p.maxMana += 1;
        p.regen += FOCUS_REGEN;
        break;
    }
  }
}

export { TRAINING_FOE };

export function rewardTitle(r: Reward): string {
  switch (r.kind) {
    case 'learn':
      return SPELLS[r.spell].name;
    case 'upgrade':
      return `${SPELLS[r.spell].name} ${'I'.repeat(r.level)}`;
    case 'vigor':
      return 'Vigour';
    case 'focus':
      return 'Deep Focus';
  }
}

export function rewardDesc(r: Reward): string {
  switch (r.kind) {
    case 'learn':
      return SPELLS[r.spell].desc(1);
    case 'upgrade':
      return SPELLS[r.spell].desc(r.level);
    case 'vigor':
      return `+${r.amount} maximum health, and heal ${r.amount}.`;
    case 'focus':
      return '+1 maximum mana, and mana returns faster.';
  }
}
