import { describe, expect, it } from 'vitest';
import { Battle, emptyBattleInput, SHIELD_R, type BattleInput, type FoeShot } from '../src/game/battle';
import { TRAINING_FOE, type FoeDef, type Move } from '../src/game/foes';
import { newPlayer } from '../src/game/run';

const DT = 1 / 60;
const input = (o: Partial<BattleInput> = {}): BattleInput => ({ ...emptyBattleInput(), ...o });

function foe(moves: Move[], o: Partial<FoeDef> = {}): FoeDef {
  return { id: 'dummy', name: 'Dummy', title: '', model: 'scarecrow', hp: 40, moves, tempo: 1, strafe: 0, ...o };
}
const BOLT: Move = { kind: 'attack', name: 'Bolt', dmg: 6, style: 'bolt' };
/** A foe that does nothing (heals 0). */
const IDLE: Move = { kind: 'heal', name: 'Nothing', amount: 0 };

function battle(def: FoeDef, spells: string[] = [], o: { tutorial?: boolean } = {}): Battle {
  const p = newPlayer();
  for (const s of spells) (p.spells as Record<string, number>)[s] = 1;
  const b = new Battle(p, def, { seed: 3, ...o });
  b.aspect = 1;
  run(b, 1.3);
  expect(b.phase).toBe('fight');
  b.events.length = 0;
  return b;
}

function run(b: Battle, secs: number, inp: BattleInput | ((t: number) => BattleInput) = input()): void {
  for (let t = 0; t < secs; t += DT) b.update(DT, typeof inp === 'function' ? inp(t) : inp);
}

/** Pinch at `at` for `hold` seconds, then let go. */
function throwAt(b: Battle, at: { x: number; y: number }, hold = 0.5): void {
  run(b, hold, input({ cursor: at, pinch: true }));
  run(b, 0.6, input({ cursor: at }));
}

/** A foe shot, placed by hand, that lands at `to` after `travel` seconds. */
function shot(b: Battle, kind: FoeShot['kind'], to: { x: number; y: number }, o: Partial<FoeShot> = {}): FoeShot {
  const s: FoeShot = {
    id: 999, kind, from: { x: 0, y: 0.3 }, to, pos: { x: 0, y: 0.3 }, depth: 1, t: 0, travel: 1, dmg: 6, burn: 0,
    curseAmount: kind === 'curse' ? 2 : 0, curse: kind === 'curse' ? 'weak' : undefined, lifesteal: false,
    radius: kind === 'melee' ? 0.6 : 0.075, held: false, move: 'test', ...o,
  };
  b.foeShots.push(s);
  return s;
}

const types = (b: Battle) => b.events.map((e) => e.type);

describe('Battle: throwing fire', () => {
  it('a pinch released over the foe throws a firebolt that hits', () => {
    const b = battle(foe([IDLE], { tempo: 99 }));
    const hp = b.foe.hp;
    throwAt(b, b.foeCenter());
    expect(types(b)).toContain('throw');
    expect(b.foe.hp).toBeLessThan(hp);
  });

  it('holding the pinch longer makes a bigger flame', () => {
    const quick = battle(foe([IDLE], { tempo: 99 }));
    throwAt(quick, quick.foeCenter(), 0.1);
    const slow = battle(foe([IDLE], { tempo: 99 }));
    throwAt(slow, slow.foeCenter(), 0.8);
    expect(slow.foe.maxHp - slow.foe.hp).toBeGreaterThan(quick.foe.maxHp - quick.foe.hp + 3);
  });

  it('no aiming: a throw from anywhere finds the foe, even as it moves', () => {
    const b = battle(foe([IDLE], { tempo: 99, strafe: 0.4 }));
    throwAt(b, { x: -0.9, y: -0.8 });
    expect(b.foe.hp).toBeLessThan(b.foe.maxHp);
    expect(types(b)).not.toContain('miss');
  });

  it('a flick carries the throw onto the foe', () => {
    const b = battle(foe([IDLE], { tempo: 99 }));
    const c = b.foeCenter();
    const from = { x: c.x, y: c.y - 0.55 };
    run(b, 0.4, input({ cursor: from, pinch: true }));
    // released while flicking upward toward the foe
    run(b, 0.6, input({ cursor: from, cursorVel: { x: 0, y: 2.4 } }));
    expect(b.foe.hp).toBeLessThan(b.foe.maxHp);
  });

  it('fire knocks an enemy bolt out of the air', () => {
    const b = battle(foe([IDLE], { tempo: 99 }));
    const s = shot(b, 'bolt', { x: -0.5, y: -0.4 }, { from: { x: -0.5, y: 0.2 }, pos: { x: -0.5, y: 0.2 }, travel: 1.2 });
    run(b, 0.55);
    const at = { ...s.pos };
    b.update(DT, input({ cursor: at, pinch: true }));
    run(b, 0.5, input({ cursor: at }));
    expect(types(b)).toContain('shotDown');
    expect(b.player.hp).toBe(b.player.maxHp);
  });
});

