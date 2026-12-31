// Music and sound effects, all made with the Web Audio API, so the game ships no audio files.
// The music is a slow, quiet loop: soft chords, a bass note, and a few plucked notes on top.

import type { KeyValueStore } from '../sim/save';

const KEY = 'eleventowers.sound.v1';

export type Sfx = 'tap' | 'place' | 'deny' | 'undo' | 'demolish' | 'movein' | 'moveout' | 'notice' | 'unlock' | 'grant' | 'day' | 'topped' | 'photo' | 'raise' | 'stamp' | 'crate';

const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

/** Four bars that loop: F major 7, G6, E minor 7, A minor 7. */
const CHORDS = [
  { bass: 41, pad: [53, 57, 60, 64] },
  { bass: 43, pad: [55, 59, 62, 64] },
  { bass: 40, pad: [52, 55, 59, 62] },
  { bass: 45, pad: [57, 60, 64, 67] },
];
/** Notes the melody wanders over; they sit well on every chord above. */
const MELODY = [69, 72, 74, 76, 79, 81, 84];
/** Seconds per half-beat. */
const STEP = 60 / 66 / 2;
const STEPS_PER_CHORD = 16;

export class Sound {
  musicOn = true;
  sfxOn = true;

  private ctx: AudioContext | null = null;
  private musicBus!: GainNode;
  private sfxBus!: GainNode;
  private tone!: BiquadFilterNode;
  private pluckBus!: GainNode;
  private noise!: AudioBuffer;
  private timer = 0;
  private nextStep = 0;
  private step = 0;
  private melodyAt = 3;
  private lastPlayed = new Map<Sfx, number>();

  constructor(private store: KeyValueStore) {
    try {
      const saved = JSON.parse(store.getItem(KEY) ?? '{}') as { music?: boolean; sfx?: boolean };
      this.musicOn = saved.music !== false;
      this.sfxOn = saved.sfx !== false;
    } catch {
      // Keep the defaults.
    }
  }

