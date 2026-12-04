// One real-time battle: you against one foe. No turns: the foe telegraphs and performs moves on
// its own clock while you conjure, aim and throw with your hands and hold up your palms to ward.
//
// Space: everything the player touches lives in screen space (NDC, x and y in -1..1, y up).
// Projectiles also have a depth: 0 at the player's face, 1 at the foe. Distances are measured
// with x scaled by the aspect ratio, so circles are round on screen.
//
// No rendering, no DOM: the renderer reads the live state (shots, sigils, waves, hands) every
// frame and reacts to one-shot `events`.

import type { SpellGestureId } from '../input/spellGestures';
import type { CurseKind, FoeDef, Move } from './foes';
import { anySpellForGesture, scale, scaleF, spellForGesture, SPELLS, type SpellId } from './spells';

export interface V2 {
  x: number;
  y: number;
}

export interface PlayerState {
  hp: number;
  maxHp: number;
  mana: number;
  maxMana: number;
  /** Mana regained per second. */
  regen: number;
  spells: Partial<Record<SpellId, number>>;
  barrier: number;
  barrierTime: number;
  thorns: number;
  thornsTime: number;
  /** Burn left to take (drains at BURN_RATE per second). */
  burn: number;
  /** Seconds of Weakness (your damage ×0.7) and Hex (mana regen halved). */
  weak: number;
  hex: number;
}

export interface FoeState {
  def: FoeDef;
  hp: number;
  maxHp: number;
  guard: number;
  guardTime: number;
  burn: number;
  /** Seconds left of each status. */
  weak: number;
  chill: number;
  stun: number;
  /** Seconds left gathering power (0 = not charging), and damage needed to break it. */
  charging: number;
  chargeTotal: number;
  breakNeed: number;
  breakDealt: number;
  /** Screen-space drift (NDC x of the foe's body). */
  x: number;
  power: number;
  /** The move shown above its head: the one it will do next (or is doing). */
  intent: Move;
  moveIdx: number;
  /** idle → windup → act → idle. */
  state: 'idle' | 'windup' | 'act';
  stateTime: number;
  windup: number;
  /** Seconds until the next move begins (while idle). */
  nextIn: number;
}

export type ShotKind = 'bolt' | 'curse' | 'ember' | 'melee';

/** Something the foe threw at you. */
export interface FoeShot {
  id: number;
  kind: ShotKind;
  from: V2;
  to: V2;
  pos: V2;
  /** 1 at the foe → 0 at you. */
  depth: number;
  t: number;
  travel: number;
  dmg: number;
  burn: number;
  curse?: CurseKind;
  curseAmount: number;
  lifesteal: boolean;
  /** Hit radius in screen units (for shooting it down and for blocking it). */
  radius: number;
  held: boolean;
  move: string;
}

export type MyShotKind = 'fire' | 'frost' | 'reflect' | 'hurl';

/** Something you threw at the foe. */
export interface MyShot {
  id: number;
  kind: MyShotKind;
  spell: SpellId;
  from: V2;
  to: V2;
  pos: V2;
  /** 0 at you → 1 at the foe. */
  depth: number;
  t: number;
  travel: number;
  dmg: number;
  size: number;
  chill: number;
  /** Keeps flying after it smashes an enemy bolt. */
  pierce: boolean;
  /** Original foe shot kind for hurled/reflected bolts (for colour). */
  from_kind?: ShotKind;
  /** A curse this firebolt is seeking out (ordinary shields can't stop curses). */
  target?: FoeShot;
}

export interface Sigil {
  id: number;
  pos: V2;
  r: number;
  depth: number;
  until: number;
  born: number;
}

export interface Wave {
  id: number;
  y: number;
  depth: number;
  hitFoe: boolean;
}

export type HandCharge =
  | { kind: 'fire'; t: number }
  | { kind: 'grab'; shot: FoeShot; off: boolean }
  | { kind: 'lightning'; t: number; strength: number }
  | null;

export type BlockResult = 'block' | 'perfect';

export type BattleEvent =
  | { type: 'start' }
  | { type: 'cast'; spell: SpellId; level: number; at: V2; times?: number[] }
  | { type: 'throw'; shot: MyShot }
  | { type: 'foeHit'; spell: SpellId; damage: number; absorbed: number; at: V2; big: boolean }
  | { type: 'miss'; at: V2 }
  | { type: 'shotDown'; shot: FoeShot; by: SpellId | 'sigil'; at: V2 }
  | { type: 'blocked'; shot: FoeShot; result: BlockResult; damage: number; at: V2; holy: boolean }
  | { type: 'hurt'; shot: FoeShot; damage: number; absorbed: number; at: V2 }
  | { type: 'cursed'; curse: CurseKind; amount: number }
  | { type: 'thorns'; damage: number }
  | { type: 'grab'; shot: FoeShot }
  | { type: 'foeWindup'; move: Move; windup: number }
  | { type: 'foeShot'; shot: FoeShot }
  | { type: 'lunge'; move: Move; travel: number }
  | { type: 'foeGuard'; amount: number }
  | { type: 'foeHeal'; amount: number }
  | { type: 'foeCharge'; move: Move; time: number; need: number }
  | { type: 'interrupt' }
  | { type: 'heal'; amount: number }
  | { type: 'barrier'; amount: number }
  | { type: 'cleanse' }
  | { type: 'burnTick'; who: 'player' | 'foe'; amount: number }
  | { type: 'noMana'; spell: SpellId }
  | { type: 'unknownGesture'; gesture: SpellGestureId; spell: SpellId | null }
  | { type: 'tutorial'; step: number }
  | { type: 'victory' }
  | { type: 'defeat' };

