import { RNG } from '../core/RNG.js';

/**
 * Ambient bed + procedural music loop. Both sit behind the mixer's duck stage,
 * so anything with weight — a boom, a horn, a stinger — pushes them out of the
 * way automatically (see Mixer.duck).
 *
 * TIME MODEL, deliberately different from the rest of the repo: everything here
 * is scheduled against `ctx.currentTime`, NOT `game.time()`. The contract's
 * ban on wall-clock reads exists because the capture harness pins `game.time()`
 * to make frames reproducible — but the harness never unlocks the audio
 * context, so none of this code runs during a capture, and an audio clock that
 * froze with the render clock would stall mid-note and click. The audio clock
 * is the only correct clock for audio scheduling.
 *
 * The loop is a lookahead scheduler: `update()` pushes notes up to LOOKAHEAD
 * seconds into the future, which is what keeps timing sample-accurate instead
 * of quantised to the 60 Hz frame.
 */

const LOOKAHEAD = 0.35;    // seconds of future scheduled each update
const BPM = 88;
const STEPS_PER_BAR = 8;   // eighth notes
const BARS = 8;

/** Natural minor on D — heroic-but-embattled, and it stays out of the way. */
const SCALE = [146.83, 164.81, 174.61, 196.00, 220.00, 233.08, 261.63, 293.66];
/** i - VI - III - VII, one chord per two bars. */
const PROGRESSION = [
  [146.83, 174.61, 220.00],
  [116.54, 174.61, 233.08],
  [174.61, 220.00, 261.63],
  [130.81, 196.00, 261.63],
];
/** Bar-relative eighth-note pattern for the pluck line; -1 = rest. */
const MOTIF = [
  0, -1, 2, 4, -1, 2, -1, 5,
  4, -1, 2, 0, -1, -1, 2, -1,
];

export class MusicBed {
  /**
   * @param {BaseAudioContext} ctx
   * @param {import('./Mixer.js').Mixer} mixer
   * @param {import('./Synth.js').Synth} synth
   */
  constructor(ctx, mixer, synth) {
    this.ctx = ctx;
    this.mixer = mixer;
    this.synth = synth;
    this.rng = new RNG(0xB0DE17);

    this.musicOn = false;
    this.ambientOn = false;
    /** 0 = between waves, 1 = mid-battle. Drives which layers play. */
    this.intensity = 0.35;
    this._targetIntensity = 0.35;

    this._step = 0;
    this._nextStepTime = 0;
    this._stepDur = 60 / BPM / (STEPS_PER_BAR / 4);

    this._ambientNodes = [];
    this._musicGain = null;
  }

  // ------------------------------------------------------------- ambient

  /**
   * Wind through a slowly-swept filter plus a low drone. One looping buffer and
   * three oscillators total — the bed must never be a measurable cost.
   */
  startAmbient() {
    if (this.ambientOn) return;
    const ctx = this.ctx;
    const bus = this.mixer.busFor('ambient');
    const t = ctx.currentTime;

    const src = ctx.createBufferSource();
    src.buffer = this.synth.buffer('brown');
    src.loop = true;
    src.playbackRate.value = 0.35;

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 420;
    lp.Q.value = 0.6;

    // Slow filter sweep gives the wind motion without a second noise source.
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = 0.055;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 210;
    lfo.connect(lfoGain);
    lfoGain.connect(lp.frequency);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.5, t + 2.5);

    src.connect(lp); lp.connect(g); g.connect(bus);
    src.start(t);
    lfo.start(t);

    // A pair of detuned low drones under the wind — the "this place is at war"
    // pad. Very quiet; it reads as depth rather than as a note.
    const drone = ctx.createGain();
    drone.gain.setValueAtTime(0.0001, t);
    drone.gain.linearRampToValueAtTime(0.055, t + 4);
    const dlp = ctx.createBiquadFilter();
    dlp.type = 'lowpass';
    dlp.frequency.value = 340;
    drone.connect(dlp); dlp.connect(bus);
    for (let i = 0; i < 2; i++) {
      const o = ctx.createOscillator();
      o.type = 'triangle';
      o.frequency.value = 73.42 * (i + 1);
      o.detune.value = i === 0 ? -6 : 5;
      o.connect(drone);
      o.start(t);
      this._ambientNodes.push(o);
    }

