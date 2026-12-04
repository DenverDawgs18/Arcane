// The battle HUD: foe nameplate (with its next move and wind-up), your health and mana, the
// spellbook, banners, spell flourishes, floating numbers and training hints.

import type { Battle, BattleEvent, V2 } from '../game/battle';
import type { Move } from '../game/foes';
import { ACTS } from '../game/foes';
import type { Run } from '../game/run';
import { SPELLS, type SpellId } from '../game/spells';
import { HOLD_TIME, type HoldId, type SpellGestureDetector } from '../input/spellGestures';
import type { InputIntent } from '../input/types';
import type { GameRenderer } from '../render/renderer';

const ROMAN = ['', 'I', 'II', 'III', 'IV'];
/** Holds that cast a spell, shown with a progress bar. */
const HOLD_SPELL: Partial<Record<HoldId, SpellId>> = { fistsTogether: 'ironbark', palmsRaised: 'starfall' };

/** Order spells appear in the book (and their 1–9 keys). */
export function spellbookOrder(known: Partial<Record<SpellId, number>>): SpellId[] {
  const order: SpellId[] = ['firebolt', 'frostLance', 'flameWave', 'lightning', 'sigil', 'grasp', 'gale', 'leech', 'mend', 'ironbark', 'starfall'];
  return order.filter((s) => known[s]);
}

export function intentText(m: Move, dmg: number): { icon: string; text: string; cls: string } {
  switch (m.kind) {
    case 'attack': {
      const hits = m.hits && m.hits > 1 ? `×${m.hits}` : '';
      const icon = m.style === 'melee' ? '⚔' : m.style === 'breath' ? '🔥' : '✶';
      const how = m.style === 'melee' ? 'raise a palm' : m.style === 'breath' ? 'sweep your shield' : 'cover the marks';
      return { icon, text: `${m.name} · ${dmg}${hits} <small>${how}</small>`, cls: dmg >= 15 ? 'heavy' : 'attack' };
    }
    case 'guard':
      return { icon: '⛨', text: `${m.name} · guard`, cls: 'guard' };
    case 'heal':
      return { icon: '✚', text: `${m.name} · heal`, cls: 'heal' };
    case 'curse':
      return { icon: '☠', text: `${m.name} · ${m.curse === 'weak' ? 'Weakness' : m.curse === 'hex' ? 'Hex' : 'Burn'} <small>throw fire at it</small>`, cls: 'curse' };
    case 'charge':
      return { icon: '⚡', text: `${m.name} then ${m.next.name}`, cls: 'charge' };
  }
}

interface Float {
  el: HTMLDivElement;
  age: number;
  life: number;
  x: number;
  y: number;
  vy: number;
}

export class Hud {
  readonly root: HTMLElement;
  private path: HTMLElement;
  private plate: HTMLElement;
  private plateName: HTMLElement;
  private plateTitle: HTMLElement;
  private foeHp: HTMLElement;
  private foeHpText: HTMLElement;
  private foeGuard: HTMLElement;
  private foeStatus: HTMLElement;
  private intent: HTMLElement;
  private intentBar: HTMLElement;
  private breakBox: HTMLElement;
  private breakFill: HTMLElement;
  private breakTime: HTMLElement;
  private me: HTMLElement;
  private hp: HTMLElement;
  private hpText: HTMLElement;
  private barrier: HTMLElement;
  private mana: HTMLElement;
  private manaFill: HTMLElement;
  private manaText: HTMLElement;
  private myStatus: HTMLElement;
  private book: HTMLElement;
  private banner: HTMLElement;
  private flourish: HTMLElement;
  private hint: HTMLElement;
  private hold: HTMLElement;
  private holdBar: HTMLElement;
  private holdLabel: HTMLElement;
  private floats: Float[] = [];
  private bookKey = '';
  private lastFoe = '';
  private hintTimer = 0;
  private flourishTimer = 0;
  /** Spell clicked in the book (consumed by main). */
  clicked: SpellId | null = null;
  private tmp = { x: 0, y: 0 };
  private lastHint = '';
  private pending: { text: string; cls: string; at: V2 | 'foe' | 'me' }[] = [];