describe('Battle: warding', () => {
  it('an unwarded bolt hurts', () => {
    const b = battle(foe([IDLE], { tempo: 99 }));
    shot(b, 'bolt', { x: 0.4, y: -0.3 });
    run(b, 1.2);
    expect(b.player.hp).toBe(b.player.maxHp - 6);
    expect(types(b)).toContain('hurt');
  });

  it('a palm over the mark blocks it; one elsewhere does not', () => {
    const b = battle(foe([IDLE], { tempo: 99 }));
    shot(b, 'bolt', { x: 0.4, y: -0.3 });
    run(b, 1.2, input({ shields: [{ x: 0.4 + SHIELD_R * 0.8, y: -0.3 }] }));
    expect(b.player.hp).toBe(b.player.maxHp);
    expect(b.events.find((e) => e.type === 'blocked')).toMatchObject({ result: 'block' });

    const c = battle(foe([IDLE], { tempo: 99 }));
    shot(c, 'bolt', { x: 0.4, y: -0.3 });
    run(c, 1.2, input({ shields: [{ x: -0.5, y: 0.3 }] }));
    expect(c.player.hp).toBe(c.player.maxHp - 6);
  });

  it('dead centre reflects the bolt back into the foe', () => {
    const b = battle(foe([IDLE], { tempo: 99 }));
    shot(b, 'bolt', { x: 0.4, y: -0.3 });
    run(b, 1.8, input({ shields: [{ x: 0.42, y: -0.3 }] }));
    expect(b.events.find((e) => e.type === 'blocked')).toMatchObject({ result: 'perfect' });
    expect(b.foe.hp).toBeLessThan(b.foe.maxHp);
  });

  it('curses pass through an ordinary ward but not a holy one', () => {
    const b = battle(foe([IDLE], { tempo: 99 }));
    shot(b, 'curse', { x: 0, y: -0.2 });
    run(b, 1.2, input({ shields: [{ x: 0, y: -0.2 }] }));
    expect(b.player.weak).toBeGreaterThan(0);

    const h = battle(foe([IDLE], { tempo: 99 }), ['holyWard']);
    shot(h, 'curse', { x: 0, y: -0.2 });
    run(h, 1.2, input({ shields: [{ x: 0, y: -0.2 }] }));
    expect(h.player.weak).toBe(0);
  });

  it('melee: any raised palm blocks most of it; raising it just in time parries', () => {
    const b = battle(foe([IDLE], { tempo: 99 }));
    shot(b, 'melee', { x: 0, y: -0.1 }, { dmg: 8, travel: 0.55 });
    run(b, 0.8, input({ shields: [{ x: -0.6, y: -0.5 }] }));
    expect(b.player.hp).toBe(b.player.maxHp - 2);

    const p = battle(foe([IDLE], { tempo: 99 }));
    shot(p, 'melee', { x: 0, y: -0.1 }, { dmg: 8, travel: 0.55 });
    run(p, 0.8, (t) => input({ shields: t > 0.35 ? [{ x: 0.5, y: 0 }] : [] }));
    expect(p.player.hp).toBe(p.player.maxHp);
    expect(p.events.find((e) => e.type === 'blocked')).toMatchObject({ result: 'perfect' });
  });
});

