import { describe, expect, it } from 'vitest';
import { Duel, type DuelInput, type DuelEvent } from '../src/game/duel';
import type { FoeDef } from '../src/game/foes';
import { ACTS, TRAINING_FOE } from '../src/game/foes';
import { newPlayer, Run } from '../src/game/run';
import type { SpellGestureId } from '../src/input/spellGestures';

const DT = 1 / 60;
const idle = (): DuelInput => ({ gestures: [], castSpell: null, ward: false, holyWard: false });

function tick(d: Duel, secs: number, input: (t: number) => DuelInput = idle): DuelEvent[] {
  const out: DuelEvent[] = [];
  const n = Math.round(secs / DT);
  for (let i = 0; i < n; i++) {
    d.update(DT, input(d.time));
    out.push(...d.events);
    d.events.length = 0;
  }
  return out;
}

function untilPhase(d: Duel, phase: Duel['phase'], input: (t: number) => DuelInput = idle, max = 20): DuelEvent[] {
  const out: DuelEvent[] = [];
  for (let t = 0; t < max && d.phase !== phase; t += DT) {
    d.update(DT, input(d.time));
    out.push(...d.events);
    d.events.length = 0;
  }
  expect(d.phase).toBe(phase);
  return out;
}

const gesture = (g: SpellGestureId): DuelInput => ({ ...idle(), gestures: [g] });

const dummy = (dmg = 10, extra: Partial<FoeDef> = {}): FoeDef => ({
  id: 'd', name: 'D', title: '', model: 'scarecrow', hp: 100,
  moves: [{ kind: 'attack', name: 'Hit', dmg, style: 'melee' }], ...extra,
});

describe('duel', () => {
  it('waits for a spell gesture on your turn, then the foe attacks', () => {
    const d = new Duel(newPlayer(), dummy(), { seed: 1 });
    untilPhase(d, 'player');
    tick(d, 5); // idle: nothing happens at your own pace
    expect(d.phase).toBe('player');
    d.update(DT, gesture('pinchTap'));
    expect(d.phase).toBe('cast');
    const ev = untilPhase(d, 'foe');
    expect(ev.find((e) => e.type === 'spellImpact')).toMatchObject({ spell: 'firebolt', damage: 6 });
    expect(d.foe.hp).toBe(94);
    const ev2 = untilPhase(d, 'player');
    expect(ev2.find((e) => e.type === 'impact')).toMatchObject({ result: 'hit', damage: 10 });
    expect(d.player.hp).toBe(40);
  });

  it('a gesture for an unlearned spell is reported, not cast', () => {
    const d = new Duel(newPlayer(), dummy(), { seed: 1 });
    untilPhase(d, 'player');
    d.update(DT, gesture('slamDown'));
    expect(d.phase).toBe('player');
    expect(d.events).toContainEqual({ type: 'unknownGesture', gesture: 'slamDown', spell: 'thunder' });
  });

  it('spells cost mana and meditate restores it', () => {
    const p = newPlayer();
    p.spells.thunder = 1;
    p.mana = 1;
    const d = new Duel(p, dummy(1), { seed: 1 });
    untilPhase(d, 'player');
    d.player.mana = 1;
    d.update(DT, gesture('slamDown'));
    expect(d.events.some((e) => e.type === 'noMana')).toBe(true);
    expect(d.phase).toBe('player');
    d.update(DT, gesture('meditate'));
    untilPhase(d, 'foe');
    expect(d.player.mana).toBe(4);
  });

  const wardTest = (raiseBefore: number | null) => {
    const d = new Duel(newPlayer(), dummy(10), { seed: 1 });
    untilPhase(d, 'player');
    d.update(DT, gesture('pinchTap'));
    untilPhase(d, 'foe');
    // Wait for the telegraph, then raise the ward `raiseBefore` seconds before impact.
    const ev = untilPhase(d, 'player', (t) => {
      const imp = d.nextImpact;
      const up = raiseBefore !== null && !!imp && t >= imp.at - raiseBefore;
      return { ...idle(), ward: up };
    });
    return { d, impact: ev.find((e) => e.type === 'impact') as Extract<DuelEvent, { type: 'impact' }> };
  };

  it('a ward raised just before impact is perfect: no damage and a riposte', () => {
    const { d, impact } = wardTest(0.25);
    expect(impact.result).toBe('perfect');
    expect(d.player.hp).toBe(50);
    expect(impact.riposte).toBeGreaterThan(0);
    expect(d.foe.hp).toBe(100 - 6 - impact.riposte);
  });

  it('a ward held long before impact halves the damage', () => {
    const { d, impact } = wardTest(1.5);
    expect(impact.result).toBe('ward');
    expect(d.player.hp).toBe(45);
  });

  it('chill halves the next attack; barrier absorbs damage', () => {
    const p = newPlayer();
    p.spells.frostLance = 1;
    p.spells.sigil = 1;
    const d = new Duel(p, dummy(10), { seed: 1 });
    untilPhase(d, 'player');
    d.update(DT, gesture('flickUp'));
    untilPhase(d, 'foe');
    untilPhase(d, 'player');
    expect(d.player.hp).toBe(45);
    d.update(DT, gesture('circle'));
    untilPhase(d, 'foe');
    expect(d.player.barrier).toBe(10);
    untilPhase(d, 'player');
    expect(d.player.hp).toBe(45);
  });

  it('thunder interrupts a charging foe, stunning it', () => {
    const p = newPlayer();
    p.spells.thunder = 1;
    const foe: FoeDef = dummy(5, {
      moves: [{ kind: 'charge', name: 'C', next: { kind: 'attack', name: 'Big', dmg: 40, style: 'melee' } }],
    });
    const d = new Duel(p, foe, { seed: 1 });
    untilPhase(d, 'player');
    d.update(DT, gesture('pinchTap'));
    untilPhase(d, 'foe');
    untilPhase(d, 'player');
    expect(d.foe.charging).toBe(true);
    expect(d.foe.intent).toMatchObject({ name: 'Big' });
    d.player.mana = 5;
    d.update(DT, gesture('slamDown'));
    const ev = untilPhase(d, 'foe');
    expect(ev.some((e) => e.type === 'interrupt')).toBe(true);
    const ev2 = untilPhase(d, 'player');
    expect(ev2.some((e) => e.type === 'foeStunned')).toBe(true);
    expect(d.player.hp).toBe(50);
  });

  it('only a holy ward blocks curses', () => {
    const p = newPlayer();
    const foe = dummy(0, { moves: [{ kind: 'curse', name: 'Hex', curse: 'weak', amount: 2 }] });
    const d = new Duel(p, foe, { seed: 1 });
    untilPhase(d, 'player');
    d.update(DT, gesture('pinchTap'));
    untilPhase(d, 'player', () => ({ ...idle(), ward: true, holyWard: true }));
    expect(d.player.weak).toBe(1); // cursed (2), then one turn ticked off — no Holy Ward known
    p.spells.holyWard = 1;
    p.weak = 0;
    d.update(DT, gesture('pinchTap'));
    untilPhase(d, 'player', () => ({ ...idle(), ward: true, holyWard: true }));
    expect(d.player.weak).toBe(0);
  });

  it('killing the foe ends in victory; the tutorial cannot kill you', () => {
    const d = new Duel(newPlayer(), TRAINING_FOE, { seed: 1, tutorial: true });
    untilPhase(d, 'player');
    d.update(DT, gesture('meditate'));
    expect(d.events.some((e) => e.type === 'notAllowed')).toBe(true);
    for (let i = 0; i < 10 && !d.over; i++) {
      if (d.phase === 'player') {
        d.update(DT, gesture(d.allowed?.[0] === 'meditate' ? 'meditate' : 'pinchTap'));
        continue;
      }
      tick(d, 0.5);
    }
    for (let i = 0; i < 200 && !d.over; i++) {
      d.update(DT, d.phase === 'player' ? gesture('pinchTap') : idle());
      tick(d, 0.2);
    }
    expect(d.phase).toBe('victory');
  });

  it('dying ends in defeat', () => {
    const p = newPlayer();
    p.hp = 5;
    const d = new Duel(p, dummy(10), { seed: 1 });
    untilPhase(d, 'player');
    d.update(DT, gesture('pinchTap'));
    untilPhase(d, 'defeat');
    expect(d.player.hp).toBe(0);
  });
});

