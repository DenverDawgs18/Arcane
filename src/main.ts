// App shell: screen flow (title → raise hands → calibrate → training → run of battles), the main
// loop, and wiring between input, the battle, renderer, audio and UI.

import './ui/style.css';
import { AudioEngine } from './audio/audio';
import { Battle, type BattleEvent, type BattleInput } from './game/battle';
import { ACTS, TRAINING_FOE } from './game/foes';
import { newPlayer, Run, type Reward } from './game/run';
import { SPELLS, type SpellId } from './game/spells';
import { CalibrationSession } from './input/calibrationSession';
import { WebcamTracker } from './input/handTracker';
import { InputManager } from './input/inputManager';
import { loadRecording, ReplaySource } from './input/replay';
import type { InputIntent } from './input/types';
import { GameRenderer } from './render/renderer';
import { loadHighScore, loadSettings, saveHighScore, saveSettings, storage } from './settings';
import { DebugOverlay } from './ui/debug';
import { Hud, spellbookOrder } from './ui/hud';
import { CameraPreview, drawHands } from './ui/preview';
import { Screens } from './ui/screens';

type AppState = 'title' | 'raise' | 'calibrate' | 'encounter' | 'duel' | 'paused' | 'reward' | 'learned' | 'runover' | 'settings' | 'guide';

const params = new URLSearchParams(location.search);
const replayParam = params.get('replay');
const stageParam = params.has('stage') ? Number(params.get('stage')) : null;
const TRAINED = 'arcane.trained.v2';
const RUNS = 'arcane.runs';
const PALM_GO_TIME = 0.8;

class App {
  settings = loadSettings();
  canvas = document.getElementById('game') as HTMLCanvasElement;
  renderer = new GameRenderer(this.canvas);
  input = new InputManager(this.settings, document.body);
  audio = new AudioEngine();
  hud = new Hud(document.getElementById('hud')!);
  screens = new Screens(document.getElementById('screens')!);
  preview = new CameraPreview();
  debug = new DebugOverlay();
  state: AppState = 'title';
  run: Run | null = null;
  duel: Battle | null = null;
  private last = performance.now();
  private trackingStarted = false;
  private keyboardMode = false;
  private raiseUi: ReturnType<Screens['raise']> | null = null;
  private calUi: ReturnType<Screens['calibrate']> | null = null;
  private cal: CalibrationSession | null = null;
  private bothSeenFor = 0;
  private afterCalibrate: 'start' | 'resume' = 'start';
  private overAt = -1;
  /** Hit-stop: seconds of slowed time left, and how slow (time scale). */
  private hitStop = 0;
  private hitScale = 1;
  private hoverBtn: HTMLElement | null = null;
  private settingsReturn: AppState = 'title';
  private toastTimer = 0;
  private toastEl: HTMLDivElement | null = null;
  private cursor: HTMLDivElement;
  private pendingRewards: Reward[] = [];
  private training = false;
  private lostFor = 0;
  /** Open-palm hold that starts a duel / dismisses a card (seconds), and whether the palm must drop first. */
  private palmHold = 0;
  private palmMustDrop = false;
  private best = loadHighScore();

  constructor() {
    this.renderer.setQuality(this.settings.quality);
    this.onResize();
    window.addEventListener('resize', () => this.onResize());
    this.preview.setVisible(false);
    this.audio.setVolume(this.settings.volume);
    window.addEventListener('keydown', (e) => this.onKey(e));
    // Any click/key unlocks audio (browser autoplay policy).
    const unlock = () => this.audio.unlock();
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    this.cursor = document.createElement('div');
    this.cursor.id = 'cursor';
    this.cursor.className = 'hidden';
    document.body.append(this.cursor);

    if (stageParam !== null) {
      // Dev shortcut: ?stage=N (0–8) jumps into a run at that encounter with mouse & keyboard.
      this.keyboardMode = true;
      this.input.handsEnabled = false;
      this.startRun(stageParam);
    } else this.showTitle();

    requestAnimationFrame((t) => this.frame(t));
  }

  private onResize(): void {
    this.renderer.resize(window.innerWidth, window.innerHeight);
  }

