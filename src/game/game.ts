// The simulation: fixed 60 Hz timestep, object pools, no rendering, no DOM.
// It reads InputIntent only, and reports what happened through `events` for the renderer,
// audio and HUD to react to.

import type { InputIntent } from '../input/types';
import { buildWave, isBossWave, type WaveDef } from './waves';
import type { Bolt, Enemy, EnemyKind, GameEvent, GameMode, Orb, TutorialStep } from './types';

export const STEP = 1 / 60;
const MAX_ENEMIES = 96;
const MAX_BOLTS = 64;
const MAX_ORBS = 72;
const PLAYER_Z = -1.6; // orbs reaching this depth hit (or are blocked)
const CONTACT_Z = -3.0; // enemies reaching this depth hit (or are blocked)
const BOLT_ORIGIN = { x: 0.95, y: -0.85, z: -1.0 };

export interface Tunables {
  aimAssist: number; // 0..1
}

interface KindDef {
  hp: number;
  radius: number;
  speed: number;
  score: number;
  contact: number;
  armor: number;
}

const KINDS: Record<EnemyKind, KindDef> = {
  drone: { hp: 1, radius: 0.95, speed: 15, score: 100, contact: 10, armor: 0 },
  splitter: { hp: 3, radius: 1.45, speed: 9, score: 175, contact: 15, armor: 0 },
  caster: { hp: 3, radius: 1.4, speed: 12, score: 250, contact: 15, armor: 0 },
  tank: { hp: 3, radius: 2.2, speed: 5.5, score: 400, contact: 25, armor: 1 },
  boss: { hp: 60, radius: 5.2, speed: 0, score: 5000, contact: 0, armor: 0 },
};

function newEnemy(id: number): Enemy {
  return {
    id, active: false, kind: 'drone', hp: 0, maxHp: 0, armor: 0, radius: 1,
    x: 0, y: 0, z: 0, px: 0, py: 0, pz: 0, vx: 0, vy: 0, vz: 0,
    sx: 0, sy: 0, sz: 0, ex: 0, ey: 0, age: 0, speed: 0, amp: 0, freq: 0, phase: 0,
    stopZ: -Infinity, hoverTime: 0, flash: 0, dummy: false, fireTimer: 0, telegraph: 0, spawnIn: 0,
    scoreValue: 0, bossState: 'intro', bossTime: 0, bossCycle: 0, bossShots: 0, weakOpen: 0,
    weakHp: [0, 0, 0], rot: 0, view: null, viewKind: null,
  };
}

function newBolt(id: number): Bolt {
  return {
    active: false, id, x: 0, y: 0, z: 0, px: 0, py: 0, pz: 0, dx: 0, dy: 0, dz: -1, speed: 0,
    charged: false, power: 0, damage: 1, radius: 0.4, life: 0, targetId: -1,
    hits: new Int32Array(12), hitCount: 0, view: null,
  };
}

function newOrb(id: number): Orb {
  return { active: false, id, x: 0, y: 0, z: 0, px: 0, py: 0, pz: 0, vx: 0, vy: 0, vz: 0, hp: 1, radius: 0.6, life: 0, big: false, boss: false, view: null };
}

/** Squared distance from point C to segment AB. */
function segPointDist2(ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number): number {
  const abx = bx - ax, aby = by - ay, abz = bz - az;
  const acx = cx - ax, acy = cy - ay, acz = cz - az;
  const ab2 = abx * abx + aby * aby + abz * abz;
  let t = ab2 > 0 ? (acx * abx + acy * aby + acz * abz) / ab2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const dx = ax + abx * t - cx, dy = ay + aby * t - cy, dz = az + abz * t - cz;
  return dx * dx + dy * dy + dz * dz;
}

const smooth = (t: number) => t * t * (3 - 2 * t);

export class Game {
  readonly enemies: Enemy[] = [];
  readonly bolts: Bolt[] = [];
  readonly orbs: Orb[] = [];
  events: GameEvent[] = [];

  mode: GameMode = 'idle';
  tutorialStep: TutorialStep = 'aim';
  private tutorialTimer = 0;
  tutorialProgress = 0;

  health = 100;
  readonly maxHealth = 100;
  mana = 100;
  readonly maxMana = 100;
  special = 0;
  score = 0;
  combo = 0;
  comboTimer = 0;
  readonly comboWindow = 2.6;
  multiplier = 1;
  wave = 0;
  kills = 0;
  bestMultiplier = 1;

  shieldUp = false;
  focusing = false;
  /** 0..1 while holding fire past the tap window. */
  charge = 0;
  charging = false;
  private fireHeldTime = 0;
  private fireCooldown = 0;
  private chargeFullSent = false;
  private shieldLockout = 0;
  private hurtCooldown = 0;

  // Time
  time = 0;
  timeScale = 1;
  private slowmo = 0; // seconds of real time remaining
  private slowmoScale = 1;
  hitStop = 0;
  private acc = 0;
  /** Interpolation factor between the previous and current sim step. */
  alpha = 0;
  handLostScale = 1;

  // Camera (set by renderer, needed for aim rays)
  fov = 60;
  aspect = 16 / 9;

  // Aim
  readonly aimNdc = { x: 0, y: 0 };
  readonly aimDir = { x: 0, y: 0, z: -1 };
  aimTarget: Enemy | null = null;

  // Waves
  private waveDef: WaveDef | null = null;
  private waveTime = 0;
  private spawnIdx = 0;
  private interlude = 0;
  boss: Enemy | null = null;
  /** Seconds remaining of the "SHIELD!" prompt; 0 when inactive. */
  shieldPrompt = 0;
  shockwaveFlash = 0;
  gameOverTime = 0;

  private nextId = 1;
  /** Scratch vector (avoids per-step allocations). */
  private readonly wpTmp = { x: 0, y: 0, z: 0 };
  private rand: () => number;

