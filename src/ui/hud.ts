// Diegetic-ish HUD: reticle + charge ring, lock-on brackets, corner arcs, combo, wave, banners,
// tutorial prompts, hand-lost indicator, damage numbers. Pure DOM/SVG, updated per frame
// with cached values so we only touch the DOM when something changes.

import type { Game } from '../game/game';
import type { GameEvent, TutorialStep } from '../game/types';
import type { InputIntent, GestureState } from '../input/types';
import type { GameRenderer } from '../render/renderer';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, html?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html !== undefined) e.innerHTML = html;
  return e;
}

const SVGNS = 'http://www.w3.org/2000/svg';

interface DmgNum {
  el: HTMLDivElement;
  x: number;
  y: number;
  z: number;
  age: number;
  life: number;
  active: boolean;
  vy: number;
}

type TutorialText = { icon: string; text: string; hint: string };

const TUTORIAL_HANDS: Record<TutorialStep, TutorialText> = {
  aim: { icon: '☝️ → 🤏', text: 'Point to aim · pinch to cast', hint: 'Right index finger moves the reticle. Touch thumb to index to fire. Hold the pinch to charge.' },
  shield: { icon: '✋', text: 'Raise your open LEFT palm', hint: 'Your shield blocks incoming orbs. It drains mana while held.' },
  focus: { icon: '✊', text: 'Make a LEFT fist to focus', hint: 'Mana flows back much faster while you focus.' },
  shockwave: { icon: '🤲 ⇢', text: 'Push both palms toward the screen', hint: 'Spend a full special meter to unleash a shockwave.' },
  done: { icon: '✨', text: 'You are ready', hint: 'Survive the waves. A boss rises every fifth wave.' },
};

const TUTORIAL_KEYS: Record<TutorialStep, TutorialText> = {
  aim: { icon: '🖱️', text: 'Aim with the mouse · click to cast', hint: 'Hold the button to charge a piercing bolt.' },
  shield: { icon: '␣', text: 'Hold SPACE to shield', hint: 'Your shield blocks incoming orbs. It drains mana while held.' },
  focus: { icon: '⇧', text: 'Hold SHIFT to focus', hint: 'Mana flows back much faster while you focus.' },
  shockwave: { icon: 'E', text: 'Press E for a shockwave', hint: 'Spend a full special meter to clear nearby enemies.' },
  done: { icon: '✨', text: 'You are ready', hint: 'Survive the waves. A boss rises every fifth wave.' },
};

const STEP_INDEX: Record<TutorialStep, string> = { aim: '1 / 4', shield: '2 / 4', focus: '3 / 4', shockwave: '4 / 4', done: 'COMPLETE' };

export class Hud {
  readonly root: HTMLElement;
  readonly reticle: HTMLDivElement;
  private reticleOuter: SVGGElement;
  private chargeArc: SVGCircleElement;
  private lock: HTMLDivElement;
  private lockSvg: SVGSVGElement;
  private scoreVal: HTMLElement;
  private bestVal: HTMLElement;
  private combo: HTMLElement;
  private comboMult: HTMLElement;
  private comboCount: HTMLElement;
  private comboBar: HTMLElement;
  private waveVal: HTMLElement;
  private bossBox: HTMLElement;
  private bossBar: HTMLElement;
  private healthArc: SVGPathElement;
  private manaArc: SVGPathElement;
  private healthVal: HTMLElement;
  private manaVal: HTMLElement;
  private shieldChip: HTMLElement;
  private focusChip: HTMLElement;
  private aimChip: HTMLElement;
  private aura: HTMLElement;
  private special: HTMLElement;
  private specialBar: HTMLElement;
  private specialLabel: HTMLElement;
  private banner: HTMLElement;
  private tutorial: HTMLElement;
  private tutStep: HTMLElement;
  private tutIcon: HTMLElement;
  private tutText: HTMLElement;
  private tutHint: HTMLElement;
  private tutProg: HTMLElement;
  private shieldPrompt: HTMLElement;
  private handLost: HTMLElement;
  private pauseRing: HTMLElement;
  private pauseArc: SVGCircleElement;
  private dmg: DmgNum[] = [];
  private cache = new Map<string, string | number | boolean>();
  private tmp = { x: 0, y: 0 };
  private reticleSpin = 0;
  private currentStep: TutorialStep | null = null;
  bestScore = 0;
  private lastBlockLabel = 0;