/** Everything the battle needs from your hands (or the mouse and keyboard), once per frame. */
export interface BattleInput {
  /** Casting-hand cursor (NDC), or null when the hand is out of view. */
  cursor: V2 | null;
  /** Cursor velocity, NDC per second. */
  cursorVel: V2;
  /** Casting hand pinching (or mouse button held). */
  pinch: boolean;
  /** Off hand: palm position (NDC) and whether it pinches. */
  offPos: V2 | null;
  offPinch: boolean;
  /** Open palms facing the camera (NDC positions). Each is a ward. */
  shields: V2[];
  /** Discrete spell gestures since the last frame. */
  gestures: SpellGestureId[];
  /** Where you were pointing just before a flick (Frost Lance). */
  flickFrom: V2 | null;
  /** The circle you drew (Sigil). */
  circle: { at: V2; r: number } | null;
  /** Palms held together (Mending Light). */
  channel: boolean;
  /** Spell chosen by keyboard / the spellbook (cast at the cursor). */
  castSpell: SpellId | null;
}

export function emptyBattleInput(): BattleInput {
  return { cursor: null, cursorVel: { x: 0, y: 0 }, pinch: false, offPos: null, offPinch: false, shields: [], gestures: [], flickFrom: null, circle: null, channel: false, castSpell: null };
}

// --- tuning ---------------------------------------------------------------------------------------

export const HP_SCALE = 3.2;
export const SHIELD_R = 0.24;
/** A block within this fraction of the shield radius is dead centre: the bolt is reflected. */
export const PERFECT_FRAC = 0.5;
/** A melee blow warded within this many seconds of raising the palm is parried. */
export const PARRY_WINDOW = 0.4;
export const FIRE_CHARGE_TIME = 0.95;
export const SIGIL_DEPTH = 0.35;
const BURN_RATE = 2;
const MELEE_TRAVEL = 0.55;
const TRAVEL: Record<'bolt' | 'curse' | 'ember', number> = { bolt: 1.25, curse: 1.9, ember: 0.9 };
const WINDUP: Record<string, number> = { melee: 0.95, bolt: 0.8, breath: 0.9, curse: 1.0, guard: 0.6, heal: 0.7, charge: 0.4 };
const CHARGE_TIME = 3.2;
const MEND_DELAY = 0.25;

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

export class Battle {
  time = 0;
  events: BattleEvent[] = [];
  readonly foe: FoeState;
  phase: 'intro' | 'fight' | 'victory' | 'defeat' = 'intro';
  /** width / height of the screen (for round distances). */
  aspect = 16 / 9;
  /** Foe's on-screen body (centre y and half extents, NDC), kept up to date by the renderer. */
  foeBox = { y: 0.05, w: 0.14, h: 0.32 };
  /** Where its bolts come from, relative to the body centre. */
  mouthOffset: V2 = { x: 0, y: 0.18 };

  foeShots: FoeShot[] = [];
  myShots: MyShot[] = [];
  sigils: Sigil[] = [];
  waves: Wave[] = [];
  charge: HandCharge = null;
  /** Leech tether: seconds left. */
  tether = 0;
  /** Mending Light: seconds the palms have been held together (0 = not channelling). */
  mending = 0;
  /** Live inputs the renderer draws (cursor, shields...). */
  hands: BattleInput = emptyBattleInput();
  /** When the current ward went up (for parries). */
  wardSince = -1;

  tutorial: boolean;
  tutorialStep = 0;
  private blocks = 0;

  private nextId = 1;
  private rand: () => number;
  private pending: { at: number; run: () => void; foe: boolean }[] = [];
  private prevPinch = false;
  private prevOffPinch = false;
  private mendKeyUntil = -1;
  private healAcc = 0;
  private burnAcc = { player: 0, foe: 0 };
  private noManaAt: Partial<Record<SpellId, number>> = {};

  constructor(public player: PlayerState, def: FoeDef, opts: { power?: number; tutorial?: boolean; seed?: number } = {}) {
    let s = (opts.seed ?? Date.now()) >>> 0 || 1;
    this.rand = () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
    this.tutorial = !!opts.tutorial;
    const start = def.shuffle ? Math.floor(this.rand() * def.moves.length) : 0;
    const hp = Math.round(def.hp * (this.tutorial ? 1 : HP_SCALE));
    this.foe = {
      def, hp, maxHp: hp, guard: 0, guardTime: 0, burn: 0, weak: 0, chill: 0, stun: 0,
      charging: 0, chargeTotal: 0, breakNeed: 0, breakDealt: 0, x: 0, power: opts.power ?? 1,
      intent: def.moves[start], moveIdx: start, state: 'idle', stateTime: 0, windup: 0, nextIn: 1.2,
    };
    player.barrier = 0;
  }

  private emit(e: BattleEvent): void {
    this.events.push(e);
  }

  get over(): boolean {
    return this.phase === 'victory' || this.phase === 'defeat';
  }

  dist(a: V2, b: V2): number {
    return Math.hypot((a.x - b.x) * this.aspect, a.y - b.y);
  }

  /** The foe's body centre on screen. */
  foeCenter(): V2 {
    return { x: this.foe.x, y: this.foeBox.y };
  }

  /** Inside the foe's body ellipse (with a margin in screen units)? */
  hitsFoe(p: V2, margin: number): boolean {
    const b = this.foeBox;
    const dx = ((p.x - this.foe.x) * this.aspect) / (b.w * this.aspect + margin);
    const dy = (p.y - b.y) / (b.h + margin);
    return dx * dx + dy * dy <= 1;
  }

  /** Where the foe will be in `dt` seconds (for leading throws). */
  private foeXAt(dt: number): number {
    return this.strafeX(this.time + dt);
  }

  private strafeX(t: number): number {
    const a = this.foe.def.strafe ?? 0.3;
    return a * (Math.sin(t * 0.55) * 0.75 + Math.sin(t * 1.37 + 1) * 0.25);
  }

  // ---------------------------------------------------------------------------------------------

