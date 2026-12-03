// One duel: you against one foe, in turns. Your turn waits for a spell gesture; the foe's turn
// plays out on a timeline of telegraphs and impacts that you answer with a timed ward.
// No rendering, no DOM: the renderer, audio and HUD react to `events`.

import type { SpellGestureId } from '../input/spellGestures';
import type { CurseKind, FoeDef, Move } from './foes';
import { anySpellForGesture, scale, spellForGesture, SPELLS, type SpellId } from './spells';

export interface PlayerState {
  hp: number;
  maxHp: number;
  mana: number;
  maxMana: number;
  spells: Partial<Record<SpellId, number>>;
  barrier: number;
  thorns: number;
  thornsTurns: number;
  burn: number;
  weak: number;
  hex: number;
}

export interface FoeState {
  def: FoeDef;
  hp: number;
  maxHp: number;
  guard: number;
  burn: number;
  weak: number;
  chill: boolean;
  stunned: boolean;
  charging: boolean;
  intent: Move;
  moveIdx: number;
  /** Damage multiplier from run depth. */
  power: number;
}

export type DuelPhase = 'intro' | 'player' | 'cast' | 'foe' | 'victory' | 'defeat';
export type WardResult = 'hit' | 'ward' | 'perfect';

export type DuelEvent =
  | { type: 'playerTurn'; turn: number; manaGained: number }
  | { type: 'foeTurn'; turn: number }
  | { type: 'cast'; spell: SpellId; level: number; flight: number }
  | { type: 'spellImpact'; spell: SpellId; damage: number; absorbed: number; heal: number; barrier: number }
  | { type: 'meditate'; mana: number }
  | { type: 'unknownGesture'; gesture: SpellGestureId; spell: SpellId | null }
  | { type: 'notAllowed'; spell: SpellId }
  | { type: 'noMana'; spell: SpellId }
  | { type: 'intent'; move: Move }
  | { type: 'telegraph'; move: Move; hit: number; hits: number; windup: number; travel: number; curse: boolean }
  | { type: 'impact'; move: Move; damage: number; result: WardResult; absorbed: number; riposte: number; thorns: number; curse?: CurseKind; cursed?: boolean }
  | { type: 'foeGuard'; amount: number }
  | { type: 'foeHeal'; amount: number }
  | { type: 'foeCharge'; move: Move }
  | { type: 'foeStunned' }
  | { type: 'interrupt' }
  | { type: 'burnTick'; who: 'player' | 'foe'; amount: number }
  | { type: 'victory' }
  | { type: 'defeat' };

export interface DuelInput {
  gestures: SpellGestureId[];
  /** Direct cast (keyboard number keys / clicking the spellbook). */
  castSpell: SpellId | null;
  ward: boolean;
  holyWard: boolean;
}

export const PERFECT_WINDOW = 0.45;
const WINDUP_FIRST = 0.85;
const WINDUP_NEXT = 0.35;
const TRAVEL: Record<string, number> = { melee: 0.6, bolt: 1.15, breath: 1.0, curse: 1.25 };

interface Step {
  at: number;
  run: () => void;
}

export class Duel {
  phase: DuelPhase = 'intro';
  phaseTime = 0;
  time = 0;
  turn = 0;
  events: DuelEvent[] = [];
  readonly foe: FoeState;
  /** Spell being cast (during 'cast'). */
  casting: SpellId | null = null;
  /** Upcoming impact during the foe's turn (for the ward timing ring). */
  nextImpact: { at: number; telegraphAt: number; curse: boolean } | null = null;
  /** In the training duel, which spells each turn allows. */
  tutorial: boolean;
  allowed: SpellId[] | null = null;
  private wardUp = false;
  private wardRaisedAt = -Infinity;
  private steps: Step[] = [];
  private rand: () => number;

  constructor(public player: PlayerState, def: FoeDef, opts: { power?: number; tutorial?: boolean; seed?: number } = {}) {
    let s = (opts.seed ?? Date.now()) >>> 0 || 1;
    this.rand = () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
    this.tutorial = !!opts.tutorial;
    const start = def.shuffle ? Math.floor(this.rand() * def.moves.length) : 0;
    this.foe = {
      def,
      hp: def.hp,
      maxHp: def.hp,
      guard: 0,
      burn: 0,
      weak: 0,
      chill: false,
      stunned: false,
      charging: false,
      intent: def.moves[start],
      moveIdx: start,
      power: opts.power ?? 1,
    };
    player.barrier = 0;
  }

  private emit(e: DuelEvent): void {
    this.events.push(e);
  }