  constructor(root: HTMLElement) {
    this.root = root;

    // Score / combo / wave
    const score = el('div', 'hud-score', '<div class="val">0</div><div class="best">BEST 0</div>');
    this.scoreVal = score.querySelector('.val')!;
    this.bestVal = score.querySelector('.best')!;
    this.combo = el('div', 'hud-combo', '<div class="mult glow-text">×1</div><div class="count">0 HITS</div><div class="bar"><i></i></div>');
    this.comboMult = this.combo.querySelector('.mult')!;
    this.comboCount = this.combo.querySelector('.count')!;
    this.comboBar = this.combo.querySelector('.bar i')!;
    const wave = el('div', 'hud-wave', 'WAVE<b>—</b>');
    this.waveVal = wave.querySelector('b')!;
    this.bossBox = el('div', 'hud-boss', 'ARCHON<div class="track"><i></i></div>');
    this.bossBar = this.bossBox.querySelector('i')!;

    // Corner arcs
    const mkArc = (side: 'left' | 'right', color: string, label: string) => {
      const box = el('div', `arc ${side}`);
      const d = side === 'left' ? 'M 0 40 A 180 180 0 0 1 180 220' : 'M 40 220 A 180 180 0 0 1 220 40';
      const d2 = side === 'left' ? 'M 0 64 A 156 156 0 0 1 156 220' : 'M 64 220 A 156 156 0 0 1 220 64';
      box.innerHTML = `
        <svg viewBox="0 0 220 220">
          <defs><filter id="g-${side}" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="4" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>
          <path d="${d}" fill="none" stroke="${color}" stroke-opacity="0.18" stroke-width="10" stroke-linecap="round"/>
          <path class="val" d="${d}" fill="none" stroke="${color}" stroke-width="10" stroke-linecap="round" pathLength="100" stroke-dasharray="100 100" filter="url(#g-${side})"/>
          <path d="${d2}" fill="none" stroke="${color}" stroke-opacity="0.45" stroke-width="2" stroke-dasharray="1 5"/>
        </svg>
        <div class="label" style="color:${color}">${label}<b>100</b></div>`;
      return box;
    };
    const manaBox = mkArc('left', 'var(--cyan)', 'MANA');
    const healthBox = mkArc('right', 'var(--magenta)', 'VITALITY');
    this.manaArc = manaBox.querySelector('path.val')!;
    this.healthArc = healthBox.querySelector('path.val')!;
    this.manaVal = manaBox.querySelector('.label b')!;
    this.healthVal = healthBox.querySelector('.label b')!;
    this.aura = el('div', 'focus-aura');
    manaBox.prepend(this.aura);
    this.shieldChip = el('div', 'chip', 'SHIELD');
    this.shieldChip.style.color = 'var(--cyan)';
    this.focusChip = el('div', 'chip', 'FOCUS');
    this.focusChip.style.color = 'var(--violet)';
    this.focusChip.style.bottom = '122px';
    manaBox.append(this.shieldChip, this.focusChip);
    this.aimChip = el('div', 'chip', 'CHARGING');
    this.aimChip.style.color = 'var(--magenta)';
    healthBox.append(this.aimChip);

    this.special = el('div', 'hud-special', '<span>SHOCKWAVE</span><div class="track"><i></i></div>');
    this.specialBar = this.special.querySelector('i')!;
    this.specialLabel = this.special.querySelector('span')!;

    this.banner = el('div', 'banner');
    this.tutorial = el('div', 'tutorial hidden', '<div class="step"></div><div class="icon"></div><div class="text"></div><div class="hint"></div><div class="prog"><i></i></div>');
    this.tutStep = this.tutorial.querySelector('.step')!;
    this.tutIcon = this.tutorial.querySelector('.icon')!;
    this.tutText = this.tutorial.querySelector('.text')!;
    this.tutHint = this.tutorial.querySelector('.hint')!;
    this.tutProg = this.tutorial.querySelector('.prog i')!;
    this.shieldPrompt = el('div', 'shield-prompt', 'SHIELD!');
    this.handLost = el('div', 'hand-lost', '');
    this.pauseRing = el('div', 'pause-ring');
    this.pauseRing.innerHTML = `<svg viewBox="0 0 140 140"><circle cx="70" cy="70" r="60" fill="none" stroke="rgba(255,255,255,0.15)" stroke-width="6"/><circle class="p" cx="70" cy="70" r="60" fill="none" stroke="var(--gold)" stroke-width="6" pathLength="100" stroke-dasharray="0 100" transform="rotate(-90 70 70)"/><text x="70" y="76" text-anchor="middle" fill="var(--gold)" font-size="14" letter-spacing="3">PAUSE</text></svg>`;
    this.pauseArc = this.pauseRing.querySelector('circle.p')!;

    root.append(wave, score, this.combo, this.bossBox, manaBox, healthBox, this.special, this.banner, this.tutorial, this.shieldPrompt, this.handLost, this.pauseRing);

    // Lock-on brackets (inside HUD, below menus)
    this.lock = el('div');
    this.lock.id = 'lock';
    this.lockSvg = document.createElementNS(SVGNS, 'svg');
    this.lockSvg.innerHTML = `<g fill="none" stroke="var(--gold)" stroke-width="2.5"><path d="M-1 -0.55 V-1 H-0.55"/><path d="M1 -0.55 V-1 H0.55"/><path d="M-1 0.55 V1 H-0.55"/><path d="M1 0.55 V1 H0.55"/></g>`;
    this.lock.append(this.lockSvg);
    root.append(this.lock);

    // Reticle (top-level so it shows above menus too)
    this.reticle = el('div');
    this.reticle.id = 'reticle';
    this.reticle.innerHTML = `
      <svg viewBox="0 0 120 120">
        <defs><filter id="rg" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="2.2" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>
        <g filter="url(#rg)">
          <g class="outer">
            <circle cx="60" cy="60" r="22" fill="none" stroke="var(--cyan)" stroke-width="2" stroke-dasharray="10 7.3"/>
            <path d="M60 30 V40 M60 80 V90 M30 60 H40 M80 60 H90" stroke="#fff" stroke-width="2"/>
          </g>
          <circle class="charge" cx="60" cy="60" r="32" fill="none" stroke="var(--magenta)" stroke-width="4" pathLength="100" stroke-dasharray="0 100" transform="rotate(-90 60 60)" stroke-linecap="round"/>
          <circle cx="60" cy="60" r="2.6" fill="#fff"/>
        </g>
      </svg>`;
    this.reticleOuter = this.reticle.querySelector('.outer')!;
    this.chargeArc = this.reticle.querySelector('.charge')!;
    document.body.append(this.reticle);

    // Damage number pool
    for (let i = 0; i < 40; i++) {
      const d = el('div', 'dmg') as HTMLDivElement;
      d.style.opacity = '0';
      root.append(d);
      this.dmg.push({ el: d, x: 0, y: 0, z: 0, age: 0, life: 0.8, active: false, vy: 0 });
    }
  }