  update(dt: number, input: BattleInput): void {
    this.time += dt;
    this.hands = input;
    if (this.phase === 'intro') {
      if (this.time > 1.2) {
        this.phase = 'fight';
        this.emit({ type: 'start' });
        if (this.tutorial) this.emit({ type: 'tutorial', step: 0 });
      }
      this.foe.x = this.strafeX(this.time) * 0.3;
      return;
    }
    if (this.over) {
      this.charge = null;
      this.updateShots(dt, input, true);
      return;
    }

    const ward = input.shields.length > 0;
    if (ward && this.wardSince < 0) this.wardSince = this.time;
    if (!ward) this.wardSince = -1;

    this.tickStatuses(dt);
    for (let i = 0; i < this.pending.length; i++) {
      if (this.pending[i].at <= this.time) {
        const p = this.pending.splice(i--, 1)[0];
        p.run();
        if (this.over) return;
      }
    }
    this.handleHands(dt, input);
    this.handleGestures(input);
    this.updateFoe(dt);
    this.updateShots(dt, input, false);
    this.updateTutorial(input, dt);
  }

  private later(delay: number, run: () => void, foe = false): void {
    this.pending.push({ at: this.time + delay, run, foe });
  }

  // --- statuses -------------------------------------------------------------------------------

  private tickStatuses(dt: number): void {
    const p = this.player, f = this.foe;
    const regen = p.regen * (p.hex > 0 ? 0.5 : 1);
    p.mana = Math.min(p.maxMana, p.mana + regen * dt);
    p.weak = Math.max(0, p.weak - dt);
    p.hex = Math.max(0, p.hex - dt);
    if (p.barrierTime > 0 && (p.barrierTime -= dt) <= 0) p.barrier = 0;
    if (p.thornsTime > 0 && (p.thornsTime -= dt) <= 0) p.thorns = 0;
    if (p.burn > 0) {
      const d = Math.min(p.burn, BURN_RATE * dt);
      p.burn -= d;
      this.burnAcc.player += d;
      p.hp = Math.max(this.tutorial ? 1 : 0, p.hp - d);
      if (this.burnAcc.player >= 1 || p.burn <= 0) {
        if (this.burnAcc.player >= 0.5) this.emit({ type: 'burnTick', who: 'player', amount: Math.round(this.burnAcc.player) });
        this.burnAcc.player = 0;
      }
      if (this.checkDefeat()) return;
    }
    if (f.burn > 0) {
      const d = Math.min(f.burn, BURN_RATE * dt);
      f.burn -= d;
      this.burnAcc.foe += d;
      f.hp = Math.max(0, f.hp - d);
      if (f.charging > 0) f.breakDealt += d;
      if (this.burnAcc.foe >= 1 || f.burn <= 0) {
        if (this.burnAcc.foe >= 0.5) this.emit({ type: 'burnTick', who: 'foe', amount: Math.round(this.burnAcc.foe) });
        this.burnAcc.foe = 0;
      }
      this.checkVictory();
    }
    f.weak = Math.max(0, f.weak - dt);
    f.chill = Math.max(0, f.chill - dt);
    f.stun = Math.max(0, f.stun - dt);
    if (f.guardTime > 0 && (f.guardTime -= dt) <= 0) f.guard = 0;
  }

  // --- your hands -------------------------------------------------------------------------------

  private level(s: SpellId): number {
    return this.player.spells[s] ?? 0;
  }

  /** Pay for a spell; reports (rate-limited) when you can't. */
  private pay(spell: SpellId, cost = SPELLS[spell].mana): boolean {
    if (this.player.mana + 1e-6 >= cost) {
      this.player.mana -= cost;
      return true;
    }
    if (this.time - (this.noManaAt[spell] ?? -9) > 1.2) {
      this.noManaAt[spell] = this.time;
      this.emit({ type: 'noMana', spell });
    }
    return false;
  }

  private tutorialBlocksCasting(): boolean {
    return this.tutorial && this.tutorialStep < 1;
  }

  private handleHands(dt: number, input: BattleInput): void {
    const cur = input.cursor;
    const pinchEdge = input.pinch && !this.prevPinch;
    const offEdge = input.offPinch && !this.prevOffPinch;
    this.prevPinch = input.pinch;
    this.prevOffPinch = input.offPinch;
    const c = this.charge;

    // Two pinching hands: Chain Lightning.
    if (this.level('lightning') && input.pinch && input.offPinch && cur && input.offPos && (!c || c.kind === 'fire') && (pinchEdge || offEdge || c?.kind === 'fire')) {
      if (this.pay('lightning')) {
        this.charge = { kind: 'lightning', t: 0, strength: 0 };
        return;
      }
    }

    if (c?.kind === 'lightning') {
      c.t += dt;
      if (cur && input.offPos) c.strength = clamp((this.dist(cur, input.offPos) - 0.2) / 1.0, 0, 1);
      if (!input.pinch || !input.offPinch) {
        this.strikeLightning(c.strength, cur ?? this.foeCenter());
        this.charge = null;
      }
      return;
    }

    if (c?.kind === 'grab') {
      const hand = c.off ? input.offPos : cur;
      if (hand) {
        c.shot.pos = { ...hand };
        c.shot.depth = 0.12;
      }
      if (c.off ? !input.offPinch : !input.pinch) {
        this.hurl(c.shot, hand ?? c.shot.pos, input.cursorVel);
        this.charge = null;
      }
      return;
    }

    if (c?.kind === 'fire') {
      c.t += dt;
      if (!input.pinch) {
        this.throwFire(Math.min(1, c.t / FIRE_CHARGE_TIME), cur ?? this.foeCenter(), input.cursorVel);
        this.charge = null;
      }
      return;
    }

    // Off hand pinches alone: Grasp seizes the next bolt to land, wherever it is.
    if (offEdge && !input.pinch && !c && this.level('grasp') && !this.tutorialBlocksCasting()) {
      const next = this.foeShots.filter((s) => s.kind !== 'melee' && !s.held && s.depth <= 0.92).sort((a, b) => a.depth - b.depth)[0];
      if (next && this.pay('grasp')) {
        next.held = true;
        this.charge = { kind: 'grab', shot: next, off: true };
        this.emit({ type: 'grab', shot: next });
        return;
      }
    }

    if (pinchEdge && cur && !this.tutorialBlocksCasting()) {
      // Pinching an incoming bolt seizes it (Grasp); otherwise a flame starts to gather.
      if (this.level('grasp')) {
        let best: FoeShot | null = null, bd = Infinity;
        for (const s of this.foeShots) {
          if (s.kind === 'melee' || s.held || s.depth > 0.92) continue;
          const d = this.dist(s.pos, cur) - s.radius;
          if (d < 0.32 && d < bd) {
            best = s;
            bd = d;
          }
        }
        if (best && this.pay('grasp')) {
          best.held = true;
          this.charge = { kind: 'grab', shot: best, off: false };
          this.emit({ type: 'grab', shot: best });
          return;
        }
      }
      if (this.level('firebolt')) this.charge = { kind: 'fire', t: 0 };
    }

    // Mending Light: palms held together.
    const mendOn = !!this.level('mend') && (input.channel || this.time < this.mendKeyUntil);
    if (mendOn) {
      const was = this.mending;
      this.mending += dt;
      if (this.mending >= MEND_DELAY) {
        if (was < MEND_DELAY) {
          if (this.player.mana < 0.2) {
            this.pay('mend', 0.2);
            this.mending = 0;
            return;
          }
          this.emit({ type: 'cast', spell: 'mend', level: this.level('mend'), at: cur ?? { x: 0, y: -0.3 } });
          this.cleanse();
        }
        const cost = SPELLS.mend.mana * dt;
        if (this.player.mana >= cost) {
          this.player.mana -= cost;
          const p = this.player;
          const h = Math.min(p.maxHp - p.hp, scaleF(6, this.level('mend')) * dt);
          p.hp += h;
          this.healAcc += h;
          if (this.healAcc >= 3) {
            this.emit({ type: 'heal', amount: Math.round(this.healAcc) });
            this.healAcc = 0;
          }
        } else {
          this.pay('mend', 1);
          this.mending = 0;
          this.mendKeyUntil = -1;
        }
      }
    } else {
      if (this.healAcc >= 0.5) this.emit({ type: 'heal', amount: Math.round(this.healAcc) });
      this.healAcc = 0;
      this.mending = 0;
    }
  }

