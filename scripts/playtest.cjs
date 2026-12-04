// Automated play-test with headless Chromium (WebGL on) using the mouse/keyboard fallback.
// Usage: npm run build && npx vite preview --port 4173 &  then  node scripts/playtest.cjs [baseUrl]
// Plays the real-time training bout and the first battles of a run like a (simple) person would:
// aim the mouse at the foe, hold the button to charge a firebolt, release to throw; when an enemy
// shot is about to land, put the mouse on its landing mark and hold Space to raise a shield; cast
// other spells with number keys. Picks rewards, then jumps to later acts for screenshots.
// Writes screenshots to ./screenshots and fails loudly on console errors.

const { chromium } = require('playwright');
const fs = require('fs');

const BASE = process.argv[2] || 'http://localhost:4173/';
const OUT = 'screenshots';
const W = 1280;
const H = 720;
fs.mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const px = (p) => ({ x: ((p.x + 1) / 2) * W, y: ((1 - p.y) / 2) * H });

async function main() {
  const browser = await chromium.launch({
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'],
  });
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(String(e)));

  const state = () =>
    page.evaluate(() => {
      const a = window.__arcane;
      const d = a.duel;
      if (!d) return { app: a.state, step: a.run ? a.run.step : -1 };
      const threat = d.foeShots
        .filter((s) => !s.held)
        .map((s) => ({ to: s.to, left: (s.travel - s.t), kind: s.kind }))
        .sort((x, y) => x.left - y.left)[0] || null;
      return {
        app: a.state,
        phase: d.phase,
        time: d.time,
        foe: `${d.foe.def.name} ${Math.ceil(d.foe.hp)}/${d.foe.maxHp}`,
        foeHp: d.foe.hp,
        foeAt: { x: d.foe.x, y: d.foeBox.y },
        hp: Math.round(d.player.hp),
        mana: d.player.mana,
        charging: d.foe.charging > 0,
        step: d.tutorialStep,
        threat,
        shots: d.foeShots.length,
      };
    });
  const shot = async (name) => {
    await page.screenshot({ path: `${OUT}/${name}.png` });
    console.log('  📸', name);
  };
  const log = async (label) => console.log(label, JSON.stringify(await state()));

  /**
   * Play the current battle to the end. `cast(state)` may return a number key to press (spell
   * slot) or null; `shots` names screenshots to take at notable moments.
   */
  const playBattle = async (cast = () => null, shots = {}) => {
    const t0 = Date.now();
    let mouseDown = false;
    let chargeSince = 0;
    let space = false;
    let lastCast = 0;
    const release = async () => {
      if (mouseDown) await page.mouse.up();
      mouseDown = false;
    };
    while (Date.now() - t0 < 240000) {
      const s = await state();
      if (s.app !== 'duel') {
        await release();
        if (space) await page.keyboard.up('Space');
        return s;
      }
      if (s.phase === 'victory' || s.phase === 'defeat') {
        await release();
        if (space) await page.keyboard.up('Space');
        space = false;
        if (shots.victory) {
          await sleep(700);
          await shot(shots.victory);
          shots.victory = null;
        }
        await sleep(60);
        continue;
      }
      if (s.phase !== 'fight') {
        await sleep(40);
        continue;
      }
      const t = s.threat;
      if (t && t.left < 0.45) {
        // Defend: shield on the landing mark (melee: anywhere).
        await release();
        const p = px(t.kind === 'melee' ? s.foeAt : t.to);
        await page.mouse.move(p.x, p.y, { steps: 2 });
        if (!space) await page.keyboard.down('Space');
        space = true;
        if (shots.block) {
          await sleep(120);
          await shot(shots.block);
          shots.block = null;
        }
      } else {
        if (space) await page.keyboard.up('Space');
        space = false;
        if (shots.incoming && t && t.left < 0.9) {
          await shot(shots.incoming);
          shots.incoming = null;
        }
        const key = Date.now() - lastCast > 2500 ? cast(s) : null;
        if (key) {
          lastCast = Date.now();
          await release();
          const p = px(s.foeAt);
          await page.mouse.move(p.x, p.y, { steps: 2 });
          await page.keyboard.press(key);
          if (shots.cast) {
            await sleep(350);
            await shot(shots.cast);
            shots.cast = null;
          }
        } else {
          // Attack: aim at the foe, charge, then throw.
          const p = px(s.foeAt);
          await page.mouse.move(p.x, p.y, { steps: 2 });
          if (!mouseDown) {
            await page.mouse.down();
            mouseDown = true;
            chargeSince = Date.now();
          } else if (Date.now() - chargeSince > 650) {
            if (shots.charge) {
              await shot(shots.charge);
              shots.charge = null;
            }
            await release();
            if (shots.throw) {
              await sleep(160);
              await shot(shots.throw);
              shots.throw = null;
            }
          }
        }
      }
      await sleep(30);
    }
    throw new Error('battle did not finish: ' + JSON.stringify(await state()));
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
  await page.mouse.move(W / 2, H / 2, { steps: 4 });
  await sleep(1500);
  const trainingEnd = await playBattle(() => null, { charge: '03-training-charge', throw: '04-training-throw', incoming: '05-training-incoming', block: '06-training-block' });
  await log('after training');
  if (trainingEnd.app !== 'encounter') throw new Error('training did not lead into the run: ' + trainingEnd.app);
  await sleep(800);
  await shot('07-encounter-act1');

  // Battle 1 of the run
  await page.keyboard.press('Enter');
  await sleep(2400);
  let s = await playBattle(() => null, { incoming: '08-foe-attack', block: '09-block', victory: '10-victory' });
  await log('after battle 1');
  if (s.app !== 'reward') throw new Error('expected the reward screen, got ' + s.app);
  await sleep(700);
  await shot('11-reward');
  await page.keyboard.press('1');
  await sleep(700);
  await shot('12-learned');
  await page.keyboard.press('Enter');
  await sleep(1000);

  // Battle 2: cast the new spell (slot 2) whenever we can afford it.
  await page.keyboard.press('Enter');
  await sleep(2400);
  s = await playBattle((st) => (st.mana >= 2.5 ? '2' : null), { cast: '13-new-spell' });
  await log('after battle 2');

  // Jump to later acts for visuals (dev shortcut).
  for (const [stage, name] of [[2, '14-troll'], [3, '15-crypt'], [5, '16-lich'], [6, '17-castle'], [8, '18-wyrm']]) {
    await page.goto(`${BASE}?stage=${stage}&seed=7`, { waitUntil: 'networkidle' });
    await sleep(1500);
    await shot(`${name}-encounter`);
    await page.keyboard.press('Enter');
    await sleep(2300);
    const st = await state();
    const p = px(st.foeAt || { x: 0, y: 0 });
    await page.mouse.move(p.x, p.y, { steps: 3 });
    await page.mouse.down();
    await sleep(700);
    await page.mouse.up();
    await sleep(200);
    await shot(`${name}-throw`);
    // and wait for an enemy shot to be about to land
    const t0 = Date.now();
    while (Date.now() - t0 < 12000) {
      const x = await state();
      if (x.threat && x.threat.left < 0.5) break;
      await sleep(30);
    }
    await shot(`${name}-attack`);
  }

  console.log('▶ pause menu + guide');
  await page.keyboard.press('Escape');
  await sleep(400);
  await shot('19-pause');

  console.log('▶ replay mode: the demo recording plays the training bout through the real gesture pipeline');
  await page.goto(`${BASE}?replay=recordings/demo.json&autostart`, { waitUntil: 'networkidle' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle' });
  await page.keyboard.press('KeyC'); // camera preview on
  await page.click('#b-hands');
  const t0 = Date.now();
  let hurt = false;
  while (Date.now() - t0 < 30000) {
    const st = await state();
    if (st.app === 'duel' && typeof st.foeHp === 'number' && st.foe && st.foeHp < Number(st.foe.split('/')[1])) hurt = true;
    if (hurt) break;
    await sleep(100);
  }
  if (!hurt) throw new Error('replay never hurt the foe: ' + JSON.stringify(await state()));
  await sleep(1500);
  await shot('20-replay');
  await log('replay');

  console.log(errors.length ? `✖ console errors:\n${errors.join('\n')}` : '✔ no console errors');
  await browser.close();
  if (errors.length) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