  private toast(text: string): void {
    if (!this.toastEl) {
      this.toastEl = document.createElement('div');
      this.toastEl.className = 'toast';
      document.body.append(this.toastEl);
    }
    this.toastEl.textContent = text;
    this.toastEl.style.opacity = '1';
    this.toastTimer = 2.5;
  }

  private onKey(e: KeyboardEvent): void {
    if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
    if (e.code === 'KeyC') {
      this.settings.showCamera = !this.settings.showCamera;
      saveSettings(this.settings);
      this.syncPreviewVisibility();
    } else if (e.code === 'KeyD') {
      this.debug.setVisible(!this.debug.visible);
    } else if (e.code === 'KeyM') {
      this.audio.setMusic(!this.audio.musicEnabled);
      this.toast(this.audio.musicEnabled ? 'Music on' : 'Music off');
    } else if (e.code === 'KeyR' && !e.repeat) {
      const rec = this.input.recorder;
      if (rec.recording) {
        const n = rec.stopAndDownload(this.input.source?.aspect ?? 4 / 3);
        this.preview.setRecording('');
        this.toast(`Saved ${n} landmark frames`);
      } else if (this.input.source) {
        rec.start();
        this.preview.setRecording('● REC');
        this.toast('Recording landmarks… press R to stop and save');
      } else this.toast('No hand tracking running: choose "Begin with your hands" first');
    } else if ((e.code === 'Enter' || e.code === 'NumpadEnter') && (this.state === 'encounter' || this.state === 'learned')) {
      (this.screens.root.querySelector('#b-go') as HTMLElement | null)?.click();
    }
  }

  private syncPreviewVisibility(): void {
    const show = this.settings.showCamera && this.trackingStarted && ['duel', 'paused', 'calibrate', 'encounter', 'reward'].includes(this.state);
    this.preview.setVisible(show);
  }

  // -------------------------------------------------------------------------------------------
  // Screens & flow
  // -------------------------------------------------------------------------------------------

  private setState(s: AppState): void {
    this.state = s;
    this.palmHold = 0;
    this.hud.show(s === 'duel' || s === 'paused');
    this.syncPreviewVisibility();
    this.input.flushEdges();
    this.audio.setMood(s === 'duel' ? 'duel' : s === 'runover' && !this.run?.finished ? 'off' : 'calm');
  }

  showTitle(): void {
    this.run = null;
    this.duel = null;
    this.renderer.setScene('village');
    this.renderer.setFoe(null);
    this.hud.reset();
    this.setState('title');
    this.screens.title(
      {
        hands: () => this.beginHands(),
        keyboard: () => this.beginKeyboard(false),
        settings: () => this.openSettings('title'),
        training: () => (this.trackingStarted ? this.startTraining() : this.beginKeyboard(true)),
      },
      { best: this.best, runs: Number(storage.get(RUNS) ?? 0) },
      replayParam,
    );
  }

  private beginKeyboard(training: boolean): void {
    this.audio.unlock();
    this.keyboardMode = true;
    this.input.handsEnabled = false;
    if (training || !storage.get(TRAINED)) this.startTraining();
    else this.startRun(0);
  }

  private async beginHands(): Promise<void> {
    this.audio.unlock();
    this.keyboardMode = false;
    this.input.handsEnabled = true;
    this.setState('raise');
    this.bothSeenFor = 0;
    this.raiseUi = this.screens.raise(
      () => this.finishCalibration(null),
      () => this.showTitle(),
      () => this.beginKeyboard(false),
    );
    if (this.trackingStarted) return;
    const status = (t: string, err = false) => {
      if (this.raiseUi) {
        this.raiseUi.status.textContent = t;
        this.raiseUi.status.classList.toggle('error', err);
      }
    };
    try {
      if (replayParam) {
        status('Loading recording…');
        const rec = await loadRecording(replayParam);
        const src = new ReplaySource(rec);
        this.input.setSource(src);
        src.begin();
        this.trackingStarted = true;
        status(`Replaying ${rec.frames.length} frames from ${replayParam}`);
        if (params.has('autostart')) this.finishCalibration(null);
        return;
      }
      const tr = new WebcamTracker();
      status('Requesting the camera… (allow access in the browser prompt)');
      await tr.startCamera();
      status('Camera on. Loading the hand tracking model…');
      await tr.loadModel((m) => status(m));
      this.input.setSource(tr);
      tr.start();
      this.trackingStarted = true;
      status(`Hand tracking ready (${tr.stats.delegate}). Raise both hands, palms toward the camera.`);
    } catch (e) {
      console.error(e);
      const msg = e instanceof Error ? e.message : String(e);
      status(`Could not start hand tracking: ${msg}. You can still play with mouse & keyboard.`, true);
    }
  }