  private setPhase(p: DuelPhase): void {
    this.phase = p;
    this.phaseTime = 0;
  }

  get over(): boolean {
    return this.phase === 'victory' || this.phase === 'defeat';
  }

  // -------------------------------------------------------------------------------------------

  update(dt: number, input: DuelInput): void {
    this.time += dt;
    this.phaseTime += dt;
    // Ward edge tracking (any phase, so raising early still counts from the right moment).
    const wardNow = input.ward || input.holyWard;
    if (wardNow && !this.wardUp) this.wardRaisedAt = this.time;
    this.wardUp = wardNow;

    switch (this.phase) {
      case 'intro':
        if (this.phaseTime > 1.6) {
          this.emit({ type: 'intent', move: this.foe.intent });
          this.startPlayerTurn(true);
        }
        break;
      case 'player':
        this.handlePlayerInput(input);
        break;
      case 'cast':
      case 'foe':
        this.runSteps(input);
        break;
      default:
        break;
    }
  }

  private runSteps(input: DuelInput): void {
    while (this.steps.length && this.steps[0].at <= this.phaseTime && !this.over) {
      const s = this.steps.shift()!;
      this.currentInput = input;
      s.run();
    }
  }

  private currentInput: DuelInput = { gestures: [], castSpell: null, ward: false, holyWard: false };

  // --- player turn -----------------------------------------------------------------------------

  private startPlayerTurn(first = false): void {
    const p = this.player;
    this.turn++;
    p.barrier = 0;
    let gained = 0;
    if (!first) {
      gained = Math.max(0, 2 - (p.hex > 0 ? 1 : 0));
      p.mana = Math.min(p.maxMana, p.mana + gained);
      if (p.burn > 0) {
        const b = p.burn;
        this.damagePlayer(b);
        this.emit({ type: 'burnTick', who: 'player', amount: b });
        p.burn = Math.max(0, p.burn - 1);
      }
      p.weak = Math.max(0, p.weak - 1);
      p.hex = Math.max(0, p.hex - 1);
      if (p.thornsTurns > 0 && --p.thornsTurns === 0) p.thorns = 0;
    }
    if (this.checkDefeat()) return;
    if (this.tutorial) this.allowed = this.turn === 1 ? ['firebolt'] : this.turn === 2 ? ['meditate'] : null;
    this.setPhase('player');
    this.nextImpact = null;
    this.emit({ type: 'playerTurn', turn: this.turn, manaGained: gained });
  }

  private handlePlayerInput(input: DuelInput): void {
    let spell: SpellId | null = input.castSpell;
    if (!spell) {
      for (const g of input.gestures) {
        const s = spellForGesture(g, this.player.spells);
        if (s) {
          spell = s;
          break;
        }
        // A recognized gesture for a spell you haven't learned: tell the player.
        if (g !== 'pinchTap' || !this.player.spells.firebolt) this.emit({ type: 'unknownGesture', gesture: g, spell: anySpellForGesture(g) });
      }
    }
    if (spell) this.tryCast(spell);
  }

  /** Attempt to cast. Returns true if the spell went off. */
  tryCast(spell: SpellId): boolean {
    if (this.phase !== 'player') return false;
    const def = SPELLS[spell];
    const lvl = this.player.spells[spell] ?? 0;
    if (!lvl || !def.gesture) return false;
    if (this.allowed && !this.allowed.includes(spell)) {
      this.emit({ type: 'notAllowed', spell });
      return false;
    }
    if (this.player.mana < def.mana) {
      this.emit({ type: 'noMana', spell });
      return false;
    }
    this.player.mana -= def.mana;
    this.casting = spell;
    this.setPhase('cast');
    this.emit({ type: 'cast', spell, level: lvl, flight: def.flight });
    this.steps = [
      { at: def.flight, run: () => this.resolveSpell(spell, lvl) },
      { at: def.flight + 0.75, run: () => this.startFoeTurn() },
    ];
    return true;
  }

