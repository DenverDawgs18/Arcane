// App shell: screen flow (title → raise hands → calibrate → training → waves), the main loop,
// and wiring between input, simulation, renderer, audio and UI.

import './ui/style.css';
import { AudioEngine } from './audio/audio';
import { Game } from './game/game';
import { CalibrationSession } from './input/calibrationSession';
import { WebcamTracker } from './input/handTracker';
import { InputManager } from './input/inputManager';
import { loadRecording, ReplaySource } from './input/replay';
import { GameRenderer } from './render/renderer';
import { loadHighScore, loadSettings, saveHighScore, saveSettings, storage } from './settings';
import { DebugOverlay } from './ui/debug';
import { Hud } from './ui/hud';
import { CameraPreview, drawHands } from './ui/preview';
import { Screens } from './ui/screens';

type AppState = 'title' | 'raise' | 'calibrate' | 'play' | 'paused' | 'settings' | 'gameover';

const params = new URLSearchParams(location.search);
const replayParam = params.get('replay');
const startWaveParam = Number(params.get('wave') ?? 0);

class App {
  settings = loadSettings();
  canvas = document.getElementById('game') as HTMLCanvasElement;
  renderer = new GameRenderer(this.canvas);
  game = new Game({ aimAssist: this.settings.aimAssist });
  input = new InputManager(this.settings, document.body);
  audio = new AudioEngine();
  hud = new Hud(document.getElementById('hud')!);
  screens = new Screens(document.getElementById('screens')!);
  preview = new CameraPreview();
  debug = new DebugOverlay();
  state: AppState = 'title';
  private last = performance.now();
  private highScore = loadHighScore();
  private trackingStarted = false;
  private keyboardMode = false;
  private raiseUi: ReturnType<Screens['raise']> | null = null;
  private calUi: ReturnType<Screens['calibrate']> | null = null;
  private cal: CalibrationSession | null = null;
  private bothSeenFor = 0;
  private afterCalibrate: 'tutorial' | 'resume' = 'tutorial';
  private gameOverShown = false;
  private hoverBtn: HTMLElement | null = null;
  private wasCharging = false;
  private settingsReturn: AppState = 'title';
  private musicOn = true;
  private toastTimer = 0;
  private toastEl: HTMLDivElement | null = null;

  constructor() {
    this.hud.bestScore = this.highScore;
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

    if (startWaveParam > 0) {
      // Dev shortcut: ?wave=N jumps straight into the waves with mouse & keyboard.
      this.keyboardMode = true;
      this.input.handsEnabled = false;
      this.startRun(startWaveParam);
    } else this.showTitle();

    requestAnimationFrame((t) => this.frame(t));
  }