  /** Browsers only allow sound after a tap or key press, so call this on each one. */
  wake(): void {
    if (!this.ctx) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      this.build(new Ctor());
    }
    if (this.ctx!.state === 'suspended' && !document.hidden) void this.ctx!.resume();
    this.syncMusic();
  }

  /** Goes silent while the page is in the background. */
  setHidden(hidden: boolean): void {
    if (!this.ctx) return;
    if (hidden) void this.ctx.suspend();
    else void this.ctx.resume();
  }

  setMusic(on: boolean): void {
    this.musicOn = on;
    this.savePrefs();
    this.syncMusic();
  }

  setSfx(on: boolean): void {
    this.sfxOn = on;
    this.savePrefs();
  }

  /** Warmer and brighter by day, softer at night. 0 is night, 1 is full day. */
  setDaylight(amount: number): void {
    if (!this.ctx) return;
    this.tone.frequency.setTargetAtTime(750 + 1050 * amount, this.ctx.currentTime, 2);
  }

  play(name: Sfx, delay = 0): void {
    const ctx = this.ctx;
    if (!ctx || !this.sfxOn || ctx.state !== 'running') return;
    const at = ctx.currentTime + delay;
    // The same sound asked for many times at once plays once.
    if (at - (this.lastPlayed.get(name) ?? -1) < 0.06) return;
    this.lastPlayed.set(name, at);
    switch (name) {
      case 'tap':
        this.blip(620, at, 0.05, 0.05);
        break;
      case 'place':
        this.blip(190, at, 0.14, 0.3, 'sine', 85);
        this.thud(at, 0.07, 0.16, 900);
        this.blip(540, at + 0.02, 0.07, 0.05, 'triangle');
        break;
      case 'deny':
        this.blip(196, at, 0.14, 0.12, 'triangle', 150);
        break;
      case 'undo':
        this.blip(520, at, 0.12, 0.08, 'sine', 330);
        break;
      case 'demolish':
        this.thud(at, 0.32, 0.3, 420);
        this.blip(110, at, 0.28, 0.28, 'sine', 48);
        break;
      case 'movein':
        this.blip(hz(76), at, 0.22, 0.1);
        this.blip(hz(81), at + 0.13, 0.34, 0.1);
        break;
      case 'moveout':
        this.blip(hz(69), at, 0.24, 0.09);
        this.blip(hz(64), at + 0.16, 0.4, 0.09);
        break;
      case 'notice':
        this.blip(hz(76), at, 0.26, 0.07, 'triangle');
        this.blip(hz(72), at + 0.2, 0.42, 0.07, 'triangle');
        break;
      case 'unlock':
        [72, 76, 79, 84].forEach((n, i) => this.blip(hz(n), at + i * 0.085, 0.5, 0.08));
        break;
      case 'grant':
        [83, 88, 92].forEach((n, i) => this.blip(hz(n), at + i * 0.07, 0.16, 0.06, 'triangle'));
        break;
      case 'day':
        this.blip(hz(79), at, 1.6, 0.07);
        this.blip(hz(91), at, 1.0, 0.025);
        break;
      case 'photo':
        // A camera shutter, then a small chime.
        this.thud(at, 0.04, 0.12, 2600);
        this.thud(at + 0.09, 0.05, 0.1, 1800);
        [79, 86, 91].forEach((n, i) => this.blip(hz(n), at + 0.24 + i * 0.1, 0.5, 0.06));
        break;
      case 'stamp':
        // A rubber stamp, then a coin.
        this.thud(at, 0.09, 0.3, 700);
        this.blip(150, at, 0.1, 0.22, 'sine', 80);
        [88, 93].forEach((n, i) => this.blip(hz(n), at + 0.22 + i * 0.08, 0.28, 0.06, 'triangle'));
        break;
      case 'crate':
        // A lid creaks up, then a short fanfare.
        this.thud(at, 0.2, 0.2, 500);
        this.blip(130, at, 0.35, 0.08, 'triangle', 240);
        [67, 72, 76, 79, 84].forEach((n, i) => this.blip(hz(n), at + 0.4 + i * 0.11, i === 4 ? 1.3 : 0.28, 0.09, 'triangle'));
        break;
      case 'raise':
        // Something heavy on the move for two seconds, then a warm chord as the lights come on.
        for (let i = 0; i < 9; i++) this.thud(at + i * 0.22, 0.34, 0.14, 170 + i * 14);
        this.blip(46, at, 2.1, 0.16, 'sine', 92);
        [60, 64, 67, 72, 76].forEach((n, i) => this.blip(hz(n), at + 1.9 + i * 0.09, 1.7, 0.07, 'triangle'));
        break;
      case 'topped':
        [72, 76, 79, 84, 88].forEach((n, i) => this.blip(hz(n), at + i * 0.12, i === 4 ? 1.4 : 0.3, 0.1, 'triangle'));
        break;
    }
  }

  // ---------- set-up ----------

  private build(ctx: AudioContext): void {
    this.ctx = ctx;
    const master = ctx.createGain();
    master.gain.value = 0.9;
    master.connect(ctx.destination);

    this.sfxBus = ctx.createGain();
    this.sfxBus.gain.value = 0.9;
    this.sfxBus.connect(master);

    this.musicBus = ctx.createGain();
    this.musicBus.gain.value = 0;
    this.musicBus.connect(master);

    this.tone = ctx.createBiquadFilter();
    this.tone.type = 'lowpass';
    this.tone.frequency.value = 1800;
    this.tone.connect(this.musicBus);

    // Plucked notes get a quiet echo for a sense of space.
    this.pluckBus = ctx.createGain();
    const echo = ctx.createDelay(1);
    echo.delayTime.value = STEP * 1.5;
    const feedback = ctx.createGain();
    feedback.gain.value = 0.3;
    this.pluckBus.connect(this.tone);
    this.pluckBus.connect(echo);
    echo.connect(feedback);
    feedback.connect(echo);
    echo.connect(this.tone);

    const length = Math.floor(ctx.sampleRate * 0.5);
    this.noise = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
  }

  private savePrefs(): void {
    try {
      this.store.setItem(KEY, JSON.stringify({ music: this.musicOn, sfx: this.sfxOn }));
    } catch {
      // Sound settings are not worth an error.
    }
  }

  // ---------- music ----------

  private syncMusic(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    this.musicBus.gain.cancelScheduledValues(now);
    this.musicBus.gain.setTargetAtTime(this.musicOn ? 0.6 : 0, now, this.musicOn ? 0.8 : 0.15);
    if (this.musicOn && !this.timer) {
      this.nextStep = now + 0.15;
      this.step = 0;
      this.timer = window.setInterval(() => this.schedule(), 100);
    } else if (!this.musicOn && this.timer) {
      window.clearInterval(this.timer);
      this.timer = 0;
    }
  }

  /** Lines up the notes for the next half second. */
  private schedule(): void {
    const ctx = this.ctx!;
    if (ctx.state !== 'running') return;
    // After a long pause, pick up from now instead of rushing through what was missed.
    if (this.nextStep < ctx.currentTime) this.nextStep = ctx.currentTime + 0.05;
    while (this.nextStep < ctx.currentTime + 0.5) {
      this.playStep(this.step, this.nextStep);
      this.step += 1;
      this.nextStep += STEP;
    }
  }

  private playStep(step: number, at: number): void {
    const inBar = step % STEPS_PER_CHORD;
    const chord = CHORDS[Math.floor(step / STEPS_PER_CHORD) % CHORDS.length];
    if (inBar === 0) {
      const length = STEPS_PER_CHORD * STEP;
      for (const note of chord.pad) this.pad(hz(note), at, length);
      this.bass(hz(chord.bass), at);
    }
    // A sparse melody that takes small steps and often rests.
    const chance = inBar % 4 === 0 ? 0.5 : inBar % 2 === 0 ? 0.3 : 0.12;
    if (Math.random() < chance) {
      const move = Math.floor(Math.random() * 5) - 2;
      this.melodyAt = Math.max(0, Math.min(MELODY.length - 1, this.melodyAt + move));
      this.pluck(hz(MELODY[this.melodyAt]), at);
    }
  }

  private pad(freq: number, at: number, length: number): void {
    const ctx = this.ctx!;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(0.05, at + 1.4);
    gain.gain.setValueAtTime(0.05, at + length - 0.4);
    gain.gain.linearRampToValueAtTime(0, at + length + 1.6);
    gain.connect(this.tone);
    for (const cents of [-5, 5]) {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.value = freq;
      osc.detune.value = cents;
      osc.connect(gain);
      osc.start(at);
      osc.stop(at + length + 1.7);
      if (cents > 0) osc.onended = () => gain.disconnect();
    }
  }

  private bass(freq: number, at: number): void {
    this.voice(freq, at, 3.2, 0.14, 'sine', this.tone, 0.06);
  }

  private pluck(freq: number, at: number): void {
    this.voice(freq, at, 1.1, 0.07, 'sine', this.pluckBus, 0.006);
  }

  // ---------- building blocks ----------

  private voice(freq: number, at: number, length: number, level: number, type: OscillatorType, out: AudioNode, attack: number, slideTo?: number): void {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, at);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, at + length);
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(level, at + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
    osc.connect(gain);
    gain.connect(out);
    osc.start(at);
    osc.stop(at + length + 0.03);
    osc.onended = () => gain.disconnect();
  }

  private blip(freq: number, at: number, length: number, level: number, type: OscillatorType = 'sine', slideTo?: number): void {
    this.voice(freq, at, length, level, type, this.sfxBus, 0.008, slideTo);
  }

  /** A short burst of muffled noise: the body of a thump. */
  private thud(at: number, length: number, level: number, cutoff: number): void {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = cutoff;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(level, at);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxBus);
    src.start(at);
    src.stop(at + length + 0.02);
    src.onended = () => gain.disconnect();
  }
}