  private set(key: string, v: string | number | boolean, apply: () => void): void {
    if (this.cache.get(key) === v) return;
    this.cache.set(key, v);
    apply();
  }

  show(on: boolean): void {
    this.root.classList.toggle('hidden', !on);
  }

  showBanner(text: string, sub = '', boss = false): void {
    this.banner.innerHTML = `${text}${sub ? `<small>${sub}</small>` : ''}`;
    this.banner.classList.remove('show');
    this.banner.classList.toggle('boss', boss);
    void this.banner.offsetWidth; // restart animation
    this.banner.classList.add('show');
  }

  private spawnDmg(text: string, color: string, x: number, y: number, z: number, size = 18): void {
    let d = this.dmg.find((n) => !n.active);
    if (!d) d = this.dmg[0];
    d.active = true;
    d.x = x;
    d.y = y;
    d.z = z;
    d.age = 0;
    d.life = 0.9;
    d.vy = 0;
    d.el.textContent = text;
    d.el.style.color = color;
    d.el.style.fontSize = `${size}px`;
  }

  onEvent(ev: GameEvent, game: Game, keyboard: boolean): void {
    switch (ev.type) {
      case 'hit':
        if (ev.weak) this.spawnDmg(`${ev.damage}`, 'var(--gold)', ev.x, ev.y, ev.z, 24);
        else if (ev.kind === 'boss' || ev.kind === 'tank' || ev.kind === 'splitter' || ev.kind === 'caster') this.spawnDmg(`${ev.damage}`, '#fff', ev.x, ev.y, ev.z, 16);
        break;
      case 'kill':
        this.spawnDmg(`+${ev.score}`, ev.multiplier > 1 ? 'var(--gold)' : 'var(--cyan)', ev.x, ev.y + ev.radius, ev.z, ev.kind === 'boss' ? 40 : 18 + Math.min(10, ev.multiplier * 1.5));
        break;
      case 'deflect':
        this.spawnDmg('✕', 'var(--dim)', ev.x, ev.y, ev.z, 14);
        break;
      case 'armorBreak':
        this.spawnDmg('ARMOR BROKEN', 'var(--amber)', ev.x, ev.y, ev.z, 16);
        break;
      case 'block':
        // A boss volley lands many orbs at once: one label is enough.
        if (performance.now() - this.lastBlockLabel > 250) {
          this.lastBlockLabel = performance.now();
          this.spawnDmg(ev.big ? 'PERFECT BLOCK' : 'BLOCK', 'var(--cyan)', ev.x * 0.3, ev.y * 0.3 + 0.4, -4, ev.big ? 20 : 14);
        }
        break;
      case 'comboUp':
        this.combo.classList.remove('pop');
        void this.combo.offsetWidth;
        this.combo.classList.add('pop');
        break;
      case 'shockwaveDenied':
        this.special.classList.remove('denied');
        void this.special.offsetWidth;
        this.special.classList.add('denied');
        break;
      case 'waveStart':
        if (ev.boss) this.showBanner('ARCHON RISES', `wave ${ev.wave} · shield its volleys · strike the golden cores`, true);
        else this.showBanner(`WAVE ${ev.wave}`, ev.wave === 1 ? 'the void stirs' : 'they come faster');
        break;
      case 'waveCleared':
        this.showBanner('CLEARED', '+10 vitality');
        break;
      case 'bossDefeated':
        this.showBanner('ARCHON BANISHED', '+5000', true);
        break;
      case 'bossExpose':
        this.spawnDmg('CORES OPEN', 'var(--gold)', game.boss?.x ?? 0, (game.boss?.y ?? 0) + 9, game.boss?.z ?? -40, 22);
        break;
      case 'tutorialStep':
        this.setTutorial(ev.step, keyboard);
        break;
      default:
        break;
    }
  }