  private onResize(): void {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.resize(w, h);
    this.game.fov = this.renderer.camera.fov;
    this.game.aspect = w / h;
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
      this.musicOn = !this.musicOn;
      this.audio.setMusic(this.musicOn);
      this.toast(this.musicOn ? 'Music on' : 'Music off');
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
      } else this.toast('No hand tracking running: start "Play with your hands" first');
    }
  }

  private syncPreviewVisibility(): void {
    const show = this.settings.showCamera && this.trackingStarted && (this.state === 'play' || this.state === 'paused' || this.state === 'calibrate');
    this.preview.setVisible(show);
  }

  // -------------------------------------------------------------------------------------------
  // Screens
  // -------------------------------------------------------------------------------------------

  private setState(s: AppState): void {
    this.state = s;
    this.hud.show(s === 'play' || s === 'paused' || s === 'gameover');
    this.syncPreviewVisibility();
    this.input.flushEdges();
    this.canvas.style.cursor = s === 'play' ? 'none' : 'default';
  }

  showTitle(): void {
    this.game.mode = 'idle';
    this.clearWorld();
    this.setState('title');
    this.screens.title(
      {
        hands: () => this.beginHands(),
        keyboard: () => this.beginKeyboard(false),
        settings: () => this.openSettings('title'),
        training: () => (this.trackingStarted ? this.startTraining() : this.beginKeyboard(true)),
      },
      this.highScore,
      replayParam,
    );
  }

  private clearWorld(): void {
    for (const e of this.game.enemies) e.active = false;
    for (const b of this.game.bolts) b.active = false;
    for (const o of this.game.orbs) o.active = false;
    this.renderer.particles.clear();
    this.hud.clearDamage();
    this.hud.setTutorial(null, this.keyboardMode);
  }

  private beginKeyboard(training: boolean): void {
    this.audio.unlock();
    this.keyboardMode = true;
    this.input.handsEnabled = false;
    if (training || !storage.get('arcane.trained')) this.startTraining();
    else this.startRun(1);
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
      status('Requesting camera… (allow access in the browser prompt)');
      await tr.startCamera();
      status('Camera on. Loading hand tracking model…');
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

  private startCalibration(after: 'tutorial' | 'resume'): void {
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
        this.toast(`Aim calibrated (${session.measured}/4 corners measured)`);
      } else this.toast('Calibration skipped: using ' + (this.input.hasSavedCalibration ? 'saved' : 'default') + ' aim box');
    }
    this.cal = null;
    this.calUi = null;
    if (this.afterCalibrate === 'resume' && this.game.mode !== 'idle') {
      this.afterCalibrate = 'tutorial';
      this.resume();
      return;
    }
    if (!storage.get('arcane.trained') || params.has('autostart')) this.startTraining();
    else this.startRun(1);
  }

  private startTraining(): void {
    this.clearWorld();
    this.screens.hide();
    this.game.tun.aimAssist = this.settings.aimAssist;
    this.game.startTutorial();
    this.gameOverShown = false;
    this.setState('play');
  }

  private startRun(wave: number): void {
    this.clearWorld();
    this.screens.hide();
    this.game.tun.aimAssist = this.settings.aimAssist;
    this.game.startWaves(wave);
    this.gameOverShown = false;
    this.setState('play');
  }

  private pause(): void {
    if (this.state !== 'play' || this.game.mode === 'gameover') return;
    this.audio.cancelCharge();
    this.audio.setShield(false);
    this.setState('paused');
    this.screens.pause(
      {
        resume: () => this.resume(),
        recalibrate: () => this.startCalibration('resume'),
        settings: () => this.openSettings('paused'),
        quit: () => this.showTitle(),
        skipTraining: this.game.mode === 'tutorial' ? () => { this.game.skipTutorial(); this.resume(); } : undefined,
      },
      !this.keyboardMode,
    );
  }

  private resume(): void {
    this.screens.hide();
    this.setState('play');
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
        this.game.tun.aimAssist = this.settings.aimAssist;
        this.audio.setVolume(this.settings.volume);
        if (this.renderer.quality !== this.settings.quality) this.renderer.setQuality(this.settings.quality);
      },
      () => {
        if (this.settingsReturn === 'paused') {
          this.state = 'play';
          this.pause();
        } else this.showTitle();
      },
    );
  }

  private showGameOver(): void {
    const g = this.game;
    const newBest = g.score > this.highScore;
    if (newBest) {
      this.highScore = g.score;
      saveHighScore(g.score);
      this.hud.bestScore = g.score;
    }
    this.setState('gameover');
    this.screens.gameOver(
      { score: g.score, best: this.highScore, wave: g.wave, kills: g.kills, multiplier: g.bestMultiplier, newBest },
      { again: () => this.startRun(1), title: () => this.showTitle() },
      !this.keyboardMode,
    );
  }

  // -------------------------------------------------------------------------------------------
  // Main loop
  // -------------------------------------------------------------------------------------------

  private frame(now: number): void {
    requestAnimationFrame((t) => this.frame(t));
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    this.debug.tick(dt);
    const intent = this.input.poll(now);
    const g = this.game;

    if (this.state === 'play') {
      if (intent.pause) this.pause();
      else g.update(dt, intent);
    } else if (this.state === 'paused' && intent.pause) {
      this.resume();
    }

    // Events → renderer, audio, HUD
    if (g.events.length) {
      this.renderer.handleEvents(g.events);
      for (const ev of g.events) {
        this.audio.play(ev);
        this.hud.onEvent(ev, g, this.keyboardMode);
        if (ev.type === 'tutorialStep' && ev.step === 'done') storage.set('arcane.trained', '1');
      }
      g.events.length = 0;
    }
    if (this.wasCharging && !g.charging) this.audio.cancelCharge();
    this.wasCharging = g.charging;

    if (g.mode === 'gameover' && !this.gameOverShown && g.gameOverTime > 0.45) {
      this.gameOverShown = true;
      this.showGameOver();
    }

    // Render
    const playing = this.state === 'play' && g.mode !== 'idle';
    const simDt = playing && g.hitStop <= 0 ? dt * g.timeScale * g.handLostScale : 0;
    this.renderer.render(g, dt, simDt);
    this.audio.intensity = g.intensity();
    this.audio.update();

    // UI
    const menuWithCursor = this.state !== 'play' && this.state !== 'calibrate' && this.state !== 'raise';
    const showReticle = this.state === 'play' ? g.mode !== 'gameover' : menuWithCursor && intent.source === 'hands';
    this.hud.updateReticle(intent, this.renderer.width, this.renderer.height, g.charging ? g.charge : 0, dt, showReticle);
    if (this.hud.root.classList.contains('hidden') === false) this.hud.update(g, intent, this.input.gesture, this.renderer, dt, this.keyboardMode);
    if (menuWithCursor) this.gestureCursor(intent);
    else if (this.hoverBtn) {
      this.hoverBtn.classList.remove('hover');
      this.hoverBtn = null;
    }

    const src = this.input.source;
    if (this.preview.visible) this.preview.draw(this.input.lastFrame, this.input.gesture, this.input.recognizer.aimHand, src?.video ?? null, src?.aspect ?? 4 / 3);
    if (this.state === 'raise') this.updateRaise(dt);
    if (this.state === 'calibrate') this.updateCalibrate(dt);
    this.debug.update(this.input, g, this.renderer.width, this.renderer.height, dt);

    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0 && this.toastEl) this.toastEl.style.opacity = '0';
    }
  }

  /** In menus the reticle is a cursor: hover highlights, pinch clicks. */
  private gestureCursor(intent: { aim: { x: number; y: number }; firePressed: boolean; source: string }): void {
    if (intent.source !== 'hands') {
      if (this.hoverBtn) this.hoverBtn.classList.remove('hover');
      this.hoverBtn = null;
      return;
    }
    const x = (intent.aim.x * 0.5 + 0.5) * this.renderer.width;
    const y = (-intent.aim.y * 0.5 + 0.5) * this.renderer.height;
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
    ui.left.textContent = leftOk ? `LEFT ✓ ${(aimIsRight ? g.off : g.aim).pose.toUpperCase()}` : 'LEFT HAND';
    ui.right.textContent = rightOk ? `RIGHT ✓ ${(aimIsRight ? g.aim : g.off).pose.toUpperCase()}` : 'RIGHT HAND';
    if (leftOk && rightOk) this.bothSeenFor += dt;
    else this.bothSeenFor = Math.max(0, this.bothSeenFor - dt * 2);
    if (this.bothSeenFor > 0.8) {
      this.raiseUi = null;
      this.audio.blip(1.5);
      this.startCalibration('tutorial');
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
    const names = ['TOP-LEFT', 'TOP-RIGHT', 'BOTTOM-RIGHT', 'BOTTOM-LEFT'];
    ui.text.textContent = hand.present ? `point at the ${names[cal.corner]} corner` : 'raise your aiming hand and point';
    // Show the live fingertip in raw camera space so the player sees what's tracked.
    ui.dot.style.display = hand.present ? '' : 'none';
    ui.dot.style.left = `${hand.aimRaw.x * w}px`;
    ui.dot.style.top = `${hand.aimRaw.y * h}px`;
  }
}

const app = new App();
// Exposed for automated play-testing and console tinkering.
(window as unknown as { __arcane: App }).__arcane = app;