  constructor(root: HTMLElement) {
    this.root = root;
    root.innerHTML = `
      <div class="path"></div>
      <div class="plate">
        <div class="plate-name"></div>
        <div class="plate-title"></div>
        <div class="bar foe"><i class="fill"></i><i class="guard"></i><span></span></div>
        <div class="statuses foe-status"></div>
        <div class="intent"><span></span><i class="wind"></i></div>
        <div class="break hidden"><small>Break its focus!</small><div class="bar brk"><i class="fill"></i></div><div class="bar time"><i class="fill"></i></div></div>
      </div>
      <div class="me">
        <div class="bar hp"><i class="fill"></i><i class="barrier"></i><span></span></div>
        <div class="bar mana"><i class="fill"></i><b class="ticks"></b><span></span></div>
        <div class="statuses my-status"></div>
      </div>
      <div class="book"></div>
      <div class="banner"></div>
      <div class="flourish"></div>
      <div class="hold"><div class="hold-label"></div><div class="hold-bar"><i></i></div></div>
      <div class="hint"></div>
      <div class="floats"></div>`;
    const q = <T extends Element = HTMLElement>(s: string) => root.querySelector(s) as unknown as T;
    this.path = q('.path');
    this.plate = q('.plate');
    this.plateName = q('.plate-name');
    this.plateTitle = q('.plate-title');
    this.foeHp = q('.bar.foe .fill');
    this.foeGuard = q('.bar.foe .guard');
    this.foeHpText = q('.bar.foe span');
    this.foeStatus = q('.foe-status');
    this.intent = q('.intent');
    this.intentBar = q('.intent .wind');
    this.breakBox = q('.break');
    this.breakFill = q('.bar.brk .fill');
    this.breakTime = q('.bar.time .fill');
    this.me = q('.me');
    this.hp = q('.bar.hp .fill');
    this.barrier = q('.bar.hp .barrier');
    this.hpText = q('.bar.hp span');
    this.mana = q('.bar.mana');
    this.manaFill = q('.bar.mana .fill');
    this.manaText = q('.bar.mana span');
    this.myStatus = q('.my-status');
    this.book = q('.book');
    this.banner = q('.banner');
    this.flourish = q('.flourish');
    this.hint = q('.hint');
    this.hold = q('.hold');
    this.holdBar = q('.hold-bar i');
    this.holdLabel = q('.hold-label');
    this.book.addEventListener('click', (e) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>('[data-spell]');
      if (el) this.clicked = el.dataset.spell as SpellId;
    });
  }

  show(v: boolean): void {
    this.root.classList.toggle('hidden', !v);
  }

  reset(): void {
    for (const f of this.floats) f.el.remove();
    this.floats = [];
    this.pending = [];
    this.bookKey = '';
    this.lastFoe = '';
    this.hint.classList.remove('on');
    this.lastHint = '';
    this.banner.className = 'banner';
    this.flourish.className = 'flourish';
  }

  // --- event reactions -----------------------------------------------------------------------

  showBanner(text: string, sub = '', cls = ''): void {
    this.banner.innerHTML = `${text}${sub ? `<small>${sub}</small>` : ''}`;
    this.banner.className = `banner ${cls}`;
    void this.banner.offsetWidth;
    this.banner.classList.add('show');
  }

  private showFlourish(glyph: string, name: string, cls = ''): void {
    this.flourish.innerHTML = `<b>${glyph}</b><span>${name}</span>`;
    this.flourish.className = `flourish ${cls}`;
    void this.flourish.offsetWidth;
    this.flourish.classList.add('show');
    this.flourishTimer = 1.2;
  }

  setHint(html: string | null, sticky = false): void {
    if (!html) {
      this.hint.classList.remove('on');
      this.lastHint = '';
      return;
    }
    if (html !== this.lastHint) this.hint.innerHTML = html;
    this.lastHint = html;
    this.hint.classList.add('on');
    this.hintTimer = sticky ? Infinity : 4.5;
  }

  private float(text: string, x: number, y: number, cls: string, life = 1.1): void {
    const el = document.createElement('div');
    el.className = `float ${cls}`;
    el.textContent = text;
    this.root.querySelector('.floats')!.append(el);
    this.floats.push({ el, age: 0, life, x: x + (Math.random() - 0.5) * 30, y, vy: -60 });
  }

  private queue(text: string, cls: string, at: V2 | 'foe' | 'me'): void {
    this.pending.push({ text, cls, at });
  }

  onEvent(ev: BattleEvent, b: Battle, keyboard: boolean): void {
    const foeName = b.foe.def.name;
    switch (ev.type) {
      case 'start':
        if (!b.tutorial) this.setHint(keyboard ? 'Hold the mouse button to gather fire, release to throw. Hold <kbd>Space</kbd> to raise your ward at the mouse.' : 'Pinch to gather fire, let go to throw. Hold up an open palm to ward: cover the marks where bolts will land.');
        break;
      case 'cast': {
        const d = SPELLS[ev.spell];
        this.showFlourish(d.glyph, `${d.name}${ev.level > 1 ? ' ' + ROMAN[ev.level] : ''}`, d.school);
        break;
      }
      case 'foeHit':
        if (ev.damage) this.queue(`-${ev.damage}`, ev.big ? 'dmg big' : 'dmg', ev.spell === 'starfall' || ev.spell === 'lightning' || ev.spell === 'gale' || ev.spell === 'leech' ? 'foe' : ev.at);
        if (ev.absorbed) this.queue(`⛨ ${ev.absorbed}`, 'guarded', 'foe');
        break;
      case 'miss':
        this.queue('miss', 'miss', ev.at);
        break;
      case 'shotDown':
        this.queue('✶', 'shotdown', ev.at);
        if (b.tutorial && b.tutorialStep >= 2) this.setHint('Shot it down! Your fire smashes bolts out of the air.');
        break;
      case 'blocked':
        if (ev.result === 'perfect') {
          this.showFlourish('⛨', ev.shot.kind === 'melee' ? 'Parried!' : 'Reflected!', 'perfect');
        } else this.queue(ev.damage ? `-${ev.damage}` : 'blocked', 'warded', ev.at);
        break;
      case 'hurt':
        this.queue(`-${ev.damage}`, 'hurt', 'me');
        if (ev.absorbed) this.queue(`⛨ ${ev.absorbed}`, 'barrier', 'me');
        if (b.tutorial && b.tutorialStep === 2)
          this.setHint(keyboard ? 'Ouch! Hold <kbd>Space</kbd> and move your shield over the <b>mark</b> before the bolt lands.' : 'Ouch! Hold up an <b>open palm</b> and move the golden shield over the <b>mark</b> before the bolt lands.', true);
        break;
      case 'cursed':
        this.queue(ev.curse === 'weak' ? 'Weakened' : ev.curse === 'hex' ? 'Hexed' : 'Burning', 'curse', 'me');
        if (!b.player.spells.holyWard) this.setHint('Curses pass straight through your ward. <b>Shoot them down</b> with fire before they reach you, or cleanse them with Mending Light.');
        break;
      case 'thorns':
        this.queue(`-${ev.damage} thorns`, 'dmg', 'foe');
        break;
      case 'grab':
        this.showFlourish('🤏', 'Grasp', 'mind');
        break;
      case 'foeGuard':
        this.queue(`⛨ ${ev.amount}`, 'guarded', 'foe');
        break;
      case 'foeHeal':
        if (ev.amount) this.queue(`+${ev.amount}`, 'heal', 'foe');
        break;
      case 'foeCharge':
        this.showBanner(`${foeName} gathers power!`, b.player.spells.lightning || b.player.spells.gale ? 'hit it hard to break it, or Lightning / Gale' : `deal ${ev.need} damage to break it`, 'theirs');
        break;
      case 'interrupt':
        this.showFlourish('⚡', 'Interrupted!', 'perfect');
        break;
      case 'heal':
        this.queue(`+${ev.amount}`, 'heal', 'me');
        break;
      case 'barrier':
        this.queue(`⛨ +${ev.amount}`, 'barrier', 'me');
        break;
      case 'cleanse':
        this.queue('Cleansed', 'heal', 'me');
        break;
      case 'burnTick':
        if (ev.who === 'foe') this.queue(`-${ev.amount} 🔥`, 'dmg burn', 'foe');
        else this.queue(`-${ev.amount} 🔥`, 'hurt', 'me');
        break;
      case 'noMana': {
        const d = SPELLS[ev.spell];
        this.showFlourish('◇', `Not enough mana for ${d.name}`, 'unknown');
        break;
      }
      case 'unknownGesture':
        if (ev.spell) {
          const d = SPELLS[ev.spell];
          this.showFlourish(d.glyph, `${d.name}?`, 'unknown');
          this.setHint(`That is the gesture for <b>${d.name}</b>, but you have not learned it yet. Win battles to learn new spells.`);
        }
        break;
      case 'tutorial':
        this.tutorialHint(ev.step, keyboard);
        break;
      case 'victory':
        this.showBanner('Victory', `${foeName} is defeated`, 'victory');
        this.setHint(null);
        break;
      case 'defeat':
        this.showBanner('You have fallen', '', 'defeat');
        this.setHint(null);
        break;
      default:
        break;
    }
  }

  private tutorialHint(step: number, keyboard: boolean): void {
    const hints = keyboard
      ? [
          'Your <b>mouse</b> is your casting hand: a wisp of light follows it.',
          'Hold the <b>mouse button</b>: a flame gathers. Hold to let it grow, then <b>release</b>: it flies at the effigy by itself. Flick the mouse as you let go to throw it faster.',
          'It throws back! A <b>mark</b> shows where each bolt will land. Hold <kbd>Space</kbd> to raise your ward at the mouse, and cover the mark.',
          'Blocked! Catch a bolt <b>dead centre</b> on your ward to reflect it back at the effigy. You can also knock bolts out of the air with your own fire.',
          'Now finish it off. Every spell you learn has its own gesture, shown in your spellbook.',
        ]
      : [
          'A wisp of light follows your <b>casting hand</b>. Point and move it around.',
          '🤏 <b>Pinch</b> thumb and finger together: a flame gathers. Hold to let it grow, then <b>let go</b>: it flies at the effigy by itself, no aiming needed. A flick as you let go throws it faster.',
          'It throws back! A <b>mark</b> shows where each bolt will land. ✋ Hold up an <b>open palm</b> beside your shoulder (either hand): small movements steer the golden shield over the mark.',
          'Blocked! Catch a bolt <b>dead centre</b> on your shield to reflect it back. You can also knock bolts out of the air with your own fire.',
          'Now finish it off. Every spell you learn has its own gesture, shown in your spellbook.',
        ];
    this.setHint(hints[step] ?? null, step < 4);
  }

  // --- per frame ------------------------------------------------------------------------------

  update(b: Battle, run: Run | null, intent: InputIntent, det: SpellGestureDetector, renderer: GameRenderer, dt: number, keyboard: boolean): void {
    const f = b.foe, p = b.player;
    // path
    if (run && run.current) {
      const cur = run.current;
      const act = ACTS[cur.act];
      const pips = run.path
        .filter((e) => e.act === cur.act)
        .map((e) => `<i class="${e.index < cur.index ? 'done' : e.index === cur.index ? 'now' : ''} ${e.index === 2 ? 'boss' : ''}">${e.index === 2 ? '☠' : '⚔'}</i>`)
        .join('');
      this.path.innerHTML = `<small>Act ${ROMAN[cur.act + 1]}</small><b>${act.name}</b><div class="pips">${pips}</div>`;
    } else this.path.innerHTML = `<small>Training</small><b>The Village Green</b>`;

    // foe plate
    if (this.lastFoe !== f.def.id) {
      this.lastFoe = f.def.id;
      this.plateName.textContent = f.def.name;
      this.plateTitle.textContent = f.def.title;
      this.plate.classList.toggle('boss', !!f.def.boss);
    }
    const hpk = f.hp / f.maxHp;
    this.foeHp.style.transform = `scaleX(${hpk})`;
    this.foeGuard.style.transform = `scaleX(${Math.min(1, f.guard / f.maxHp)})`;
    this.foeHpText.textContent = `${Math.ceil(f.hp)} / ${f.maxHp}${f.guard >= 1 ? `  ⛨ ${Math.ceil(f.guard)}` : ''}`;
    const fs: string[] = [];
    if (f.def.armor) fs.push(`<i class="st armor" title="Armour">🛡 ${Math.round(f.def.armor * 100)}%</i>`);
    if (f.burn >= 1) fs.push(`<i class="st burn">🔥 ${Math.ceil(f.burn)}</i>`);
    if (f.weak > 0) fs.push(`<i class="st weak">Weak</i>`);
    if (f.chill > 0) fs.push(`<i class="st chill">❄ Chilled</i>`);
    if (f.stun > 0) fs.push(`<i class="st stun">✶ Stunned</i>`);
    this.foeStatus.innerHTML = fs.join('');
    const charging = f.charging > 0;
    const showIntent = !b.over && b.phase === 'fight' && f.stun <= 0 && !charging && !(b.tutorial && b.tutorialStep < 2);
    if (showIntent) {
      const it = intentText(f.intent, b.intentDamage());
      const winding = f.state === 'windup';
      this.intent.className = `intent ${it.cls} ${winding ? 'winding' : ''}`;
      const span = this.intent.firstElementChild as HTMLElement;
      const html = `<b>${it.icon}</b> ${it.text}`;
      if (span.innerHTML !== html) span.innerHTML = html;
      this.intentBar.style.transform = `scaleX(${winding ? Math.min(1, f.stateTime / Math.max(0.01, f.windup)) : 0})`;
    } else this.intent.className = 'intent hidden';
    this.breakBox.classList.toggle('hidden', !charging || b.over);
    if (charging) {
      this.breakFill.style.transform = `scaleX(${Math.min(1, f.breakDealt / f.breakNeed)})`;
      this.breakTime.style.transform = `scaleX(${f.charging / f.chargeTotal})`;
    }
    this.plate.classList.toggle('dead', b.phase === 'victory');

    // you
    this.hp.style.transform = `scaleX(${p.hp / p.maxHp})`;
    this.barrier.style.transform = `scaleX(${Math.min(1, p.barrier / p.maxHp)})`;
    this.hpText.textContent = `${Math.ceil(p.hp)} / ${p.maxHp}${p.barrier >= 1 ? `  ⛨ ${Math.ceil(p.barrier)}` : ''}`;
    this.me.classList.toggle('low', p.hp / p.maxHp < 0.3);
    this.manaFill.style.transform = `scaleX(${p.mana / p.maxMana})`;
    this.manaText.textContent = `${Math.floor(p.mana)} / ${p.maxMana}`;
    this.mana.style.setProperty('--segs', String(p.maxMana));
    const ms: string[] = [];
    if (p.thorns) ms.push(`<i class="st thorns">🌿 Thorns ${p.thorns}</i>`);
    if (p.burn >= 1) ms.push(`<i class="st burn">🔥 ${Math.ceil(p.burn)}</i>`);
    if (p.weak > 0) ms.push(`<i class="st weak">Weak ${Math.ceil(p.weak)}s</i>`);
    if (p.hex > 0) ms.push(`<i class="st hex">Hexed ${Math.ceil(p.hex)}s</i>`);
    this.myStatus.innerHTML = ms.join('');

    // spellbook
    const order = spellbookOrder(p.spells);
    const mana = Math.floor(p.mana);
    const key = order.map((s) => `${s}${p.spells[s]}`).join(',') + `|${mana}|${keyboard}|${p.spells.holyWard ?? 0}`;
    if (key !== this.bookKey) {
      this.bookKey = key;
      const rows = order.map((s, i) => {
        const d = SPELLS[s];
        const lvl = p.spells[s]!;
        const afford = p.mana >= d.mana;
        const cost = d.mana ? '<i class="gem"></i>'.repeat(d.mana) + (s === 'mend' ? '<em>/s</em>' : '') : '<em>free</em>';
        const how = keyboard && s === 'firebolt' ? 'hold the mouse button, release to throw' : d.how;
        return `<div class="spell ${afford ? '' : 'poor'} ${d.school}" data-spell="${s}">
          <kbd>${i + 1}</kbd><span class="glyph">${d.glyph}</span>
          <span class="nm">${d.name}${lvl > 1 ? ' ' + ROMAN[lvl] : ''}<small>${how}</small></span>
          <span class="cost">${cost}</span></div>`;
      });
      const wardHow = p.spells.holyWard ? 'blessed: also stops curses' : keyboard ? 'hold Space: a shield at the mouse' : 'open palm: a shield where your hand is';
      const wardRow = `<div class="spell passive ward"><kbd>␣</kbd><span class="glyph">✋</span><span class="nm">Ward<small>${wardHow}</small></span><span class="cost"><em>always</em></span></div>`;
      this.book.innerHTML = `<h4>Spellbook</h4>${rows.join('')}${wardRow}`;
    }
    this.book.classList.toggle('active', b.phase === 'fight');

    // hold progress (Ironbark, Starfall)
    let best: HoldId | null = null;
    for (const h of Object.keys(HOLD_SPELL) as HoldId[]) if (det.holds[h] > 0.08 && (!best || det.holds[h] > det.holds[best])) best = h;
    if (best && !keyboard && b.phase === 'fight') {
      const sp = HOLD_SPELL[best]!;
      const known = !!p.spells[sp];
      this.hold.classList.add('on');
      this.holdLabel.textContent = `${SPELLS[sp].name}${known ? '' : ' (not learned)'}  ·  hold ${HOLD_TIME[best].toFixed(1)}s`;
      this.holdBar.style.transform = `scaleX(${det.holds[best]})`;
    } else this.hold.classList.remove('on');
    void intent;

    // timers
    if (this.hintTimer !== Infinity) {
      this.hintTimer -= dt;
      if (this.hintTimer <= 0 && this.hint.classList.contains('on')) this.hint.classList.remove('on');
    }
    this.flourishTimer -= dt;
    if (this.flourishTimer <= 0) this.flourish.classList.remove('show');

    // floating numbers
    for (const q of this.pending) {
      if (q.at === 'foe') {
        const ok = renderer.foeScreen('chest', this.tmp);
        this.float(q.text, ok ? this.tmp.x : innerWidth / 2, ok ? this.tmp.y - 40 : innerHeight * 0.35, q.cls);
      } else if (q.at === 'me') {
        const r = this.me.getBoundingClientRect();
        this.float(q.text, r.left + r.width * 0.5, r.top - 10, q.cls);
      } else {
        renderer.ndcToPx(q.at, this.tmp);
        this.float(q.text, this.tmp.x, this.tmp.y - 20, q.cls, q.cls === 'shotdown' ? 0.6 : 1.1);
      }
    }
    this.pending.length = 0;
    for (let i = this.floats.length - 1; i >= 0; i--) {
      const fl = this.floats[i];
      fl.age += dt;
      fl.y += fl.vy * dt;
      fl.vy *= Math.exp(-dt * 2.5);
      const a = fl.age < 0.1 ? fl.age / 0.1 : Math.max(0, 1 - (fl.age - fl.life * 0.6) / (fl.life * 0.4));
      const s = fl.age < 0.12 ? 1.4 - fl.age * 3 : 1;
      fl.el.style.transform = `translate(${fl.x.toFixed(1)}px, ${fl.y.toFixed(1)}px) translate(-50%, -50%) scale(${s.toFixed(2)})`;
      fl.el.style.opacity = a.toFixed(2);
      if (fl.age >= fl.life) {
        fl.el.remove();
        this.floats.splice(i, 1);
      }
    }
  }
}