  private cleanse(): void {
    const p = this.player;
    if (p.burn || p.weak || p.hex) {
      p.burn = 0;
      p.weak = 0;
      p.hex = 0;
      this.emit({ type: 'cleanse' });
    }
  }

  /** Where a throw goes: always the foe. Your spells find their mark; you never have to aim. */
  aimThrow(_at: V2, _vel: V2, travel: number): V2 {
    return { x: this.foeXAt(travel), y: this.foeBox.y };
  }

  private dmgMul(): number {
    return this.player.weak > 0 ? 0.7 : 1;
  }

  private throwFire(k: number, at: V2, vel: V2): void {
    const lvl = this.level('firebolt');
    const sp = Math.hypot(vel.x, vel.y);
    const travel = sp > 2.5 ? 0.3 : 0.4;
    const to = this.aimThrow(at, vel, travel);
    const shot: MyShot = {
      id: this.nextId++, kind: 'fire', spell: 'firebolt', from: { ...at }, to, pos: { ...at }, depth: 0, t: 0, travel,
      dmg: scaleF(4 + 6 * k, lvl) * (sp > 2.5 ? 1.15 : 1), size: 0.05 + 0.06 * k, chill: 0, pierce: false,
    };
    // A curse in flight? The flame seeks it out instead: shields can't stop curses.
    const curse = this.foeShots
      .filter((e) => e.kind === 'curse' && !e.held && e.depth > 0.2 && !this.myShots.some((m) => m.target === e))
      .sort((a, b) => a.depth - b.depth)[0];
    if (curse) shot.target = curse;
    this.myShots.push(shot);
    this.emit({ type: 'throw', shot });
  }

  private hurl(fs: FoeShot, at: V2, vel: V2): void {
    this.foeShots = this.foeShots.filter((s) => s !== fs);
    const lvl = this.level('grasp');
    const travel = 0.35;
    const to = this.aimThrow(at, vel, travel);
    const base = fs.kind === 'curse' ? 6 : Math.max(3, fs.dmg);
    const shot: MyShot = {
      id: this.nextId++, kind: 'hurl', spell: 'grasp', from: { ...at }, to, pos: { ...at }, depth: 0.12, t: 0, travel,
      dmg: base * (1.5 + 0.35 * (lvl - 1)) * this.foe.power, size: 0.08, chill: 0, pierce: true, from_kind: fs.kind,
    };
    this.myShots.push(shot);
    this.emit({ type: 'throw', shot });
  }

  private strikeLightning(strength: number, at: V2): void {
    const lvl = this.level('lightning');
    this.emit({ type: 'cast', spell: 'lightning', level: lvl, at });
    this.damageFoe(scaleF(6 + 14 * strength, lvl), 'lightning', this.foeCenter(), true);
    this.interrupt(0.6 + strength * 1.2);
  }

  /** Stagger the foe: breaks a charge, cancels the move it is making, and stuns it. */
  private interrupt(stun: number): void {
    const f = this.foe;
    const wasCharging = f.charging > 0;
    if (wasCharging) {
      f.charging = 0;
      this.emit({ type: 'interrupt' });
      stun = Math.max(stun, 2);
    }
    if (wasCharging || f.state !== 'idle') {
      // blows still to come are cancelled
      this.pending = this.pending.filter((p) => !p.foe);
      f.state = 'idle';
      f.stateTime = 0;
      f.nextIn = 0.8;
      this.nextIntent();
    }
    f.stun = Math.max(f.stun, stun);
  }

  // --- gestures ---------------------------------------------------------------------------------

  private handleGestures(input: BattleInput): void {
    const todo: SpellId[] = [];
    if (input.castSpell) todo.push(input.castSpell);
    for (const g of input.gestures) {
      const s = spellForGesture(g, this.player.spells);
      if (s) todo.push(s);
      else {
        const any = anySpellForGesture(g);
        if (any) this.emit({ type: 'unknownGesture', gesture: g, spell: any });
      }
    }
    if (this.tutorialBlocksCasting()) return;
    for (const s of todo) this.cast(s, input);
  }