  private startCalibration(after: 'start' | 'resume'): void {
    this.afterCalibrate = after;
    this.cal = new CalibrationSession();
    this.setState('calibrate');
    this.calUi = this.screens.calibrate(() => this.finishCalibration(this.cal));
  }

  private finishCalibration(session: CalibrationSession | null): void {
    if (session) {
      if (!session.done) session.finish();
      if (session.measured >= 2) {
        this.input.saveCalibration(session.quad);
        this.toast(`Pointer calibrated (${session.measured}/4 corners measured)`);
      } else this.toast('Calibration skipped: using the ' + (this.input.hasSavedCalibration ? 'saved' : 'default') + ' pointer box');
    }
    this.cal = null;
    this.calUi = null;
    if (this.afterCalibrate === 'resume' && this.duel) {
      this.afterCalibrate = 'start';
      this.pause();
      return;
    }
    if (!storage.get(TRAINED) || params.has('autostart')) this.startTraining();
    else this.startRun(0);
  }

  private startTraining(): void {
    this.training = true;
    this.run = null;
    this.renderer.setScene('village');
    this.showEncounter();
  }

  private startRun(stage = 0): void {
    this.training = false;
    this.run = new Run(params.has('seed') ? Number(params.get('seed')) : Date.now());
    if (params.get('spells') === 'all') for (const s of Object.keys(SPELLS) as SpellId[]) this.run.player.spells[s] = 1;
    // Dev: skipping ahead grants a few spells so later foes are testable.
    for (let i = 0; i < Math.min(stage, 8); i++) {
      this.run.step++;
      const r = this.run.offerRewards()[0];
      if (r) this.run.applyReward(r);
    }
    this.showEncounter();
  }

  private showEncounter(): void {
    const enc = this.run?.current ?? null;
    const foe = enc ? enc.foe : TRAINING_FOE;
    this.renderer.setScene(enc ? ACTS[enc.act].scene : 'village');
    this.renderer.setFoe(foe);
    this.duel = null;
    this.hud.reset();
    this.setState('encounter');
    this.screens.encounter(foe, enc ? enc.act : null, enc ? enc.index : 0, () => this.startDuel(), !this.keyboardMode);
    // Replays can't aim at buttons reliably: ?autostart begins each duel on its own.
    if (params.has('autostart')) setTimeout(() => this.state === 'encounter' && this.startDuel(), 1500);
  }

  private startDuel(): void {
    const enc = this.run?.current ?? null;
    let player;
    if (this.run) {
      this.run.prepareDuel();
      player = this.run.player;
    } else player = newPlayer();
    const foe = enc ? enc.foe : TRAINING_FOE;
    this.duel = new Battle(player, foe, { power: enc && this.run ? this.run.power(enc) : 1, tutorial: this.training });
    this.duel.aspect = this.renderer.width / Math.max(1, this.renderer.height);
    this.overAt = -1;
    this.screens.hide();
    this.hud.reset();
    this.setState('duel');
    this.hud.showBanner(foe.name, foe.title, foe.boss ? 'boss' : '');
  }

  private pause(): void {
    if (!this.duel || (this.state !== 'duel' && this.state !== 'calibrate' && this.state !== 'settings' && this.state !== 'guide')) return;
    this.audio.setWard(false);
    this.setState('paused');
    this.screens.pause(
      {
        resume: () => this.resume(),
        recalibrate: () => this.startCalibration('resume'),
        settings: () => this.openSettings('paused'),
        quit: () => this.showTitle(),
        skipTraining: this.training ? () => this.finishTraining() : undefined,
        spellbook: () => {
          this.setState('guide');
          this.screens.guide(this.duel!.player.spells, () => this.pause());
        },
      },
      !this.keyboardMode,
    );
  }

  private resume(): void {
    this.screens.hide();
    this.setState('duel');
    this.last = performance.now();
  }

