// Every sound is synthesized with the Web Audio API: no asset files.

import type { GameEvent } from '../game/types';

export class AudioEngine {
  ctx: AudioContext | null = null;
  private master!: GainNode;
  private sfx!: GainNode;
  private music!: GainNode;
  private reverb!: ConvolverNode;
  private reverbSend!: GainNode;
  private noiseBuf!: AudioBuffer;
  private shieldGain: GainNode | null = null;
  private shieldFilter: BiquadFilterNode | null = null;
  private chargeOsc: OscillatorNode | null = null;
  private chargeGain: GainNode | null = null;
  private droneFilter: BiquadFilterNode | null = null;
  private nextPulse = 0;
  private pulseStep = 0;
  intensity = 0.2;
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
    this.music.gain.value = 0.5;
    this.music.connect(this.master);

    // Reverb from a generated decaying noise impulse.
    this.reverb = ctx.createConvolver();
    const len = Math.floor(ctx.sampleRate * 2.4);
    const ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2);
    }
    this.reverb.buffer = ir;
    this.reverbSend = ctx.createGain();
    this.reverbSend.gain.value = 0.35;
    this.reverbSend.connect(this.reverb).connect(this.master);

    this.noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const nd = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;

    this.startDrone();
    this.startShieldHum();
    this.nextPulse = ctx.currentTime + 0.5;
  }

  setVolume(v: number): void {
    this.volume = v;
    if (this.ctx) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05);
  }

  setMusic(on: boolean): void {
    this.musicOn = on;
    if (this.ctx) this.music.gain.setTargetAtTime(on ? 0.5 : 0, this.ctx.currentTime, 0.3);
  }

  // --- building blocks ------------------------------------------------------------------------

  private out(wet = 0.3): AudioNode {
    const g = this.ctx!.createGain();
    g.connect(this.sfx);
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

  private noise(dur: number, gain: number, filterType: BiquadFilterType, f0: number, f1: number, q: number, dest: AudioNode, delay = 0): void {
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
    g.gain.exponentialRampToValueAtTime(gain, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(g).connect(dest);
    s.start(t, Math.random() * 0.5);
    s.stop(t + dur + 0.05);
  }

  // --- continuous layers ----------------------------------------------------------------------

  private startDrone(): void {
    const ctx = this.ctx!;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 320;
    f.Q.value = 3;
    this.droneFilter = f;
    const g = ctx.createGain();
    g.gain.value = 0.16;
    f.connect(g).connect(this.music);
    const s = ctx.createGain();
    s.gain.value = 0.5;
    g.connect(s).connect(this.reverbSend);
    for (const [freq, type, det] of [[55, 'sawtooth', 0], [55, 'sawtooth', 7], [82.4, 'triangle', -4], [110, 'sine', 3]] as const) {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = freq;
      o.detune.value = det;
      o.connect(f);
      o.start();
    }
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.07;
    const lg = ctx.createGain();
    lg.gain.value = 140;
    lfo.connect(lg).connect(f.frequency);
    lfo.start();
  }

  private startShieldHum(): void {
    const ctx = this.ctx!;
    this.shieldGain = ctx.createGain();
    this.shieldGain.gain.value = 0;
    this.shieldFilter = ctx.createBiquadFilter();
    this.shieldFilter.type = 'bandpass';
    this.shieldFilter.frequency.value = 600;
    this.shieldFilter.Q.value = 2;
    this.shieldFilter.connect(this.shieldGain).connect(this.sfx);
    for (const [f, d] of [[110, -8], [110, 8], [220, 0], [331, 5]] as const) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f;
      o.detune.value = d;
      o.connect(this.shieldFilter);
      o.start();
    }
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 6;
    const lg = ctx.createGain();
    lg.gain.value = 180;
    lfo.connect(lg).connect(this.shieldFilter.frequency);
    lfo.start();
  }

  setShield(on: boolean): void {
    if (!this.ctx || !this.shieldGain) return;
    this.shieldGain.gain.setTargetAtTime(on ? 0.11 : 0, this.ctx.currentTime, on ? 0.03 : 0.08);
  }

  private startCharge(): void {
    const ctx = this.ctx!;
    this.stopCharge();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 900;
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(110, ctx.currentTime);
    o.frequency.exponentialRampToValueAtTime(440, ctx.currentTime + 0.85);
    f.frequency.exponentialRampToValueAtTime(3200, ctx.currentTime + 0.85);
    g.gain.setValueAtTime(0.0001, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.07, ctx.currentTime + 0.15);
    o.connect(f).connect(g).connect(this.out(0.4));
    o.start();
    this.chargeOsc = o;
    this.chargeGain = g;
  }

  private stopCharge(): void {
    if (!this.ctx || !this.chargeOsc || !this.chargeGain) return;
    const t = this.ctx.currentTime;
    this.chargeGain.gain.cancelScheduledValues(t);
    this.chargeGain.gain.setTargetAtTime(0.0001, t, 0.03);
    this.chargeOsc.stop(t + 0.2);
    this.chargeOsc = null;
    this.chargeGain = null;
  }

  /** Music clock: a heartbeat-like pulse whose tempo follows game intensity. */
  update(): void {
    const ctx = this.ctx;
    if (!ctx || !this.musicOn) return;
    const now = ctx.currentTime;
    if (this.droneFilter) this.droneFilter.frequency.setTargetAtTime(260 + this.intensity * 700, now, 0.5);
    const interval = 60 / (70 + this.intensity * 80) / 2; // eighth notes, 70 → 150 bpm
    while (this.nextPulse < now + 0.12) {
      const t = this.nextPulse;
      const step = this.pulseStep++ % 8;
      if (step % 2 === 0) this.kick(t, step === 0 ? 0.5 : 0.32);
      if (this.intensity > 0.45 && step % 2 === 1) this.hat(t, 0.04 + this.intensity * 0.05);
      if (step === 0 || (step === 4 && this.intensity > 0.6)) this.bass(t, [55, 55, 65.4, 49][(this.pulseStep >> 3) % 4]);
      this.nextPulse += interval;
    }
    if (this.nextPulse < now - 0.5) this.nextPulse = now + 0.05;
  }

  private kick(t: number, gain: number): void {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.setValueAtTime(120, t);
    o.frequency.exponentialRampToValueAtTime(38, t + 0.18);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain * (0.5 + this.intensity * 0.6), t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
    o.connect(g).connect(this.music);
    o.start(t);
    o.stop(t + 0.35);
  }

  private hat(t: number, gain: number): void {
    const ctx = this.ctx!;
    const s = ctx.createBufferSource();
    s.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = 'highpass';
    f.frequency.value = 7000;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
    s.connect(f).connect(g).connect(this.music);
    s.start(t, Math.random() * 0.5);
    s.stop(t + 0.06);
  }

  private bass(t: number, f: number): void {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    const fl = ctx.createBiquadFilter();
    const g = ctx.createGain();
    o.type = 'sawtooth';
    o.frequency.value = f;
    fl.type = 'lowpass';
    fl.frequency.setValueAtTime(200 + this.intensity * 900, t);
    fl.frequency.exponentialRampToValueAtTime(90, t + 0.5);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.12, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.6);
    o.connect(fl).connect(g).connect(this.music);
    o.start(t);
    o.stop(t + 0.65);
  }

  // --- one-shots ------------------------------------------------------------------------------

  /** UI blip: confirms that a gesture was recognized. */
  blip(pitch = 1): void {
    if (!this.ctx) return;
    this.tone('sine', 880 * pitch, 1320 * pitch, 0.08, 0.06, this.out(0.2));
  }

  play(ev: GameEvent): void {
    if (!this.ctx) return;
    switch (ev.type) {
      case 'fire':
        if (ev.charged) {
          this.stopCharge();
          const o = this.out(0.5);
          this.tone('sawtooth', 220, 55, 0.6, 0.22 * (0.6 + ev.power * 0.4), o);
          this.tone('square', 880, 110, 0.35, 0.06, o);
          this.noise(0.5, 0.25, 'bandpass', 3000, 300, 1.5, o);
        } else {
          const o = this.out(0.25);
          const p = 0.95 + Math.random() * 0.1;
          this.tone('triangle', 1100 * p, 420 * p, 0.13, 0.13, o);
          this.tone('sine', 2200 * p, 1600 * p, 0.06, 0.05, o);
          this.noise(0.09, 0.08, 'highpass', 5000, 2000, 0.7, o);
        }
        break;
      case 'chargeStart':
        this.startCharge();
        break;
      case 'chargeFull':
        this.tone('sine', 1760, 1760, 0.18, 0.08, this.out(0.5));
        this.tone('sine', 2637, 2637, 0.25, 0.05, this.out(0.5), 0.06);
        break;
      case 'hit':
        this.noise(0.08, ev.weak ? 0.3 : 0.18, 'bandpass', 2400, 900, 2, this.out(0.15));
        if (ev.weak) this.tone('square', 1320, 1980, 0.1, 0.06, this.out(0.3));
        break;
      case 'deflect':
        this.tone('square', 2600, 1900, 0.06, 0.05, this.out(0.3));
        this.tone('sine', 3900, 3400, 0.12, 0.04, this.out(0.4));
        break;
      case 'armorBreak':
        this.noise(0.4, 0.4, 'lowpass', 4000, 200, 1, this.out(0.4));
        this.tone('square', 300, 80, 0.3, 0.12, this.out(0.3));
        break;
      case 'kill': {
        const o = this.out(0.35);
        const big = ev.kind === 'tank' || ev.kind === 'boss';
        const base = ev.kind === 'drone' ? 660 : ev.kind === 'splitter' ? 520 : ev.kind === 'caster' ? 440 : 220;
        const m = Math.min(8, ev.multiplier);
        const p = Math.pow(2, (m - 1) / 12); // rises a semitone per multiplier step
        this.tone('square', base * p, base * 0.25 * p, big ? 0.5 : 0.22, 0.09, o);
        this.tone('sine', base * 2 * p, base * 3 * p, 0.12, 0.06, o, 0.02);
        this.noise(big ? 0.6 : 0.25, big ? 0.4 : 0.22, 'lowpass', 6000, 150, 0.8, o);
        this.tone('sine', 90, 35, big ? 0.5 : 0.2, big ? 0.5 : 0.25, o);
        break;
      }
      case 'orbShot':
        this.tone('triangle', 900, 300, 0.1, 0.07, this.out(0.2));
        break;
      case 'enemyTelegraph':
        this.tone('sine', 300, 900, 0.8, 0.04, this.out(0.5));
        break;
      case 'enemyFire':
        this.tone('sawtooth', ev.big ? 200 : 400, ev.big ? 120 : 220, 0.25, 0.05, this.out(0.4));
        break;
      case 'block':
        this.tone('sine', 1500, 1200, 0.25, 0.14, this.out(0.5));
        this.tone('triangle', 3000, 2400, 0.15, 0.06, this.out(0.5));
        this.noise(0.12, 0.12, 'bandpass', 2000, 4000, 3, this.out(0.2));
        break;
      case 'playerHit':
        this.tone('sawtooth', 160, 40, 0.4, 0.3, this.out(0.2));
        this.noise(0.35, 0.4, 'lowpass', 1500, 100, 1, this.out(0.2));
        break;
      case 'shieldUp':
        this.setShield(true);
        this.tone('sine', 300, 600, 0.15, 0.08, this.out(0.4));
        break;
      case 'shieldDown':
        this.setShield(false);
        break;
      case 'shieldEmpty':
        this.tone('square', 300, 150, 0.2, 0.06, this.out(0.2));
        break;
      case 'focusStart':
        this.tone('sine', 220, 440, 0.4, 0.06, this.out(0.6));
        this.tone('sine', 330, 660, 0.4, 0.04, this.out(0.6), 0.08);
        break;
      case 'shockwave': {
        const o = this.out(0.7);
        this.tone('sine', 120, 25, 1.4, 0.7, o);
        this.tone('sawtooth', 600, 40, 1.0, 0.18, o);
        this.noise(1.4, 0.6, 'lowpass', 8000, 80, 0.7, o);
        break;
      }
      case 'shockwaveDenied':
        this.tone('square', 220, 200, 0.12, 0.05, this.out(0.1));
        this.tone('square', 180, 160, 0.12, 0.05, this.out(0.1), 0.1);
        break;
      case 'comboUp':
        this.tone('triangle', 660 * Math.pow(2, (ev.multiplier - 2) / 12), 990 * Math.pow(2, (ev.multiplier - 2) / 12), 0.15, 0.08, this.out(0.4));
        break;
      case 'comboLost':
        this.tone('triangle', 500, 200, 0.3, 0.06, this.out(0.3));
        break;
      case 'waveStart':
        for (let i = 0; i < 3; i++) this.tone('triangle', 440 * [1, 1.26, 1.5][i], 440 * [1, 1.26, 1.5][i], 0.4, 0.07, this.out(0.6), i * 0.09);
        break;
      case 'waveCleared':
        for (let i = 0; i < 4; i++) this.tone('sine', 523 * [1, 1.26, 1.5, 2][i], 523 * [1, 1.26, 1.5, 2][i], 0.5, 0.07, this.out(0.6), i * 0.08);
        break;
      case 'bossIntro':
        this.tone('sawtooth', 55, 50, 3, 0.25, this.out(0.8));
        this.tone('sawtooth', 58, 52, 3, 0.2, this.out(0.8));
        this.noise(3, 0.15, 'lowpass', 200, 2000, 4, this.out(0.8));
        break;
      case 'bossTelegraph':
        for (let i = 0; i < 3; i++) this.tone('square', 880, 660, 0.18, 0.07, this.out(0.4), i * 0.25);
        break;
      case 'bossExpose':
        this.tone('sine', 660, 1320, 0.4, 0.1, this.out(0.6));
        break;
      case 'bossSummon':
        this.tone('sawtooth', 200, 600, 0.6, 0.08, this.out(0.6));
        break;
      case 'bossDefeated':
        this.tone('sine', 80, 20, 2.5, 0.8, this.out(0.8));
        this.noise(2.5, 0.6, 'lowpass', 6000, 60, 0.7, this.out(0.8));
        for (let i = 0; i < 5; i++) this.tone('triangle', 523 * Math.pow(2, i / 4), 523 * Math.pow(2, i / 4), 0.6, 0.06, this.out(0.8), 0.6 + i * 0.12);
        break;
      case 'tutorialStep':
        this.tone('sine', 784, 1175, 0.25, 0.08, this.out(0.6));
        break;
      case 'gameOver':
        this.stopCharge();
        this.setShield(false);
        for (let i = 0; i < 4; i++) this.tone('sawtooth', 220 / Math.pow(1.19, i), 200 / Math.pow(1.19, i), 0.5, 0.1, this.out(0.7), i * 0.22);
        break;
      default:
        break;
    }
  }

  cancelCharge(): void {
    this.stopCharge();
  }
}
