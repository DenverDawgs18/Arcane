// Every sound is synthesized with the Web Audio API: no asset files.
// A plucked-string-and-frame-drum score in D Dorian, bells, fire, ice, thunder and sword clangs.

import type { BattleEvent } from '../game/battle';
import { SPELLS } from '../game/spells';

const D = 146.83; // D3
const DORIAN = [0, 2, 3, 5, 7, 9, 10];
const note = (deg: number, oct = 0) => {
  const o = Math.floor(deg / 7);
  const d = ((deg % 7) + 7) % 7;
  return D * Math.pow(2, (DORIAN[d] + 12 * (o + oct)) / 12);
};

// Melodic cells (scale degrees) the lute improvises from.
const PHRASES = [
  [0, 2, 4, 3, 2, 1, 0, -1],
  [4, 5, 4, 2, 3, 2, 1, 0],
  [0, 4, 7, 6, 4, 5, 4, 2],
  [2, 3, 4, 2, 1, -1, 0, 0],
];

export type MusicMood = 'calm' | 'duel' | 'tense' | 'off';

export class AudioEngine {
  ctx: AudioContext | null = null;
  private master!: GainNode;
  private sfx!: GainNode;
  private music!: GainNode;
  private reverbSend!: GainNode;
  private noiseBuf!: AudioBuffer;
  private wardGain: GainNode | null = null;
  private droneGain: GainNode | null = null;
  private nextBeat = 0;
  private beat = 0;
  private phrase = PHRASES[0];
  mood: MusicMood = 'calm';
  private volume = 0.8;
  private musicOn = true;

  /** Must be called from a user gesture (click / key). Safe to call repeatedly. */
  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.volume;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    comp.attack.value = 0.004;
    comp.release.value = 0.2;
    this.master.connect(comp).connect(ctx.destination);
    this.sfx = ctx.createGain();
    this.sfx.gain.value = 0.9;
    this.sfx.connect(this.master);
    this.music = ctx.createGain();
    this.music.gain.value = this.musicOn ? 0.45 : 0;
    this.music.connect(this.master);