  private resolveSpell(spell: SpellId, lvl: number): void {
    const d = SPELLS[spell];
    const p = this.player;
    const f = this.foe;
    let damage = 0, absorbed = 0, heal = 0, barrier = 0;
    if (spell === 'meditate') {
      const before = p.mana;
      p.mana = Math.min(p.maxMana, p.mana + 3);
      this.emit({ type: 'meditate', mana: p.mana - before });
      return;
    }
    if (d.damage) {
      let dmg = scale(d.damage, lvl);
      if (p.weak > 0) dmg = Math.round(dmg * 0.7);
      [damage, absorbed] = this.damageFoe(dmg);
    }
    if (d.burn) f.burn += scale(d.burn, lvl);
    if (d.chill) f.chill = true;
    if (d.weak) f.weak += d.weak;
    if (d.interrupt && f.charging) {
      f.charging = false;
      f.stunned = true;
      this.emit({ type: 'interrupt' });
    }
    if (d.heal) {
      heal = Math.min(p.maxHp - p.hp, spell === 'leech' ? Math.min(scale(d.heal, lvl), damage + absorbed) : scale(d.heal, lvl));
      p.hp += heal;
    }
    if (spell === 'mend') {
      p.burn = 0;
      p.weak = 0;
      p.hex = 0;
    }
    if (d.barrier) {
      barrier = scale(d.barrier, lvl);
      p.barrier += barrier;
    }
    if (d.thorns) {
      p.thorns = scale(d.thorns, lvl);
      p.thornsTurns = 2;
    }
    this.emit({ type: 'spellImpact', spell, damage, absorbed, heal, barrier });
    this.checkVictory();
  }

  /** Returns [hp damage, absorbed by guard]. */
  private damageFoe(raw: number): [number, number] {
    const f = this.foe;
    let dmg = Math.max(0, Math.round(raw * (1 - (f.def.armor ?? 0))));
    const absorbed = Math.min(f.guard, dmg);
    f.guard -= absorbed;
    dmg -= absorbed;
    f.hp = Math.max(0, f.hp - dmg);
    return [dmg, absorbed];
  }

  private damagePlayer(dmg: number): number {
    const p = this.player;
    const absorbed = Math.min(p.barrier, dmg);
    p.barrier -= absorbed;
    const rest = dmg - absorbed;
    p.hp = Math.max(this.tutorial ? 1 : 0, p.hp - rest);
    return absorbed;
  }

  private checkVictory(): boolean {
    if (this.foe.hp <= 0 && !this.over) {
      this.steps = [];
      this.setPhase('victory');
      this.nextImpact = null;
      this.emit({ type: 'victory' });
      return true;
    }
    return false;
  }

  private checkDefeat(): boolean {
    if (this.player.hp <= 0 && !this.over) {
      this.steps = [];
      this.setPhase('defeat');
      this.nextImpact = null;
      this.emit({ type: 'defeat' });
      return true;
    }
    return false;
  }

  // --- foe turn ---------------------------------------------------------------------------------

  private startFoeTurn(): void {
    const f = this.foe;
    this.casting = null;
    this.setPhase('foe');
    this.emit({ type: 'foeTurn', turn: this.turn });
    f.guard = 0;
    const steps: Step[] = [];
    let t = 0.35;
    if (f.burn > 0) {
      steps.push({
        at: t,
        run: () => {
          const b = f.burn;
          f.hp = Math.max(0, f.hp - b);
          f.burn = Math.max(0, f.burn - 1);
          this.emit({ type: 'burnTick', who: 'foe', amount: b });
          this.checkVictory();
        },
      });
      t += 0.6;
    }
    if (f.stunned) {
      steps.push({ at: t, run: () => this.emit({ type: 'foeStunned' }) });
      t += 1.2;
      steps.push({
        at: t,
        run: () => {
          f.stunned = false;
          f.weak = Math.max(0, f.weak - 1);
          f.chill = false;
          this.chooseIntent(null);
          this.startPlayerTurn();
        },
      });
      this.steps = steps;
      return;
    }
    const move = f.intent;
    t = this.scheduleMove(move, steps, t);
    steps.push({
      at: t + 0.7,
      run: () => {
        f.weak = Math.max(0, f.weak - 1);
        f.chill = false;
        this.nextImpact = null;
        this.chooseIntent(move);
        this.startPlayerTurn();
      },
    });
    this.steps = steps;
  }