  setTutorial(step: TutorialStep | null, keyboard: boolean): void {
    this.currentStep = step;
    if (!step) {
      this.tutorial.classList.add('hidden');
      return;
    }
    const t = (keyboard ? TUTORIAL_KEYS : TUTORIAL_HANDS)[step];
    this.tutorial.classList.remove('hidden');
    this.tutorial.classList.toggle('done', step === 'done');
    this.tutStep.textContent = `TRAINING · ${STEP_INDEX[step]}`;
    this.tutIcon.textContent = t.icon;
    this.tutText.textContent = t.text;
    this.tutHint.textContent = t.hint;
    this.cache.delete('tutsrc');
  }

  /** Place the reticle; used both in game and in menus. */
  updateReticle(intent: InputIntent, w: number, h: number, charge: number, dt: number, visible: boolean): void {
    const x = (intent.aim.x * 0.5 + 0.5) * w;
    const y = (-intent.aim.y * 0.5 + 0.5) * h;
    this.reticle.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    this.reticle.style.display = visible ? '' : 'none';
    this.reticle.classList.toggle('pinch', intent.fireHeld);
    this.reticle.classList.toggle('lost', !intent.aimActive);
    this.reticleSpin += dt * (40 + charge * 400);
    this.reticleOuter.setAttribute('transform', `rotate(${this.reticleSpin.toFixed(1)} 60 60)`);
    const c = Math.round(charge * 100);
    this.set('charge', c, () => this.chargeArc.setAttribute('stroke-dasharray', `${c} 100`));
  }