  private openSettings(from: AppState): void {
    this.settingsReturn = from;
    this.setState('settings');
    this.screens.settings(
      this.settings,
      () => {
        saveSettings(this.settings);
        this.input.applySettings();
        this.audio.setVolume(this.settings.volume);
        if (this.renderer.quality !== this.settings.quality) this.renderer.setQuality(this.settings.quality);
      },
      () => {
        if (this.settingsReturn === 'paused') this.pause();
        else this.showTitle();
      },
    );
  }

  private finishTraining(): void {
    storage.set(TRAINED, '1');
    this.toast('Training complete. Your first run begins.');
    this.startRun(0);
  }

  private duelOver(): void {
    const d = this.duel!;
    if (this.training) {
      if (d.phase === 'victory') this.finishTraining();
      else this.startTraining();
      return;
    }
    const run = this.run!;
    if (d.phase === 'defeat') {
      this.endRun(false, d.foe.def.name);
      return;
    }
    const rewards = run.winDuel();
    this.best = Math.max(this.best, run.wins);
    saveHighScore(this.best);
    if (!rewards.length) {
      this.endRun(true, d.foe.def.name);
      return;
    }
    this.pendingRewards = rewards;
    this.setState('reward');
    this.renderer.setFoe(null);
    this.screens.reward(rewards, run.player.spells, run.player, (r) => this.pickReward(r), !this.keyboardMode);
  }

  private pickReward(r: Reward): void {
    const run = this.run!;
    run.applyReward(r);
    this.audio.chime();
    this.pendingRewards = [];
    if (r.kind === 'learn' || r.kind === 'upgrade') {
      this.setState('learned');
      this.screens.learned(r.spell, run.player.spells[r.spell]!, () => this.showEncounter(), !this.keyboardMode);
    } else this.showEncounter();
  }

  private endRun(won: boolean, foe: string): void {
    const run = this.run!;
    storage.set(RUNS, String(Number(storage.get(RUNS) ?? 0) + 1));
    this.setState('runover');
    if (won) this.audio.fanfare();
    this.screens.runOver(
      won,
      { wins: run.wins, spells: spellbookOrder(run.player.spells).concat(run.player.spells.holyWard ? ['holyWard'] : []), foe, time: run.time },
      { again: () => this.startRun(0), title: () => this.showTitle() },
      !this.keyboardMode,
    );
  }

  // -------------------------------------------------------------------------------------------
  // Main loop
  // -------------------------------------------------------------------------------------------

  private duelInput(intent: InputIntent): BattleInput {
    let cast: SpellId | null = this.hud.clicked;
    this.hud.clicked = null;
    if (!cast && intent.castSlot && this.duel) {
      cast = spellbookOrder(this.duel.player.spells)[intent.castSlot - 1] ?? null;
    }
    return {
      cursor: intent.aimActive ? { x: intent.aim.x, y: intent.aim.y } : null,
      cursorVel: { x: intent.aimVel.x, y: intent.aimVel.y },
      pinch: intent.fireHeld,
      offPos: intent.offPos,
      offPinch: intent.offPinch,
      shields: intent.shields.map((p) => ({ x: p.x, y: p.y })),
      gestures: [...intent.gestures],
      flickFrom: intent.flickFrom,
      circle: intent.circle,
      channel: intent.channel,
      castSpell: cast,
    };
  }

  private hitStopFor(ev: BattleEvent): void {
    const stop = (secs: number, scale: number) => {
      if (secs >= this.hitStop) {
        this.hitStop = secs;
        this.hitScale = scale;
      }
    };
    if (ev.type === 'blocked' && ev.result === 'perfect') stop(0.12, 0.08);
    else if (ev.type === 'foeHit' && (ev.big || ev.damage >= 12)) stop(0.08, 0.12);
    else if (ev.type === 'interrupt') stop(0.14, 0.1);
    else if (ev.type === 'victory') stop(0.7, 0.25);
  }

