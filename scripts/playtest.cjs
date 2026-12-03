// Automated play-test with headless Chromium (WebGL on) using the mouse/keyboard fallback.
// Usage: npm run build && npx vite preview --port 4173 &  then  node scripts/playtest.cjs [baseUrl]
// Plays the training duel and the first duels of a run (casting by number keys, warding with
// Space timed to the ward ring), picks rewards, then jumps to later acts for screenshots.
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
      const d = a.duel;
      return {
        app: a.state,
        phase: d ? d.phase : null,
        turn: d ? d.turn : 0,
        foe: d ? `${d.foe.def.name} ${d.foe.hp}/${d.foe.maxHp}` : null,
        hp: d ? d.player.hp : null,
        mana: d ? d.player.mana : null,
        allowed: d && d.allowed ? d.allowed.join(',') : null,
        impactIn: d && d.nextImpact ? d.nextImpact.at - d.time : null,
        step: a.run ? a.run.step : -1,
      };
    });
  const shot = async (name) => {
    await page.screenshot({ path: `${OUT}/${name}.png` });
    console.log('  📸', name);
  };
  const log = async (label) => console.log(label, JSON.stringify(await state()));

  // Ward with perfect timing: hold Space from ~0.25 s before each impact.
  let spaceDown = false;
  const wardTick = async () => {
    const s = await state();
    const want = s.phase === 'foe' && s.impactIn !== null && s.impactIn < 0.25;
    if (want && !spaceDown) {
      await page.keyboard.down('Space');
      spaceDown = true;
    } else if (!want && spaceDown && (s.impactIn === null || s.impactIn > 0.3)) {
      await page.keyboard.up('Space');
      spaceDown = false;
    }
    return s;
  };

  /** Play the current duel to the end. `pick(state)` returns the key to press on our turn. */
  const playDuel = async (pick, shots = {}) => {
    const t0 = Date.now();
    let lastTurn = -1;
    while (Date.now() - t0 < 180000) {
      const s = await wardTick();
      if (s.app !== 'duel') return s;
      if (shots.foe && s.phase === 'foe' && s.impactIn !== null && s.impactIn < 0.6 && s.impactIn > 0.3) {
        await shot(shots.foe);
        shots.foe = null;
      }
      if (s.phase === 'player' && s.turn !== lastTurn) {
        lastTurn = s.turn;
        await sleep(350);
        if (shots.player) {
          await shot(shots.player);
          shots.player = null;
        }
        await page.keyboard.press(pick(s));
        if (shots.cast) {
          await sleep(380);
          await shot(shots.cast);
          shots.cast = null;
        }
      }
      if (shots.victory && (s.phase === 'victory' || s.phase === 'defeat')) {
        await sleep(900);
        await shot(shots.victory);
        shots.victory = null;
      }
      await sleep(25);
    }
    throw new Error('duel did not finish');
  };

  console.log('▶ title');
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle' });
  await sleep(1500);
  await shot('01-title');

  console.log('▶ keyboard → training encounter');
  await page.click('#b-kb');
  await sleep(1200);
  await shot('02-encounter-training');
  await page.keyboard.press('Enter');
  await sleep(2600);
  await log('training start');
  const trainingEnd = await playDuel((s) => (s.allowed === 'meditate' ? '2' : '1'), { player: '03-training-turn', foe: '04-training-ward' });
  await log('after training');
  if (trainingEnd.app !== 'encounter') throw new Error('training did not lead into the run: ' + trainingEnd.app);
  await sleep(800);
  await shot('05-encounter-act1');

  // Duel 1 of the run
  await page.keyboard.press('Enter');
  await sleep(2400);
  let s = await playDuel((st) => (st.mana >= 5 && st.allowed === null ? '1' : '1'), { player: '06-duel1', cast: '07-firebolt', foe: '08-foe-attack', victory: '09-victory' });
  await log('after duel 1');
  if (s.app !== 'reward') throw new Error('expected the reward screen, got ' + s.app);
  await sleep(700);
  await shot('10-reward');
  await page.keyboard.press('1');
  await sleep(700);
  await shot('11-learned');
  await page.keyboard.press('Enter');
  await sleep(1000);

  // Duel 2: use whichever spell is in slot 3 when we can afford it, else Firebolt / Meditate.
  await page.keyboard.press('Enter');
  await sleep(2400);
  s = await playDuel((st) => (st.mana >= 2 ? '3' : st.mana === 0 ? '2' : '1'), { cast: '12-new-spell' });
  await log('after duel 2');

  // Jump to later acts for visuals (dev shortcut).
  for (const [stage, name] of [[2, '13-troll'], [3, '14-crypt'], [5, '15-lich'], [6, '16-castle'], [8, '17-wyrm']]) {
    await page.goto(`${BASE}?stage=${stage}&seed=7`, { waitUntil: 'networkidle' });
    await sleep(1500);
    await shot(`${name}-encounter`);
    await page.keyboard.press('Enter');
    await sleep(2300);
    const st = await state();
    // cast the strongest affordable spell for a VFX shot
    await page.keyboard.press(st.mana >= 2 ? '3' : '1');
    await sleep(450);
    await shot(`${name}-cast`);
    // and wait for the foe's attack
    const t0 = Date.now();
    while (Date.now() - t0 < 12000) {
      const x = await state();
      if (x.phase === 'foe' && x.impactIn !== null && x.impactIn < 0.5) break;
      await sleep(30);
    }
    await shot(`${name}-attack`);
  }

  console.log('▶ pause menu + guide');
  await page.keyboard.press('Escape');
  await sleep(400);
  await shot('18-pause');

  console.log('▶ replay mode: the demo recording plays the training duel through the real gesture pipeline');
  await page.goto(`${BASE}?replay=recordings/demo.json&autostart`, { waitUntil: 'networkidle' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle' });
  await page.keyboard.press('KeyC'); // camera preview on
  await page.click('#b-hands');
  const t0 = Date.now();
  let hurt = false;
  while (Date.now() - t0 < 30000) {
    const st = await state();
    if (st.app === 'duel' && st.foe && !st.foe.startsWith('Straw Effigy 18/')) hurt = true;
    if (hurt && st.phase === 'foe') break;
    await sleep(100);
  }
  if (!hurt) throw new Error('replay did not cast a spell: ' + JSON.stringify(await state()));
  await sleep(1200);
  await shot('19-replay');
  await log('replay');

  console.log(errors.length ? `✖ console errors:\n${errors.join('\n')}` : '✔ no console errors');
  await browser.close();
  if (errors.length) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
