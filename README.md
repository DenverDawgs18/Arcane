# ARCANE

**A duel of hands and spells.** Arcane is a real-time medieval spellcasting game that runs in the browser and is played with your bare hands through your laptop's webcam. You fight the creatures of the Darkwood, the Barrow Crypt and Castle Ashenmoor one at a time. A wisp of light follows your fingertip. Pinch and a flame gathers there; let go and you throw it. When the foe throws back, a mark shows where each bolt will land, and you raise an open palm to put a golden shield over it. Every victory teaches you a new spell, and with it a new gesture.

Live: https://arcane-spellcaster.fly.dev

| | |
| --- | --- |
| ![Title](docs/01-title.jpg) | ![A firebolt gathering at your fingertip](docs/03-training-charge.jpg) |
| ![Shielding a wolf's bite](docs/09-block.jpg) | ![Choosing a reward](docs/11-reward.jpg) |
| ![Grave bolts and their landing mark in the Barrow Crypt](docs/16-lich-attack.jpg) | ![The Ashen Wyrm lunges](docs/18-wyrm-attack.jpg) |

Built with Vite, TypeScript, Three.js (warm bloom, vignette and grain through `EffectComposer`) and MediaPipe Tasks Vision `HandLandmarker`. Every model is built from low-poly primitives in code, every sound (lute, frame drum, bells, fire, thunder and clanging steel) is synthesized with the Web Audio API, and there are no asset files.

## Run it

```bash
npm install
npm run dev        # http://localhost:5173
```

```bash
npm test           # Vitest: gesture classifier, spell gestures, battle rules, run progression, filters, replay
npm run build      # type-check (tsc) + production build into dist/
```

The webcam needs a secure context. `localhost` and the deployed HTTPS site both qualify. The hand-tracking WASM runtime and model load from the official MediaPipe CDNs on first use. Video never leaves your machine.

## How a battle works

Everything happens in real time and in the space in front of you: your hands move things on the screen directly.

- **Throw fire.** Your pointing hand steers a wisp of light. **Pinch** and a flame gathers at your fingertips; the longer you hold, the bigger it grows (4 to 10 damage). **Let go** and it flies straight at the foe: you never have to aim. Flick your hand as you let go and it flies faster and harder. Firebolt is free, so you can throw as often as you like.
- **Shield yourself.** The foe's next move and a wind-up bar are always shown under its name. When it throws, a **mark** appears where each bolt will land. Hold up an **open palm** beside your shoulder (either hand) and steer the golden shield over the mark. Each hand steers from its own side: small movements sweep the shield across the whole screen, so your hand never has to cross your face (adjust with *Shield sensitivity* in Settings). Catch a bolt dead centre for a **perfect block**: it flies straight back at the foe. Melee blows (*raise a palm*) are caught by any shield; raise it just as the blow lands to **parry**.
- **Shoot things down.** Your firebolts smash enemy bolts they meet in the air, and some spells clear the sky entirely.
- **Mana** (the blue bar) refills steadily on its own. Spells beyond Firebolt cost mana; channelled spells cost it per second.
- **Curses** (purple) pass through an ordinary shield. Throw fire while one is in flight and the flame seeks it out and burns it up. Or learn **Holy Ward** to block them, or cleanse them with Mending Light.
- **Charged attacks:** some foes stop to gather power for a devastating blow. A *Break* bar appears: deal enough damage before the time runs out (or hit it with Chain Lightning or Gale) to stagger it instead.
- **The run:** a short training bout, then three acts of two random foes and a boss each. After every win you pick one of three rewards: a new spell, an empowered spell (up to level III), more health, or more mana with faster regeneration. You heal a little after each battle and a lot after each boss. Fall, and the run is over.

## Spells and their gestures

| Spell | Gesture | Mana | Effect |
| --- | --- | --- | --- |
| Firebolt | 🤏 Pinch, hold to grow, release (or fling) to throw | free | 4 to 10 damage; knocks bolts out of the air |
| Ward | ✋ Open palm: a shield where your hand is | always | Blocks a bolt; dead centre reflects it; parries melee |
| Frost Lance | ☝️↑ Flick your pointing finger upward | 1 | 8 damage, pierces every bolt in its path, Chill (foe slows for 4 s) |
| Wave of Flame | ✋↔ Sweep your open palm sideways | 2 | A wall of fire burns up every bolt in flight, then 5 damage + Burn 6 |
| Sigil of Warding | ☝️⟳ Draw a circle in the air | 1 | A burning sigil that, for 5 s, puts itself in the path of each incoming bolt |
| Chain Lightning | 🤏⚡🤏 Pinch with both hands, pull apart, let go | 2 | Up to 20 damage the wider you stretch it; always interrupts |
| Grasp | 🤏↺ Pinch with your off hand, then let go | 1 | Seize the next enemy bolt in mid-air and hurl it back for 150% damage |
| Gale | 🤲⇢ Push both palms toward the screen | 2 | Blows every bolt away, 4 damage, Weak, interrupts |
| Leech Life | 🤏↩ Pinch, then pull your hand back toward you | 2 | A blood tether drains 3 life a second for 3 s |
| Mending Light | 🙏 Hold both palms together | 1/s | Heal 6 a second while you hold; cleanses curses |
| Ironbark | ✊✊ Hold both fists together (0.8 s) | 2 | 12 Barrier + Thorns 3 for 10 s |
| Starfall | 🙌 Raise both open palms beside your head, hands apart (1 s) | 4 | Eight falling stars, 28 damage in all |
| Holy Ward | ✋✨ Passive | — | Your shield also stops curses; reflected bolts strike twice as hard |

You start with Firebolt and the Ward. The others are learned as rewards. Performing the gesture of a spell you haven't learned yet tells you which spell it belongs to. Raise both fists above your head for one second to pause.

To begin a battle (and to dismiss the "you have learned" card), just **hold up an open palm** for a moment; the button fills as you hold. On the other screens your pointing finger is a cursor: point at a button or reward card and pinch to choose.

### Keyboard and mouse

The mouse is your hand: hold the button to gather a firebolt, release to throw (flick the mouse as you let go to throw harder). Hold `Space` for a shield at the mouse. `1`–`9` cast the spells in your spellbook in order (Mending Light channels for a few seconds), `Enter` begins a battle, `Esc` pauses. On the reward screen press `1`, `2` or `3`.

## Foes

| Act | Foes | Boss |
| --- | --- | --- |
| I · The Darkwood | Grey Wolf, Highway Bandit, Bog Hag | Moss Troll (rears back for the Bridge-Breaker) |
| II · The Barrow Crypt | Restless Bones, Wailing Wraith, Grave Knight | The Barrow Lich (Finger of Death, curses of embers) |
| III · Castle Ashenmoor | Gargoyle, Fallen Paladin, Court Sorcerer | The Ashen Wyrm (draws a deep breath for Dragonfire) |

Two of each act's three foes are drawn at random for each run.

## Tips for good tracking

- **Lighting:** light your hands from the front, for example with a lamp behind the laptop. Avoid a bright window behind you.
- **Distance:** sit about an arm's length (50 to 80 cm) from the camera, with both hands comfortably inside the frame at chest height.
- **Background:** a plain background helps. Busy patterns or skin-toned surfaces can confuse the tracker.
- **Motions:** sweeps and flicks should be quick and deliberate (about a third of a second), but they don't need to be big. Circles can be slow: one full turn within two seconds.
- **Holds** (fists together, palms raised) show a progress bar while you hold them. For **Starfall**, keep both hands in the camera's view: up beside your head is high enough (above the head usually leaves the frame), and keep them apart so it isn't read as palms together.
- **Watch the camera preview** (`C`). It shows exactly which pose the game recognized for each hand.
- If poses feel too eager or too sticky, tune the thresholds in **Settings**. The debug overlay (`D`) shows the live values and the last spell gesture recognized.

## Dev tools

- **Debug overlay (`D`):** render fps, tracking fps, latency and inference time, per-hand pose, raw pose, confidence, finger extension and pinch distance, hold progress, the last spell gesture, and the battle state.
- **Landmark recorder (`R`):** records the raw landmark stream. Press `R` again to download it as JSON.
- **Replay mode:** `?replay=path/to/recording.json` feeds a recording through the real gesture pipeline instead of the webcam. Add `&autostart` to skip the hand check and calibration and begin each battle automatically. A synthetic demo recording ships with the game: it plays the training bout (pinch-thrown firebolts, an open-palm shield) and performs a sweep, a flick and a circle: [`?replay=recordings/demo.json&autostart`](https://arcane-spellcaster.fly.dev/?replay=recordings/demo.json&autostart). Regenerate it with `npm run gen:recording`.
- **Jump ahead:** `?stage=N` (0–8) starts a run at that encounter with mouse and keyboard, granting a reward for each skipped battle. Add `&seed=7` for a fixed run, or `&spells=all` to know every spell.
- **Automated playtest:** `npm run build && npx vite preview --port 4173 &`, then `npm run playtest`. Headless Chromium plays the training bout and two battles of a run with the mouse (charging and throwing firebolts at the foe, shielding each landing mark just before impact, casting by number keys), picks rewards, visits every act, and checks replay mode. It writes screenshots to `screenshots/` (git-ignored; a selection lives in `docs/`) and fails if the page logs any console errors.

## Architecture

```
src/
  input/   webcam + HandLandmarker loop (requestVideoFrameCallback, decoupled from rendering),
           pose classifier (pure: landmarks → GestureState), spell-gesture detector (pure:
           GestureState stream → pinch taps, sweeps, flicks, circles, holds, wards), palm
           tracking, One Euro filter, pointer calibration, recorder/replay, keyboard+mouse → InputIntent
  game/    spells, foes and acts as data; the real-time battle simulation (screen-space shots
           with depth, shields, interception, foe AI with wind-ups and charges, statuses,
           mana regen); the roguelike run (path, rewards). No rendering, emits events
  render/  Three.js scene, procedural act backdrops, low-poly rigged foe models, the wisp and
           its trail, held flames, palm shields, landing marks, spell effects, pooled GPU
           particles, post-processing
  audio/   Web Audio synth: D Dorian lute-and-drum score that tightens when a foe charges,
           spell, impact, shield and curse sounds
  ui/      HUD (nameplate + intent and wind-up, break bar, health and mana, spellbook,
           banners, floating numbers), screens (title, encounter cards, rewards, run end),
           camera preview, debug
```

How the game stays forgiving of webcam latency and jitter:

- **Direct manipulation, not timing tests.** The things you do most (aim, pinch, raise a palm) are continuous: the wisp, the flame and the shields follow your hands every frame, so you correct as you go instead of hoping a gesture registers. Shields are generous (a large catch radius, any shield catches melee) and every bolt shows its landing mark from the moment it is thrown, so there is always more than a second to react. Nothing you cast needs aiming: firebolts, lances and hurled bolts home in on the foe, and the sigil places itself.
- **Pose classifier.** Finger extension is computed from 3D joint angles plus a tip-reach ratio. Every distance is normalized by palm size, so results don't depend on how far you sit. A new pose must persist for a short hold time before it is accepted. Pinch engages fast and uses distance hysteresis (engage below 0.32 palm units, release above 0.48).
- **Spell gestures** are recognized from short trajectories of the casting hand: a sweep needs 17% of the frame sideways within 0.3 s with an open palm; a flick needs a straight 14% upward snap while pointing; a circle needs ~290° of turning around a stable centre. Motion gestures share a cooldown so one movement can't fire twice. Holds latch once completed and decay rather than reset if a frame drops.
- **Feedback.** Every recognized gesture produces a named flourish within a frame. Holds show a progress bar, gestures for unlearned spells say which spell they belong to, and the camera preview shows the pose labels.

## 30-second demo clip script

Record the screen plus a small inset of yourself. Good lighting matters more than anything else.

1. **0 to 4 s:** The title screen at dusk in the village. Raise both hands; the "Raise your hands" preview lights up both skeletons. On the encounter card, hold up a palm to begin.
2. **4 to 9 s:** The Straw Effigy. Point at it, pinch, and hold while the flame swells at your fingertip; fling your hand and let go. The bolt streaks in and the effigy reels.
3. **9 to 13 s:** It throws straw back. Raise your off-hand palm, slide the golden shield onto the mark, and catch one dead centre: **Perfect block**, and it flies home.
4. **13 to 17 s:** The reward screen. Point at **Chain Lightning** and pinch to take it.
5. **17 to 23 s:** Against the Grey Wolf, pinch with both hands, stretch the crackling arc wide and let go.
6. **23 to 30 s:** Jump to the Wyrm (`?stage=8&spells=all`). When it **draws a deep breath**, pour firebolts into it to break the charge, then raise both open palms beside your head for **Starfall**. End on the meteors.

## Deploying

This is a static site. The `Dockerfile` builds it and serves `dist/` with nginx on port 8080, and `fly.toml` deploys that to Fly.io:

```bash
fly deploy --remote-only
```