  private frame(now: number): void {
    requestAnimationFrame((t) => this.frame(t));
    const realDt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    // Hit-stop: a heartbeat of slowed time on the big moments makes them land.
    const dt = this.hitStop > 0 ? realDt * this.hitScale : realDt;
    this.hitStop = Math.max(0, this.hitStop - realDt);
    this.debug.tick(dt);
    const intent = this.input.poll(now);
    if (intent.gestures.length) this.debug.lastGesture = intent.gestures.join(', ');
    const d = this.duel;

    if (this.state === 'duel' && d) {
      if (intent.pause) this.pause();
      else {
        d.update(dt, this.duelInput(intent));
        if (this.run && !d.over) this.run.time += dt;
      }
    } else if (this.state === 'paused' && intent.pause) {
      this.resume();
    } else if (this.state === 'reward' && intent.castSlot && this.pendingRewards[intent.castSlot - 1]) {
      this.pickReward(this.pendingRewards[intent.castSlot - 1]);
    }
    this.hud.clicked = null;

    // Duel events → renderer, audio, HUD
    if (d && d.events.length) {
      this.renderer.handleEvents(d.events, d);
      for (const ev of d.events) {
        this.audio.play(ev);
        this.hud.onEvent(ev, d, this.keyboardMode);
        this.hitStopFor(ev);
        if (ev.type === 'foeCharge') this.audio.setMood('tense');
        if (ev.type === 'interrupt' || ev.type === 'start') this.audio.setMood('duel');
        if (ev.type === 'victory' || ev.type === 'defeat') this.audio.setMood(ev.type === 'victory' ? 'calm' : 'off');
      }
      d.events.length = 0;
    }
    if (d && d.over && this.state === 'duel') {
      if (this.overAt < 0) this.overAt = now;
      else if (now - this.overAt > (d.phase === 'victory' ? 2400 : 3000)) this.duelOver();
    }

    // Render
    const inBattle = this.state === 'duel' || this.state === 'paused';
    this.renderer.render(inBattle ? d : null, this.state === 'paused' ? 0 : dt);
    this.audio.setWard(this.state === 'duel' && !!d && !d.over && d.hands.shields.length > 0);
    this.audio.update();

    // UI
    if (d && (this.state === 'duel' || this.state === 'paused')) {
      this.hud.update(d, this.run, intent, this.input.spells, this.renderer, dt, this.keyboardMode);
      this.handsLostHint(intent, dt);
    }
    const menuCursor = !['duel', 'calibrate', 'raise'].includes(this.state) && intent.source === 'hands' && intent.aimActive;
    this.cursor.classList.toggle('hidden', !menuCursor);
    if (menuCursor) this.gestureCursor(intent);
    else if (this.hoverBtn) {
      this.hoverBtn.classList.remove('hover');
      this.hoverBtn = null;
    }

    const src = this.input.source;
    if (this.preview.visible) this.preview.draw(this.input.lastFrame, this.input.gesture, this.input.recognizer.aimHand, src?.video ?? null, src?.aspect ?? 4 / 3);
    if (this.state === 'encounter' || this.state === 'learned') this.updatePalmGo(dt);
    if (this.state === 'raise') this.updateRaise(dt);
    if (this.state === 'calibrate') this.updateCalibrate(dt);
    this.debug.update(this.input, d, this.renderer.width, this.renderer.height, dt);

    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0 && this.toastEl) this.toastEl.style.opacity = '0';
    }
  }

  /** On the encounter and "learned" cards, holding up an open palm presses the button. */
  private updatePalmGo(dt: number): void {
    const btn = this.screens.root.querySelector<HTMLElement>('#b-go');
    if (!btn || this.keyboardMode || !this.trackingStarted) return;
    const palm = this.input.spells.ward;
    if (!palm) this.palmMustDrop = false;
    if (palm && !this.palmMustDrop) this.palmHold += dt;
    else this.palmHold = Math.max(0, this.palmHold - dt * 2);
    const k = Math.min(1, this.palmHold / PALM_GO_TIME);
    btn.style.setProperty('--hold', `${(k * 100).toFixed(1)}%`);
    btn.classList.toggle('holding', k > 0);
    if (k >= 1) {
      // The next card needs a fresh raise, so one long hold can't skip through several.
      this.palmMustDrop = true;
      this.palmHold = 0;
      this.audio.blip(1.3);
      btn.click();
    }
  }

  private handsLostHint(intent: InputIntent, dt: number): void {
    if (this.keyboardMode || !this.trackingStarted || this.state !== 'duel') return;
    const lost = intent.aimHandLost && intent.offHandLost;
    this.lostFor = lost ? this.lostFor + dt : 0;
    if (this.lostFor > 1.5 && this.lostFor - dt <= 1.5) this.hud.setHint('I cannot see your hands. Keep them in view of the camera, about an arm’s length away.');
  }

  /** In menus your pointing finger is a cursor: hover highlights, pinch clicks. */
  private gestureCursor(intent: InputIntent): void {
    const x = (intent.aim.x * 0.5 + 0.5) * this.renderer.width;
    const y = (-intent.aim.y * 0.5 + 0.5) * this.renderer.height;
    this.cursor.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    this.cursor.classList.toggle('pinch', intent.fireHeld);
    const el = (document.elementFromPoint(x, y) as HTMLElement | null)?.closest<HTMLElement>('[data-gesture]') ?? null;
    if (el !== this.hoverBtn) {
      this.hoverBtn?.classList.remove('hover');
      el?.classList.add('hover');
      if (el) this.audio.blip(0.8);
      this.hoverBtn = el;
    }
    if (intent.firePressed && el) {
      el.classList.add('press');
      this.audio.blip(1.3);
      setTimeout(() => el.click(), 60);
    }
  }

  private updateRaise(dt: number): void {
    const ui = this.raiseUi;
    if (!ui) return;
    const g = this.input.gesture;
    const ctx = ui.canvas.getContext('2d')!;
    const src = this.input.source;
    const aspect = src?.aspect ?? 4 / 3;
    const h = Math.round(960 / aspect);
    if (ui.canvas.height !== h) ui.canvas.height = h;
    drawHands(ctx, 960, h, this.input.lastFrame, g, this.input.recognizer.aimHand, src?.video ?? null, { lineWidth: 4, dimVideo: 0.15 });
    const aimIsRight = this.input.recognizer.aimHand === 'Right';
    const rightOk = aimIsRight ? g.aim.present : g.off.present;
    const leftOk = aimIsRight ? g.off.present : g.aim.present;
    ui.left.classList.toggle('ok', leftOk);
    ui.right.classList.toggle('ok', rightOk);
    ui.left.textContent = leftOk ? `Left ✓ ${(aimIsRight ? g.off : g.aim).pose}` : 'Left hand';
    ui.right.textContent = rightOk ? `Right ✓ ${(aimIsRight ? g.aim : g.off).pose}` : 'Right hand';
    if (leftOk && rightOk) this.bothSeenFor += dt;
    else this.bothSeenFor = Math.max(0, this.bothSeenFor - dt * 2);
    if (this.bothSeenFor > 0.8) {
      this.raiseUi = null;
      this.audio.blip(1.5);
      this.startCalibration('start');
    }
  }

  private updateCalibrate(dt: number): void {
    const ui = this.calUi;
    const cal = this.cal;
    if (!ui || !cal) return;
    const hand = this.input.gesture.aim;
    const prevCorner = cal.corner;
    cal.update(dt, hand);
    if (cal.corner !== prevCorner) this.audio.blip(1 + cal.corner * 0.15);
    if (cal.done) {
      this.finishCalibration(cal);
      return;
    }
    const w = this.renderer.width, h = this.renderer.height;
    const m = 70;
    const corners = [
      [m, m],
      [w - m, m],
      [w - m, h - m],
      [m, h - m],
    ];
    const [cx, cy] = corners[cal.corner];
    ui.target.style.left = `${cx}px`;
    ui.target.style.top = `${cy}px`;
    ui.ring.setAttribute('stroke-dasharray', `${Math.round(cal.cornerProgress * 100)} 100`);
    ui.timer.style.transform = `scaleX(${Math.min(1, cal.totalTime / 10)})`;
    const names = ['top-left', 'top-right', 'bottom-right', 'bottom-left'];
    ui.text.textContent = hand.present ? `point at the ${names[cal.corner]} corner` : 'raise your casting hand and point';
    ui.dot.style.display = hand.present ? '' : 'none';
    ui.dot.style.left = `${hand.aimRaw.x * w}px`;
    ui.dot.style.top = `${hand.aimRaw.y * h}px`;
  }
}

const app = new App();
// Exposed for automated play-testing and console tinkering.
(window as unknown as { __arcane: App }).__arcane = app;