    // Stone-hall reverb from a generated decaying noise impulse.
    const reverb = ctx.createConvolver();
    const len = Math.floor(ctx.sampleRate * 3);
    const ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.5);
    }
    reverb.buffer = ir;
    this.reverbSend = ctx.createGain();
    this.reverbSend.gain.value = 0.4;
    this.reverbSend.connect(reverb).connect(this.master);

    this.noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const nd = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;

    this.startDrone();
    this.startWardHum();
    this.nextBeat = ctx.currentTime + 0.3;
  }

  setVolume(v: number): void {
    this.volume = v;
    if (this.ctx) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05);
  }

  setMusic(on: boolean): void {
    this.musicOn = on;
    if (this.ctx) this.music.gain.setTargetAtTime(on ? 0.45 : 0, this.ctx.currentTime, 0.3);
  }

  get musicEnabled(): boolean {
    return this.musicOn;
  }

  // --- building blocks ------------------------------------------------------------------------

  private out(wet = 0.3, dest?: AudioNode): AudioNode {
    const g = this.ctx!.createGain();
    g.connect(dest ?? this.sfx);
    if (wet > 0) {
      const s = this.ctx!.createGain();
      s.gain.value = wet;
      g.connect(s).connect(this.reverbSend);
    }
    return g;
  }

  private tone(type: OscillatorType, f0: number, f1: number, dur: number, gain: number, dest: AudioNode, delay = 0, attack = 0.004): void {
    const ctx = this.ctx!;
    const t = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(dest);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  private noise(dur: number, gain: number, filterType: BiquadFilterType, f0: number, f1: number, q: number, dest: AudioNode, delay = 0, attack = 0.005): void {
    const ctx = this.ctx!;
    const t = ctx.currentTime + delay;
    const s = ctx.createBufferSource();
    s.buffer = this.noiseBuf;
    s.playbackRate.value = 0.8 + Math.random() * 0.4;
    const f = ctx.createBiquadFilter();
    f.type = filterType;
    f.Q.value = q;
    f.frequency.setValueAtTime(f0, t);
    f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(g).connect(dest);
    s.start(t, Math.random() * 1.0);
    s.stop(t + dur + 0.05);
  }

  /** A plucked string: bright attack, lowpass that closes as it decays (at absolute time `t`). */
  private pluck(f: number, t: number, gain: number, dest: AudioNode, dur = 1.2, bright = 3000): void {
    const ctx = this.ctx!;
    const g = ctx.createGain();
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.value = 2;
    lp.frequency.setValueAtTime(bright, t);
    lp.frequency.exponentialRampToValueAtTime(Math.max(200, f * 1.5), t + dur * 0.6);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    for (const [type, mul, lvl] of [['sawtooth', 1, 0.5], ['triangle', 2, 0.35], ['sine', 1, 0.6]] as const) {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = f * mul * (1 + (Math.random() - 0.5) * 0.003);
      const og = ctx.createGain();
      og.gain.value = lvl;
      o.connect(og).connect(lp);
      o.start(t);
      o.stop(t + dur + 0.05);
    }
    lp.connect(g).connect(dest);
  }

  /** An inharmonic bell / clang. */
  private bell(f: number, gain: number, dest: AudioNode, delay = 0, dur = 2.5, partials = [1, 2.0, 2.76, 3.42, 5.4]): void {
    partials.forEach((p, i) => this.tone('sine', f * p, f * p, dur / (1 + i * 0.5), gain / (1 + i * 0.7), dest, delay, 0.002));
  }

  private drum(t: number, gain: number, low = true): void {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(low ? 110 : 220, t);
    o.frequency.exponentialRampToValueAtTime(low ? 48 : 120, t + 0.25);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + (low ? 0.45 : 0.18));
    o.connect(g).connect(this.music);
    o.start(t);
    o.stop(t + 0.5);
    // skin slap
    const s = ctx.createBufferSource();
    s.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = low ? 900 : 2200;
    f.Q.value = 1.2;
    const sg = ctx.createGain();
    sg.gain.setValueAtTime(gain * 0.25, t);
    sg.gain.exponentialRampToValueAtTime(0.0001, t + 0.06);
    s.connect(f).connect(sg).connect(this.music);
    s.start(t, Math.random());
    s.stop(t + 0.08);
  }

  // --- continuous layers ----------------------------------------------------------------------

  private startDrone(): void {
    const ctx = this.ctx!;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 500;
    const g = ctx.createGain();
    g.gain.value = 0.0;
    this.droneGain = g;
    for (const [freq, type] of [[D / 2, 'sawtooth'], [D * 0.75, 'sawtooth'], [D / 2 * 1.003, 'triangle']] as const) {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = freq;
      const og = ctx.createGain();
      og.gain.value = 0.05;
      o.connect(og).connect(f);
      o.start();
    }
    // slow swell
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.07;
    const lg = ctx.createGain();
    lg.gain.value = 180;
    lfo.connect(lg).connect(f.frequency);
    lfo.start();
    f.connect(g).connect(this.music);
    const s = ctx.createGain();
    s.gain.value = 0.4;
    g.connect(s).connect(this.reverbSend);
  }

  private startWardHum(): void {
    const ctx = this.ctx!;
    const g = ctx.createGain();
    g.gain.value = 0;
    this.wardGain = g;
    for (const m of [1, 1.5, 2.01]) {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = note(4, 2) * m;
      const og = ctx.createGain();
      og.gain.value = 0.03 / m;
      o.connect(og).connect(g);
      o.start();
    }
    g.connect(this.out(0.6));
  }

  setWard(on: boolean): void {
    if (!this.ctx || !this.wardGain) return;
    this.wardGain.gain.setTargetAtTime(on ? 1 : 0, this.ctx.currentTime, on ? 0.03 : 0.12);
  }

  setMood(m: MusicMood): void {
    this.mood = m;
    if (!this.ctx || !this.droneGain) return;
    this.droneGain.gain.setTargetAtTime(m === 'off' ? 0 : m === 'tense' ? 1.1 : 0.7, this.ctx.currentTime, 0.8);
  }

  /** Schedules music a little ahead. Call every frame. */
  update(): void {
    const ctx = this.ctx;
    if (!ctx || this.mood === 'off') return;
    const bpm = this.mood === 'tense' ? 96 : this.mood === 'duel' ? 84 : 66;
    const step = 60 / bpm / 2; // eighth notes
    while (this.nextBeat < ctx.currentTime + 0.2) {
      const t = this.nextBeat;
      const b = this.beat % 16;
      // lute: phrase notes on most eighths, with rests for breath
      if (b % 8 === 0) this.phrase = PHRASES[Math.floor(Math.random() * PHRASES.length)];
      const deg = this.phrase[b % 8];
      const rest = this.mood === 'calm' ? b % 2 === 1 : b % 8 === 7 && Math.random() < 0.5;
      if (!rest) this.pluck(note(deg, 1), t, 0.09, this.music, this.mood === 'calm' ? 1.6 : 1.0, this.mood === 'tense' ? 2400 : 3200);
      // bass string on downbeats
      if (b % 4 === 0) this.pluck(note(b % 8 === 0 ? 0 : 4, -1), t, 0.12, this.music, 2, 900);
      // frame drum
      if (this.mood !== 'calm') {
        if (b % 8 === 0 || b % 8 === 3) this.drum(t, 0.35, true);
        if (b % 8 === 6 || (this.mood === 'tense' && b % 2 === 1)) this.drum(t, 0.12, false);
      } else if (b === 0) this.drum(t, 0.15, true);
      this.nextBeat += step * (b % 2 === 0 ? 1.08 : 0.92); // a touch of swing
      this.beat++;
    }
  }

  blip(pitch = 1): void {
    if (!this.ctx) return;
    this.pluck(note(4, 1) * pitch, this.ctx.currentTime, 0.12, this.out(0.3), 0.5, 4000);
  }

  chime(): void {
    if (!this.ctx) return;
    const o = this.out(0.6);
    [0, 2, 4, 7].forEach((d, i) => this.bell(note(d, 2), 0.06, o, i * 0.08, 1.8));
  }

  fanfare(): void {
    if (!this.ctx) return;
    const o = this.out(0.5);
    const t = this.ctx.currentTime;
    // a bright major (D Mixolydian-ish) arpeggio on lute + bell
    [0, 4, 7, 12, 16, 19].forEach((s, i) => this.pluck(D * Math.pow(2, (s + 12) / 12), t + i * 0.09, 0.14, o, 1.6));
    this.bell(D * 4, 0.08, o, 0.55, 3);
  }

  toll(): void {
    if (!this.ctx) return;
    const o = this.out(0.8);
    this.bell(D / 2, 0.25, o, 0, 6, [1, 2.0, 2.4, 3.0, 4.2]);
    this.bell(D / 2, 0.15, o, 2.2, 6, [1, 2.0, 2.4, 3.0, 4.2]);
  }

  // --- event sounds ---------------------------------------------------------------------------

  play(ev: BattleEvent): void {
    if (!this.ctx) return;
    const o = this.out(0.3);
    const now = this.ctx.currentTime;
    switch (ev.type) {
      case 'start':
        this.drum(now, 0.5, true);
        this.pluck(note(0, 1), now, 0.1, o, 1.2);
        this.pluck(note(4, 1), now + 0.05, 0.08, o, 1.2);
        break;
      case 'throw':
        if (ev.shot.kind === 'fire') {
          this.noise(0.35, 0.22 + ev.shot.size, 'bandpass', 500, 2600, 0.8, o);
          this.tone('sawtooth', 120, 260, 0.25, 0.04, o);
        } else if (ev.shot.kind === 'reflect') {
          this.tone('sine', note(7, 2), note(7, 3), 0.3, 0.06, o);
        } else if (ev.shot.kind === 'hurl') {
          this.noise(0.3, 0.25, 'bandpass', 300, 2000, 1.5, o);
        }
        break;
      case 'cast':
        this.castSound(ev.spell);
        break;
      case 'foeHit':
        this.impactSound(ev.spell, ev.damage + ev.absorbed);
        break;
      case 'miss':
        this.noise(0.25, 0.08, 'lowpass', 1200, 300, 1, o);
        break;
      case 'shotDown':
        this.noise(0.18, 0.3, 'highpass', 2500, 1200, 1, o);
        this.bell(note(ev.by === 'sigil' ? 4 : 2, 2), 0.05, o, 0, 0.5, [1, 2.3, 3.8]);
        break;
      case 'grab':
        this.tone('sine', note(0, 1), note(7, 1), 0.3, 0.06, this.out(0.6));
        break;
      case 'unknownGesture':
      case 'noMana':
        this.pluck(note(0, -1), now, 0.12, o, 0.25, 600);
        this.pluck(note(1, -1), now + 0.08, 0.1, o, 0.25, 600);
        break;
      case 'foeWindup': {
        const m = ev.move;
        if (m.kind === 'curse') {
          this.tone('sawtooth', note(1, 0), note(1, 0) * 0.94, ev.windup + 0.6, 0.05, this.out(0.6), 0, 0.2);
        } else if (m.kind === 'attack') {
          const f = m.style === 'melee' ? note(0, -1) : note(2, -1);
          this.tone('sawtooth', f, f * 1.06, ev.windup + 0.2, 0.04, this.out(0.3), 0, ev.windup * 0.8);
        }
        break;
      }
      case 'foeShot':
        if (ev.shot.kind === 'ember') this.noise(0.15, 0.06, 'bandpass', 1800, 900, 1, o);
        else if (ev.shot.kind !== 'melee') this.noise(0.3, 0.12, 'bandpass', 700, 1600, 1.5, o);
        break;
      case 'lunge':
        this.noise(0.3, 0.12, 'bandpass', 600, 300, 1, o, ev.travel * 0.6);
        break;
      case 'blocked':
        if (ev.result === 'perfect') {
          this.bell(note(4, 2), 0.16, this.out(0.6), 0, 1.6, [1, 2.4, 3.9, 5.3]);
          this.noise(0.15, 0.25, 'highpass', 6000, 3000, 0.7, o);
          this.tone('sine', note(7, 2), note(7, 3), 0.4, 0.06, o, 0.05);
        } else {
          this.bell(note(0, 1) * 1.07, 0.12, this.out(0.4), 0, 0.6, [1, 2.3, 3.7, 4.9]);
          this.noise(0.1, 0.25, 'bandpass', 2500, 1200, 2, o);
        }
        break;
      case 'hurt':
        this.tone('sine', 120, 40, 0.35, 0.3 + Math.min(0.3, ev.damage / 30), o);
        this.noise(0.25, 0.35, 'lowpass', 1500, 200, 1, o);
        break;
      case 'cursed':
        this.tone('sawtooth', 220, 70, 0.8, 0.12, this.out(0.5));
        break;
      case 'thorns':
        this.noise(0.2, 0.2, 'bandpass', 900, 500, 3, o);
        break;
      case 'foeGuard':
        this.tone('square', 180, 160, 0.12, 0.1, o);
        this.bell(note(0, 0), 0.06, o, 0.02, 0.5, [1, 2.2, 3.1]);
        break;
      case 'foeHeal':
        for (let i = 0; i < 5; i++) this.tone('sine', 300 + i * 60, 500 + i * 90, 0.18, 0.05, o, i * 0.08);
        break;
      case 'foeCharge':
        this.tone('sawtooth', 50, 110, ev.time, 0.15, this.out(0.5), 0, ev.time * 0.8);
        this.noise(ev.time, 0.12, 'lowpass', 200, 800, 2, o, 0, ev.time * 0.8);
        break;
      case 'interrupt':
        this.noise(0.2, 0.4, 'highpass', 3000, 1500, 1, o);
        this.bell(note(5, 2), 0.1, o, 0.02, 1);
        break;
      case 'heal':
        this.tone('sine', note(4, 2), note(4, 2), 0.4, 0.03, this.out(0.7));
        break;
      case 'burnTick':
        this.noise(0.4, 0.12, 'bandpass', 2000, 900, 0.8, o);
        break;
      case 'tutorial':
        this.pluck(note(4, 1), now, 0.08, o, 0.8);
        break;
      case 'victory':
        this.fanfare();
        break;
      case 'defeat':
        this.toll();
        break;
      default:
        break;
    }
  }

  private castSound(spell: keyof typeof SPELLS): void {
    const o = this.out(0.35);
    const school = SPELLS[spell].school;
    switch (school) {
      case 'fire':
        this.noise(0.5, 0.35, 'bandpass', 600, 2500, 0.8, o);
        this.tone('sawtooth', 110, 220, 0.4, 0.06, o);
        break;
      case 'frost':
        this.tone('sine', 2400, 3600, 0.25, 0.08, o);
        this.noise(0.3, 0.2, 'highpass', 5000, 8000, 1, o);
        break;
      case 'storm':
        this.noise(0.35, 0.25, 'lowpass', 300, 1200, 1, o);
        break;
      case 'ward':
      case 'holy':
        [0, 4, 7].forEach((d, i) => this.bell(note(d, 2), 0.05, this.out(0.6), i * 0.07, 1.2));
        break;
      case 'life':
        [0, 2, 4, 7].forEach((d, i) => this.tone('sine', note(d, 1), note(d, 1), 1.2, 0.05, this.out(0.7), i * 0.06, 0.2));
        break;
      case 'nature':
        this.tone('sawtooth', 70, 55, 0.7, 0.12, o, 0, 0.1);
        this.noise(0.6, 0.15, 'bandpass', 300, 200, 4, o);
        break;
      case 'wind':
        this.noise(0.6, 0.35, 'bandpass', 400, 3000, 2, o, 0, 0.15);
        break;
      case 'blood':
        this.tone('sine', 300, 120, 0.9, 0.1, o, 0, 0.1);
        this.tone('sine', 306, 118, 0.9, 0.08, o, 0, 0.1);
        break;
      case 'star':
        [7, 9, 11, 14].forEach((d, i) => this.bell(note(d, 1), 0.05, this.out(0.7), i * 0.12, 1.5));
        break;
      case 'mind':
        this.tone('sine', note(0, 1), note(0, 1), 1.2, 0.06, this.out(0.7), 0, 0.3);
        break;
    }
  }

  private impactSound(spell: keyof typeof SPELLS, dealt: number): void {
    const o = this.out(0.3);
    const big = Math.min(1.5, 0.6 + dealt / 15);
    switch (spell) {
      case 'firebolt':
      case 'flameWave':
        this.tone('sine', 90, 40, 0.4, 0.4 * big, o);
        this.noise(0.6, 0.3 * big, 'lowpass', 3000, 300, 0.7, o);
        break;
      case 'frostLance':
        this.noise(0.2, 0.3, 'highpass', 4000, 2000, 1, o);
        this.bell(note(4, 3), 0.05, o, 0, 0.6, [1, 1.4, 2.2, 3.3]);
        break;
      case 'lightning':
        this.noise(0.08, 0.6, 'highpass', 3000, 1500, 0.7, o);
        this.noise(1.8, 0.5, 'lowpass', 700, 60, 1, this.out(0.6), 0.03);
        this.tone('sine', 60, 30, 1.0, 0.4, o);
        break;
      case 'gale':
        this.noise(0.4, 0.3, 'bandpass', 1800, 500, 1.5, o);
        break;
      case 'leech':
        this.tone('sine', 200, 400, 0.5, 0.1, o);
        break;
      case 'starfall':
        for (let i = 0; i < 5; i++) {
          this.tone('sine', 80, 35, 0.4, 0.3, o, i * 0.12);
          this.noise(0.4, 0.2, 'lowpass', 2000, 200, 1, o, i * 0.12);
        }
        break;
      case 'sigil':
        this.bell(note(0, 2), 0.1, this.out(0.7), 0, 2.5);
        break;
      case 'mend':
        this.bell(note(4, 2), 0.06, this.out(0.8), 0, 2.5, [1, 2, 3]);
        break;
      case 'ironbark':
        this.tone('square', 90, 60, 0.3, 0.08, o);
        this.noise(0.3, 0.2, 'bandpass', 400, 250, 3, o);
        break;
      default:
        break;
    }
  }
}
