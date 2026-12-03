export type EnemyKind = 'drone' | 'tank' | 'caster' | 'splitter' | 'boss';

export interface Enemy {
  id: number;
  active: boolean;
  kind: EnemyKind;
  hp: number;
  maxHp: number;
  armor: number;
  radius: number;
  x: number;
  y: number;
  z: number;
  px: number;
  py: number;
  pz: number;
  /** Velocity estimate (units/s) for aim leading. */
  vx: number;
  vy: number;
  vz: number;
  // Approach path
  sx: number;
  sy: number;
  sz: number;
  ex: number;
  ey: number;
  age: number;
  speed: number;
  amp: number;
  freq: number;
  phase: number;
  /** Stop advancing at this z (casters, tutorial dummies). -Infinity = never stop. */
  stopZ: number;
  hoverTime: number;
  /** 0..1 white hit flash. */
  flash: number;
  /** Harmless tutorial dummy. */
  dummy: boolean;
  fireTimer: number;
  /** 0..1 while telegraphing an attack. */
  telegraph: number;
  spawnIn: number;
  scoreValue: number;
  // Boss
  bossState: BossState;
  bossTime: number;
  bossCycle: number;
  bossShots: number;
  weakOpen: number;
  weakHp: [number, number, number];
  rot: number;
  /** Renderer-owned handle. The simulation never touches it. */
  view: unknown;
  viewKind: EnemyKind | null;
}

export type BossState = 'intro' | 'idle' | 'volleyTelegraph' | 'volley' | 'expose' | 'summon' | 'barrage' | 'dying';

export interface Bolt {
  active: boolean;
  id: number;
  x: number;
  y: number;
  z: number;
  px: number;
  py: number;
  pz: number;
  dx: number;
  dy: number;
  dz: number;
  speed: number;
  charged: boolean;
  /** 0..1 charge level for charged bolts. */
  power: number;
  damage: number;
  radius: number;
  life: number;
  targetId: number;
  hits: Int32Array;
  hitCount: number;
  view: unknown;
}

export interface Orb {
  active: boolean;
  id: number;
  x: number;
  y: number;
  z: number;
  px: number;
  py: number;
  pz: number;
  vx: number;
  vy: number;
  vz: number;
  hp: number;
  radius: number;
  life: number;
  /** Boss volley orbs are bigger and arrive together. */
  big: boolean;
  /** Fired by the boss (lighter damage, there are many). */
  boss: boolean;
  view: unknown;
}

export type TutorialStep = 'aim' | 'shield' | 'focus' | 'shockwave' | 'done';

export type GameMode = 'idle' | 'tutorial' | 'waves' | 'gameover';

export type GameEvent =
  | { type: 'fire'; x: number; y: number; z: number; charged: boolean; power: number }
  | { type: 'chargeStart' }
  | { type: 'chargeFull' }
  | { type: 'hit'; x: number; y: number; z: number; damage: number; kind: EnemyKind; weak: boolean; charged: boolean }
  | { type: 'deflect'; x: number; y: number; z: number }
  | { type: 'armorBreak'; x: number; y: number; z: number }
  | { type: 'kill'; x: number; y: number; z: number; kind: EnemyKind; score: number; multiplier: number; radius: number }
  | { type: 'orbShot'; x: number; y: number; z: number }
  | { type: 'enemyTelegraph'; x: number; y: number; z: number }
  | { type: 'enemyFire'; x: number; y: number; z: number; big: boolean }
  | { type: 'block'; x: number; y: number; z: number; big: boolean }
  | { type: 'playerHit'; damage: number; x: number; y: number }
  | { type: 'shieldUp' }
  | { type: 'shieldDown' }
  | { type: 'shieldEmpty' }
  | { type: 'focusStart' }
  | { type: 'shockwave' }
  | { type: 'shockwaveDenied' }
  | { type: 'comboUp'; multiplier: number }
  | { type: 'comboLost' }
  | { type: 'waveStart'; wave: number; boss: boolean }
  | { type: 'waveCleared'; wave: number }
  | { type: 'bossIntro' }
  | { type: 'bossTelegraph'; attack: 'volley' | 'barrage' }
  | { type: 'bossExpose' }
  | { type: 'bossSummon' }
  | { type: 'bossDefeated'; x: number; y: number; z: number }
  | { type: 'tutorialStep'; step: TutorialStep }
  | { type: 'gameOver'; score: number; wave: number };
