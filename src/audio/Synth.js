import { RNG } from '../core/RNG.js';

/**
 * The synthesis layer: baked noise buffers plus a small set of layer
 * primitives that the sound catalogue composes.
 *
 * No asset downloads. Every waveform in the game is generated here on the first
 * frame after the audio context unlocks, from a seeded RNG — Math.random is
 * banned repo-wide and a noise table that differs between runs would make the
 * self-test unreproducible.
 *
 * All primitives take `(dest, t, opts)` and schedule against the absolute
 * context time `t`. They connect into `dest`, which is a pooled channel gain
 * (see VoicePool) that already carries the shot's level and pan. Nothing here
 * touches the destination or the buses directly.
 */

const NOISE_SECONDS = 2.0;
/** Buffers are baked once per (kind) and read from a rotating offset. */
const NOISE_KINDS = ['white', 'pink', 'brown', 'crackle'];

export class Synth {
  constructor(ctx) {
    this.ctx = ctx;
    this._buffers = new Map();
    this._shapers = new Map();
    /** Deterministic: same seed, same noise table, every run. */
    this.rng = new RNG(0x5ca1ab1e);
    /** Rotating read offset so repeated hits are not bit-identical. */
    this._cursor = 0;
  }

  // ------------------------------------------------------------- buffers