describe('Battle: the foe', () => {
  it('telegraphs, then sends bolts at marked spots on your view', () => {
    const b = battle(foe([BOLT]));
    run(b, 1.4);
    expect(types(b)).toContain('foeWindup');
    run(b, 1.0);
    expect(types(b)).toContain('foeShot');
    run(b, 2.0);
    expect(b.player.hp).toBeLessThan(b.player.maxHp);
  });

  it('a charge is broken by hitting it hard enough', () => {
    const big: Move = { kind: 'charge', name: 'Rears back', next: { kind: 'attack', name: 'Smash', dmg: 30, style: 'melee' } };
    const b = battle(foe([big]));
    run(b, 1.5);
    expect(b.foe.charging).toBeGreaterThan(0);
    for (let i = 0; i < 4 && b.foe.charging > 0; i++) throwAt(b, b.foeCenter(), 0.7);
    expect(types(b)).toContain('interrupt');
    expect(b.foe.stun).toBeGreaterThan(0);
    run(b, 2);
    expect(b.player.hp).toBe(b.player.maxHp);
  });

  it('an unbroken charge unleashes the big blow', () => {
    const big: Move = { kind: 'charge', name: 'Rears back', next: { kind: 'attack', name: 'Smash', dmg: 30, style: 'melee' } };
    const b = battle(foe([big]));
    run(b, 6);
    expect(b.player.hp).toBe(b.player.maxHp - 30);
  });

  it('the training effigy waits until you have thrown fire at it', () => {
    const p = newPlayer();
    const b = new Battle(p, TRAINING_FOE, { seed: 1, tutorial: true });
    run(b, 8, input({ cursor: { x: 0.5, y: -0.5 } }));
    expect(b.tutorialStep).toBe(1);
    expect(b.foeShots.length).toBe(0);
    throwAt(b, b.foeCenter());
    expect(b.tutorialStep).toBe(2);
    run(b, 4, input({ cursor: { x: 0.5, y: -0.5 } }));
    expect(types(b)).toContain('foeShot');
    expect(b.player.hp).toBeGreaterThanOrEqual(1);
  });
});

