// Menu screens: title, raise hands, calibration, pause, settings, game over.
// Buttons carry data-gesture so they can be clicked with the reticle + pinch.

import { DEFAULT_THRESHOLDS, type Settings } from '../settings';

const SIGIL = `
<svg class="sigil" viewBox="-100 -100 200 200">
  <g fill="none" stroke-width="0.4">
    <circle r="92" stroke="#9b5cff" stroke-opacity="0.6"/>
    <circle r="86" stroke="#35f2ff" stroke-opacity="0.35" stroke-dasharray="2 3"/>
    <circle r="60" stroke="#ff3df0" stroke-opacity="0.35"/>
    <path d="M0 -86 L50.5 69.6 L-81.8 -26.6 L81.8 -26.6 L-50.5 69.6 Z" stroke="#9b5cff" stroke-opacity="0.45"/>
    ${Array.from({ length: 36 }, (_, i) => {
      const a = (i / 36) * Math.PI * 2;
      const r0 = i % 3 === 0 ? 74 : 80;
      return `<line x1="${(Math.cos(a) * r0).toFixed(1)}" y1="${(Math.sin(a) * r0).toFixed(1)}" x2="${(Math.cos(a) * 86).toFixed(1)}" y2="${(Math.sin(a) * 86).toFixed(1)}" stroke="#35f2ff" stroke-opacity="0.5"/>`;
    }).join('')}
  </g>
</svg>`;

export interface TitleCallbacks {
  hands(): void;
  keyboard(): void;
  settings(): void;
  training(): void;
}

export class Screens {
  readonly root: HTMLElement;
  current = '';

  constructor(root: HTMLElement) {
    this.root = root;
  }

  private mount(name: string, html: string, dim = true): HTMLElement {
    this.current = name;
    this.root.innerHTML = '';
    const s = document.createElement('div');
    s.className = `screen${dim ? ' dim' : ''}`;
    s.dataset.screen = name;
    s.innerHTML = html;
    this.root.append(s);
    return s;
  }

  hide(): void {
    this.current = '';
    this.root.innerHTML = '';
  }

  private on(root: HTMLElement, sel: string, fn: () => void): void {
    root.querySelector(sel)?.addEventListener('click', (e) => {
      e.stopPropagation();
      fn();
    });
  }

  title(cb: TitleCallbacks, highScore: number, replayName: string | null): void {
    const s = this.mount(
      'title',
      `${SIGIL}
      <div class="logo">ARCANE</div>
      <div class="tagline">cast spells with your bare hands</div>
      <div class="row" style="flex-direction:column;align-items:center">
        <button class="btn primary" id="b-hands" data-gesture>${replayName ? 'Play recording' : 'Play with your hands'}<span class="sub">${replayName ? `replaying ${replayName}` : 'uses your webcam · nothing leaves your device'}</span></button>
        <button class="btn" id="b-kb" data-gesture>Mouse &amp; keyboard<span class="sub">no camera needed</span></button>
        <div class="row">
          <button class="btn small" id="b-train" data-gesture>Training</button>
          <button class="btn small" id="b-settings" data-gesture>Settings</button>
        </div>
      </div>
      <div class="hs">HIGH SCORE ${highScore.toLocaleString('en-US')}</div>
      <div class="note">☝️ point to aim · 🤏 pinch to cast (hold to charge) · ✋ left palm shields · ✊ left fist focuses · 🤲 push both palms for a shockwave · raise both fists for 1 s to pause<br/>
      <kbd>C</kbd> camera · <kbd>D</kbd> debug · <kbd>R</kbd> record landmarks · <kbd>M</kbd> music · <kbd>Esc</kbd> pause</div>`,
      false,
    );
    this.on(s, '#b-hands', cb.hands);
    this.on(s, '#b-kb', cb.keyboard);
    this.on(s, '#b-settings', cb.settings);
    this.on(s, '#b-train', cb.training);
  }

  raise(onSkip: () => void, onBack: () => void, onKeyboard: () => void): { canvas: HTMLCanvasElement; status: HTMLElement; left: HTMLElement; right: HTMLElement } {
    const s = this.mount(
      'raise',
      `<h2 class="title">RAISE YOUR HANDS</h2>
       <div class="subtitle">sit about an arm's length from the screen · palms toward the camera</div>
       <div class="preview-big"><canvas width="960" height="720"></canvas></div>
       <div class="hand-status"><div id="hs-left">LEFT HAND</div><div id="hs-right">RIGHT HAND</div></div>
       <div class="status-line" id="r-status">Starting camera…</div>
       <div class="row" style="margin-top:14px">
         <button class="btn small" id="b-back" data-gesture>Back</button>
         <button class="btn small" id="b-skip" data-gesture>Skip calibration</button>
         <button class="btn small" id="b-kb" data-gesture>Use mouse instead</button>
       </div>`,
    );
    this.on(s, '#b-skip', onSkip);
    this.on(s, '#b-back', onBack);
    this.on(s, '#b-kb', onKeyboard);
    return {
      canvas: s.querySelector('canvas')!,
      status: s.querySelector('#r-status')!,
      left: s.querySelector('#hs-left')!,
      right: s.querySelector('#hs-right')!,
    };
  }