  /** Cast a spell triggered by a gesture or a key. Returns true if it went off. */
  cast(spell: SpellId, input: BattleInput = this.hands): boolean {
    const lvl = this.level(spell);
    if (!lvl || this.over) return false;
    const at = input.cursor ?? this.foeCenter();
    switch (spell) {
      case 'firebolt':
        this.throwFire(0.6, at, { x: 0, y: 0 });
        return true;
      case 'lightning':
        if (!this.pay(spell)) return false;
        this.strikeLightning(1, at);
        return true;
      case 'mend':
        if (this.player.mana < 0.5) return this.pay(spell, 1);
        this.mendKeyUntil = this.time + 2.5;
        return true;
      case 'grasp': {
        // Keyboard: seize the nearest incoming bolt and throw it straight back.
        const s = this.foeShots.filter((x) => x.kind !== 'melee' && !x.held).sort((a, b) => a.depth - b.depth)[0];
        if (!s || !this.pay(spell)) return false;
        this.emit({ type: 'grab', shot: s });
        this.hurl(s, s.pos, { x: 0, y: 0 });
        return true;
      }
      case 'holyWard':
        return false;
      default:
        break;
    }
    if (!this.pay(spell)) return false;
    switch (spell) {
      case 'frostLance': {
        const from = input.flickFrom ?? at;
        const to = this.aimThrow(from, { x: 0, y: 0 }, 0.22);
        const shot: MyShot = {
          id: this.nextId++, kind: 'frost', spell, from: { ...from }, to, pos: { ...from }, depth: 0, t: 0, travel: 0.22,
          dmg: scaleF(8, lvl), size: 0.07, chill: 4, pierce: true,
        };
        this.myShots.push(shot);
        this.emit({ type: 'cast', spell, level: lvl, at: from });
        this.emit({ type: 'throw', shot });
        return true;
      }
      case 'flameWave': {
        const y = this.foeBox.y - 0.25;
        this.waves.push({ id: this.nextId++, y, depth: 0, hitFoe: false });
        this.emit({ type: 'cast', spell, level: lvl, at: { x: 0, y } });
        return true;
      }
      case 'sigil': {
        // It places itself, and glides to meet whatever is about to come through.
        const pos = this.sigilTarget() ?? { x: 0, y: -0.1 };
        this.sigils.push({ id: this.nextId++, pos, r: 0.3, depth: SIGIL_DEPTH, until: this.time + 5 + (lvl - 1) * 2, born: this.time });
        this.emit({ type: 'cast', spell, level: lvl, at: pos });
        return true;
      }
      case 'gale': {
        this.emit({ type: 'cast', spell, level: lvl, at });
        for (const s of [...this.foeShots]) {
          if (s.kind === 'melee' || s.held) continue;
          this.foeShots = this.foeShots.filter((x) => x !== s);
          this.emit({ type: 'shotDown', shot: s, by: 'gale', at: s.pos });
        }
        this.damageFoe(scaleF(4, lvl), 'gale', this.foeCenter(), false);
        this.foe.weak = Math.max(this.foe.weak, 5);
        this.interrupt(1);
        return true;
      }
      case 'leech':
        if (this.charge?.kind === 'fire') this.charge = null;
        this.tether = 3;
        this.emit({ type: 'cast', spell, level: lvl, at });
        for (let i = 1; i <= 6; i++) {
          this.later(i * 0.5, () => {
            const before = this.foe.hp;
            this.damageFoe(scaleF(1.5, lvl), 'leech', this.foeCenter(), false, true);
            const dealt = before - this.foe.hp;
            const p = this.player;
            const h = Math.min(p.maxHp - p.hp, dealt);
            p.hp += h;
            if (h >= 0.5 && i % 2 === 0) this.emit({ type: 'heal', amount: Math.round(h * 2) });
          });
        }
        return true;
      case 'ironbark': {
        const p = this.player;
        p.barrier = Math.max(p.barrier, scale(12, lvl));
        p.barrierTime = 10;
        p.thorns = scale(3, lvl);
        p.thornsTime = 10;
        this.emit({ type: 'cast', spell, level: lvl, at });
        this.emit({ type: 'barrier', amount: p.barrier });
        return true;
      }
      case 'starfall': {
        const times = [0.5, 0.72, 0.9, 1.1, 1.28, 1.5, 1.68, 1.9];
        this.emit({ type: 'cast', spell, level: lvl, at, times });
        const per = scaleF(28, lvl) / times.length;
        for (const t of times) this.later(t, () => this.damageFoe(per, 'starfall', { x: this.foe.x + (this.rand() - 0.5) * 0.2, y: this.foeBox.y + (this.rand() - 0.5) * 0.3 }, false));
        return true;
      }
      default:
        return false;
    }
  }

  // --- damage ---------------------------------------------------------------------------------

  /** Returns hp damage dealt. */
  damageFoe(raw: number, spell: SpellId, at: V2, big: boolean, quiet = false): number {
    const f = this.foe;
    if (this.over) return 0;
    let dmg = Math.max(0, raw * this.dmgMul() * (1 - (f.def.armor ?? 0)));
    const absorbed = Math.min(f.guard, dmg);
    f.guard -= absorbed;
    dmg -= absorbed;
    f.hp = Math.max(0, f.hp - dmg);
    if (f.charging > 0) {
      f.breakDealt += dmg + absorbed;
      if (f.breakDealt >= f.breakNeed) this.interrupt(2);
    }
    if (!quiet || dmg >= 1) this.emit({ type: 'foeHit', spell, damage: Math.round(dmg), absorbed: Math.round(absorbed), at, big });
    if (this.tutorial && spell === 'firebolt' && this.tutorialStep === 1) this.setTutorial(2);
    this.checkVictory();
    return dmg;
  }

  private damagePlayer(dmg: number): { taken: number; absorbed: number } {
    const p = this.player;
    const absorbed = Math.min(p.barrier, dmg);
    p.barrier -= absorbed;
    const taken = dmg - absorbed;
    p.hp = Math.max(this.tutorial ? 1 : 0, p.hp - taken);
    return { taken, absorbed };
  }

