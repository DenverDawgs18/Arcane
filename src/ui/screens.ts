// Menu screens: title, raise hands, calibration, pause, settings, game over.
// Buttons carry data-gesture so they can be clicked with the reticle + pinch.

import { HP_SCALE } from '../game/battle';
import { ACTS, type FoeDef } from '../game/foes';
import { rewardDesc, rewardTitle, type Reward } from '../game/run';
import { SPELLS, type SpellId } from '../game/spells';
import { DEFAULT_THRESHOLDS, type Settings } from '../settings';

const ROMAN = ['', 'I', 'II', 'III', 'IV'];

const CREST = `
<svg class="crest" viewBox="-100 -100 200 200" aria-hidden="true">
  <g fill="none" stroke="#c9a040" stroke-width="0.8">
    <circle r="92" stroke-opacity="0.5"/>
    <circle r="86" stroke-opacity="0.3" stroke-dasharray="1 3"/>
    ${Array.from({ length: 24 }, (_, i) => {
      const a = (i / 24) * Math.PI * 2;
      return `<text x="${(Math.cos(a) * 78).toFixed(1)}" y="${(Math.sin(a) * 78).toFixed(1)}" transform="rotate(${((a * 180) / Math.PI + 90).toFixed(1)} ${(Math.cos(a) * 78).toFixed(1)} ${(Math.sin(a) * 78).toFixed(1)})" font-size="9" fill="#c9a040" fill-opacity="0.45" stroke="none" text-anchor="middle">${'ᚠᚢᚦᚨᚱᚲᚷᚹᚺᚾᛁᛃᛇᛈᛉᛊᛏᛒᛖᛗᛚᛜᛞᛟ'[i]}</text>`;
    }).join('')}
    <path d="M0 -64 L37.6 51.8 L-60.9 -19.8 L60.9 -19.8 L-37.6 51.8 Z" stroke-opacity="0.3"/>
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

  title(cb: TitleCallbacks, stats: { best: number; runs: number }, replayName: string | null): void {
    const s = this.mount(
      'title',
      `${CREST}
      <div class="logo">Arcane</div>
      <div class="tagline">a duel of hands and spells</div>
      <div class="row col">
        <button class="btn primary" id="b-hands" data-gesture>${replayName ? 'Play the recording' : 'Begin with your hands'}<span class="sub">${replayName ? `replaying ${replayName}` : 'uses your webcam · nothing leaves your device'}</span></button>
        <button class="btn" id="b-kb" data-gesture>Mouse &amp; keyboard<span class="sub">no camera needed</span></button>
        <div class="row">
          <button class="btn small" id="b-train" data-gesture>Training duel</button>
          <button class="btn small" id="b-settings" data-gesture>Settings</button>
        </div>
      </div>
      ${stats.runs ? `<div class="hs">Furthest: ${stats.best} of 9 foes · ${stats.runs} run${stats.runs === 1 ? '' : 's'}</div>` : ''}
      <div class="note">Duel the creatures of the Darkwood, the Barrow Crypt and Castle Ashenmoor, one at a time.
      Pinch to gather fire and fling it; raise your palm and a shield hangs where your hand is.
      Each victory teaches you a new spell, and a new gesture.<br/>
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
      `<h2 class="title">Raise your hands</h2>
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
         <h2 class="title">Calibrate your pointer</h2>
         <div class="subtitle" id="c-text">point at the glowing corner</div>
         <div class="note">Use small, comfortable motions. Your pointing finger becomes a cursor for menus and rewards (pinch to choose).</div>
         <div class="cal-timer"><i></i></div>
         <div class="row" style="margin-top:16px"><button class="btn small" id="b-skip">Skip</button></div>
       </div>
       <div class="cal-target"><svg viewBox="0 0 90 90">
         <circle class="pulse" cx="45" cy="45" r="30" fill="none" stroke="#ffe08a" stroke-width="3"/>
         <circle cx="45" cy="45" r="40" fill="none" stroke="#c9a040" stroke-width="4" pathLength="100" stroke-dasharray="0 100" transform="rotate(-90 45 45)" class="ring"/>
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

  pause(cb: { resume(): void; recalibrate(): void; settings(): void; quit(): void; skipTraining?: () => void; spellbook?: () => void }, hands: boolean): void {
    const s = this.mount(
      'pause',
      `<h2 class="title">Paused</h2>
       <div class="subtitle">${hands ? 'point and pinch a button · or raise both fists again' : 'press Esc to resume'}</div>
       <div class="row" style="flex-direction:column;align-items:center">
         <button class="btn primary" id="b-resume" data-gesture>Resume</button>
         ${cb.skipTraining ? '<button class="btn" id="b-skiptr" data-gesture>Skip training</button>' : ''}
         ${cb.spellbook ? '<button class="btn" id="b-book" data-gesture>Gesture guide</button>' : ''}
         ${hands ? '<button class="btn" id="b-recal" data-gesture>Recalibrate pointer</button>' : ''}
         <button class="btn" id="b-settings" data-gesture>Settings</button>
         <button class="btn" id="b-quit" data-gesture>Quit to title</button>
       </div>`,
    );
    this.on(s, '#b-resume', cb.resume);
    this.on(s, '#b-recal', cb.recalibrate);
    this.on(s, '#b-settings', cb.settings);
    this.on(s, '#b-quit', cb.quit);
    if (cb.skipTraining) this.on(s, '#b-skiptr', cb.skipTraining);
    if (cb.spellbook) this.on(s, '#b-book', cb.spellbook);
  }

  /** Encounter card shown before each duel. */
  encounter(foe: FoeDef, act: number | null, index: number, onGo: () => void, hands: boolean): void {
    const a = act === null ? null : ACTS[act];
    const s = this.mount(
      'encounter',
      `<div class="card-encounter ${foe.boss ? 'boss' : ''}">
        ${a ? `<div class="kicker">Act ${ROMAN[act! + 1]} · ${a.name}</div><div class="sub-kicker">${a.subtitle}</div>` : '<div class="kicker">Training</div>'}
        <div class="divider">✦</div>
        <div class="foe-name">${foe.name}</div>
        <div class="foe-title">${foe.title}</div>
        <div class="foe-meta">${act === null ? foe.hp : Math.round(foe.hp * HP_SCALE)} health${foe.armor ? ` · ${Math.round(foe.armor * 100)}% armour` : ''}${foe.boss ? ' · <b>Boss</b>' : act !== null ? ` · foe ${index + 1} of 2` : ''}</div>
        <button class="btn primary" id="b-go" data-gesture>${foe.boss ? 'Face it' : 'Begin the duel'}</button>
        <div class="note">${hands ? '✋ <b>Hold up an open palm</b> to begin, or press Enter.' : 'Click, or press Enter.'}</div>
      </div>`,
    );
    this.on(s, '#b-go', onGo);
  }

  /** Pick one of three rewards after a win. */
  reward(rewards: Reward[], known: Partial<Record<SpellId, number>>, hp: { hp: number; maxHp: number }, onPick: (r: Reward) => void, hands: boolean): void {
    const cards = rewards
      .map((r, i) => {
        const spell = 'spell' in r ? SPELLS[r.spell] : null;
        const kind = r.kind === 'learn' ? 'New spell' : r.kind === 'upgrade' ? 'Empower' : 'Boon';
        const glyph = spell ? spell.glyph : r.kind === 'vigor' ? '❤' : '◆';
        const how = spell ? (spell.gesture ? `<div class="how"><b>Gesture:</b> ${spell.how}</div>` : `<div class="how"><b>How:</b> ${spell.how}</div>`) : '';
        const cost = spell && spell.id !== 'holyWard' ? `<div class="cost">${spell.mana ? `${spell.mana} mana${spell.id === 'mend' ? ' a second' : ''}` : 'free'}</div>` : '';
        const cur = r.kind === 'upgrade' ? `<div class="was">now: ${SPELLS[r.spell].desc(known[r.spell] ?? 1)}</div>` : '';
        return `<button class="reward-card ${spell?.school ?? r.kind}" data-i="${i}" data-gesture>
          <div class="kind">${kind}</div>
          <div class="glyph">${glyph}</div>
          <div class="title">${rewardTitle(r)}</div>
          ${cost}
          <div class="desc">${rewardDesc(r)}</div>
          ${cur}
          ${how}
          <kbd>${i + 1}</kbd>
        </button>`;
      })
      .join('');
    const s = this.mount(
      'reward',
      `<h2 class="title">Spoils of victory</h2>
       <div class="subtitle">choose one · health ${hp.hp}/${hp.maxHp}</div>
       <div class="rewards">${cards}</div>
       <div class="note">${hands ? 'Point at a card and pinch to choose.' : 'Click a card or press 1, 2 or 3.'}</div>`,
    );
    s.querySelectorAll<HTMLElement>('.reward-card').forEach((el) =>
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        onPick(rewards[Number(el.dataset.i)]);
      }),
    );
  }

  /** Short interstitial when a new spell is learned: the gesture to practise. */
  learned(spell: SpellId, level: number, onGo: () => void, hands: boolean): void {
    const d = SPELLS[spell];
    const s = this.mount(
      'learned',
      `<div class="card-encounter">
        <div class="kicker">${level > 1 ? 'Empowered' : 'You have learned'}</div>
        <div class="divider">✦</div>
        <div class="glyph-big">${d.glyph}</div>
        <div class="foe-name">${d.name}${level > 1 ? ' ' + ROMAN[level] : ''}</div>
        <div class="foe-title">${d.desc(level)}</div>
        <div class="foe-meta"><b>${d.gesture ? 'Gesture' : 'How'}:</b> ${d.how}</div>
        <button class="btn primary" id="b-go" data-gesture>Onward</button>
        <div class="note">${hands ? '✋ <b>Hold up an open palm</b> to continue, or press Enter.' : 'Click, or press Enter.'}</div>
      </div>`,
    );
    this.on(s, '#b-go', onGo);
  }

  runOver(won: boolean, stats: { wins: number; spells: SpellId[]; foe: string; time: number }, cb: { again(): void; title(): void }, hands: boolean): void {
    const mins = Math.floor(stats.time / 60), secs = Math.round(stats.time % 60);
    const s = this.mount(
      'runover',
      `<h2 class="title ${won ? 'won' : 'lost'}">${won ? 'The Wyrm is slain' : 'You have fallen'}</h2>
       <div class="subtitle">${won ? 'Castle Ashenmoor is free, and songs will be sung' : `struck down by ${stats.foe}`}</div>
       <div class="stats">
         <div>Foes defeated<b>${stats.wins}</b></div>
         <div>Spells known<b>${stats.spells.length}</b></div>
         <div>Time<b>${mins}:${String(secs).padStart(2, '0')}</b></div>
       </div>
       <div class="spells-known">${stats.spells.map((sp) => `<span title="${SPELLS[sp].name}">${SPELLS[sp].glyph} ${SPELLS[sp].name}</span>`).join('')}</div>
       <div class="row">
         <button class="btn primary" id="b-again" data-gesture>${won ? 'Another run' : 'Try again'}</button>
         <button class="btn" id="b-title" data-gesture>Title</button>
       </div>
       <div class="note">${hands ? 'Point and pinch a button.' : 'Click to choose.'}</div>`,
    );
    this.on(s, '#b-again', cb.again);
    this.on(s, '#b-title', cb.title);
  }

  /** Every spell and its gesture (from the pause menu). */
  guide(known: Partial<Record<SpellId, number>>, onBack: () => void): void {
    const rows = (Object.keys(SPELLS) as SpellId[])
      .map((id) => {
        const d = SPELLS[id];
        const k = known[id];
        return `<div class="guide-row ${k ? '' : 'unknown'}"><span class="glyph">${d.glyph}</span><span><b>${d.name}</b>${k ? '' : ' <i>(not learned)</i>'}<small>${d.how}</small></span><span class="cost">${id === 'holyWard' ? 'passive' : d.mana ? d.mana + (id === 'mend' ? ' mana/s' : ' mana') : 'free'}</span></div>`;
      })
      .join('');
    const s = this.mount(
      'guide',
      `<div class="panel">
        <h2 class="title" style="font-size:28px">Gesture guide</h2>
        <div class="guide-row"><span class="glyph">✋</span><span><b>Ward</b><small>An open palm toward the camera: a shield hangs where your hand is. Cover the marks where bolts will land; dead centre reflects them. Raise it as a blow comes in to parry.</small></span><span class="cost">always</span></div>
        ${rows}
        <div class="row" style="margin-top:18px"><button class="btn small primary" id="b-back" data-gesture>Back</button></div>
      </div>`,
    );
    this.on(s, '#b-back', onBack);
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
        <h2 class="title" style="font-size:28px">Settings</h2>
        <h3>Hands</h3>
        <div class="field"><span>Casting hand</span>${seg('s-hand', ['right', 'left'], settings.handedness)}<span></span></div>
        ${slider('s-sens', 'Pointer sensitivity', 0.6, 1.8, 0.05, settings.aimSensitivity)}
        ${slider('s-ssens', 'Shield sensitivity', 0.5, 2, 0.05, settings.shieldSensitivity)}
        <h3>Gesture thresholds</h3>
        ${slider('s-pon', 'Pinch engage (palm units)', 0.15, 0.6, 0.01, th.pinchOn)}
        ${slider('s-poff', 'Pinch release', 0.2, 0.8, 0.01, th.pinchOff)}
        ${slider('s-ext', 'Finger extended above', 0.4, 0.9, 0.01, th.extend)}
        ${slider('s-curl', 'Finger curled below', 0.1, 0.6, 0.01, th.curl)}
        ${slider('s-hold', 'Pose hold time (ms)', 0, 250, 5, th.holdMs, (v) => v.toFixed(0))}
        ${slider('s-push', 'Gale push growth', 1.05, 1.6, 0.01, th.pushGrowth)}
        ${slider('s-raise', 'Hands raised above (0=top)', 0.1, 0.6, 0.01, th.raisedY)}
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
    bindSlider('s-ssens', (v) => (settings.shieldSensitivity = v));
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