  calibrate(onSkip: () => void): { target: HTMLElement; dot: HTMLElement; text: HTMLElement; timer: HTMLElement; ring: SVGCircleElement } {
    const s = this.mount(
      'calibrate',
      `<div class="cal-info">
         <h2 class="title">CALIBRATE YOUR AIM</h2>
         <div class="subtitle" id="c-text">point at the glowing corner</div>
         <div class="note">Use small, comfortable motions: this maps your reach onto the whole screen.</div>
         <div class="cal-timer"><i></i></div>
         <div class="row" style="margin-top:16px"><button class="btn small" id="b-skip">Skip</button></div>
       </div>
       <div class="cal-target"><svg viewBox="0 0 90 90">
         <circle class="pulse" cx="45" cy="45" r="30" fill="none" stroke="var(--magenta)" stroke-width="3"/>
         <circle cx="45" cy="45" r="40" fill="none" stroke="var(--cyan)" stroke-width="4" pathLength="100" stroke-dasharray="0 100" transform="rotate(-90 45 45)" class="ring"/>
         <circle cx="45" cy="45" r="6" fill="#fff"/>
       </svg></div>
       <div class="cal-dot"></div>`,
    );
    this.on(s, '#b-skip', onSkip);
    return {
      target: s.querySelector('.cal-target')!,
      dot: s.querySelector('.cal-dot')!,
      text: s.querySelector('#c-text')!,
      timer: s.querySelector('.cal-timer i')!,
      ring: s.querySelector('circle.ring')!,
    };
  }

  pause(cb: { resume(): void; recalibrate(): void; settings(): void; quit(): void; skipTraining?: () => void }, hands: boolean): void {
    const s = this.mount(
      'pause',
      `<h2 class="title">PAUSED</h2>
       <div class="subtitle">${hands ? 'pinch a button · or raise both fists again' : 'press Esc to resume'}</div>
       <div class="row" style="flex-direction:column;align-items:center">
         <button class="btn primary" id="b-resume" data-gesture>Resume</button>
         ${cb.skipTraining ? '<button class="btn" id="b-skiptr" data-gesture>Skip training</button>' : ''}
         ${hands ? '<button class="btn" id="b-recal" data-gesture>Recalibrate aim</button>' : ''}
         <button class="btn" id="b-settings" data-gesture>Settings</button>
         <button class="btn" id="b-quit" data-gesture>Quit to title</button>
       </div>`,
    );
    this.on(s, '#b-resume', cb.resume);
    this.on(s, '#b-recal', cb.recalibrate);
    this.on(s, '#b-settings', cb.settings);
    this.on(s, '#b-quit', cb.quit);
    if (cb.skipTraining) this.on(s, '#b-skiptr', cb.skipTraining);
  }

  gameOver(stats: { score: number; best: number; wave: number; kills: number; multiplier: number; newBest: boolean }, cb: { again(): void; title(): void }, hands: boolean): void {
    const s = this.mount(
      'gameover',
      `<h2 class="title" style="color:var(--red);text-shadow:0 0 20px var(--red)">THE VOID CLAIMS YOU</h2>
       ${stats.newBest ? '<div class="newbest">NEW HIGH SCORE</div>' : '<div class="subtitle">best ' + stats.best.toLocaleString('en-US') + '</div>'}
       <div class="stats">
         <div>SCORE<b>${stats.score.toLocaleString('en-US')}</b></div>
         <div>WAVE<b>${stats.wave}</b></div>
         <div>BEST COMBO<b>×${stats.multiplier}</b></div>
       </div>
       <div class="row">
         <button class="btn primary" id="b-again" data-gesture>Cast again</button>
         <button class="btn" id="b-title" data-gesture>Title</button>
       </div>
       <div class="note">${hands ? 'Pinch a button to choose.' : 'Click to choose.'} ${stats.kills} enemies banished.</div>`,
    );
    this.on(s, '#b-again', cb.again);
    this.on(s, '#b-title', cb.title);
  }

