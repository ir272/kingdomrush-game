/**
 * Pooled voice channels.
 *
 * A WebAudio *source* node is one-shot by spec and cannot be reused, but the
 * per-sound chain around it — level gain plus panner — can be, and that is the
 * part we allocate dozens of times a second during a wave. Every sound gets
 * exactly ONE pooled channel; its layers (oscillators, noise bursts, filters)
 * all fan into `channel.input`, so voice count equals *sound* count rather than
 * layer count.
 *
 * Reclaim is lazy and time-based rather than via `ended` callbacks: an `ended`
 * handler per source would mean one closure allocation per layer per shot, and
 * the whole point of the pool is to keep the audio lane out of the GC.
 *
 * Overload policy is DROP, never steal. Stealing a channel would leave the
 * previous sound's sources still wired into its input, bleeding one sound into
 * the next. Priority decides who gets dropped; a mortar boom outranks the
 * thirtieth arrow of the tick.
 */
export class VoicePool {
  /**
   * @param {BaseAudioContext} ctx
   * @param {import('./Mixer.js').Mixer} mixer
   * @param {{size?:number, reserve?:number}} [opts]
   */
  constructor(ctx, mixer, { size = 26, reserve = 6 } = {}) {
    this.ctx = ctx;
    this.mixer = mixer;
    this.size = size;
    /** Channels above (size - reserve) are only handed to priority >= 2 sounds. */
    this.reserve = reserve;
    this.free = [];
    this.live = [];
    this.dropped = 0;
    this.peakLive = 0;
    this._hasPanner = typeof ctx.createStereoPanner === 'function';
    for (let i = 0; i < size; i++) this.free.push(this._make());
  }

  _make() {
    const gain = this.ctx.createGain();
    gain.gain.value = 1;
    let out = gain;
    let pan = null;
    if (this._hasPanner) {
      pan = this.ctx.createStereoPanner();
      gain.connect(pan);
      out = pan;
    }
    return { gain, pan, out, freeAt: 0, connected: false };
  }

  /** Return every channel whose tail has run out. Cheap, called on every acquire. */
  sweep(now) {
    for (let i = this.live.length - 1; i >= 0; i--) {
      const v = this.live[i];
      if (v.freeAt > now) continue;
      this.live.splice(i, 1);
      if (v.connected) { try { v.out.disconnect(); } catch { /* closed ctx */ } v.connected = false; }
      const g = v.gain.gain;
      g.cancelScheduledValues(now);
      g.value = 1;
      if (v.pan) { v.pan.pan.cancelScheduledValues(now); v.pan.pan.value = 0; }
      this.free.push(v);
    }
  }

  /**
   * @param {number} now       ctx time the sound starts
   * @param {object} o
   * @param {string} o.bus     mixer bus name
   * @param {number} o.dur     expected total length including tail
   * @param {number} [o.gain]  0..1 level for this shot
   * @param {number} [o.pan]   -1..1
   * @param {number} [o.priority] 0 chatter, 1 normal, 2 must-hear
   * @returns {GainNode|null}  the node layers should connect to, or null if dropped
   */
  acquire(now, { bus, dur, gain = 1, pan = 0, priority = 1 }) {
    this.sweep(now);
    const budget = priority >= 2 ? this.size : this.size - this.reserve;
    if (this.live.length >= budget || this.free.length === 0) { this.dropped++; return null; }

    const v = this.free.pop();
    v.freeAt = now + Math.max(0.05, dur) + 0.12; // tail margin so nothing is cut
    v.gain.gain.setValueAtTime(Math.max(0.0001, gain), now);
    if (v.pan) v.pan.pan.setValueAtTime(Math.max(-1, Math.min(1, pan)), now);
    v.out.connect(this.mixer.busFor(bus));
    v.connected = true;
    this.live.push(v);
    if (this.live.length > this.peakLive) this.peakLive = this.live.length;
    return v.gain;
  }

  get activeCount() { return this.live.length; }

  dispose() {
    const now = this.ctx.currentTime ?? 0;
    for (const v of this.live) { if (v.connected) { try { v.out.disconnect(); } catch { /* */ } } }
    this.live.length = 0;
    this.free.length = 0;
    void now;
  }
}
