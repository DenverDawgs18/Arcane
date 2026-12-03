// The duel HUD: foe nameplate and intent, your health and mana, the spellbook, turn banners,
// the ward timing ring, gesture flourishes, floating numbers and tutorial hints.

import type { Duel, DuelEvent } from '../game/duel';
import { PERFECT_WINDOW } from '../game/duel';
import type { Move } from '../game/foes';
import { ACTS } from '../game/foes';
import type { Run } from '../game/run';
import { scale, SPELLS, type SpellId } from '../game/spells';
import { HOLD_TIME, type HoldId, type SpellGestureDetector } from '../input/spellGestures';
import type { InputIntent } from '../input/types';
import type { GameRenderer } from '../render/renderer';

const ROMAN = ['', 'I', 'II', 'III', 'IV'];
const HOLD_NAMES: Record<HoldId, string> = {
  palmsTogether: 'Mending Light',
  fistsTogether: 'Ironbark',
  palmsRaised: 'Starfall',
  meditate: 'Meditate',
};
const HOLD_SPELL: Record<HoldId, SpellId> = { palmsTogether: 'mend', fistsTogether: 'ironbark', palmsRaised: 'starfall', meditate: 'meditate' };

/** Order spells appear in the book (and their 1–9 keys). */
export function spellbookOrder(known: Partial<Record<SpellId, number>>): SpellId[] {
  const order: SpellId[] = ['firebolt', 'meditate', 'flameWave', 'frostLance', 'thunder', 'gale', 'leech', 'starfall', 'sigil', 'ironbark', 'mend'];
  return order.filter((s) => known[s]);
}