  private checkVictory(): boolean {
    if (this.foe.hp <= 0 && !this.over) {
      this.phase = 'victory';
      this.foe.hp = 0;
      this.pending = [];
      this.charge = null;
      this.tether = 0;
      this.emit({ type: 'victory' });
      return true;
    }
    return false;
  }

  private checkDefeat(): boolean {
    if (this.player.hp <= 0 && !this.over) {
      this.phase = 'defeat';
      this.pending = [];
      this.charge = null;
      this.emit({ type: 'defeat' });
      return true;
    }
    return false;
  }

  // --- the foe ----------------------------------------------------------------------------------

  private nextIntent(): void {
    const f = this.foe;
    const moves = f.def.moves;
    if (f.def.shuffle) {
      let i = Math.floor(this.rand() * moves.length);
      if (i === f.moveIdx && moves.length > 1) i = (i + 1) % moves.length;
      f.moveIdx = i;
    } else f.moveIdx = (f.moveIdx + 1) % moves.length;
    f.intent = moves[f.moveIdx];
  }

  private updateFoe(dt: number): void {
    const f = this.foe;
    const slow = f.chill > 0 ? 0.55 : 1;
    // drift: slower while winding up / acting
    const target = this.strafeX(this.time);
    const k = f.state === 'idle' && f.stun <= 0 ? 1 : 0.15;
    f.x += (target - f.x) * Math.min(1, dt * 3 * k * slow);
    if (this.tutorial && this.tutorialStep < 2) return; // the effigy waits until you can throw
    if (f.stun > 0) return;
    const fdt = dt * slow;
    f.stateTime += fdt;

    if (f.charging > 0) {
      f.charging -= fdt;
      if (f.charging <= 0) {
        f.charging = 0;
        const big = f.intent.kind === 'charge' ? f.intent.next : null;
        if (big) this.perform(big, 0.35);
      }
      return;
    }

    switch (f.state) {
      case 'idle':
        f.nextIn -= fdt;
        if (f.nextIn <= 0) {
          const m = f.intent;
          const w = m.kind === 'attack' ? WINDUP[m.style === 'melee' ? 'melee' : m.style === 'breath' ? 'breath' : 'bolt'] : WINDUP[m.kind];
          if (m.kind === 'charge') {
            f.charging = CHARGE_TIME;
            f.chargeTotal = CHARGE_TIME;
            f.breakNeed = Math.round(Math.max(10, f.maxHp * 0.1));
            f.breakDealt = 0;
            this.emit({ type: 'foeCharge', move: m, time: CHARGE_TIME, need: f.breakNeed });
            f.state = 'act';
            f.stateTime = 0;
            return;
          }
          this.perform(m, w);
        }
        break;
      case 'windup':
        if (f.stateTime >= f.windup) {
          f.state = 'act';
          f.stateTime = 0;
        }
        break;
      case 'act':
        break;
    }
  }

  /** Start a move: telegraph, then spawn its blows on schedule. */
  private perform(m: Move, windup: number): void {
    const f = this.foe;
    f.state = 'windup';
    f.stateTime = 0;
    f.windup = windup;
    this.emit({ type: 'foeWindup', move: m, windup });
    let end = windup;
    const sc = f.chill > 0 ? 1 / 0.55 : 1;
    switch (m.kind) {
      case 'attack': {
        const hits = m.hits ?? 1;
        if (m.style === 'melee') {
          for (let i = 0; i < hits; i++) {
            const at = windup + i * 0.55;
            this.later(at * sc, () => {
              this.emit({ type: 'lunge', move: m, travel: MELEE_TRAVEL });
              this.spawn('melee', m, { x: 0, y: -0.1 }, MELEE_TRAVEL);
            }, true);
            end = at + MELEE_TRAVEL;
          }
        } else if (m.style === 'breath') {
          const n = 7 * hits;
          const y0 = -0.25 + this.rand() * 0.4;
          const dir = this.rand() < 0.5 ? 1 : -1;
          for (let i = 0; i < n; i++) {
            const at = windup + i * 0.11;
            const u = i / (n - 1);
            const x = dir * (-0.75 + 1.5 * u);
            this.later(at * sc, () => this.spawn('ember', m, { x, y: y0 + Math.sin(u * 6) * 0.08 }, TRAVEL.ember), true);
            end = at + TRAVEL.ember;
          }
        } else {
          const spots = this.pickTargets(hits);
          for (let i = 0; i < hits; i++) {
            const at = windup + i * 0.4;
            this.later(at * sc, () => this.spawn('bolt', m, spots[i], TRAVEL.bolt), true);
            end = at + TRAVEL.bolt;
          }
        }
        break;
      }
      case 'curse': {
        const to = this.pickTargets(1)[0];
        this.later(windup * sc, () => this.spawn('curse', m, to, TRAVEL.curse), true);
        end = windup + TRAVEL.curse;
        break;
      }
      case 'guard':
        this.later(windup * sc, () => {
          f.guard = Math.round(m.amount * f.power * 2);
          f.guardTime = 8;
          this.emit({ type: 'foeGuard', amount: f.guard });
        }, true);
        break;
      case 'heal':
        this.later(windup * sc, () => {
          const h = Math.min(f.maxHp - f.hp, Math.round(m.amount * f.power * HP_SCALE));
          f.hp += h;
          this.emit({ type: 'foeHeal', amount: h });
        }, true);
        break;
      case 'charge':
        break;
    }
    // rest, then the next move
    this.later(end * sc, () => {
      f.state = 'idle';
      f.stateTime = 0;
      f.nextIn = (f.def.tempo ?? 1.4) * (0.8 + this.rand() * 0.5);
      this.nextIntent();
    }, true);
  }

  /** Where the next bolt to reach the sigil plane will cross it. */
  private sigilTarget(): V2 | null {
    let best: FoeShot | null = null;
    for (const s of this.foeShots) {
      if (s.kind === 'melee' || s.held || s.depth <= SIGIL_DEPTH) continue;
      if (!best || s.depth < best.depth) best = s;
    }
    if (!best) return null;
    const k = 1 - SIGIL_DEPTH;
    return {
      x: best.from.x + (best.to.x - best.from.x) * k,
      y: best.from.y + (best.to.y - best.from.y) * k + Math.sin(k * Math.PI) * 0.08,
    };
  }