describe('Battle: spells', () => {
  it('Chain Lightning: stretch between two pinches, release to strike and stun', () => {
    const b = battle(foe([IDLE], { tempo: 99 }), ['lightning']);
    const mana = b.player.mana;
    run(b, 0.5, input({ cursor: { x: 0.6, y: 0 }, pinch: true, offPos: { x: -0.6, y: 0 }, offPinch: true }));
    expect(b.charge?.kind).toBe('lightning');
    run(b, 0.1, input({ cursor: { x: 0.6, y: 0 } }));
    expect(b.foe.maxHp - b.foe.hp).toBeGreaterThanOrEqual(15);
    expect(b.foe.stun).toBeGreaterThan(0);
    expect(b.player.mana).toBeLessThan(mana);
  });

  it('Grasp: pinch a bolt in flight, then throw it back', () => {
    const b = battle(foe([IDLE], { tempo: 99 }), ['grasp']);
    const s = shot(b, 'bolt', { x: 0.3, y: -0.3 }, { travel: 1.5 });
    run(b, 0.7);
    const at = { ...s.pos };
    run(b, 0.6, input({ cursor: at, pinch: true }));
    expect(s.held).toBe(true);
    expect(b.player.hp).toBe(b.player.maxHp);
    const c = b.foeCenter();
    run(b, 0.2, input({ cursor: c, pinch: true }));
    run(b, 0.6, input({ cursor: c }));
    expect(b.foe.maxHp - b.foe.hp).toBeGreaterThanOrEqual(8);
  });

  it('a Sigil, drawn anywhere, places itself in the path of the next bolt', () => {
    const b = battle(foe([IDLE], { tempo: 99 }), ['sigil']);
    b.update(DT, input({ gestures: ['circle'], circle: { at: { x: -0.8, y: 0.6 }, r: 0.2 } }));
    expect(b.sigils.length).toBe(1);
    shot(b, 'bolt', { x: 0.3, y: -0.2 }, { from: { x: 0.3, y: 0.2 }, pos: { x: 0.3, y: 0.2 } });
    run(b, 1.3);
    expect(b.player.hp).toBe(b.player.maxHp);
    expect(b.events.find((e) => e.type === 'shotDown')).toMatchObject({ by: 'sigil' });
  });

  it('Grasp: an off-hand pinch seizes the next bolt, wherever it is; letting go hurls it home', () => {
    const b = battle(foe([IDLE], { tempo: 99 }), ['grasp']);
    const s = shot(b, 'bolt', { x: -0.6, y: -0.4 }, { travel: 1.5 });
    run(b, 0.5);
    run(b, 0.6, input({ offPos: { x: -0.9, y: -0.6 }, offPinch: true }));
    expect(s.held).toBe(true);
    run(b, 0.6, input({ offPos: { x: -0.9, y: -0.6 } }));
    expect(b.foe.maxHp - b.foe.hp).toBeGreaterThanOrEqual(8);
    expect(b.player.hp).toBe(b.player.maxHp);
  });

  it('Wave of Flame burns up bolts in flight and scorches the foe', () => {
    const b = battle(foe([IDLE], { tempo: 99 }), ['flameWave']);
    shot(b, 'bolt', { x: 0.3, y: -0.2 });
    shot(b, 'bolt', { x: -0.5, y: 0.5 }, { id: 998 });
    run(b, 0.3);
    b.update(DT, input({ gestures: ['swipe'], cursor: { x: 0, y: -0.9 } }));
    run(b, 1.2);
    expect(b.player.hp).toBe(b.player.maxHp);
    expect(b.foe.hp).toBeLessThan(b.foe.maxHp);
  });

  it('Mending Light heals while your palms are together, and costs mana', () => {
    const b = battle(foe([IDLE], { tempo: 99 }), ['mend']);
    b.player.hp = 20;
    const m0 = b.player.mana;
    run(b, 2, input({ channel: true }));
    expect(b.player.hp).toBeGreaterThan(28);
    expect(b.player.mana).toBeLessThan(m0);
  });

  it('spells cost mana, which comes back over time', () => {
    const b = battle(foe([IDLE], { tempo: 99 }), ['gale']);
    b.player.mana = 1;
    b.update(DT, input({ gestures: ['push'] }));
    expect(types(b)).toContain('noMana');
    run(b, 2.5);
    expect(b.player.mana).toBeGreaterThan(2);
    b.update(DT, input({ gestures: ['push'] }));
    expect(b.events.some((e) => e.type === 'cast' && e.spell === 'gale')).toBe(true);
  });

  it('a gesture for an unlearned spell is reported, not cast', () => {
    const b = battle(foe([IDLE], { tempo: 99 }));
    b.update(DT, input({ gestures: ['palmsRaised'] }));
    expect(b.events).toContainEqual({ type: 'unknownGesture', gesture: 'palmsRaised', spell: 'starfall' });
  });

  it('killing the foe wins; falling loses', () => {
    const b = battle(foe([IDLE], { tempo: 99, hp: 1 }));
    throwAt(b, b.foeCenter());
    expect(b.phase).toBe('victory');
    const d = battle(foe([{ ...BOLT, dmg: 80 }]));
    run(d, 5);
    expect(d.phase).toBe('defeat');
  });
});

describe('Battle: no aiming', () => {
  it('a firebolt thrown while a curse is in flight seeks it out and burns it up', () => {
    const b = battle(foe([IDLE], { tempo: 99 }));
    shot(b, 'curse', { x: -0.6, y: -0.4 }, { travel: 1.9 });
    run(b, 0.3);
    throwAt(b, { x: 0.8, y: -0.8 }, 0.2);
    expect(b.events.find((e) => e.type === 'shotDown')).toBeTruthy();
    run(b, 2);
    expect(b.player.weak).toBe(0);
  });
});
