// Automated play-test with headless Chromium (WebGL on) using the mouse/keyboard fallback.
// Usage: npm run build && npx vite preview --port 4173 &  then  node scripts/playtest.cjs [baseUrl]
// Writes screenshots to ./screenshots and fails loudly on console errors.

const { chromium } = require('playwright');
const fs = require('fs');

const BASE = process.argv[2] || 'http://localhost:4173/';
const OUT = 'screenshots';
fs.mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const browser = await chromium.launch({
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'],
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(String(e)));

  const state = () =>
    page.evaluate(() => {
      const a = window.__arcane;
      const g = a.game;
      return { app: a.state, mode: g.mode, step: g.tutorialStep, wave: g.wave, score: g.score, kills: g.kills, health: g.health, enemies: g.activeEnemyCount(), boss: g.boss ? g.boss.bossState : null };
    });

  // Aim at the best enemy on screen (the one nearest the centre / closest) and return its screen position.
  const targetPos = () =>
    page.evaluate(() => {
      const a = window.__arcane;
      const out = { x: 0, y: 0 };
      let best = null;
      let bestD = Infinity;
      for (const e of a.game.enemies) {
        if (!e.active || e.z > -4) continue;
        if (e.kind === 'boss') {
          if (e.weakOpen > 0.3) {
            for (let i = 0; i < 3; i++) {
              if (e.weakHp[i] <= 0) continue;
              if (a.renderer.weakPointScreen(a.game, e, i, out)) return { x: out.x, y: out.y };
            }
          }
          continue;
        }
        if (!a.renderer.enemyScreen(e, out)) continue;
        const d = -e.z; // nearest first
        if (d < bestD) {
          bestD = d;
          best = { x: out.x, y: out.y };
        }
      }
      return best;
    });

  const shoot = async (n, hold = 0) => {
    for (let i = 0; i < n; i++) {
      const p = await targetPos();
      if (p && p.x > 0 && p.y > 0 && p.x < 1280 && p.y < 720) {
        await page.mouse.move(p.x, p.y, { steps: 3 });
        await page.mouse.down();
        await sleep(hold || 30);
        await page.mouse.up();
      } else await sleep(60);
      await sleep(110);
    }
  };

  console.log('→ title');
  await page.goto(BASE);
  await sleep(2500);
  await page.screenshot({ path: `${OUT}/01-title.png` });

  console.log('→ start mouse & keyboard (training)');
  await page.click('#b-kb');
  await sleep(1800);
  console.log(await state());
  await page.mouse.move(640, 360);
  await page.screenshot({ path: `${OUT}/02-training-aim.png` });

  // Step 1: aim + fire until a dummy dies
  for (let i = 0; i < 30 && (await state()).step === 'aim'; i++) await shoot(1);
  console.log('after aim step', await state());

  // Step 2: shield
  await sleep(600);
  await page.keyboard.down('Space');
  await sleep(500);
  await page.screenshot({ path: `${OUT}/03-training-shield.png` });
  await page.keyboard.up('Space');
  await sleep(300);
  console.log('after shield', await state());

  // Step 3: focus
  await page.keyboard.down('Shift');
  await sleep(900);
  await page.screenshot({ path: `${OUT}/04-training-focus.png` });
  await page.keyboard.up('Shift');
  await sleep(300);
  console.log('after focus', await state());

  // Step 4: shockwave
  await sleep(1500);
  await page.screenshot({ path: `${OUT}/05-training-shockwave-ready.png` });
  await page.keyboard.press('KeyE');
  await sleep(250);
  await page.screenshot({ path: `${OUT}/06-shockwave.png` });
  await sleep(1500);
  console.log('after shockwave', await state());

  // Into wave 1
  for (let i = 0; i < 40 && (await state()).mode !== 'waves'; i++) await sleep(150);
  console.log('wave start', await state());
  await sleep(2500);
  for (let round = 0; round < 6; round++) {
    await shoot(12);
    if (round === 2) {
      for (let i = 0; i < 30 && (await state()).enemies < 6; i++) await sleep(150);
      await shoot(2);
      await page.screenshot({ path: `${OUT}/07-gameplay.png` });
    }
  }
  // A charged shot
  await shoot(1, 1200);
  await sleep(120);
  await page.screenshot({ path: `${OUT}/08-gameplay-charged.png` });
  console.log('wave 1 progress', await state());
  await page.keyboard.press('Escape');
  await sleep(400);
  await page.screenshot({ path: `${OUT}/09-pause.png` });
  await page.keyboard.press('Escape');
  await sleep(300);

  // Boss
  console.log('→ boss (wave 5)');
  await page.goto(BASE + '?wave=5');
  await sleep(1500);
  await page.mouse.move(640, 300);
  for (let i = 0; i < 60; i++) {
    const s = await state();
    if (s.boss === 'expose') break;
    const orbsNear = await page.evaluate(() => window.__arcane.game.orbs.some((o) => o.active && o.z > -25));
    if (s.boss === 'volley' || orbsNear) {
      await page.keyboard.down('Space');
      await sleep(200);
    } else await page.keyboard.up('Space');
    await shoot(1);
  }
  await page.keyboard.up('Space');
  await sleep(500);
  await shoot(4);
  await page.screenshot({ path: `${OUT}/10-boss.png` });
  for (let i = 0; i < 80; i++) {
    const s = await state();
    if (s.boss === 'volleyTelegraph') {
      await sleep(900);
      await page.screenshot({ path: `${OUT}/11-boss-volley.png` });
      await page.keyboard.down('Space');
      await sleep(1600);
      await page.screenshot({ path: `${OUT}/12-boss-shield.png` });
      await page.keyboard.up('Space');
      break;
    }
    await shoot(1);
  }
  console.log('boss', await state());

  // Game over screen: drain health quickly via the console for a screenshot.
  await page.evaluate(() => {
    window.__arcane.game.health = 1;
  });
  for (let i = 0; i < 60 && (await state()).app !== 'gameover'; i++) await sleep(200);
  await sleep(600);
  await page.screenshot({ path: `${OUT}/13-gameover.png` });
  console.log('end', await state());

  // Replay mode: synthetic landmark recording through the real gesture pipeline.
  console.log('→ replay');
  await page.goto(BASE + '?replay=recordings/demo.json&autostart');
  await sleep(1200);
  await page.click('#b-hands');
  await sleep(9000);
  const rs = await page.evaluate(() => {
    const a = window.__arcane;
    return { app: a.state, mode: a.game.mode, step: a.game.tutorialStep, kills: a.game.kills, aim: a.input.gesture.aim.pose, off: a.input.gesture.off.pose, src: a.input.intent.source };
  });
  console.log('replay', rs);
  await page.screenshot({ path: `${OUT}/14-replay.png` });
  await page.keyboard.press('KeyD');
  await sleep(500);
  await page.screenshot({ path: `${OUT}/15-debug-overlay.png` });
  await page.keyboard.press('KeyD');

  console.log('→ settings');
  await page.goto(BASE);
  await sleep(800);
  await page.click('#b-settings');
  await sleep(400);
  await page.screenshot({ path: `${OUT}/16-settings.png` });

  await browser.close();
  if (errors.length) {
    console.error('CONSOLE ERRORS:\n' + errors.join('\n'));
    process.exit(1);
  }
  console.log('OK');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
