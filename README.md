# ARCANE

**Cast spells with your bare hands.** Arcane is a 3D arcade spellcasting game that runs in the browser and is controlled by hand gestures through your laptop's webcam. Enemies fly at you out of a neon void. You aim with your finger, pinch to cast, raise a palm to shield, and push both palms at the screen to unleash a shockwave.

Live: https://arcane-spellcaster.fly.dev

| | |
| --- | --- |
| ![Gameplay](docs/07-gameplay.jpg) | ![Boss](docs/10-boss.jpg) |
| ![Shield vs. boss volley](docs/12-boss-shield.jpg) | ![Camera preview + replay](docs/14-replay.jpg) |

Built with Vite, TypeScript, Three.js (bloom, chromatic aberration and vignette through `EffectComposer`) and MediaPipe Tasks Vision `HandLandmarker`. Every sound is synthesized with the Web Audio API and every visual is procedural. There are no asset files.

## Run it

```bash
npm install
npm run dev        # http://localhost:5173
```

```bash
npm test           # Vitest: gesture classifier, One Euro filter, calibration, simulation
npm run build      # type-check (tsc) + production build into dist/
```

The webcam needs a secure context. `localhost` and the deployed HTTPS site both qualify. The hand-tracking WASM runtime and model load from the official MediaPipe CDNs on first use. Video never leaves your machine.

## Gestures

| Hand | Gesture | Spell |
| --- | --- | --- |
| Right | ☝️ **Point** (index extended) | Move the aim reticle |
| Right | 🤏 **Pinch** (thumb tip to index tip) | Arcane bolt. **Hold** to charge a bigger, slower, piercing bolt that breaks armor |
| Left | ✋ **Open palm** facing the camera | Shield: blocks projectiles and drains mana |
| Left | ✊ **Fist** | Focus: mana regenerates much faster |
| Both | 🤲 **Push both open palms** quickly toward the camera | Shockwave: clears nearby enemies. Needs a full special meter, which fills from kills and combos |
| Both | ✊✊ **Both fists raised above your head for 1 s** | Pause |

You can swap the aiming hand in Settings. In menus the reticle acts as a cursor: pinch to press a button.

### Keyboard and mouse fallback

The mouse aims. Click to fire, and hold the button to charge. `Space` shields, `Shift` focuses, `E` fires the shockwave and `Esc` pauses.

Other keys: `C` toggles the camera preview, `D` toggles the debug overlay, `R` records landmarks and `M` toggles music.

## Enemies

- **Drones** (cyan) swarm along shared curved paths. One hit kills them.
- **Splitters** (green) burst into three drones when destroyed.
- **Casters** (violet) hover at mid range. Their rune glows while they charge an orb, which you must **shield**. You can also shoot the orb down.
- **Tanks** (amber) have an armored shell that deflects normal bolts. Break it with a **charged** bolt.
- **The Archon** is a boss that arrives every 5 waves. It telegraphs a ring volley (watch for "SHIELD!" because the orbs all land at once, so one well-timed shield blocks them), fires barrages and summons drones. You can only damage it through the three **golden cores** while they are open.

## Tips for good tracking

- **Lighting:** light your hands from the front, for example with a lamp behind the laptop. Avoid a bright window behind you.
- **Distance:** sit about an arm's length (50 to 80 cm) from the camera, with both hands comfortably inside the frame at chest height.
- **Background:** a plain background helps. Busy patterns or skin-toned surfaces can confuse the tracker.
- **Small motions:** calibration maps a small comfortable box onto the whole screen. You don't need to stretch.
- **Watch the camera preview** (`C`). It shows exactly which pose the game recognized for each hand.
- If a hand leaves the frame, the game **slows time** instead of punishing you. Bring it back.
- If poses feel too eager or too sticky, tune the thresholds in **Settings**. The debug overlay (`D`) shows the live values.

## Dev tools