  /** Spread landing spots across your view so you have to move your palm. */
  private pickTargets(n: number): V2[] {
    const out: V2[] = [];
    for (let i = 0; i < n; i++) {
      let p: V2;
      let tries = 0;
      do {
        p = { x: (this.rand() - 0.5) * 1.3, y: -0.5 + this.rand() * 0.8 };
      } while (tries++ < 8 && out.some((q) => this.dist(p, q) < 0.45));
      out.push(p);
    }
    return out;
  }

  private spawn(kind: ShotKind, m: Move, to: V2, travel: number): void {
    if (this.over) return;
    const f = this.foe;
    const from = { x: f.x + this.mouthOffset.x, y: this.foeBox.y + this.mouthOffset.y };
    let dmg = m.kind === 'attack' ? m.dmg * f.power : 0;
    if (f.weak > 0) dmg *= 0.7;
    if (kind === 'ember') dmg = Math.max(1, dmg / 3.5);
    const shot: FoeShot = {
      id: this.nextId++, kind, from, to, pos: { ...from }, depth: 1, t: 0, travel, dmg,
      burn: m.kind === 'attack' && m.burn ? (kind === 'ember' ? m.burn / 3 : m.burn) : 0,
      curse: m.kind === 'curse' ? m.curse : undefined,
      curseAmount: m.kind === 'curse' ? m.amount : 0,
      lifesteal: m.kind === 'attack' && !!m.lifesteal,
      radius: kind === 'melee' ? 0.6 : kind === 'curse' ? 0.09 : kind === 'ember' ? 0.06 : 0.075,
      held: false, move: m.name,
    };
    this.foeShots.push(shot);
    this.emit({ type: 'foeShot', shot });
  }

  // --- projectiles ------------------------------------------------------------------------------

  private updateShots(dt: number, input: BattleInput, frozen: boolean): void {
    // yours
    for (const s of [...this.myShots]) {
      s.t += dt;
      const k = Math.min(1, s.t / s.travel);
      const prevDepth = s.depth;
      s.depth = s.kind === 'hurl' ? 0.12 + 0.88 * k : k;
      const tg = s.target && this.foeShots.includes(s.target) && !s.target.held ? s.target : null;
      if (tg) {
        // seeking a curse: steer onto it and burn it up when the two meet
        s.to.x = tg.pos.x;
        s.to.y = tg.pos.y;
        s.pos.x = s.from.x + (s.to.x - s.from.x) * k;
        s.pos.y = s.from.y + (s.to.y - s.from.y) * k;
        if (s.depth >= tg.depth - 0.02) {
          this.foeShots = this.foeShots.filter((x) => x !== tg);
          this.myShots = this.myShots.filter((x) => x !== s);
          this.emit({ type: 'shotDown', shot: tg, by: s.spell, at: { ...tg.pos } });
        }
        continue;
      }
      s.target = undefined;
      // home in on the foe wherever it moves
      s.to.x = this.foe.x;
      s.to.y = this.foeBox.y;
      s.pos.x = s.from.x + (s.to.x - s.from.x) * k;
      s.pos.y = s.from.y + (s.to.y - s.from.y) * k;
      // smash enemy bolts in its path
      for (const e of [...this.foeShots]) {
        if (e.kind === 'melee' || e.held) continue;
        const near = Math.abs(e.depth - s.depth) < 0.14 || (e.depth <= prevDepth + 0.05 && e.depth >= s.depth - 0.05 && e.depth >= prevDepth - 0.05);
        if (near && this.dist(e.pos, s.pos) < e.radius + s.size + 0.15) {
          this.foeShots = this.foeShots.filter((x) => x !== e);
          this.emit({ type: 'shotDown', shot: e, by: s.spell, at: { ...e.pos } });
          if (!s.pierce) {
            this.myShots = this.myShots.filter((x) => x !== s);
            break;
          }
        }
      }
      if (!this.myShots.includes(s)) continue;
      if (k >= 1) {
        this.myShots = this.myShots.filter((x) => x !== s);
        if (frozen) continue;
        if (this.hitsFoe(s.pos, 0.04 + s.size)) {
          this.damageFoe(s.dmg, s.spell, { ...s.pos }, s.dmg >= 9);
          if (s.chill) this.foe.chill = Math.max(this.foe.chill, s.chill);
        } else this.emit({ type: 'miss', at: { ...s.pos } });
      }
    }

    // waves of flame
    for (const w of [...this.waves]) {
      const prev = w.depth;
      w.depth = Math.min(1, w.depth + dt / 0.65);
      for (const e of [...this.foeShots]) {
        if (e.kind === 'melee' || e.held) continue;
        if (e.depth <= w.depth + 0.06 && e.depth >= prev - 0.1) {
          this.foeShots = this.foeShots.filter((x) => x !== e);
          this.emit({ type: 'shotDown', shot: e, by: 'flameWave', at: { ...e.pos } });
        }
      }
      if (w.depth >= 1 && !w.hitFoe) {
        w.hitFoe = true;
        if (!frozen) {
          const lvl = this.level('flameWave');
          this.damageFoe(scaleF(5, lvl), 'flameWave', this.foeCenter(), false);
          this.foe.burn += scale(6, lvl);
        }
      }
      if (w.depth >= 1) this.waves = this.waves.filter((x) => x !== w);
    }

    this.sigils = this.sigils.filter((s) => s.until > this.time);
    if (this.sigils.length) {
      const tgt = this.sigilTarget();
      if (tgt) {
        const g = 1 - Math.exp(-dt * 9);
        for (const sg of this.sigils) {
          sg.pos.x += (tgt.x - sg.pos.x) * g;
          sg.pos.y += (tgt.y - sg.pos.y) * g;
        }
      }
    }
    if (this.tether > 0) this.tether = Math.max(0, this.tether - dt);

    // theirs
    for (const s of [...this.foeShots]) {
      if (s.held) continue;
      s.t += dt;
      const k = Math.min(1, s.t / s.travel);
      const prevDepth = s.depth;
      s.depth = 1 - k;
      // bolts arc a little, curses wobble
      const wob = s.kind === 'curse' ? Math.sin(s.t * 7) * 0.05 * (1 - k) : 0;
      s.pos.x = s.from.x + (s.to.x - s.from.x) * k + wob;
      s.pos.y = s.from.y + (s.to.y - s.from.y) * k + (s.kind === 'melee' ? 0 : Math.sin(k * Math.PI) * 0.08);
      if (frozen) {
        if (k >= 1) this.foeShots = this.foeShots.filter((x) => x !== s);
        continue;
      }
      // through a sigil?
      if (s.kind !== 'melee' && prevDepth > SIGIL_DEPTH && s.depth <= SIGIL_DEPTH) {
        const sig = this.sigils.find((g) => this.dist(g.pos, s.pos) <= g.r + s.radius * 0.5);
        if (sig) {
          this.foeShots = this.foeShots.filter((x) => x !== s);
          this.emit({ type: 'shotDown', shot: s, by: 'sigil', at: { ...s.pos } });
          continue;
        }
      }
      if (k >= 1) {
        this.foeShots = this.foeShots.filter((x) => x !== s);
        this.land(s, input);
        if (this.over) return;
      }
    }
  }