  update(game: Game, intent: InputIntent, gesture: GestureState | null, renderer: GameRenderer, dt: number, keyboard: boolean): void {
    const w = renderer.width, h = renderer.height;
    this.set('score', game.score, () => (this.scoreVal.textContent = game.score.toLocaleString('en-US')));
    const best = Math.max(this.bestScore, game.score);
    this.set('best', best, () => (this.bestVal.textContent = `BEST ${best.toLocaleString('en-US')}`));
    this.set('wave', `${game.mode}:${game.wave}`, () => (this.waveVal.textContent = game.mode === 'tutorial' ? 'TRAINING' : String(game.wave)));

    // Combo
    const comboOn = game.combo > 0;
    this.set('comboOn', comboOn, () => (this.combo.style.opacity = comboOn ? '1' : '0'));
    this.set('mult', game.multiplier, () => (this.comboMult.textContent = `×${game.multiplier}`));
    this.set('combo', game.combo, () => (this.comboCount.textContent = `${game.combo} HITS`));
    this.comboBar.style.transform = `scaleX(${(game.comboTimer / game.comboWindow).toFixed(3)})`;

    // Boss
    const boss = game.boss;
    const bossOn = !!boss && boss.bossState !== 'intro';
    this.set('bossOn', bossOn, () => (this.bossBox.style.opacity = bossOn ? '1' : '0'));
    if (boss) this.bossBar.style.transform = `scaleX(${Math.max(0, boss.hp / boss.maxHp).toFixed(3)})`;

    // Arcs
    const hp = Math.round((game.health / game.maxHealth) * 100);
    const mp = Math.round((game.mana / game.maxMana) * 100);
    this.set('hp', hp, () => {
      this.healthArc.setAttribute('stroke-dasharray', `${hp} 100`);
      this.healthVal.textContent = String(Math.ceil(game.health));
      this.healthArc.setAttribute('stroke', hp < 30 ? 'var(--red)' : 'var(--magenta)');
    });
    this.set('mp', mp, () => {
      this.manaArc.setAttribute('stroke-dasharray', `${mp} 100`);
      this.manaVal.textContent = String(Math.floor(game.mana));
    });
    this.set('shieldChip', game.shieldUp, () => this.shieldChip.classList.toggle('on', game.shieldUp));
    this.set('focusChip', game.focusing, () => {
      this.focusChip.classList.toggle('on', game.focusing);
      this.aura.classList.toggle('on', game.focusing);
    });
    this.set('aimChip', game.charging, () => this.aimChip.classList.toggle('on', game.charging));

    // Special
    const sp = Math.floor(game.special);
    this.set('sp', sp, () => {
      this.specialBar.style.transform = `scaleX(${sp / 100})`;
      const ready = sp >= 100;
      this.special.classList.toggle('ready', ready);
      this.specialLabel.textContent = ready ? (keyboard ? 'SHOCKWAVE READY · E' : 'SHOCKWAVE READY · PUSH') : 'SHOCKWAVE';
    });

    // Tutorial progress & source-dependent text
    if (game.mode === 'tutorial' && this.currentStep) {
      this.tutProg.style.transform = `scaleX(${game.tutorialProgress.toFixed(3)})`;
      this.set('tutsrc', keyboard, () => this.setTutorial(this.currentStep, keyboard));
    } else if (this.currentStep && game.mode !== 'tutorial') {
      this.setTutorial(null, keyboard);
    }

    this.set('shieldPrompt', game.shieldPrompt > 0 && game.shieldPrompt < 2.6, () =>
      this.shieldPrompt.classList.toggle('on', game.shieldPrompt > 0 && game.shieldPrompt < 2.6),
    );

    // Hand lost
    const lost = intent.aimHandLost || intent.offHandLost;
    const lostText = intent.aimHandLost && intent.offHandLost ? '✋ Both hands lost: raise them into view' : intent.aimHandLost ? '☝️ Aiming hand lost: bring it back into view' : '✋ Shield hand lost: bring it back into view';
    this.set('lost', lost ? lostText : '', () => {
      this.handLost.classList.toggle('on', lost);
      if (lost) this.handLost.textContent = lostText + ' · time slowed';
    });

    // Pause gesture progress
    const pp = Math.round(intent.pauseProgress * 100);
    this.set('pp', pp, () => {
      this.pauseRing.classList.toggle('on', pp > 5);
      this.pauseArc.setAttribute('stroke-dasharray', `${pp} 100`);
    });

    // Lock-on bracket
    const tgt = game.aimTarget;
    if (tgt && game.mode !== 'gameover' && renderer.enemyScreen(tgt, this.tmp)) {
      const r = Math.max(18, Math.min(260, renderer.enemyScreenRadius(tgt) * 1.35));
      this.lock.style.opacity = '1';
      this.lock.style.transform = `translate(${this.tmp.x.toFixed(1)}px, ${this.tmp.y.toFixed(1)}px)`;
      this.lockSvg.setAttribute('style', `left:${-r}px;top:${-r}px;width:${2 * r}px;height:${2 * r}px`);
      this.lockSvg.setAttribute('viewBox', '-1.1 -1.1 2.2 2.2');
      const g = this.lockSvg.firstElementChild as SVGGElement;
      g.setAttribute('stroke', tgt.armor > 0 ? 'var(--amber)' : tgt.kind === 'boss' ? 'var(--magenta)' : 'var(--gold)');
      g.setAttribute('stroke-width', String(2.5 / r));
    } else this.lock.style.opacity = '0';

    // Damage numbers float up from their world position
    for (const d of this.dmg) {
      if (!d.active) continue;
      d.age += dt;
      if (d.age >= d.life) {
        d.active = false;
        d.el.style.opacity = '0';
        continue;
      }
      if (!renderer.project(d.x, d.y, d.z, this.tmp)) continue;
      const k = d.age / d.life;
      const rise = -40 * k - 20 * Math.sqrt(k);
      const sc = k < 0.12 ? 1.6 - (k / 0.12) * 0.6 : 1;
      d.el.style.opacity = String(k > 0.7 ? (1 - k) / 0.3 : 1);
      d.el.style.transform = `translate(${(this.tmp.x - 20).toFixed(1)}px, ${(this.tmp.y + rise).toFixed(1)}px) scale(${sc.toFixed(2)})`;
    }
    void gesture;
    void w;
    void h;
  }

  clearDamage(): void {
    for (const d of this.dmg) {
      d.active = false;
      d.el.style.opacity = '0';
    }
  }
}
