# ARCANE

**A duel of hands and spells.** Arcane is a turn-based medieval spellcasting game that runs in the browser and is played with hand gestures through your laptop's webcam. You duel the creatures of the Darkwood, the Barrow Crypt and Castle Ashenmoor one at a time. On your turn you cast a spell by performing its gesture, at your own pace. On the foe's turn it winds up its blows, and you raise an open palm to ward them off. Every victory teaches you a new spell, and with it a new gesture.

Live: https://arcane-spellcaster.fly.dev

| | |
| --- | --- |
| ![Title](docs/01-title.jpg) | ![Casting Firebolt in the Darkwood](docs/07-firebolt.jpg) |
| ![Warding a wolf's lunge](docs/08-foe-attack.jpg) | ![Choosing a reward](docs/10-reward.jpg) |
| ![Sigil of Warding in the Barrow Crypt](docs/14-crypt-cast.jpg) | ![The Ashen Wyrm, ward raised](docs/17-wyrm-ward.jpg) |

Built with Vite, TypeScript, Three.js (warm bloom, vignette and grain through `EffectComposer`) and MediaPipe Tasks Vision `HandLandmarker`. Every model is built from low-poly primitives in code, every sound (lute, frame drum, bells, fire, thunder and clanging steel) is synthesized with the Web Audio API, and there are no asset files.

## Run it

```bash
npm install
npm run dev        # http://localhost:5173
```

```bash
npm test           # Vitest: gesture classifier, spell gestures, duel rules, run progression, filters, replay
npm run build      # type-check (tsc) + production build into dist/
```

The webcam needs a secure context. `localhost` and the deployed HTTPS site both qualify. The hand-tracking WASM runtime and model load from the official MediaPipe CDNs on first use. Video never leaves your machine.

## How a duel works

- **Your turn** waits for you. Perform one spell's gesture and it goes off. Spells cost mana (the blue gems). You start each duel with 2, regain 2 at the start of each of your turns, and hold at most 5.
- **The foe's turn** plays out in real time. Its next move is always shown under its name, so you can plan. For each blow a ring closes on the screen. Raise an **open palm** toward the camera before it lands to **ward** and take half damage. Raise it **just** before impact, when the ring turns gold, for a **Perfect Ward**: no damage, and you strike back.
- **Curses** (Weakness, Hex, Burn) go straight through an ordinary ward. Learn **Holy Ward** and ward with both palms to block them, or cleanse them with Mending Light.
- **Charged attacks:** some foes spend a turn gathering power before a devastating blow. Interrupt them with Thunderclap or Gale to stun them instead.
- **The run:** a short training duel, then three acts of two random foes and a boss each. After every win you pick one of three rewards: a new spell, an empowered spell (up to level III), more health or more mana. You heal a little after each duel and a lot after each boss. Fall, and the run is over.

## Spells and their gestures

| Spell | Gesture | Mana | Effect |
| --- | --- | --- | --- |
| Firebolt | 🤏 Pinch thumb and index finger, then release | free | 6 damage |
| Meditate | ✊ Raise your off-hand fist to shoulder height and hold it (1.5 s) | free | +3 mana, ends your turn |
| Ward | ✋ Open palm toward the camera (foe's turn) | always | Halves a blow; perfect timing blocks it and strikes back |
| Wave of Flame | ✋↔ Sweep your open palm sideways | 1 | 4 damage + Burn 4 |
| Frost Lance | ☝️↑ Point, then flick your finger upward | 1 | 8 damage + Chill (the foe's next attack is halved) |
| Sigil of Warding | ☝️⟳ Draw a circle with your index finger | 1 | 10 Barrier until your next turn |
| Gale | 🤲⇢ Push both palms toward the screen | 1 | 4 damage, Weak 2, interrupts |
| Thunderclap | ✊↓ Slam your fist downward | 2 | 13 damage, interrupts |
| Leech Life | 🤏↩ Pinch, then pull your hand back toward you | 2 | 7 damage, heal 7 |
| Ironbark | ✊✊ Hold both fists together (0.8 s) | 2 | 8 Barrier + Thorns 3 for 2 turns |
| Mending Light | 🙏 Hold both palms together (0.8 s) | 2 | Heal 12, cleanse curses |
| Starfall | 🙌 Raise both open palms up high, beside your head, hands apart (1 s) | 3 | 24 damage |
| Holy Ward | ✋✋ Ward with both palms | passive | Blocks curses; perfect wards strike back twice as hard |

You start with Firebolt, Meditate and Ward. The others are learned as rewards. Performing the gesture of a spell you haven't learned yet tells you which spell it belongs to. Raise both fists above your head for one second to pause.

To begin a duel (and to dismiss the "you have learned" card), just **hold up an open palm** for a moment; the button fills as you hold. On the other screens your pointing finger is a cursor: point at a button or reward card and pinch to choose.

### Keyboard and mouse

`1`–`9` cast the spells in your spellbook in order (or click them), hold `Space` to ward, hold `Q` to holy-ward, `Enter` begins a duel, `Esc` pauses. On the reward screen press `1`, `2` or `3`.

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
- **Motions:** sweeps, flicks and slams should be quick and deliberate (about a third of a second), but they don't need to be big. Circles can be slow: one full turn within two seconds.
- **Holds** (palms together, fists together, palms raised, raised off-hand fist) show a progress bar while you hold them. For **Starfall**, keep both hands in the camera's view: up beside your head is high enough (above the head usually leaves the frame), and keep them apart so it isn't read as palms together.
- **Watch the camera preview** (`C`). It shows exactly which pose the game recognized for each hand.
- If poses feel too eager or too sticky, tune the thresholds in **Settings**. The debug overlay (`D`) shows the live values and the last spell gesture recognized.

## Dev tools

- **Debug overlay (`D`):** render fps, tracking fps, latency and inference time, per-hand pose, raw pose, confidence, finger extension and pinch distance, hold progress, the last spell gesture, and the duel state.
- **Landmark recorder (`R`):** records the raw landmark stream. Press `R` again to download it as JSON.
- **Replay mode:** `?replay=path/to/recording.json` feeds a recording through the real gesture pipeline instead of the webcam. Add `&autostart` to skip the hand check and calibration and begin each duel automatically. A synthetic demo recording ships with the game: it plays the training duel (Firebolt pinches, wards, Meditate) and performs a sweep, a flick and a circle: [`?replay=recordings/demo.json&autostart`](https://arcane-spellcaster.fly.dev/?replay=recordings/demo.json&autostart). Regenerate it with `npm run gen:recording`.
- **Jump ahead:** `?stage=N` (0–8) starts a run at that encounter with mouse and keyboard, granting a reward for each skipped duel. Add `&seed=7` for a fixed run, or `&spells=all` to know every spell.
- **Automated playtest:** `npm run build && npx vite preview --port 4173 &`, then `npm run playtest`. Headless Chromium plays the training duel and two duels of a run (casting by number keys and timing wards to the ring), picks rewards, visits every act, and checks replay mode. It writes screenshots to `screenshots/` (git-ignored; a selection lives in `docs/`) and fails if the page logs any console errors.

## Architecture

```
src/
  input/   webcam + HandLandmarker loop (requestVideoFrameCallback, decoupled from rendering),
           pose classifier (pure: landmarks → GestureState), spell-gesture detector (pure:
           GestureState stream → pinch taps, sweeps, flicks, slams, circles, holds, wards),
           One Euro filter, pointer calibration, recorder/replay, keyboard+mouse → InputIntent
  game/    spells, foes and acts as data; the duel state machine (turns, mana, ward timing,
           statuses, intents); the roguelike run (path, rewards). No rendering, emits events
  render/  Three.js scene, procedural act backdrops, low-poly rigged foe models, spell and
           attack effects, ward shield, pooled GPU particles, post-processing
  audio/   Web Audio synth: D Dorian lute-and-drum score that tightens on the foe's turn,
           spell, impact, ward and curse sounds
  ui/      HUD (nameplate + intent, health and mana, spellbook, ward ring, banners, numbers),
           screens (title, encounter cards, rewards, run end), camera preview, debug
```

How the game stays forgiving of webcam latency and jitter:

- **Turn-based by design.** Your turn never times out, so a missed or misread gesture costs nothing but a retry. The only timed input is the ward, and it is the easiest pose to hold: an open palm. Warding early still halves the damage; only the perfect ward needs timing, and its window is 0.45 s wide.
- **Pose classifier.** Finger extension is computed from 3D joint angles plus a tip-reach ratio. Every distance is normalized by palm size, so results don't depend on how far you sit. A new pose must persist for a short hold time before it is accepted. Pinch engages fast and uses distance hysteresis (engage below 0.32 palm units, release above 0.48).
- **Spell gestures** are recognized from short trajectories of the casting hand: a sweep needs 17% of the frame sideways within 0.3 s with an open palm; a flick needs a straight 14% upward snap while pointing; a slam needs a 15% downward drive with a fist; a circle needs ~290° of turning around a stable centre. Motion gestures share a cooldown so one movement can't fire twice. Holds latch once completed and decay rather than reset if a frame drops.
- **Feedback.** Every recognized gesture produces a named flourish within a frame. Holds show a progress bar, gestures for unlearned spells say which spell they belong to, and the camera preview shows the pose labels.

## 30-second demo clip script

Record the screen plus a small inset of yourself. Good lighting matters more than anything else.

1. **0 to 4 s:** The title screen at dusk in the village. Raise both hands; the "Raise your hands" preview lights up both skeletons. On the encounter card, hold up a palm to begin.
2. **4 to 9 s:** The Straw Effigy. Pinch and release: **Firebolt** arcs from your staff and the "Firebolt" flourish appears.
3. **9 to 13 s:** The effigy winds up. The ward ring closes; snap your palm up as it turns gold. The golden shield flares: **Perfect Ward**, and a spark strikes back.
4. **13 to 17 s:** The reward screen. Point at **Frost Lance** and pinch to take it.
5. **17 to 23 s:** In the Darkwood against the Grey Wolf, flick your finger upward: Frost Lance shatters on it and the wolf's next lunge is chilled to half.
6. **23 to 30 s:** Jump to the Wyrm (`?stage=8&spells=all`). When it **draws a deep breath**, slam your fist down for **Thunderclap** to stun it, then raise both open palms up beside your head for **Starfall**. End on the meteors.

## Deploying

This is a static site. The `Dockerfile` builds it and serves `dist/` with nginx on port 8080, and `fly.toml` deploys that to Fly.io:

```bash
fly deploy --remote-only
```