  constructor(public tun: Tunables, seed = Date.now()) {
    for (let i = 0; i < MAX_ENEMIES; i++) this.enemies.push(newEnemy(i));
    for (let i = 0; i < MAX_BOLTS; i++) this.bolts.push(newBolt(i));
    for (let i = 0; i < MAX_ORBS; i++) this.orbs.push(newOrb(i));
    let s = seed >>> 0 || 1;
    this.rand = () => {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // -------------------------------------------------------------------------------------------
  // Lifecycle
  // -------------------------------------------------------------------------------------------

  private resetRun(): void {
    for (const e of this.enemies) e.active = false;
    for (const b of this.bolts) b.active = false;
    for (const o of this.orbs) o.active = false;
    this.health = this.maxHealth;
    this.mana = this.maxMana;
    this.special = 0;
    this.score = 0;
    this.combo = 0;
    this.comboTimer = 0;
    this.multiplier = 1;
    this.bestMultiplier = 1;
    this.kills = 0;
    this.wave = 0;
    this.boss = null;
    this.charge = 0;
    this.charging = false;
    this.slowmo = 0;
    this.hitStop = 0;
    this.shieldPrompt = 0;
    this.time = 0;
    this.waveDef = null;
  }

  startTutorial(): void {
    this.resetRun();
    this.mode = 'tutorial';
    this.setTutorialStep('aim');
  }

  /** Start a run. `fromWave` > 1 is a dev shortcut (?wave=5). */
  startWaves(fromWave = 1): void {
    this.resetRun();
    this.mode = 'waves';
    this.beginWave(fromWave);
  }

  private beginWave(n: number): void {
    this.wave = n;
    this.waveDef = buildWave(n, this.rand);
    this.waveTime = 0;
    this.spawnIdx = 0;
    this.interlude = 0;
    this.emit({ type: 'waveStart', wave: n, boss: isBossWave(n) });
  }

  emit(e: GameEvent): void {
    this.events.push(e);
  }

  // -------------------------------------------------------------------------------------------
  // Frame update
  // -------------------------------------------------------------------------------------------

  update(realDt: number, input: InputIntent): void {
    realDt = Math.min(realDt, 0.1);
    if (this.mode === 'idle') return;

    // Hand loss eases time down instead of punishing.
    const lostTarget = 1 - 0.55 * input.handLost;
    this.handLostScale += (lostTarget - this.handLostScale) * Math.min(1, realDt * 4);

    if (this.slowmo > 0) {
      this.slowmo -= realDt;
      const k = Math.min(1, this.slowmo / 0.25);
      this.timeScale = 1 + (this.slowmoScale - 1) * k; // ease back to normal over the last 0.25 s
    } else this.timeScale = 1;
    const scale = this.timeScale * this.handLostScale;

    this.aimNdc.x = input.aim.x;
    this.aimNdc.y = input.aim.y;
    this.computeAimDir();

    this.handleInput(realDt * scale, input);

    if (this.hitStop > 0) {
      this.hitStop -= realDt;
      return;
    }

    this.acc += realDt * scale;
    let steps = 0;
    while (this.acc >= STEP && steps < 6) {
      this.step(STEP);
      this.acc -= STEP;
      steps++;
    }
    if (steps === 6) this.acc = 0;
    this.alpha = this.acc / STEP;
  }

  private computeAimDir(): void {
    const t = Math.tan((this.fov * Math.PI) / 360);
    let x = this.aimNdc.x * t * this.aspect;
    let y = this.aimNdc.y * t;
    let z = -1;
    const l = Math.hypot(x, y, z);
    this.aimDir.x = x / l;
    this.aimDir.y = y / l;
    this.aimDir.z = z / l;
  }

  private handleInput(dt: number, input: InputIntent): void {
    if (this.mode === 'gameover') return;

    // --- fire / charge ------------------------------------------------------------------------
    this.fireCooldown -= dt;
    if (input.firePressed) {
      this.fireHeldTime = 0;
      this.chargeFullSent = false;
      if (this.fireCooldown <= 0) {
        this.fireBolt(false, 0);
        this.fireCooldown = 0.11;
      }
    }
    if (input.fireHeld) {
      this.fireHeldTime += dt;
      if (this.fireHeldTime > 0.22) {
        if (!this.charging) this.emit({ type: 'chargeStart' });
        this.charging = true;
        this.charge = Math.min(1, (this.fireHeldTime - 0.22) / 0.85);
        if (this.charge >= 1 && !this.chargeFullSent) {
          this.chargeFullSent = true;
          this.emit({ type: 'chargeFull' });
        }
      }
    }
    if (input.fireReleased || (!input.fireHeld && this.charging)) {
      if (this.charging && this.charge >= 0.3) this.fireBolt(true, this.charge);
      this.charging = false;
      this.charge = 0;
      this.fireHeldTime = 0;
    }

    // --- shield / focus -----------------------------------------------------------------------
    this.shieldLockout -= dt;
    const wantShield = input.shield && this.shieldLockout <= 0;
    if (wantShield && !this.shieldUp && this.mana >= 6) {
      this.shieldUp = true;
      this.emit({ type: 'shieldUp' });
    } else if (this.shieldUp && (!wantShield || this.mana <= 0)) {
      this.shieldUp = false;
      if (this.mana <= 0) {
        this.shieldLockout = 0.6;
        this.emit({ type: 'shieldEmpty' });
      }
      this.emit({ type: 'shieldDown' });
    }
    const focus = input.focus && !this.shieldUp;
    if (focus && !this.focusing) this.emit({ type: 'focusStart' });
    this.focusing = focus;

    // --- shockwave ---------------------------------------------------------------------------
    if (input.shockwave) {
      if (this.special >= 100) this.fireShockwave();
      else this.emit({ type: 'shockwaveDenied' });
    }
  }

  private step(dt: number): void {
    this.time += dt;
    this.hurtCooldown -= dt;
    this.shockwaveFlash = Math.max(0, this.shockwaveFlash - dt * 2);

    // Mana
    if (this.shieldUp) this.mana = Math.max(0, this.mana - 24 * dt);
    else this.mana = Math.min(this.maxMana, this.mana + (this.focusing ? 34 : 7) * dt);
    if (this.focusing) this.special = Math.min(100, this.special + 1.2 * dt);

    // Combo decay
    if (this.combo > 0) {
      this.comboTimer -= dt;
      if (this.comboTimer <= 0) {
        this.combo = 0;
        if (this.multiplier > 1) this.emit({ type: 'comboLost' });
        this.multiplier = 1;
      }
    }

    if (this.mode === 'waves') this.updateWaves(dt);
    else if (this.mode === 'tutorial') this.updateTutorial(dt);

    this.updateEnemies(dt);
    this.updateBolts(dt);
    this.updateOrbs(dt);
    this.updateAimTarget();
    if (this.shieldPrompt > 0) this.shieldPrompt = Math.max(0, this.shieldPrompt - dt);

    if (this.mode !== 'gameover' && this.mode !== 'tutorial' && this.health <= 0) {
      this.health = 0;
      this.mode = 'gameover';
      this.gameOverTime = 0;
      this.startSlowmo(0.2, 1.6);
      this.shieldUp = false;
      this.charging = false;
      this.emit({ type: 'gameOver', score: this.score, wave: this.wave });
    }
    if (this.mode === 'gameover') this.gameOverTime += dt;
  }

  // -------------------------------------------------------------------------------------------
  // Waves & tutorial
  // -------------------------------------------------------------------------------------------

  private updateWaves(dt: number): void {
    const def = this.waveDef;
    if (!def) return;
    if (this.interlude > 0) {
      this.interlude -= dt;
      if (this.interlude <= 0) this.beginWave(this.wave + 1);
      return;
    }
    this.waveTime += dt;
    while (this.spawnIdx < def.spawns.length && def.spawns[this.spawnIdx].at <= this.waveTime) {
      const s = def.spawns[this.spawnIdx++];
      if (s.kind === 'boss') this.spawnBoss();
      else if (s.kind === 'drone') this.spawnSwarm(s.count, def.speedScale);
      else this.spawnEnemy(s.kind, def.speedScale);
    }
    if (this.spawnIdx >= def.spawns.length && this.activeEnemyCount() === 0) {
      this.emit({ type: 'waveCleared', wave: this.wave });
      this.interlude = 2.8;
      // A little breather reward.
      this.health = Math.min(this.maxHealth, this.health + 10);
    }
  }

  activeEnemyCount(): number {
    let n = 0;
    for (const e of this.enemies) if (e.active) n++;
    return n;
  }

  private setTutorialStep(step: TutorialStep): void {
    this.tutorialStep = step;
    this.tutorialTimer = 0;
    this.tutorialProgress = 0;
    for (const e of this.enemies) if (e.active && e.dummy) e.active = false;
    for (const o of this.orbs) o.active = false;
    if (step === 'aim') {
      for (let i = 0; i < 3; i++) this.spawnDummy('drone', (i - 1) * 7, 1 + (i === 1 ? 2 : 0), -24);
    } else if (step === 'shield') {
      const c = this.spawnDummy('caster', 0, 3, -26);
      if (c) c.fireTimer = 1.2;
    } else if (step === 'focus') {
      this.mana = Math.min(this.mana, 25);
    } else if (step === 'shockwave') {
      this.special = 100;
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * Math.PI * 2;
        const d = this.spawnDummy('drone', Math.cos(a) * 9, Math.sin(a) * 5 + 1, -22 - (i % 2) * 6);
        if (d) d.speed = 16;
      }
    } else if (step === 'done') {
      this.tutorialTimer = 0;
    }
    this.emit({ type: 'tutorialStep', step });
  }

  private updateTutorial(dt: number): void {
    this.tutorialTimer += dt;
    this.health = this.maxHealth; // the tutorial can't hurt you
    switch (this.tutorialStep) {
      case 'aim': {
        let alive = 0;
        for (const e of this.enemies) if (e.active && e.dummy) alive++;
        if (this.kills > 0) {
          this.tutorialProgress = 1;
          if (this.tutorialTimer > 0.6) this.setTutorialStep('shield');
        } else {
          this.tutorialTimer = 0;
          if (alive === 0) this.setTutorialStep('aim');
        }
        break;
      }
      case 'shield':
        if (this.shieldUp) this.tutorialProgress = Math.min(1, this.tutorialProgress + dt / 0.35);
        if (this.tutorialProgress >= 1) this.setTutorialStep('focus');
        break;
      case 'focus':
        if (this.focusing) this.tutorialProgress = Math.min(1, this.tutorialProgress + dt / 0.6);
        if (this.tutorialProgress >= 1) this.setTutorialStep('shockwave');
        break;
      case 'shockwave':
        this.special = Math.max(this.special, this.tutorialProgress >= 1 ? 0 : 100);
        if (this.tutorialProgress >= 1 && this.tutorialTimer > 1.2) this.setTutorialStep('done');
        break;
      case 'done':
        if (this.tutorialTimer > 2.2) {
          for (const e of this.enemies) e.active = false;
          for (const o of this.orbs) o.active = false;
          const keepScore = this.score;
          this.startWaves(1);
          this.score = keepScore;
        }
        break;
    }
  }

  /** Dev/test helper: skip the tutorial. */
  skipTutorial(): void {
    if (this.mode === 'tutorial') this.setTutorialStep('done');
  }

  // -------------------------------------------------------------------------------------------
  // Spawning
  // -------------------------------------------------------------------------------------------

  private alloc(): Enemy | null {
    for (const e of this.enemies) if (!e.active) return e;
    return null;
  }

  private initEnemy(e: Enemy, kind: EnemyKind, speedScale: number): void {
    const d = KINDS[kind];
    e.active = true;
    e.kind = kind;
    e.id = this.nextId++;
    e.hp = e.maxHp = d.hp;
    e.armor = d.armor;
    e.radius = d.radius;
    e.speed = d.speed * speedScale * (0.9 + this.rand() * 0.2);
    e.scoreValue = d.score;
    e.age = 0;
    e.flash = 0;
    e.dummy = false;
    e.telegraph = 0;
    e.fireTimer = 2 + this.rand() * 2;
    e.stopZ = -Infinity;
    e.hoverTime = 0;
    e.spawnIn = 0.35;
    e.amp = 1 + this.rand() * 3;
    e.freq = 0.8 + this.rand() * 1.4;
    e.phase = this.rand() * Math.PI * 2;
    e.vx = e.vy = e.vz = 0;
    e.rot = this.rand() * Math.PI * 2;
  }

  private place(e: Enemy, x: number, y: number, z: number): void {
    e.sx = e.x = e.px = x;
    e.sy = e.y = e.py = y;
    e.sz = e.z = e.pz = z;
  }

  spawnEnemy(kind: EnemyKind, speedScale = 1): Enemy | null {
    const e = this.alloc();
    if (!e) return null;
    this.initEnemy(e, kind, speedScale);
    const a = this.rand() * Math.PI * 2;
    const r = 8 + this.rand() * 18;
    this.place(e, Math.cos(a) * r * 1.4, Math.sin(a) * r * 0.6 + 2, -82 - this.rand() * 10);
    e.ex = (this.rand() - 0.5) * 2.4;
    e.ey = (this.rand() - 0.5) * 1.6;
    if (kind === 'caster') {
      e.stopZ = -28 - this.rand() * 10;
      e.ex = (this.rand() - 0.5) * 24;
      e.ey = (this.rand() - 0.3) * 10;
    }
    if (kind === 'tank') e.amp *= 0.4;
    return e;
  }

  private spawnSwarm(count: number, speedScale: number): void {
    const a = this.rand() * Math.PI * 2;
    const r = 10 + this.rand() * 16;
    const cx = Math.cos(a) * r * 1.4;
    const cy = Math.sin(a) * r * 0.6 + 2;
    const ex = (this.rand() - 0.5) * 2.4;
    const ey = (this.rand() - 0.5) * 1.6;
    const amp = 2 + this.rand() * 4;
    const freq = 0.9 + this.rand();
    const phase = this.rand() * 6.28;
    for (let i = 0; i < count; i++) {
      const e = this.alloc();
      if (!e) return;
      this.initEnemy(e, 'drone', speedScale);
      const ang = (i / count) * Math.PI * 2;
      this.place(e, cx + Math.cos(ang) * 2.2, cy + Math.sin(ang) * 2.2, -84 - i * 1.6);
      e.ex = ex + Math.cos(ang) * 0.9;
      e.ey = ey + Math.sin(ang) * 0.6;
      e.amp = amp;
      e.freq = freq;
      e.phase = phase + i * 0.45;
      e.speed = KINDS.drone.speed * speedScale;
    }
  }

  private spawnDummy(kind: EnemyKind, x: number, y: number, z: number): Enemy | null {
    const e = this.alloc();
    if (!e) return null;
    this.initEnemy(e, kind, 1);
    this.place(e, x * 1.8, y * 1.5 + 4, -70);
    e.ex = x;
    e.ey = y;
    e.dummy = true;
    e.stopZ = z;
    e.speed = 30;
    e.amp = 0.6;
    e.hp = e.maxHp = 1;
    e.scoreValue = 50;
    if (kind === 'caster') e.hp = e.maxHp = 99;
    return e;
  }

  private spawnBoss(): void {
    const e = this.alloc();
    if (!e) return;
    this.initEnemy(e, 'boss', 1);
    const bossIdx = Math.floor(this.wave / 5) - 1;
    e.hp = e.maxHp = 60 + bossIdx * 25;
    e.weakHp = [1, 1, 1];
    this.place(e, 0, 6, -150);
    e.bossState = 'intro';
    e.bossTime = 0;
    e.bossCycle = 0;
    e.weakOpen = 0;
    e.spawnIn = 0;
    this.boss = e;
    this.emit({ type: 'bossIntro' });
  }

  private spawnOrb(x: number, y: number, z: number, tx: number, ty: number, travel: number, big: boolean, fromBoss = big): void {
    let o: Orb | null = null;
    for (const c of this.orbs) if (!c.active) { o = c; break; }
    if (!o) return;
    o.active = true;
    o.x = o.px = x;
    o.y = o.py = y;
    o.z = o.pz = z;
    // Aim at a point just in front of the player plane, arriving after `travel` seconds.
    o.vx = (tx - x) / travel;
    o.vy = (ty - y) / travel;
    o.vz = (PLAYER_Z + 0.2 - z) / travel;
    o.hp = big ? 3 : 1;
    o.radius = big ? 0.9 : 0.6;
    o.big = big;
    o.boss = fromBoss;
    o.life = travel + 1;
    this.emit({ type: 'enemyFire', x, y, z, big });
  }

  // -------------------------------------------------------------------------------------------
  // Enemies
  // -------------------------------------------------------------------------------------------

  private updateEnemies(dt: number): void {
    for (const e of this.enemies) {
      if (!e.active) continue;
      e.px = e.x;
      e.py = e.y;
      e.pz = e.z;
      e.age += dt;
      e.flash = Math.max(0, e.flash - dt * 7);
      e.spawnIn = Math.max(0, e.spawnIn - dt);
      e.rot += dt * (e.kind === 'boss' ? 0.35 : 1.5);
      if (e.kind === 'boss') {
        this.updateBoss(e, dt);
      } else {
        this.moveEnemy(e, dt);
        if (e.kind === 'caster') this.updateCaster(e, dt);
      }
      e.vx = (e.x - e.px) / dt;
      e.vy = (e.y - e.py) / dt;
      e.vz = (e.z - e.pz) / dt;

      if (e.kind !== 'boss' && e.z > CONTACT_Z && e.active) this.enemyContact(e);
    }
  }

  private moveEnemy(e: Enemy, dt: number): void {
    const hovering = e.stopZ > -Infinity && e.z >= e.stopZ;
    if (!hovering) e.z += e.speed * dt;
    else {
      e.z = e.stopZ;
      e.hoverTime += dt;
      // Casters eventually lose patience and dive.
      if (e.kind === 'caster' && !e.dummy && e.hoverTime > 14) {
        e.stopZ = -Infinity;
        e.sx = e.x;
        e.sy = e.y;
        e.sz = e.z;
        e.ex = 0;
        e.ey = 0;
      }
    }
    const endZ = e.stopZ > -Infinity ? e.stopZ : CONTACT_Z;
    const p = Math.max(0, Math.min(1, (e.z - e.sz) / (endZ - e.sz || 1)));
    const k = smooth(p);
    const fade = e.stopZ > -Infinity ? 1 : 1 - p * 0.85;
    e.x = e.sx + (e.ex - e.sx) * k + Math.sin(e.age * e.freq + e.phase) * e.amp * fade;
    e.y = e.sy + (e.ey - e.sy) * k + Math.cos(e.age * e.freq * 1.3 + e.phase) * e.amp * 0.6 * fade;
  }

  private updateCaster(e: Enemy, dt: number): void {
    if (e.z < -60) return;
    e.fireTimer -= dt;
    const tele = 0.9;
    if (e.fireTimer < tele && e.telegraph === 0) this.emit({ type: 'enemyTelegraph', x: e.x, y: e.y, z: e.z });
    e.telegraph = e.fireTimer < tele ? 1 - Math.max(0, e.fireTimer) / tele : 0;
    if (e.fireTimer <= 0) {
      const travel = e.dummy ? 3.2 : 2.3;
      this.spawnOrb(e.x, e.y, e.z + e.radius, (this.rand() - 0.5) * 0.8, (this.rand() - 0.5) * 0.5, travel, false);
      e.fireTimer = e.dummy ? 2.8 : 3.2 + this.rand() * 1.8;
      e.telegraph = 0;
    }
  }

  private enemyContact(e: Enemy): void {
    const def = KINDS[e.kind];
    e.active = false;
    if (e.dummy) return;
    if (this.shieldUp) {
      this.mana = Math.max(0, this.mana - 12);
      this.emit({ type: 'block', x: e.x, y: e.y, z: e.z, big: e.kind === 'tank' });
      this.addScore(25);
    } else {
      this.hurt(def.contact, e.x, e.y);
    }
  }

  private hurt(damage: number, x: number, y: number): void {
    if (this.mode === 'tutorial' || this.mode === 'gameover') return;
    if (this.hurtCooldown > 0) damage *= 0.5;
    this.hurtCooldown = 0.3;
    this.health = Math.max(0, this.health - damage);
    if (this.multiplier > 1) this.emit({ type: 'comboLost' });
    this.combo = 0;
    this.multiplier = 1;
    this.emit({ type: 'playerHit', damage, x, y });
  }

  // -------------------------------------------------------------------------------------------
  // Boss
  // -------------------------------------------------------------------------------------------

  /** World positions of the three weak points. */
  weakPoint(e: Enemy, i: number, out: { x: number; y: number; z: number }): { x: number; y: number; z: number } {
    const a = e.rot * 1.4 + (i * Math.PI * 2) / 3;
    out.x = e.x + Math.cos(a) * 7.2;
    out.y = e.y + Math.sin(a) * 7.2;
    out.z = e.z + 1.5;
    return out;
  }

  private bossSet(e: Enemy, s: Enemy['bossState']): void {
    e.bossState = s;
    e.bossTime = 0;
    e.bossShots = 0;
  }

  private updateBoss(e: Enemy, dt: number): void {
    e.bossTime += dt;
    const t = e.age;
    const homeZ = -46;
    if (e.bossState === 'intro') {
      const k = Math.min(1, e.bossTime / 4);
      e.z = -150 + (homeZ + 150) * smooth(k);
      e.x = Math.sin(t * 0.4) * 3 * k;
      e.y = 6 - 3 * k;
      if (k >= 1) this.bossSet(e, 'idle');
      return;
    }
    if (e.bossState === 'dying') {
      e.z -= dt * 2;
      e.y -= dt * 1.5;
      if (e.bossTime > 1.6) {
        e.active = false;
        this.boss = null;
      }
      return;
    }
    e.x = Math.sin(t * 0.35) * 9;
    e.y = 3 + Math.sin(t * 0.6) * 3.5;
    e.z = homeZ + Math.sin(t * 0.25) * 4;
    e.weakOpen = Math.max(0, e.weakOpen - dt * 3);
    e.telegraph = 0;

    const pattern = ['volleyTelegraph', 'expose', 'summon', 'barrage', 'expose'] as const;
    switch (e.bossState) {
      case 'idle':
        if (e.bossTime > 1.2) {
          const next = pattern[e.bossCycle % pattern.length];
          e.bossCycle++;
          this.bossSet(e, next);
          if (next === 'volleyTelegraph') {
            this.emit({ type: 'bossTelegraph', attack: 'volley' });
            this.shieldPrompt = 1.6 + 1.7; // telegraph + travel
          } else if (next === 'expose') {
            e.weakHp = [1, 1, 1];
            this.emit({ type: 'bossExpose' });
          } else if (next === 'summon') this.emit({ type: 'bossSummon' });
          else if (next === 'barrage') this.emit({ type: 'bossTelegraph', attack: 'barrage' });
        }
        break;
      case 'volleyTelegraph':
        e.telegraph = Math.min(1, e.bossTime / 1.6);
        if (e.bossTime >= 1.6) {
          // A ring of big orbs that all arrive at the same moment: one well-timed shield.
          const n = 6 + Math.min(6, Math.floor(this.wave / 5) * 2);
          for (let i = 0; i < n; i++) {
            const a = (i / n) * Math.PI * 2;
            this.spawnOrb(e.x + Math.cos(a) * 8, e.y + Math.sin(a) * 8, e.z + 2, Math.cos(a) * 0.6, Math.sin(a) * 0.4, 1.7, true);
          }
          this.bossSet(e, 'volley');
        }
        break;
      case 'volley':
        if (e.bossTime > 2.2) this.bossSet(e, 'idle');
        break;
      case 'expose':
        e.weakOpen = 1;
        if (e.bossTime > 3.4 || (e.weakHp[0] <= 0 && e.weakHp[1] <= 0 && e.weakHp[2] <= 0)) this.bossSet(e, 'idle');
        break;
      case 'summon':
        if (e.bossTime > 0.6 && e.bossShots === 0) {
          e.bossShots = 1;
          for (let i = 0; i < 5; i++) {
            const d = this.alloc();
            if (!d) break;
            this.initEnemy(d, 'drone', 1 + this.wave * 0.03);
            const a = (i / 5) * Math.PI * 2;
            this.place(d, e.x + Math.cos(a) * 6, e.y + Math.sin(a) * 6, e.z + 2);
            d.ex = (this.rand() - 0.5) * 2;
            d.ey = (this.rand() - 0.5) * 1.4;
            d.speed *= 0.75;
          }
        }
        if (e.bossTime > 1.5) this.bossSet(e, 'idle');
        break;
      case 'barrage': {
        e.telegraph = e.bossTime < 0.8 ? e.bossTime / 0.8 : 0;
        const shots = 8 + Math.min(6, Math.floor(this.wave / 5) * 2);
        if (e.bossTime > 0.8 + e.bossShots * 0.32 && e.bossShots < shots) {
          const p = this.wpTmp;
          this.weakPoint(e, e.bossShots % 3, p);
          this.spawnOrb(p.x, p.y, p.z, (this.rand() - 0.5) * 1.2, (this.rand() - 0.5) * 0.8, 1.9, false, true);
          e.bossShots++;
        }
        if (e.bossShots >= shots && e.bossTime > 0.8 + shots * 0.32 + 0.8) this.bossSet(e, 'idle');
        break;
      }
    }
  }

  // -------------------------------------------------------------------------------------------
  // Player projectiles
  // -------------------------------------------------------------------------------------------

  private fireBolt(charged: boolean, power: number): void {
    let b: Bolt | null = null;
    for (const c of this.bolts) if (!c.active) { b = c; break; }
    if (!b) return;
    b.active = true;
    b.charged = charged;
    b.power = power;
    b.hitCount = 0;
    b.life = charged ? 3 : 2;
    b.speed = charged ? 48 : 72;
    b.radius = charged ? 0.8 + power * 0.7 : 0.38;
    b.damage = charged ? Math.round(1 + power * 3) : 1;
    const ox = charged ? 0 : BOLT_ORIGIN.x;
    const oy = charged ? -0.6 : BOLT_ORIGIN.y;
    const oz = charged ? -1.4 : BOLT_ORIGIN.z;
    b.x = b.px = ox;
    b.y = b.py = oy;
    b.z = b.pz = oz;

    // Aim: lead the locked target if there is one, otherwise a point far down the aim ray.
    const tgt = this.aimTarget;
    let tx: number, ty: number, tz: number;
    if (tgt && tgt.active) {
      const dist = Math.hypot(tgt.x - ox, tgt.y - oy, tgt.z - oz);
      const tt = dist / b.speed;
      tx = tgt.x + tgt.vx * tt;
      ty = tgt.y + tgt.vy * tt;
      tz = tgt.z + tgt.vz * tt;
      b.targetId = tgt.id;
    } else {
      tx = this.aimDir.x * 70;
      ty = this.aimDir.y * 70;
      tz = this.aimDir.z * 70;
      b.targetId = -1;
    }
    const l = Math.hypot(tx - ox, ty - oy, tz - oz) || 1;
    b.dx = (tx - ox) / l;
    b.dy = (ty - oy) / l;
    b.dz = (tz - oz) / l;
    this.emit({ type: 'fire', x: ox, y: oy, z: oz, charged, power });
  }

  private findEnemy(id: number): Enemy | null {
    if (id < 0) return null;
    for (const e of this.enemies) if (e.active && e.id === id) return e;
    return null;
  }

  private updateBolts(dt: number): void {
    const assist = this.tun.aimAssist;
    const wp = this.wpTmp;
    for (const b of this.bolts) {
      if (!b.active) continue;
      b.px = b.x;
      b.py = b.y;
      b.pz = b.z;
      b.life -= dt;
      if (b.life <= 0 || b.z < -200) {
        b.active = false;
        continue;
      }
      // Homing toward the locked target (aim assist). Curves, never snaps.
      const tgt = this.findEnemy(b.targetId);
      if (tgt && assist > 0) {
        let gx = tgt.x, gy = tgt.y, gz = tgt.z;
        if (tgt.kind === 'boss' && tgt.weakOpen > 0.2) {
          // Steer toward the nearest open weak point.
          let best = Infinity;
          for (let i = 0; i < 3; i++) {
            if (tgt.weakHp[i] <= 0) continue;
            this.weakPoint(tgt, i, wp);
            const d = (wp.x - b.x) ** 2 + (wp.y - b.y) ** 2;
            if (d < best) { best = d; gx = wp.x; gy = wp.y; gz = wp.z; }
          }
        }
        const lx = gx - b.x, ly = gy - b.y, lz = gz - b.z;
        const ll = Math.hypot(lx, ly, lz) || 1;
        // Only steer if the target is still ahead.
        if ((lx * b.dx + ly * b.dy + lz * b.dz) / ll > 0.2) {
          const turn = Math.min(1, (b.charged ? 3.5 : 7) * assist * dt);
          b.dx += (lx / ll - b.dx) * turn;
          b.dy += (ly / ll - b.dy) * turn;
          b.dz += (lz / ll - b.dz) * turn;
          const dl = Math.hypot(b.dx, b.dy, b.dz) || 1;
          b.dx /= dl;
          b.dy /= dl;
          b.dz /= dl;
        }
      }
      b.x += b.dx * b.speed * dt;
      b.y += b.dy * b.speed * dt;
      b.z += b.dz * b.speed * dt;
      this.collideBolt(b);
    }
  }

  private alreadyHit(b: Bolt, id: number): boolean {
    for (let i = 0; i < b.hitCount; i++) if (b.hits[i] === id) return true;
    return false;
  }

  private collideBolt(b: Bolt): void {
    const wp = this.wpTmp;
    for (const e of this.enemies) {
      if (!e.active || !b.active) continue;
      if (b.charged && this.alreadyHit(b, e.id)) continue;
      if (e.kind === 'boss') {
        if (e.bossState === 'intro' || e.bossState === 'dying') continue;
        // Weak points first.
        let hitWeak = false;
        if (e.weakOpen > 0.3) {
          for (let i = 0; i < 3; i++) {
            if (e.weakHp[i] <= 0) continue;
            this.weakPoint(e, i, wp);
            const r = 1.7 + b.radius;
            if (segPointDist2(b.px, b.py, b.pz, b.x, b.y, b.z, wp.x, wp.y, wp.z) < r * r) {
              hitWeak = true;
              const dmg = b.charged ? b.damage * 2 : 1;
              e.weakHp[i] = Math.max(0, e.weakHp[i] - (b.charged ? 1 : 0.34));
              this.damageEnemy(e, dmg, wp.x, wp.y, wp.z, true, b.charged);
              if (b.charged) this.markHit(b, e.id);
              else b.active = false;
              break;
            }
          }
        }
        if (!hitWeak && b.active) {
          const r = e.radius + b.radius;
          if (segPointDist2(b.px, b.py, b.pz, b.x, b.y, b.z, e.x, e.y, e.z) < r * r) {
            this.emit({ type: 'deflect', x: b.x, y: b.y, z: b.z });
            b.active = false;
          }
        }
        continue;
      }
      const r = e.radius + b.radius;
      if (segPointDist2(b.px, b.py, b.pz, b.x, b.y, b.z, e.x, e.y, e.z) >= r * r) continue;
      if (e.armor > 0 && !b.charged) {
        e.flash = 0.5;
        this.emit({ type: 'deflect', x: b.x, y: b.y, z: b.z });
        b.active = false;
        continue;
      }
      if (e.armor > 0 && b.charged) {
        e.armor = 0;
        this.emit({ type: 'armorBreak', x: e.x, y: e.y, z: e.z });
      }
      this.damageEnemy(e, b.damage, b.x, b.y, b.z, false, b.charged);
      if (b.charged && b.power >= 0.6) this.markHit(b, e.id); // full charge pierces
      else b.active = false;
    }
    // Bolts can also pop enemy orbs.
    if (!b.active) return;
    for (const o of this.orbs) {
      if (!o.active) continue;
      const r = o.radius + b.radius + 0.25;
      if (segPointDist2(b.px, b.py, b.pz, b.x, b.y, b.z, o.x, o.y, o.z) < r * r) {
        o.hp -= b.charged ? 3 : 1;
        if (o.hp <= 0) {
          o.active = false;
          this.emit({ type: 'orbShot', x: o.x, y: o.y, z: o.z });
          this.addScore(20);
        } else this.emit({ type: 'deflect', x: o.x, y: o.y, z: o.z });
        if (!b.charged) {
          b.active = false;
          return;
        }
      }
    }
  }

  private markHit(b: Bolt, id: number): void {
    if (b.hitCount < b.hits.length) b.hits[b.hitCount++] = id;
  }

  private damageEnemy(e: Enemy, dmg: number, x: number, y: number, z: number, weak: boolean, charged: boolean): void {
    e.hp -= dmg;
    e.flash = 1;
    this.combo++;
    this.comboTimer = this.comboWindow;
    const m = Math.min(8, 1 + Math.floor(this.combo / 6));
    if (m > this.multiplier) this.emit({ type: 'comboUp', multiplier: m });
    this.multiplier = m;
    this.bestMultiplier = Math.max(this.bestMultiplier, m);
    this.emit({ type: 'hit', x, y, z, damage: dmg, kind: e.kind, weak, charged });
    if (e.kind === 'boss') this.hitStop = Math.max(this.hitStop, 0.04);
    if (e.hp <= 0) this.killEnemy(e, charged);
  }

  private killEnemy(e: Enemy, charged: boolean): void {
    if (e.kind === 'boss') {
      e.hp = 0;
      this.bossSet(e, 'dying');
      const pts = e.scoreValue * this.multiplier;
      this.addScore(pts);
      this.kills++;
      this.special = Math.min(100, this.special + 40);
      this.startSlowmo(0.25, 1.8);
      this.hitStop = 0.12;
      for (const o of this.orbs) o.active = false;
      this.emit({ type: 'kill', x: e.x, y: e.y, z: e.z, kind: 'boss', score: pts, multiplier: this.multiplier, radius: e.radius });
      this.emit({ type: 'bossDefeated', x: e.x, y: e.y, z: e.z });
      return;
    }
    e.active = false;
    this.kills++;
    const pts = e.scoreValue * this.multiplier;
    this.addScore(pts);
    this.special = Math.min(100, this.special + (e.dummy ? 0 : 3 + this.multiplier * 0.8 + (e.kind === 'tank' ? 6 : 0)));
    this.hitStop = Math.max(this.hitStop, charged || e.kind === 'tank' ? 0.075 : 0.045);
    this.emit({ type: 'kill', x: e.x, y: e.y, z: e.z, kind: e.kind, score: pts, multiplier: this.multiplier, radius: e.radius });
    if (e.kind === 'splitter') {
      for (let i = 0; i < 3; i++) {
        const d = this.alloc();
        if (!d) break;
        this.initEnemy(d, 'drone', 1.1);
        const a = (i / 3) * Math.PI * 2 + e.rot;
        this.place(d, e.x + Math.cos(a) * 1.2, e.y + Math.sin(a) * 1.2, e.z);
        d.ex = (this.rand() - 0.5) * 2.4;
        d.ey = (this.rand() - 0.5) * 1.6;
        d.amp = 2.5;
        d.spawnIn = 0;
        d.speed *= 0.8;
      }
    }
  }

  private addScore(n: number): void {
    if (this.mode === 'gameover') return;
    this.score += Math.round(n);
  }

  // -------------------------------------------------------------------------------------------
  // Enemy projectiles
  // -------------------------------------------------------------------------------------------

  private updateOrbs(dt: number): void {
    for (const o of this.orbs) {
      if (!o.active) continue;
      o.px = o.x;
      o.py = o.y;
      o.pz = o.z;
      o.x += o.vx * dt;
      o.y += o.vy * dt;
      o.z += o.vz * dt;
      o.life -= dt;
      if (o.z >= PLAYER_Z) {
        o.active = false;
        const tut = this.mode === 'tutorial';
        if (this.shieldUp) {
          this.mana = Math.max(0, this.mana - (o.big ? 3 : 5));
          this.emit({ type: 'block', x: o.x, y: o.y, z: o.z, big: o.big });
          this.addScore(o.big ? 40 : 25);
          this.special = Math.min(100, this.special + (o.big ? 1.5 : 2));
        } else if (!tut) {
          this.hurt(o.big ? 4 : o.boss ? 6 : 12, o.x, o.y);
        } else {
          this.emit({ type: 'deflect', x: o.x, y: o.y, z: o.z });
        }
      } else if (o.life <= 0) o.active = false;
    }
  }

  private updateAimTarget(): void {
    const cone = ((3 + 15 * this.tun.aimAssist) * Math.PI) / 180;
    const cosCone = Math.cos(cone);
    let best: Enemy | null = null;
    let bestScore = Infinity;
    const d = this.aimDir;
    for (const e of this.enemies) {
      if (!e.active || e.z > CONTACT_Z - 0.5 || e.spawnIn > 0.2) continue;
      if (e.kind === 'boss' && (e.bossState === 'intro' || e.bossState === 'dying')) continue;
      const l = Math.hypot(e.x, e.y, e.z) || 1;
      const c = (e.x * d.x + e.y * d.y + e.z * d.z) / l;
      // Generous cone; bigger enemies count as closer to the ray.
      const angular = Math.acos(Math.min(1, c)) - Math.atan(e.radius / l);
      if (angular > cone && c < cosCone) continue;
      const s = Math.max(0, angular) / cone + l * 0.004 + (e.armor > 0 ? 0.15 : 0);
      if (s < bestScore) {
        bestScore = s;
        best = e;
      }
    }
    this.aimTarget = best;
  }

  // -------------------------------------------------------------------------------------------
  // Specials
  // -------------------------------------------------------------------------------------------

  private startSlowmo(scale: number, seconds: number): void {
    this.slowmo = seconds;
    this.slowmoScale = scale;
  }

  private fireShockwave(): void {
    this.special = 0;
    this.shockwaveFlash = 1;
    this.startSlowmo(0.3, 0.9);
    this.emit({ type: 'shockwave' });
    for (const o of this.orbs) {
      if (o.active) {
        o.active = false;
        this.emit({ type: 'orbShot', x: o.x, y: o.y, z: o.z });
      }
    }
    for (const e of this.enemies) {
      if (!e.active) continue;
      if (e.kind === 'boss') {
        if (e.bossState !== 'intro' && e.bossState !== 'dying') this.damageEnemy(e, 8, e.x, e.y, e.z, false, true);
        continue;
      }
      if (e.z > -60) {
        e.armor = 0;
        this.damageEnemy(e, 10, e.x, e.y, e.z, false, true);
      }
    }
    if (this.mode === 'tutorial' && this.tutorialStep === 'shockwave') this.tutorialProgress = 1;
    this.hitStop = 0;
  }

  /** 0..1 how intense things are right now (drives music tempo). */
  intensity(): number {
    if (this.mode === 'idle' || this.mode === 'gameover') return 0.1;
    let threat = 0;
    for (const e of this.enemies) if (e.active) threat += e.z > -30 ? 1.5 : 0.6;
    const base = this.mode === 'tutorial' ? 0.15 : 0.3 + Math.min(0.3, this.wave * 0.03);
    return Math.min(1, base + threat * 0.04 + (this.boss ? 0.25 : 0) + (this.multiplier - 1) * 0.03);
  }
}