describe('run', () => {
  it('plans three acts of two foes and a boss', () => {
    const r = new Run(42);
    expect(r.path).toHaveLength(9);
    ACTS.forEach((act, a) => {
      const part = r.path.filter((e) => e.act === a);
      expect(part[2].foe).toBe(act.boss);
      expect(part[0].foe).not.toBe(part[1].foe);
    });
  });

  it('offers three distinct rewards, learning applies', () => {
    const r = new Run(7);
    const rewards = r.winDuel();
    expect(rewards).toHaveLength(3);
    const learn = rewards.find((x) => x.kind === 'learn');
    expect(learn).toBeTruthy();
    r.applyReward(learn!);
    if (learn!.kind === 'learn') expect(r.player.spells[learn!.spell]).toBe(1);
    expect(r.step).toBe(1);
  });

  it('a whole run can be played to the end with simple casting', () => {
    const r = new Run(3);
    let duels = 0;
    while (!r.finished) {
      r.prepareDuel();
      r.player.hp = r.player.maxHp; // keep the bot alive: this only checks the plumbing
      const d = new Duel(r.player, r.current!.foe, { seed: duels, power: r.power(r.current!) });
      for (let i = 0; i < 20000 && !d.over; i++) {
        d.update(0.05, d.phase === 'player' ? gesture('pinchTap') : { ...idle(), ward: true });
        d.events.length = 0;
        r.player.hp = r.player.maxHp;
      }
      expect(d.phase).toBe('victory');
      const rw = r.winDuel();
      if (rw.length) r.applyReward(rw[0]);
      duels++;
    }
    expect(duels).toBe(9);
    expect(Object.keys(r.player.spells).length).toBeGreaterThan(5);
  });
});
