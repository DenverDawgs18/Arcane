import { describe, expect, it } from 'vitest';
import { Game, STEP } from '../src/game/game';
import { emptyIntent, type InputIntent } from '../src/input/types';

function aimAt(g: Game, x: number, y: number, z: number, it: InputIntent): void {
  // Project the world point to NDC with the game's camera model.
  const t = Math.tan((g.fov * Math.PI) / 360);
  it.aim.x = x / -z / (t * g.aspect);
  it.aim.y = y / -z / t;
  it.aimActive = true;
}

function run(g: Game, it: InputIntent, seconds: number, each?: () => void): void {
  for (let i = 0; i < seconds / STEP; i++) {
    each?.();
    g.update(STEP, it);
    it.firePressed = false;
    it.fireReleased = false;
    it.shockwave = false;
  }
}

describe('game simulation', () => {
  it('a bolt fired at an approaching drone kills it (with aim assist)', () => {
    const g = new Game({ aimAssist: 0.7 }, 42);
    g.startWaves(1);
    const it = emptyIntent();
    run(g, it, 3); // let the first swarm come in
    const target = g.enemies.find((e) => e.active)!;
    expect(target).toBeTruthy();
    aimAt(g, target.x, target.y, target.z, it);
    run(g, it, 0.1);
    expect(g.aimTarget).not.toBeNull();
    const before = g.kills;
    it.firePressed = true;
    it.fireHeld = true;
    g.update(STEP, it);
    it.firePressed = false;
    it.fireHeld = false;
    it.fireReleased = true;
    run(g, it, 2);
    expect(g.kills).toBeGreaterThan(before);
  });

  it('holding fire charges and releases a charged bolt that breaks tank armor', () => {
    const g = new Game({ aimAssist: 0.8 }, 7);
    g.startWaves(1);
    for (const e of g.enemies) e.active = false;
    const tank = g.spawnEnemy('tank')!;
    tank.sx = tank.x = tank.px = 0;
    tank.sy = tank.y = tank.py = 0;
    tank.sz = tank.z = tank.pz = -30;
    tank.ex = 0;
    tank.ey = 0;
    tank.amp = 0;
    tank.speed = 0.01;
    tank.spawnIn = 0;
    const it = emptyIntent();
    aimAt(g, 0, 0, -30, it);
    // Normal bolt deflects off armor
    it.firePressed = it.fireHeld = true;
    g.update(STEP, it);
    it.firePressed = it.fireHeld = false;
    it.fireReleased = true;
    run(g, it, 1);
    expect(tank.armor).toBe(1);
    expect(tank.hp).toBe(tank.maxHp);
    // Charged bolt
    it.firePressed = it.fireHeld = true;
    g.update(STEP, it);
    it.firePressed = false;
    run(g, it, 1.2);
    expect(g.charging).toBe(true);
    expect(g.charge).toBeGreaterThan(0.9);
    it.fireHeld = false;
    it.fireReleased = true;
    run(g, it, 1.5);
    expect(tank.armor).toBe(0);
    expect(tank.hp < tank.maxHp || !tank.active).toBe(true);
  });

  it('the shield blocks orbs and drains mana; without it the player is hurt', () => {
    const g = new Game({ aimAssist: 0.5 }, 3);
    g.startWaves(1);
    for (const e of g.enemies) e.active = false;
    const c = g.spawnEnemy('caster')!;
    c.z = c.sz = -32;
    c.stopZ = -32;
    c.fireTimer = 0.1;
    const it = emptyIntent();
    it.shield = true;
    run(g, it, 3);
    expect(g.health).toBe(100);
    expect(g.mana).toBeLessThan(100);
    it.shield = false;
    g.mana = 100;
    const c2 = g.enemies.find((e) => e.kind === 'caster' && e.active)!;
    c2.fireTimer = 0.1;
    run(g, it, 3, () => {
      c2.hoverTime = 0;
    });
    expect(g.health).toBeLessThan(100);
  });

  it('shockwave needs a full special meter and clears nearby enemies', () => {
    const g = new Game({ aimAssist: 0.5 }, 5);
    g.startWaves(1);
    const it = emptyIntent();
    run(g, it, 4);
    const near = g.enemies.filter((e) => e.active && e.z > -60).length;
    expect(near).toBeGreaterThan(0);
    it.shockwave = true;
    g.update(STEP, it);
    expect(g.events.some((e) => e.type === 'shockwaveDenied')).toBe(true);
    g.special = 100;
    it.shockwave = true;
    g.update(STEP, it);
    expect(g.special).toBeLessThan(50); // spent (kills refund a little)
    run(g, it, 0.5);
    expect(g.enemies.filter((e) => e.active && e.z > -50 && e.kind !== 'boss').length).toBe(0);
  });

  it('tutorial advances one gesture at a time', () => {
    const g = new Game({ aimAssist: 0.8 }, 9);
    g.startTutorial();
    const it = emptyIntent();
    run(g, it, 1.5);
    expect(g.tutorialStep).toBe('aim');
    // Shooting the dummies
    for (let i = 0; i < 10 && g.tutorialStep === 'aim'; i++) {
      const d = g.enemies.find((e) => e.active && e.dummy);
      if (d) aimAt(g, d.x, d.y, d.z, it);
      it.firePressed = it.fireHeld = true;
      g.update(STEP, it);
      it.fireHeld = false;
      it.fireReleased = true;
      run(g, it, 0.6);
    }
    run(g, it, 1);
    expect(g.tutorialStep).toBe('shield');
    it.shield = true;
    run(g, it, 0.5);
    it.shield = false;
    expect(g.tutorialStep).toBe('focus');
    it.focus = true;
    run(g, it, 0.8);
    it.focus = false;
    expect(g.tutorialStep).toBe('shockwave');
    run(g, it, 1);
    const killsBefore = g.kills;
    it.shockwave = true;
    run(g, it, 0.3);
    expect(g.kills).toBeGreaterThan(killsBefore); // the shockwave visibly destroys the dummies
    run(g, it, 1.5);
    expect(g.tutorialStep).toBe('done');
    run(g, it, 3);
    expect(g.mode).toBe('waves');
    expect(g.wave).toBe(1);
  });

  it('a boss appears every 5th wave and only takes damage through open weak points', () => {
    const g = new Game({ aimAssist: 1 }, 11);
    g.startWaves(5);
    const it = emptyIntent();
    run(g, it, 6);
    const boss = g.boss!;
    expect(boss).toBeTruthy();
    expect(boss.bossState).not.toBe('intro');
    const hp = boss.hp;
    boss.weakOpen = 0;
    boss.bossState = 'idle';
    boss.bossTime = 0;
    aimAt(g, boss.x, boss.y, boss.z, it);
    it.firePressed = it.fireHeld = true;
    g.update(STEP, it);
    it.fireHeld = false;
    run(g, it, 1);
    expect(boss.hp).toBe(hp);
  });
});
