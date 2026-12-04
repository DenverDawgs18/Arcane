// Debug overlay (D): frame timing, tracking stats, per-hand classifier output, and raw vs
// filtered fingertip dots on screen.

import type { Battle } from '../game/battle';
import type { InputManager } from '../input/inputManager';
import type { HandGesture } from '../input/types';

export class DebugOverlay {
  private box: HTMLDivElement;
  private rawDot: HTMLDivElement;
  private filtDot: HTMLDivElement;
  visible = false;
  lastGesture = '—';
  private frames = 0;
  private fps = 0;
  private t0 = performance.now();
  private worst = 0;
  private acc = 0;

  constructor() {
    this.box = document.createElement('div');
    this.box.id = 'debug';
    this.rawDot = document.createElement('div');
    this.rawDot.className = 'dbg-dot';
    this.rawDot.style.background = '#ff3a4a';
    this.filtDot = document.createElement('div');
    this.filtDot.className = 'dbg-dot';
    this.filtDot.style.background = '#7dff6a';
    document.body.append(this.box, this.rawDot, this.filtDot);
    this.setVisible(false);
  }

  setVisible(v: boolean): void {
    this.visible = v;
    this.box.classList.toggle('hidden', !v);
    this.rawDot.classList.toggle('hidden', !v);
    this.filtDot.classList.toggle('hidden', !v);
  }

  /** Call every frame (keeps fps accurate even while hidden). */
  tick(dt: number): void {
    this.frames++;
    this.worst = Math.max(this.worst, dt);
    const now = performance.now();
    if (now - this.t0 >= 500) {
      this.fps = (this.frames * 1000) / (now - this.t0);
      this.frames = 0;
      this.t0 = now;
    }
  }

  update(input: InputManager, duel: Battle | null, w: number, h: number, dt: number): void {
    if (!this.visible) return;
    this.acc += dt;
    const p = (n: { x: number; y: number }, el: HTMLDivElement) => {
      el.style.transform = `translate(${((n.x * 0.5 + 0.5) * w).toFixed(1)}px, ${((-n.y * 0.5 + 0.5) * h).toFixed(1)}px)`;
    };
    p(input.rawAimNdc, this.rawDot);
    p(input.filteredAimNdc, this.filtDot);
    if (this.acc < 0.1) return; // text at 10 Hz is plenty
    this.acc = 0;
    const s = input.source?.stats;
    const g = input.gesture;
    const hand = (name: string, x: HandGesture) =>
      x.present
        ? `${name}: ${x.pose.padEnd(5)} raw=${x.rawPose.padEnd(5)} conf=${x.confidence.toFixed(2)} pinch=${x.pinchDistance.toFixed(2)} (${x.pinchStrength.toFixed(2)})\n` +
          `      ext=[${x.extension.map((e) => e.toFixed(2)).join(' ')}] th=${x.thumbExtension.toFixed(2)} facing=${x.palmFacing ? 'y' : 'n'} size=${x.palmSize.toFixed(3)} grow=${x.growth.toFixed(2)} lbl=${x.handedness}`
        : `${name}: —`;
    const it = input.intent;
    this.box.textContent =
      `ARCANE DEBUG (D)\n` +
      `render fps   ${this.fps.toFixed(0)}   worst frame ${(this.worst * 1000).toFixed(1)} ms\n` +
      `tracking     ${s ? `${s.fps.toFixed(1)} fps  latency ${s.latency.toFixed(0)} ms  infer ${s.inference.toFixed(1)} ms  ${s.delegate}` : 'off'}\n` +
      `labels       ${input.recognizer.labelsSwapped ? 'auto-swapped' : 'as reported'}\n` +
      `${hand('AIM', g.aim)}\n${hand('OFF', g.off)}\n` +
      `spell holds  ${Object.entries(input.spells.holds).map(([k, v]) => `${k}=${(v * 100).toFixed(0)}%`).join(' ')}  pause=${(g.pauseProgress * 100).toFixed(0)}%\n` +
      `last gesture ${this.lastGesture}\n` +
      `intent       src=${it.source} aim=(${it.aim.x.toFixed(2)}, ${it.aim.y.toFixed(2)}) pinch=${it.fireHeld ? 1 : 0} ward=${it.ward ? 1 : 0} holy=${it.holyWard ? 1 : 0} lost=${it.handLost.toFixed(2)}\n` +
      `aim raw/filt (${input.rawAimNdc.x.toFixed(3)}, ${input.rawAimNdc.y.toFixed(3)}) / (${input.filteredAimNdc.x.toFixed(3)}, ${input.filteredAimNdc.y.toFixed(3)})   red=raw green=filtered\n` +
      `battle       ${duel ? `${duel.phase} foe=${duel.foe.def.name} ${Math.ceil(duel.foe.hp)}/${duel.foe.maxHp} ${duel.foe.state} you=${Math.ceil(duel.player.hp)}/${duel.player.maxHp} mana=${duel.player.mana.toFixed(1)} shots=${duel.foeShots.length}/${duel.myShots.length} charge=${duel.charge?.kind ?? '-'}` : '—'}\n` +
      `recording    ${input.recorder.recording ? `ON (${input.recorder.frameCount} frames)` : 'off (R)'}`;
    this.worst = 0;
  }
}