    this._ambientNodes.push(src, lfo);
    this._ambientGain = g;
    this._ambientDrone = drone;
    this.ambientOn = true;
  }

  stopAmbient() {
    if (!this.ambientOn) return;
    const t = this.ctx.currentTime;
    this._ambientGain?.gain.linearRampToValueAtTime(0.0001, t + 0.6);
    this._ambientDrone?.gain.linearRampToValueAtTime(0.0001, t + 0.6);
    for (const n of this._ambientNodes) { try { n.stop(t + 0.7); } catch { /* already stopped */ } }
    this._ambientNodes.length = 0;
    this.ambientOn = false;
  }

  // --------------------------------------------------------------- music

  startMusic() {
    if (this.musicOn) return;
    const ctx = this.ctx;
    this._musicGain = ctx.createGain();
    this._musicGain.gain.setValueAtTime(0.0001, ctx.currentTime);
    this._musicGain.gain.linearRampToValueAtTime(1, ctx.currentTime + 2);
    this._musicGain.connect(this.mixer.busFor('music'));
    this._step = 0;
    this._nextStepTime = ctx.currentTime + 0.15;
    this.musicOn = true;
  }

  stopMusic() {
    if (!this.musicOn) return;
    const t = this.ctx.currentTime;
    this._musicGain?.gain.linearRampToValueAtTime(0.0001, t + 1.2);
    const g = this._musicGain;
    this._musicGain = null;
    this.musicOn = false;
    setTimeout(() => { try { g?.disconnect(); } catch { /* closed */ } }, 1500);
  }

  setIntensity(v) { this._targetIntensity = Math.max(0, Math.min(1, v)); }

  /** Lookahead scheduler. Call once per real frame; cheap when music is off. */
  update(dtReal) {
    if (!this.musicOn || !this._musicGain) return;
    this.intensity += (this._targetIntensity - this.intensity) * Math.min(1, dtReal * 0.8);

    const now = this.ctx.currentTime;
    let guard = 0;
    while (this._nextStepTime < now + LOOKAHEAD && guard++ < 32) {
      this._scheduleStep(this._step, this._nextStepTime);
      this._nextStepTime += this._stepDur;
      this._step = (this._step + 1) % (STEPS_PER_BAR * BARS);
    }
    // A tab backgrounded for a minute leaves nextStepTime far in the past;
    // resync rather than burning the guard every frame forever.
    if (this._nextStepTime < now - 1) this._nextStepTime = now + 0.05;
  }

  _scheduleStep(step, t) {
    const S = this.synth;
    const out = this._musicGain;
    const bar = Math.floor(step / STEPS_PER_BAR);
    const beat = step % STEPS_PER_BAR;
    const chord = PROGRESSION[Math.floor(bar / 2) % PROGRESSION.length];
    const I = this.intensity;

    // Bass: root on the downbeat and the and-of-three. Always present.
    if (beat === 0 || beat === 5) {
      S.tone(out, t, {
        f0: chord[0] * 0.5, type: 'triangle', dur: beat === 0 ? 0.52 : 0.30,
        gain: 0.16 + 0.05 * I, attack: 0.012, lowpass: 700, lowpassTo: 260,
      });
    }

    // Pad: one soft chord swell per bar, quieter as the fight heats up so the
    // impacts have room.
    if (beat === 0) {
      for (let i = 0; i < chord.length; i++) {
        S.tone(out, t, {
          f0: chord[i], type: 'sine', dur: this._stepDur * 6,
          gain: (0.055 - 0.02 * I) / (1 + i * 0.4), attack: 0.35,
        });
      }
    }

    // Pluck motif: the melodic layer, fades in with intensity.
    if (I > 0.25) {
      const idx = MOTIF[step % MOTIF.length];
      if (idx >= 0) {
        const f = SCALE[idx % SCALE.length] * 2;
        S.pluck(out, t, { f, dur: 0.34, gain: (0.055 + 0.05 * I), q: 9 });
      }
    }

    // Frame drum on 1 and 5, plus a ghost note on the offbeat at high intensity.
    if (beat === 0 || beat === 4) {
      S.thump(out, t, { f0: 118, f1: 52, dur: 0.20, gain: 0.13 + 0.09 * I });
      S.noise(out, t, { kind: 'pink', dur: 0.09, gain: 0.05, filter: 'lowpass', f0: 1300, f1: 400 });
    } else if (I > 0.7 && beat === 6) {
      S.noise(out, t, { kind: 'pink', dur: 0.06, gain: 0.035, filter: 'bandpass', f0: 2200, q: 1.5 });
    }
  }

  dispose() {
    this.stopMusic();
    this.stopAmbient();
  }
}