export function intentText(m: Move, dmg: number): { icon: string; text: string; cls: string } {
  switch (m.kind) {
    case 'attack': {
      const hits = m.hits && m.hits > 1 ? `×${m.hits}` : '';
      const icon = m.style === 'melee' ? '⚔' : m.style === 'breath' ? '🔥' : '✶';
      return { icon, text: `${m.name} · ${dmg}${hits}`, cls: dmg >= 15 ? 'heavy' : 'attack' };
    }
    case 'guard':
      return { icon: '⛨', text: `${m.name} · guard ${m.amount}`, cls: 'guard' };
    case 'heal':
      return { icon: '✚', text: `${m.name} · heal ${m.amount}`, cls: 'heal' };
    case 'curse':
      return { icon: '☠', text: `${m.name} · ${m.curse === 'weak' ? 'Weakness' : m.curse === 'hex' ? 'Hex' : 'Burn'} (Holy Ward blocks)`, cls: 'curse' };
    case 'charge':
      return { icon: '⚡', text: `${m.name} then ${m.next.name} ${m.next.dmg}${m.next.hits && m.next.hits > 1 ? '×' + m.next.hits : ''}! Interrupt with Thunder or Gale`, cls: 'charge' };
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
  private me: HTMLElement;
  private hp: HTMLElement;
  private hpText: HTMLElement;
  private barrier: HTMLElement;
  private mana: HTMLElement;
  private myStatus: HTMLElement;
  private book: HTMLElement;
  private banner: HTMLElement;
  private flourish: HTMLElement;
  private hint: HTMLElement;
  private hold: HTMLElement;
  private holdBar: HTMLElement;
  private holdLabel: HTMLElement;
  private wardRing: HTMLElement;
  private wardArc: SVGCircleElement;
  private wardWindow: SVGCircleElement;
  private wardLabel: HTMLElement;
  private turnTag: HTMLElement;
  private floats: Float[] = [];
  private bookKey = '';
  private lastFoe = '';
  private hintTimer = 0;
  private flourishTimer = 0;
  private bannerTimer = 0;
  /** Spell clicked in the book (consumed by main). */
  clicked: SpellId | null = null;
  private tmp = { x: 0, y: 0 };
  private lastHint = '';

  constructor(root: HTMLElement) {
    this.root = root;
    root.innerHTML = `
      <div class="path"></div>
      <div class="plate">
        <div class="plate-name"></div>
        <div class="plate-title"></div>
        <div class="bar foe"><i class="fill"></i><i class="guard"></i><span></span></div>
        <div class="statuses foe-status"></div>
        <div class="intent"></div>
      </div>
      <div class="me">
        <div class="turn-tag"></div>
        <div class="bar hp"><i class="fill"></i><i class="barrier"></i><span></span></div>
        <div class="mana"></div>
        <div class="statuses my-status"></div>
      </div>
      <div class="book"></div>
      <div class="banner"></div>
      <div class="flourish"></div>
      <div class="hold"><div class="hold-label"></div><div class="hold-bar"><i></i></div></div>
      <div class="ward-ring">
        <svg viewBox="-60 -60 120 120">
          <circle r="50" class="track"/>
          <circle r="50" class="window" pathLength="100" transform="rotate(-90)"/>
          <circle r="50" class="arc" pathLength="100" transform="rotate(-90)"/>
          <text y="7" text-anchor="middle">⛨</text>
        </svg>
        <div class="ward-label"></div>
      </div>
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
    this.me = q('.me');
    this.hp = q('.bar.hp .fill');
    this.barrier = q('.bar.hp .barrier');
    this.hpText = q('.bar.hp span');
    this.mana = q('.mana');
    this.myStatus = q('.my-status');
    this.book = q('.book');
    this.banner = q('.banner');
    this.flourish = q('.flourish');
    this.hint = q('.hint');
    this.hold = q('.hold');
    this.holdBar = q('.hold-bar i');
    this.holdLabel = q('.hold-label');
    this.wardRing = q('.ward-ring');
    this.wardArc = q<SVGCircleElement>('.ward-ring .arc');
    this.wardWindow = q<SVGCircleElement>('.ward-ring .window');
    this.wardLabel = q('.ward-label');
    this.turnTag = q('.turn-tag');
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
    this.bannerTimer = 2;
  }

  private showFlourish(glyph: string, name: string, cls = ''): void {
    this.flourish.innerHTML = `<b>${glyph}</b><span>${name}</span>`;
    this.flourish.className = `flourish ${cls}`;
    void this.flourish.offsetWidth;
    this.flourish.classList.add('show');
    this.flourishTimer = 1.4;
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
    this.hintTimer = sticky ? Infinity : 4;
  }

  private float(text: string, x: number, y: number, cls: string, life = 1.2): void {
    const el = document.createElement('div');
    el.className = `float ${cls}`;
    el.textContent = text;
    this.root.querySelector('.floats')!.append(el);
    this.floats.push({ el, age: 0, life, x: x + (Math.random() - 0.5) * 40, y, vy: -60 });
  }

  private foeFloat(text: string, cls: string): void {
    // filled in by update() once the renderer has projected the foe
    this.pendingFoe.push([text, cls]);
  }
  private pendingFoe: [string, string][] = [];

  private meFloat(text: string, cls: string): void {
    const r = this.me.getBoundingClientRect();
    this.float(text, r.left + r.width * 0.5, r.top - 10, cls);
  }

  onEvent(ev: DuelEvent, duel: Duel, keyboard: boolean): void {
    const foeName = duel.foe.def.name;
    switch (ev.type) {
      case 'playerTurn':
        this.showBanner('Your Turn', ev.manaGained ? `+${ev.manaGained} mana` : 'cast a spell from your book', 'mine');
        if (duel.tutorial) this.tutorialHint(duel, keyboard);
        break;
      case 'foeTurn':
        this.showBanner(`${foeName}`, keyboard ? 'hold Space to ward' : 'raise an open palm to ward', 'theirs');
        if (duel.tutorial && duel.turn === 1)
          this.setHint(
            keyboard
              ? '<b>Ward!</b> Hold <kbd>Space</kbd> as the blow lands. Press it <i>just</i> before impact, when the ring turns gold, for a <b>Perfect Ward</b>: no damage, and you strike back.'
              : '<b>Ward!</b> Raise an <b>open palm</b> toward the camera as the blow lands. Raise it <i>just</i> before impact, when the ring turns gold, for a <b>Perfect Ward</b>: no damage, and you strike back.',
            true,
          );
        break;
      case 'cast': {
        const d = SPELLS[ev.spell];
        this.showFlourish(d.glyph, `${d.name}${ev.level > 1 ? ' ' + ROMAN[ev.level] : ''}`, d.school);
        break;
      }
      case 'spellImpact':
        if (ev.damage) this.foeFloat(`-${ev.damage}`, 'dmg');
        if (ev.absorbed) this.foeFloat(`⛨ ${ev.absorbed}`, 'guarded');
        if (ev.heal) this.meFloat(`+${ev.heal}`, 'heal');
        if (ev.barrier) this.meFloat(`⛨ +${ev.barrier}`, 'barrier');
        break;
      case 'meditate':
        this.meFloat(`+${ev.mana} mana`, 'mana-f');
        break;
      case 'unknownGesture':
        if (ev.spell) {
          const d = SPELLS[ev.spell];
          this.showFlourish(d.glyph, `${d.name}?`, 'unknown');
          this.setHint(`That is the gesture for <b>${d.name}</b>, but you have not learned it yet. Win duels to learn new spells.`);
        }
        break;
      case 'noMana': {
        const d = SPELLS[ev.spell];
        this.showFlourish('◇', `Not enough mana for ${d.name}`, 'unknown');
        this.setHint(`${d.name} costs <b>${d.mana}</b> mana. ${keyboard ? 'Press the Meditate key' : 'Raise your off-hand <b>fist</b> to your shoulder and hold it'} to <b>Meditate</b> (+3 mana), or cast Firebolt (free).`);
        break;
      }
      case 'notAllowed':
        this.tutorialHint(duel, keyboard);
        break;
      case 'intent':
        break;
      case 'impact': {
        if (ev.curse) {
          if (ev.cursed) this.meFloat(ev.curse === 'weak' ? 'Weakened' : ev.curse === 'hex' ? 'Hexed' : 'Burning', 'curse');
          else this.meFloat('Curse blocked', 'perfect');
          if (ev.cursed && !duel.player.spells.holyWard) this.setHint('Curses pass through an ordinary ward. Learn <b>Holy Ward</b> (ward with both palms) to block them, or cleanse with <b>Mending Light</b>.');
          break;
        }
        if (ev.result === 'perfect') {
          this.showFlourish('⛨', 'Perfect Ward!', 'perfect');
          if (ev.riposte) this.foeFloat(`-${ev.riposte}`, 'dmg riposte');
        } else if (ev.result === 'ward') {
          this.meFloat(ev.damage ? `-${ev.damage} (warded)` : 'Warded', 'warded');
        } else if (ev.damage) this.meFloat(`-${ev.damage}`, 'hurt');
        if (ev.absorbed) this.meFloat(`⛨ ${ev.absorbed}`, 'barrier');
        if (ev.thorns) this.foeFloat(`-${ev.thorns} thorns`, 'dmg');
        if (duel.tutorial && ev.result !== 'perfect' && duel.turn <= 2) this.setHint(ev.result === 'ward' ? 'Warded! Raise your ward a moment <b>later</b>, right as the blow lands, for a Perfect Ward.' : 'Ouch. Next time, ward as the ring closes.');
        else if (duel.tutorial && ev.result === 'perfect') this.setHint('<b>Perfect!</b> No damage, and the foe took the blow instead.');
        break;
      }
      case 'foeGuard':
        this.foeFloat(`⛨ ${ev.amount}`, 'guarded');
        break;
      case 'foeHeal':
        if (ev.amount) this.foeFloat(`+${ev.amount}`, 'heal');
        break;
      case 'foeCharge':
        this.showBanner(`${foeName} gathers power!`, 'interrupt it with Thunderclap or Gale', 'theirs');
        break;
      case 'interrupt':
        this.showFlourish('⚡', 'Interrupted!', 'perfect');
        break;
      case 'foeStunned':
        this.foeFloat('Stunned', 'guarded');
        break;
      case 'burnTick':
        if (ev.who === 'foe') this.foeFloat(`-${ev.amount} 🔥`, 'dmg burn');
        else this.meFloat(`-${ev.amount} 🔥`, 'hurt');
        break;
      case 'victory':
        this.showBanner('Victory', `${foeName} is defeated`, 'victory');
        this.setHint(null);
        break;
      case 'defeat':
        this.showBanner('You have fallen', '', 'defeat');
        this.setHint(null);
        break;
    }
  }

  private tutorialHint(duel: Duel, keyboard: boolean): void {
    if (duel.turn === 1)
      this.setHint(
        keyboard
          ? 'Your turn: take all the time you need. Cast <b>Firebolt</b>: press <kbd>1</kbd> or click it in your spellbook.'
          : 'Your turn: take all the time you need. Cast <b>Firebolt</b>: 🤏 <b>pinch</b> your thumb and index finger together, then <b>let go</b>.',
        true,
      );
    else if (duel.turn === 2)
      this.setHint(
        keyboard
          ? 'Spells cost mana (the blue gems). <b>Meditate</b> restores 3 but uses your turn: press <kbd>2</kbd>.'
          : 'Spells cost mana (the blue gems). <b>Meditate</b> restores 3 but uses your turn: ✊ raise your off-hand <b>fist</b> to shoulder height and hold it.',
        true,
      );
    else this.setHint('Finish it off! Every spell you learn has its own gesture, shown in your spellbook.', false);
  }

  // --- per frame ------------------------------------------------------------------------------

  update(duel: Duel, run: Run | null, intent: InputIntent, det: SpellGestureDetector, renderer: GameRenderer, dt: number, keyboard: boolean): void {
    const f = duel.foe, p = duel.player;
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
    this.foeHpText.textContent = `${f.hp} / ${f.maxHp}${f.guard ? `  ⛨ ${f.guard}` : ''}`;
    const fs: string[] = [];
    if (f.def.armor) fs.push(`<i class="st armor" title="Armour">🛡 ${Math.round(f.def.armor * 100)}%</i>`);
    if (f.burn) fs.push(`<i class="st burn">🔥 ${f.burn}</i>`);
    if (f.weak) fs.push(`<i class="st weak">Weak ${f.weak}</i>`);
    if (f.chill) fs.push(`<i class="st chill">❄ Chilled</i>`);
    if (f.stunned) fs.push(`<i class="st stun">✶ Stunned</i>`);
    this.foeStatus.innerHTML = fs.join('');
    const showIntent = !duel.over && duel.phase !== 'intro' && !f.stunned;
    if (showIntent) {
      const it = intentText(f.intent, duel.intentDamage());
      this.intent.className = `intent ${it.cls}`;
      this.intent.innerHTML = `<b>${it.icon}</b> ${it.text}`;
    } else this.intent.className = 'intent hidden';
    this.plate.classList.toggle('dead', duel.phase === 'victory');

    // player
    this.hp.style.transform = `scaleX(${p.hp / p.maxHp})`;
    this.barrier.style.transform = `scaleX(${Math.min(1, p.barrier / p.maxHp)})`;
    this.hpText.textContent = `${p.hp} / ${p.maxHp}${p.barrier ? `  ⛨ ${p.barrier}` : ''}`;
    this.me.classList.toggle('low', p.hp / p.maxHp < 0.3);
    let gems = '';
    for (let i = 0; i < p.maxMana; i++) gems += `<i class="${i < p.mana ? 'on' : ''}"></i>`;
    this.mana.innerHTML = gems;
    const ms: string[] = [];
    if (p.thorns) ms.push(`<i class="st thorns">🌿 Thorns ${p.thorns}</i>`);
    if (p.burn) ms.push(`<i class="st burn">🔥 ${p.burn}</i>`);
    if (p.weak) ms.push(`<i class="st weak">Weak ${p.weak}</i>`);
    if (p.hex) ms.push(`<i class="st hex">Hexed ${p.hex}</i>`);
    this.myStatus.innerHTML = ms.join('');
    this.turnTag.textContent = duel.phase === 'player' ? 'Your turn' : duel.phase === 'foe' ? 'Defend!' : duel.phase === 'cast' ? 'Casting…' : '';
    this.turnTag.className = `turn-tag ${duel.phase}`;

    // spellbook
    const order = spellbookOrder(p.spells);
    const key = order.map((s) => `${s}${p.spells[s]}`).join(',') + `|${p.mana}|${duel.phase}|${duel.allowed?.join('.') ?? ''}|${keyboard}|${p.spells.holyWard ?? 0}`;
    if (key !== this.bookKey) {
      this.bookKey = key;
      const rows = order.map((s, i) => {
        const d = SPELLS[s];
        const lvl = p.spells[s]!;
        const afford = p.mana >= d.mana;
        const allowed = !duel.allowed || duel.allowed.includes(s);
        const cls = [afford ? '' : 'poor', allowed ? '' : 'locked', duel.allowed?.includes(s) ? 'focus' : ''].join(' ');
        const cost = d.mana ? '<i class="gem"></i>'.repeat(d.mana) : '<em>free</em>';
        return `<div class="spell ${cls} ${d.school}" data-spell="${s}">
          <kbd>${i + 1}</kbd><span class="glyph">${d.glyph}</span>
          <span class="nm">${d.name}${lvl > 1 ? ' ' + ROMAN[lvl] : ''}<small>${d.how}</small></span>
          <span class="cost">${cost}</span></div>`;
      });
      const passive = p.spells.holyWard
        ? `<div class="spell passive holy"><kbd>Q</kbd><span class="glyph">✋✋</span><span class="nm">Holy Ward<small>ward with both palms</small></span><span class="cost"><em>passive</em></span></div>`
        : '';
      const wardRow = `<div class="spell passive ward"><kbd>␣</kbd><span class="glyph">✋</span><span class="nm">Ward<small>${keyboard ? 'hold Space as blows land' : 'open palm toward the camera'}</small></span><span class="cost"><em>foe’s turn</em></span></div>`;
      this.book.innerHTML = `<h4>Spellbook</h4>${rows.join('')}${wardRow}${passive}`;
    }
    this.book.classList.toggle('active', duel.phase === 'player');

    // hold progress (two-hand and off-hand holds)
    let best: HoldId | null = null;
    for (const h of Object.keys(det.holds) as HoldId[]) if (det.holds[h] > 0.08 && (!best || det.holds[h] > det.holds[best])) best = h;
    if (best && duel.phase === 'player' && !keyboard) {
      const known = !!p.spells[HOLD_SPELL[best]];
      this.hold.classList.add('on');
      this.holdLabel.textContent = `${HOLD_NAMES[best]}${known ? '' : ' (not learned)'}  ·  hold ${HOLD_TIME[best].toFixed(1)}s`;
      this.holdBar.style.transform = `scaleX(${det.holds[best]})`;
    } else this.hold.classList.remove('on');

    // ward timing ring
    const imp = duel.nextImpact;
    if (imp && duel.phase === 'foe') {
      const total = imp.at - imp.telegraphAt;
      const left = Math.max(0, imp.at - duel.time);
      const k = 1 - left / total;
      this.wardRing.classList.add('on');
      this.wardRing.classList.toggle('curse', imp.curse);
      this.wardRing.classList.toggle('golden', left <= PERFECT_WINDOW);
      this.wardRing.classList.toggle('up', intent.ward);
      this.wardArc.setAttribute('stroke-dasharray', `${(k * 100).toFixed(1)} 100`);
      const win = (PERFECT_WINDOW / total) * 100;
      this.wardWindow.setAttribute('stroke-dasharray', `0 ${(100 - win).toFixed(1)} ${win.toFixed(1)} 0`);
      this.wardLabel.textContent = imp.curse
        ? p.spells.holyWard ? (keyboard ? 'Q: holy ward!' : 'BOTH palms!') : 'curse incoming'
        : left <= PERFECT_WINDOW ? 'NOW!' : intent.ward ? 'too early…' : 'ward…';
    } else this.wardRing.classList.remove('on');

    // timers
    if (this.hintTimer !== Infinity) {
      this.hintTimer -= dt;
      if (this.hintTimer <= 0 && this.hint.classList.contains('on')) this.hint.classList.remove('on');
    }
    this.flourishTimer -= dt;
    if (this.flourishTimer <= 0) this.flourish.classList.remove('show');
    this.bannerTimer -= dt;

    // floating numbers
    if (this.pendingFoe.length) {
      const ok = renderer.foeScreen('chest', this.tmp);
      for (const [text, cls] of this.pendingFoe) this.float(text, ok ? this.tmp.x : innerWidth / 2, ok ? this.tmp.y - 40 : innerHeight * 0.35, cls);
      this.pendingFoe.length = 0;
    }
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

  /** Small helper for the reward screen: describe a spell's numbers at a level. */
  static spellNumbers(s: SpellId, lvl: number): string {
    const d = SPELLS[s];
    const parts: string[] = [];
    if (d.damage) parts.push(`${scale(d.damage, lvl)} dmg`);
    if (d.burn) parts.push(`burn ${scale(d.burn, lvl)}`);
    if (d.heal) parts.push(`heal ${scale(d.heal, lvl)}`);
    if (d.barrier) parts.push(`barrier ${scale(d.barrier, lvl)}`);
    return parts.join(' · ');
  }
}