- **Debug overlay (`D`):** render fps, tracking fps, latency and inference time, per-hand pose, raw pose, confidence, finger extension and pinch distance, plus raw (red) and filtered (green) fingertip dots.
- **Landmark recorder (`R`):** records the raw landmark stream. Press `R` again to download it as JSON.
- **Replay mode:** `?replay=path/to/recording.json` feeds a recording through the real gesture pipeline instead of the webcam. This is useful for tuning thresholds. Add `&autostart` to skip the hand check and calibration. A synthetic demo recording that exercises every gesture ships with the game: [`?replay=recordings/demo.json&autostart`](https://arcane-spellcaster.fly.dev/?replay=recordings/demo.json&autostart). Regenerate it with `npm run gen:recording`.
- **Jump to a wave:** `?wave=5` starts at a boss wave with the keyboard and mouse.
- **Automated playtest:** `npm run build && npx vite preview --port 4173 &`, then `npm run playtest`. Headless Chromium plays the training and part of wave 1, fights the boss, checks replay mode, and writes screenshots to `screenshots/` (git-ignored; a selection lives in `docs/`). It fails if the page logs any console errors.

## Architecture

```
src/
  input/   webcam + HandLandmarker loop (requestVideoFrameCallback, decoupled from rendering),
           gesture classifier (pure: landmarks → GestureState), One Euro filter, calibration
           homography, recorder/replay, keyboard+mouse → one shared InputIntent stream
  game/    fixed 60 Hz simulation with object pools: enemies, bolts, orbs, waves, boss,
           combo/score, tutorial. Reads only InputIntent; emits events
  render/  Three.js scene, procedural neon views, pooled GPU particles, shield shader,
           post-processing, camera shake
  audio/   Web Audio synth: casts, impacts, shield hum, deaths, drone + intensity-driven pulse
  ui/      HUD (reticle, arcs, combo, banners, damage numbers), screens, camera preview, debug
```

How the game stays forgiving of webcam latency and jitter:

- **Gesture classifier.** Finger extension is computed from 3D joint angles plus a tip-reach ratio. Every distance is normalized by palm size, so results don't depend on how far you sit or where your hand is in the frame. A new pose must persist for a short hold time before it is accepted. Pinch engages fast (half the hold time) and uses distance hysteresis: it engages below 0.32 palm units and releases above 0.48.
- **Aim.** The reticle follows a One Euro-filtered aim anchor. While you pinch, the anchor switches to the index knuckle plus the last fingertip offset, so pinching doesn't yank the reticle. Between ~30 fps tracking frames, the reticle is extrapolated and smoothed at render rate.
- **Aim assist.** Each bolt locks onto the enemy nearest the reticle within a cone, leads its target, and curves toward it in flight. A gold bracket shows the current lock.
- **Feedback.** Every recognized gesture gets visible feedback within a frame: the reticle contracts on pinch, the shield and focus chips light up, and the camera preview shows the pose labels.
- **Two-hand gestures.** The push is detected from a fast growth in apparent hand size: at least 22% within 350 ms, with both palms open. The pause gesture requires both fists held above the configured height for one second.

## 30-second demo clip script

Record the screen plus a small inset of yourself. Good lighting matters more than anything else.

1. **0 to 3 s:** Title screen. Raise both hands into frame. The "Raise your hands" preview lights up both skeletons.
2. **3 to 6 s:** Point and sweep the reticle across the screen. Pinch three quick bolts at an incoming drone swarm, and let the combo counter climb.
3. **6 to 10 s:** Hold a pinch. The charge ring fills and the reticle spins faster. Release into an armored tank to shatter its shell.
4. **10 to 14 s:** A caster's rune glows. Snap your left palm up. The hex shield flares and the orb bursts with "BLOCK".
5. **14 to 17 s:** Make a left fist and watch the mana arc refill with its violet aura. Fire a fast flurry at a splitter, which bursts into three drones.
6. **17 to 22 s:** When the meter reads **SHOCKWAVE READY**, push both palms at the camera. Time slows, the ring tears outward and the screen clears. This is the money shot, so pause on it.
7. **22 to 30 s:** Start a boss wave with `?wave=5`. When "SHIELD!" flashes, raise your palm as the ring volley lands for a "PERFECT BLOCK". Then pinch the golden cores while they are open. End on a big hit.

## Deploying

This is a static site. The `Dockerfile` builds it and serves `dist/` with nginx on port 8080, and `fly.toml` deploys that to Fly.io:

```bash
fly deploy --remote-only
```