  settings(settings: Settings, onChange: () => void, onBack: () => void): void {
    const th = settings.thresholds;
    const slider = (id: string, label: string, min: number, max: number, step: number, value: number, fmt = (v: number) => v.toFixed(2)) =>
      `<label class="field"><span>${label}</span><input type="range" id="${id}" min="${min}" max="${max}" step="${step}" value="${value}"/><output id="${id}-o">${fmt(value)}</output></label>`;
    const seg = (id: string, options: string[], value: string) =>
      `<div class="seg" id="${id}">${options.map((o) => `<button data-v="${o}" class="${o === value ? 'on' : ''}" data-gesture>${o}</button>`).join('')}</div>`;
    const s = this.mount(
      'settings',
      `<div class="panel">
        <h2 class="title" style="font-size:24px">SETTINGS</h2>
        <h3>Hands</h3>
        <div class="field"><span>Aiming hand</span>${seg('s-hand', ['right', 'left'], settings.handedness)}<span></span></div>
        ${slider('s-sens', 'Aim sensitivity', 0.6, 1.8, 0.05, settings.aimSensitivity)}
        ${slider('s-assist', 'Aim assist', 0, 1, 0.05, settings.aimAssist)}
        <h3>Gesture thresholds</h3>
        ${slider('s-pon', 'Pinch engage (palm units)', 0.15, 0.6, 0.01, th.pinchOn)}
        ${slider('s-poff', 'Pinch release', 0.2, 0.8, 0.01, th.pinchOff)}
        ${slider('s-ext', 'Finger extended above', 0.4, 0.9, 0.01, th.extend)}
        ${slider('s-curl', 'Finger curled below', 0.1, 0.6, 0.01, th.curl)}
        ${slider('s-hold', 'Pose hold time (ms)', 0, 250, 5, th.holdMs, (v) => v.toFixed(0))}
        ${slider('s-push', 'Push growth needed', 1.05, 1.6, 0.01, th.pushGrowth)}
        ${slider('s-raise', 'Fists raised above (0=top)', 0.1, 0.6, 0.01, th.raisedY)}
        <h3>Display &amp; sound</h3>
        <div class="field"><span>Quality</span>${seg('s-q', ['low', 'medium', 'high'], settings.quality)}<span></span></div>
        ${slider('s-vol', 'Volume', 0, 1, 0.05, settings.volume)}
        <div class="row" style="margin-top:20px">
          <button class="btn small" id="b-reset" data-gesture>Reset thresholds</button>
          <button class="btn small primary" id="b-back" data-gesture>Done</button>
        </div>
      </div>`,
    );
    const bindSlider = (id: string, set: (v: number) => void, fmt = (v: number) => v.toFixed(2)) => {
      const inp = s.querySelector<HTMLInputElement>('#' + id)!;
      const out = s.querySelector<HTMLOutputElement>('#' + id + '-o')!;
      inp.addEventListener('input', () => {
        const v = Number(inp.value);
        set(v);
        out.textContent = fmt(v);
        onChange();
      });
    };
    bindSlider('s-sens', (v) => (settings.aimSensitivity = v));
    bindSlider('s-assist', (v) => (settings.aimAssist = v));
    bindSlider('s-pon', (v) => (th.pinchOn = v));
    bindSlider('s-poff', (v) => (th.pinchOff = v));
    bindSlider('s-ext', (v) => (th.extend = v));
    bindSlider('s-curl', (v) => (th.curl = v));
    bindSlider('s-hold', (v) => (th.holdMs = v), (v) => v.toFixed(0));
    bindSlider('s-push', (v) => (th.pushGrowth = v));
    bindSlider('s-raise', (v) => (th.raisedY = v));
    bindSlider('s-vol', (v) => (settings.volume = v));
    const bindSeg = (id: string, set: (v: string) => void) => {
      const box = s.querySelector('#' + id)!;
      box.querySelectorAll('button').forEach((b) =>
        b.addEventListener('click', (e) => {
          e.stopPropagation();
          box.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
          set(b.dataset.v!);
          onChange();
        }),
      );
    };
    bindSeg('s-hand', (v) => (settings.handedness = v as Settings['handedness']));
    bindSeg('s-q', (v) => (settings.quality = v as Settings['quality']));
    this.on(s, '#b-reset', () => {
      settings.thresholds = { ...DEFAULT_THRESHOLDS };
      onChange();
      this.settings(settings, onChange, onBack);
    });
    this.on(s, '#b-back', onBack);
  }
}