  /** @param {'white'|'pink'|'brown'|'crackle'} kind */
  buffer(kind) {
    let buf = this._buffers.get(kind);
    if (buf) return buf;
    const ctx = this.ctx;
    const len = Math.max(1, Math.floor(ctx.sampleRate * NOISE_SECONDS));
    buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    const r = this.rng.fork(NOISE_KINDS.indexOf(kind) + 1);

    if (kind === 'white') {
      for (let i = 0; i < len; i++) d[i] = r.next() * 2 - 1;
    } else if (kind === 'pink') {
      // Paul Kellet's economy pink filter — warmer than white, which is what a
      // wooden knock or a distant rumble actually sounds like.
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < len; i++) {
        const w = r.next() * 2 - 1;
        b0 = 0.99886 * b0 + w * 0.0555179;
        b1 = 0.99332 * b1 + w * 0.0750759;
        b2 = 0.96900 * b2 + w * 0.1538520;
        b3 = 0.86650 * b3 + w * 0.3104856;
        b4 = 0.55000 * b4 + w * 0.5329522;
        b5 = -0.7616 * b5 - w * 0.0168980;
        d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
        b6 = w * 0.115926;
      }
    } else if (kind === 'brown') {
      let last = 0;
      for (let i = 0; i < len; i++) {
        last = (last + 0.02 * (r.next() * 2 - 1)) * 0.997;
        d[i] = Math.max(-1, Math.min(1, last * 12));
      }
    } else { // crackle — sparse bipolar impulses, for debris and fizz
      for (let i = 0; i < len; i++) d[i] = 0;
      const n = Math.floor(len / 90);
      for (let k = 0; k < n; k++) {
        const i = Math.floor(r.next() * len);
        d[i] = (r.next() * 2 - 1) * (0.4 + r.next() * 0.6);
      }
    }
    this._buffers.set(kind, buf);
    return buf;
  }

  /** Rotating deterministic read offset, so twenty arrows are not one arrow. */
  _offset(dur) {
    this._cursor = (this._cursor + 0.0731) % 1;
    return this._cursor * Math.max(0.001, NOISE_SECONDS - dur - 0.05);
  }

  /** Soft-clip curve, cached per drive. Gives booms and roars their grit. */
  shaper(drive = 3) {
    const key = drive.toFixed(1);
    let ws = this._shapers.get(key);
    if (ws) return ws;
    const n = 1024;
    const curve = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1;
      curve[i] = Math.tanh(x * drive) / Math.tanh(drive);
    }
    ws = { curve };
    this._shapers.set(key, ws);
    return ws;
  }

  _distort(drive) {
    const node = this.ctx.createWaveShaper();
    node.curve = this.shaper(drive).curve;
    node.oversample = '2x';
    return node;
  }

  // ------------------------------------------------------------ envelopes

  /**
   * Percussive AD envelope. Exponential because everything physical decays
   * exponentially, and a linear tail on a hit sounds like a synth pad.
   */
  env(param, t, { peak = 0.5, attack = 0.002, hold = 0, dur = 0.2 }) {
    const p = Math.max(0.0004, peak);
    const a = Math.max(0.0005, attack);
    param.setValueAtTime(0.0002, t);
    param.exponentialRampToValueAtTime(p, t + a);
    if (hold > 0) param.setValueAtTime(p, t + a + hold);
    param.exponentialRampToValueAtTime(0.0002, t + Math.max(a + hold + 0.005, dur));
    param.setValueAtTime(0, t + Math.max(a + hold + 0.006, dur) + 0.001);
  }

  /**
   * Sustained AHDSR-ish envelope for horns, pads and stingers.
   * Times are clamped into order: WebAudio throws if an automation event lands
   * before the previous one, and a short `dur` with a long attack would do
   * exactly that.
   */
  envSustain(param, t, { peak = 0.4, attack = 0.05, decay = 0.08, sustain = 0.7, dur = 0.8, release = 0.2 }) {
    const p = Math.max(0.0004, peak);
    const a = Math.max(0.001, attack);
    const d = Math.max(0.001, decay);
    const holdAt = t + Math.max(a + d, dur);
    const end = Math.max(holdAt + 0.01, t + dur + release);
    param.setValueAtTime(0.0002, t);
    param.linearRampToValueAtTime(p, t + a);
    param.linearRampToValueAtTime(p * sustain, t + a + d);
    param.setValueAtTime(p * sustain, holdAt);
    param.exponentialRampToValueAtTime(0.0002, end);
    param.setValueAtTime(0, end + 0.001);
  }

  _sweep(param, t, f0, f1, dur, curve) {
    param.setValueAtTime(Math.max(1, f0), t);
    if (f1 == null || f1 === f0) return;
    const target = Math.max(1, f1);
    if (curve === 'linear') param.linearRampToValueAtTime(target, t + dur);
    else param.exponentialRampToValueAtTime(target, t + dur);
  }

  // ----------------------------------------------------------- primitives

  /**
   * A single pitched oscillator with an optional pitch sweep and vibrato.
   * @returns {number} end time
   */
  tone(dest, t, o = {}) {
    const {
      f0 = 440, f1 = null, type = 'sine', dur = 0.2, gain = 0.3,
      attack = 0.003, hold = 0, curve = 'exp', detune = 0,
      vibratoHz = 0, vibratoCents = 0, sweepDur = null,
    } = o;
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    osc.type = type;
    if (detune) osc.detune.setValueAtTime(detune, t);
    this._sweep(osc.frequency, t, f0, f1, sweepDur ?? dur, curve);

    let node = osc;
    if (o.drive) { const d = this._distort(o.drive); osc.connect(d); node = d; }

    const g = ctx.createGain();
    this.env(g.gain, t, { peak: gain, attack, hold, dur });
    node.connect(g);

    let out = g;
    if (o.lowpass) {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.Q.value = o.lowpassQ ?? 0.7;
      this._sweep(lp.frequency, t, o.lowpass, o.lowpassTo ?? null, dur, 'exp');
      g.connect(lp); out = lp;
    }
    out.connect(dest);

    let lfo = null;
    if (vibratoHz > 0 && vibratoCents > 0) {
      lfo = ctx.createOscillator();
      lfo.frequency.setValueAtTime(vibratoHz, t);
      const lg = ctx.createGain();
      lg.gain.setValueAtTime(vibratoCents, t);
      lfo.connect(lg); lg.connect(osc.detune);
      lfo.start(t); lfo.stop(t + dur + 0.05);
    }

    osc.start(t);
    osc.stop(t + dur + 0.05);
    return t + dur;
  }

  /** Filtered noise burst — the workhorse for transients, air and impacts. */
  noise(dest, t, o = {}) {
    const {
      kind = 'white', dur = 0.15, gain = 0.25, attack = 0.001, hold = 0,
      filter = 'lowpass', f0 = 4000, f1 = null, q = 0.8, rate = 1, curve = 'exp',
    } = o;
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.buffer(kind);
    if (rate !== 1) src.playbackRate.setValueAtTime(rate, t);

    let node = src;
    if (filter !== 'none') {
      const bq = ctx.createBiquadFilter();
      bq.type = filter;
      bq.Q.setValueAtTime(q, t);
      this._sweep(bq.frequency, t, f0, f1, dur, curve);
      src.connect(bq);
      node = bq;
    }
    if (o.drive) { const d = this._distort(o.drive); node.connect(d); node = d; }

    const g = ctx.createGain();
    this.env(g.gain, t, { peak: gain, attack, hold, dur });
    node.connect(g);
    g.connect(dest);

    const off = this._offset(dur);
    src.start(t, off, dur + 0.05);
    src.stop(t + dur + 0.05);
    return t + dur;
  }

  /**
   * Body/thump: a sine dropping fast in pitch. This is what carries perceived
   * WEIGHT — bible §6 wants artillery to kick the tower back 4-8 px, and the
   * ear reads that kick from a 60 Hz drop, not from the noise transient.
   */
  thump(dest, t, o = {}) {
    const { f0 = 150, f1 = 45, dur = 0.28, gain = 0.5, drive = 0, type = 'sine' } = o;
    return this.tone(dest, t, {
      f0, f1, type, dur, gain, attack: 0.002, curve: 'exp', drive,
    });
  }

  /**
   * Inharmonic metallic partials — swords, shields, coins, bells. Real metal
   * rings on ratios that are NOT integer multiples, which is the whole
   * difference between "clang" and "beep".
   */
  clang(dest, t, o = {}) {
    const {
      f = 900, dur = 0.35, gain = 0.16, type = 'triangle',
      partials = [1, 1.41, 2.11, 2.83, 3.79], spread = 0.55, attack = 0.001,
    } = o;
    for (let i = 0; i < partials.length; i++) {
      const decay = dur * (1 - spread * (i / partials.length));
      this.tone(dest, t, {
        f0: f * partials[i],
        type,
        dur: Math.max(0.03, decay),
        gain: gain / (1 + i * 0.75),
        attack,
      });
    }
    return t + dur;
  }

  /** Plucked/struck string-ish body: bandpassed noise burst with a short ring. */
  pluck(dest, t, o = {}) {
    const { f = 320, dur = 0.22, gain = 0.22, q = 12, type = 'triangle' } = o;
    this.noise(dest, t, { kind: 'white', dur: Math.min(0.06, dur), gain: gain * 0.9, filter: 'bandpass', f0: f, q });
    this.tone(dest, t, { f0: f, type, dur, gain: gain * 0.7, attack: 0.001 });
    return t + dur;
  }

  /** A chord/stack, used by the stingers and the music pad. */
  stack(dest, t, freqs, o = {}) {
    let end = t;
    for (let i = 0; i < freqs.length; i++) {
      const e = this.tone(dest, t + (o.strum ?? 0) * i, { ...o, f0: freqs[i], f1: o.f1 ? o.f1 * (freqs[i] / freqs[0]) : null });
      if (e > end) end = e;
    }
    return end;
  }

  /**
   * Brass-ish voice for horns and fanfares: a saw through a filter whose cutoff
   * opens with the envelope, which is the cheap trick that makes a sawtooth
   * read as a blown instrument rather than a buzzer.
   */
  brass(dest, t, o = {}) {
    const {
      f0 = 220, dur = 0.7, gain = 0.22, detuneCents = 7, voices = 2,
      attack = 0.06, release = 0.25, open = 6, vibratoHz = 5.2, vibratoCents = 9,
    } = o;
    const ctx = this.ctx;
    const openAt = t + Math.max(0.005, attack) + 0.05;
    const closeAt = Math.max(openAt + 0.02, t + dur + release);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.setValueAtTime(1.1, t);
    lp.frequency.setValueAtTime(f0 * 1.4, t);
    lp.frequency.linearRampToValueAtTime(f0 * open, openAt);
    lp.frequency.exponentialRampToValueAtTime(Math.max(80, f0 * 1.6), closeAt);

    const g = ctx.createGain();
    this.envSustain(g.gain, t, { peak: gain, attack, decay: 0.1, sustain: 0.82, dur, release });
    lp.connect(g);
    g.connect(dest);

    for (let i = 0; i < voices; i++) {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(f0, t);
      if (o.f1) osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.f1), t + (o.sweepDur ?? dur));
      osc.detune.setValueAtTime((i - (voices - 1) / 2) * detuneCents * 2, t);
      if (vibratoHz > 0) {
        const lfo = ctx.createOscillator();
        lfo.frequency.setValueAtTime(vibratoHz + i * 0.3, t);
        const lg = ctx.createGain();
        lg.gain.setValueAtTime(0, t);
        lg.gain.linearRampToValueAtTime(vibratoCents, t + Math.min(dur, attack + 0.25));
        lfo.connect(lg); lg.connect(osc.detune);
        lfo.start(t); lfo.stop(t + dur + release + 0.05);
      }
      osc.connect(lp);
      osc.start(t);
      osc.stop(t + dur + release + 0.05);
    }
    return t + dur + release;
  }

  /**
   * Creature vocal: a formant-ish filtered saw with a pitch contour. One
   * primitive covers squeal, yelp, grunt, screech and roar by moving f0, the
   * contour and the drive.
   */
  voice(dest, t, o = {}) {
    const {
      f0 = 300, f1 = 120, dur = 0.4, gain = 0.28, formant = 900, formantTo = null,
      q = 4, drive = 2, type = 'sawtooth', growl = 0, attack = 0.008, curve = 'exp',
    } = o;
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    osc.type = type;
    this._sweep(osc.frequency, t, f0, f1, dur, curve);

    if (growl > 0) {
      // Amplitude wobble in the 18-40 Hz range is what makes a roar sound like
      // an animal instead of a synth sweep.
      const lfo = ctx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.setValueAtTime(growl, t);
      const lg = ctx.createGain();
      lg.gain.setValueAtTime(f0 * 0.09, t);
      lfo.connect(lg); lg.connect(osc.frequency);
      lfo.start(t); lfo.stop(t + dur + 0.05);
    }

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.setValueAtTime(q, t);
    this._sweep(bp.frequency, t, formant, formantTo, dur, 'exp');

    const sh = this._distort(drive);
    const g = ctx.createGain();
    this.env(g.gain, t, { peak: gain, attack, dur });

    osc.connect(bp); bp.connect(sh); sh.connect(g); g.connect(dest);
    osc.start(t);
    osc.stop(t + dur + 0.05);
    return t + dur;
  }
}