  private scheduleMove(move: Move, steps: Step[], t: number): number {
    const f = this.foe;
    switch (move.kind) {
      case 'attack': {
        const hits = move.hits ?? 1;
        for (let i = 0; i < hits; i++) {
          const windup = i === 0 ? WINDUP_FIRST : WINDUP_NEXT;
          const travel = TRAVEL[move.style];
          const tele = t;
          const impact = t + windup + travel;
          steps.push({
            at: tele,
            run: () => {
              this.nextImpact = { at: this.time + windup + travel, telegraphAt: this.time, curse: false };
              this.emit({ type: 'telegraph', move, hit: i, hits, windup, travel, curse: false });
            },
          });
          steps.push({ at: impact, run: () => this.resolveHit(move) });
          t = impact + 0.12;
        }
        return t;
      }
      case 'curse': {
        const windup = WINDUP_FIRST, travel = TRAVEL.curse;
        steps.push({
          at: t,
          run: () => {
            this.nextImpact = { at: this.time + windup + travel, telegraphAt: this.time, curse: true };
            this.emit({ type: 'telegraph', move, hit: 0, hits: 1, windup, travel, curse: true });
          },
        });
        steps.push({ at: t + windup + travel, run: () => this.resolveCurse(move) });
        return t + windup + travel + 0.1;
      }
      case 'guard':
        steps.push({
          at: t + 0.6,
          run: () => {
            f.guard += Math.round(move.amount * f.power);
            this.emit({ type: 'foeGuard', amount: f.guard });
          },
        });
        return t + 1.1;
      case 'heal':
        steps.push({
          at: t + 0.6,
          run: () => {
            const h = Math.min(f.maxHp - f.hp, Math.round(move.amount * f.power));
            f.hp += h;
            this.emit({ type: 'foeHeal', amount: h });
          },
        });
        return t + 1.1;
      case 'charge':
        steps.push({
          at: t + 0.5,
          run: () => {
            f.charging = true;
            this.emit({ type: 'foeCharge', move });
          },
        });
        return t + 1.2;
    }
  }

  private judgeWard(): WardResult {
    if (!this.wardUp) return 'hit';
    return this.time - this.wardRaisedAt <= PERFECT_WINDOW ? 'perfect' : 'ward';
  }

  private resolveHit(move: Move & { kind: 'attack' } | Move): void {
    if (move.kind !== 'attack') return;
    const f = this.foe;
    const p = this.player;
    const holy = !!p.spells.holyWard && this.currentInput.holyWard;
    let dmg = move.dmg * f.power;
    if (f.weak > 0) dmg *= 0.7;
    if (f.chill) dmg *= 0.5;
    dmg = Math.round(dmg);
    const result = this.judgeWard();
    let riposte = 0;
    if (result === 'perfect') {
      riposte = holy ? 6 : 3;
      dmg = 0;
    } else if (result === 'ward') dmg = Math.round(dmg * 0.5);
    const absorbed = this.damagePlayer(dmg);
    const taken = dmg - absorbed;
    if (move.lifesteal && taken > 0) f.hp = Math.min(f.maxHp, f.hp + taken);
    if (move.burn && result !== 'perfect') p.burn += move.burn;
    let thorns = 0;
    if (move.style === 'melee' && p.thorns > 0) thorns = p.thorns;
    if (riposte + thorns > 0) this.damageFoe(riposte + thorns);
    this.emit({ type: 'impact', move, damage: taken, result, absorbed, riposte, thorns });
    this.nextImpact = null;
    if (!this.checkVictory()) this.checkDefeat();
  }

  private resolveCurse(move: Move): void {
    if (move.kind !== 'curse') return;
    const p = this.player;
    const blocked = !!p.spells.holyWard && this.currentInput.holyWard;
    if (!blocked) {
      const a = Math.round(move.amount * (move.curse === 'burn' ? this.foe.power : 1));
      if (move.curse === 'weak') p.weak += a;
      else if (move.curse === 'hex') p.hex += a;
      else p.burn += a;
    }
    this.emit({ type: 'impact', move, damage: 0, result: blocked ? 'perfect' : 'hit', absorbed: 0, riposte: 0, thorns: 0, curse: move.curse, cursed: !blocked });
    this.nextImpact = null;
  }

  private chooseIntent(last: Move | null): void {
    const f = this.foe;
    const moves = f.def.moves;
    if (last && last.kind === 'charge' && f.charging) {
      f.intent = last.next;
    } else {
      f.charging = false;
      if (f.def.shuffle) {
        let i = Math.floor(this.rand() * moves.length);
        if (i === f.moveIdx) i = (i + 1) % moves.length;
        f.moveIdx = i;
      } else f.moveIdx = (f.moveIdx + 1) % moves.length;
      f.intent = moves[f.moveIdx];
    }
    this.emit({ type: 'intent', move: f.intent });
  }

  /** Damage the current intent would deal per hit, after weak/chill (for the intent badge). */
  intentDamage(): number {
    const m = this.foe.intent;
    if (m.kind !== 'attack') return 0;
    let d = m.dmg * this.foe.power;
    if (this.foe.weak > 0) d *= 0.7;
    if (this.foe.chill) d *= 0.5;
    return Math.round(d);
  }

  /** Ward state for the HUD. */
  get wardIsUp(): boolean {
    return this.wardUp;
  }
}