  /** A foe shot reaches you: warded, reflected, parried, or it hurts. */
  private land(s: FoeShot, input: BattleInput): void {
    const p = this.player;
    const holy = !!p.spells.holyWard;
    // the shield nearest the landing spot
    let best: V2 | null = null, bd = Infinity;
    for (const sh of input.shields) {
      const d = this.dist(sh, s.to);
      if (d < bd) {
        bd = d;
        best = sh;
      }
    }
    if (s.kind === 'melee') {
      // Any raised ward meets a blow; raising it just before impact parries it.
      if (best) {
        const parry = this.wardSince >= 0 && this.time - this.wardSince <= PARRY_WINDOW;
        const dmg = parry ? 0 : s.dmg * 0.25;
        const r = this.damagePlayer(dmg);
        this.emit({ type: 'blocked', shot: s, result: parry ? 'perfect' : 'block', damage: Math.round(r.taken), at: best, holy });
        if (parry) this.damageFoe(3 * this.foe.power * (holy ? 2 : 1), 'firebolt', this.foeCenter(), false);
        this.onBlocked(parry);
      } else {
        const r = this.damagePlayer(s.dmg);
        this.emit({ type: 'hurt', shot: s, damage: Math.round(r.taken), absorbed: Math.round(r.absorbed), at: s.to });
        if (s.lifesteal) this.foe.hp = Math.min(this.foe.maxHp, this.foe.hp + r.taken);
      }
      if (p.thorns > 0) {
        this.foe.hp = Math.max(0, this.foe.hp - p.thorns);
        this.emit({ type: 'thorns', damage: p.thorns });
        this.checkVictory();
      }
      this.checkDefeat();
      return;
    }
    const covered = best && bd <= SHIELD_R + s.radius * 0.6;
    if (covered && (s.kind !== 'curse' || holy)) {
      const perfect = bd <= SHIELD_R * PERFECT_FRAC;
      this.emit({ type: 'blocked', shot: s, result: perfect ? 'perfect' : 'block', damage: 0, at: s.to, holy });
      if (perfect) {
        // reflected straight back at the foe
        const shot: MyShot = {
          id: this.nextId++, kind: 'reflect', spell: 'firebolt', from: { ...s.to }, to: this.aimThrow(s.to, { x: 0, y: 0 }, 0.3), pos: { ...s.to }, depth: 0, t: 0, travel: 0.3,
          dmg: (s.kind === 'curse' ? 6 : s.dmg * 1.5) * (holy ? 2 : 1), size: 0.07, chill: 0, pierce: true, from_kind: s.kind,
        };
        // the reflection always finds its mark
        shot.to = { x: this.foeXAt(0.3), y: this.foeBox.y };
        this.myShots.push(shot);
        this.emit({ type: 'throw', shot });
      }
      this.onBlocked(perfect);
      return;
    }
    if (s.kind === 'curse') {
      const a = s.curseAmount;
      if (s.curse === 'weak') p.weak += a * 3;
      else if (s.curse === 'hex') p.hex += a * 3;
      else p.burn += a * this.foe.power * 1.5;
      this.emit({ type: 'cursed', curse: s.curse ?? 'weak', amount: a });
      return;
    }
    const r = this.damagePlayer(s.dmg);
    if (s.burn) p.burn += s.burn;
    if (s.lifesteal) this.foe.hp = Math.min(this.foe.maxHp, this.foe.hp + r.taken);
    this.emit({ type: 'hurt', shot: s, damage: Math.round(r.taken), absorbed: Math.round(r.absorbed), at: s.to });
    this.checkDefeat();
  }

  private onBlocked(perfect: boolean): void {
    this.blocks++;
    if (!this.tutorial) return;
    if (this.tutorialStep === 2) this.setTutorial(3);
    else if (this.tutorialStep === 3 && (perfect || this.blocks >= 4)) this.setTutorial(4);
  }

  // --- training ---------------------------------------------------------------------------------

  private setTutorial(step: number): void {
    if (step <= this.tutorialStep) return;
    this.tutorialStep = step;
    this.emit({ type: 'tutorial', step });
  }

  private seenCursor = 0;

  private updateTutorial(input: BattleInput, dt: number): void {
    if (!this.tutorial) return;
    if (this.tutorialStep === 0) {
      if (input.cursor) this.seenCursor += dt;
      if (this.seenCursor > 1.2 || this.time > 6) this.setTutorial(1);
    }
  }

  /** Damage the next blow of the current intent would deal (for the intent badge). */
  intentDamage(): number {
    const m = this.foe.intent.kind === 'charge' ? this.foe.intent.next : this.foe.intent;
    if (m.kind !== 'attack') return 0;
    let d = m.dmg * this.foe.power;
    if (this.foe.weak > 0) d *= 0.7;
    return Math.round(d);
  }
}
