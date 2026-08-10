/**
 * Bus graph + ducking.
 *
 *   voices ─┬─► sfx     ─────────────┐
 *           ├─► ui      ─────────────┤
 *           ├─► music   ─┐           ├─► master ─► limiter ─► destination
 *           └─► ambient ─┴─► duck ───┘
 *
 * Music and ambient share a single duck stage so an impact, a horn or a stinger
 * can pull the bed out of the way without touching the layer that carries the
 * weight. SFX never ducks — the whole point of this lane is that hits land.
 *
 * The limiter is a safety net, not a sound: with 20+ voices a wave impact can
 * sum past 0 dBFS and clip into a nasty digital crunch. Thresholded at -9 with a
 * soft knee it is effectively inaudible until that happens.
 */

export const BUS_NAMES = ['sfx', 'ui', 'music', 'ambient'];

// The bed sits well under the SFX bus on purpose: contract-adjacent, but the
// wave-B note was that our combat reads floaty, and a loud music bed is the
// fastest way to bury the layer that fixes it.
const BUS_DEFAULTS = { sfx: 1.0, ui: 0.78, music: 0.34, ambient: 0.30 };
const DUCKED_BUSES = new Set(['music', 'ambient']);

export class Mixer {
  /**
   * @param {BaseAudioContext} ctx
   * @param {{master?:number, sfx?:number, ui?:number, music?:number, ambient?:number}} volumes
   */
  constructor(ctx, volumes = {}) {
    this.ctx = ctx;

    this.limiter = ctx.createDynamicsCompressor();
    this.limiter.threshold.value = -9;
    this.limiter.knee.value = 8;
    this.limiter.ratio.value = 12;
    this.limiter.attack.value = 0.003;
    this.limiter.release.value = 0.16;
    this.limiter.connect(ctx.destination);

    this.master = ctx.createGain();
    this.master.gain.value = volumes.master ?? 0.55;
    this.master.connect(this.limiter);

    this.duckNode = ctx.createGain();
    this.duckNode.gain.value = 1;
    this.duckNode.connect(this.master);

    /** @type {Record<string, GainNode>} */
    this.bus = Object.create(null);
    for (const name of BUS_NAMES) {
      const g = ctx.createGain();
      g.gain.value = volumes[name] ?? BUS_DEFAULTS[name];
      g.connect(DUCKED_BUSES.has(name) ? this.duckNode : this.master);
      this.bus[name] = g;
    }

    this._duckEnd = 0;
    this._duckTarget = 1;
  }

  busFor(name) { return this.bus[name] ?? this.bus.sfx; }

  setMaster(v) { this._ramp(this.master.gain, v); }
  setBusVolume(name, v) { const b = this.bus[name]; if (b) this._ramp(b.gain, v); }
  getBusVolume(name) { return this.bus[name]?.gain.value ?? 0; }

  _ramp(param, v) {
    const t = this.ctx.currentTime;
    const target = Math.max(0, Math.min(1.5, v));
    param.cancelScheduledValues(t);
    param.setValueAtTime(param.value, t);
    param.linearRampToValueAtTime(target, t + 0.05);
  }

  /**
   * Pull the bed down by `amount` (0..1), hold, then restore. A deeper or
   * longer duck already in flight wins — otherwise a burst of small ducks
   * would keep re-triggering the release ramp and the bed would pump.
   */
  duck(amount = 0.45, hold = 0.10, release = 0.55) {
    const t = this.ctx.currentTime;
    const target = Math.max(0, 1 - amount);
    const end = t + 0.02 + hold + release;
    if (end <= this._duckEnd && target >= this._duckTarget) return;
    this._duckEnd = end;
    this._duckTarget = target;

    const p = this.duckNode.gain;
    // cancelAndHoldAtTime keeps the current ramp position; without it a duck
    // landing mid-release snaps to a stale value and clicks.
    if (p.cancelAndHoldAtTime) p.cancelAndHoldAtTime(t);
    else { const v = p.value; p.cancelScheduledValues(t); p.setValueAtTime(v, t); }
    p.linearRampToValueAtTime(target, t + 0.02);
    p.setValueAtTime(target, t + 0.02 + hold);
    p.linearRampToValueAtTime(1, end);
  }

  dispose() {
    try {
      for (const name of BUS_NAMES) this.bus[name].disconnect();
      this.duckNode.disconnect();
      this.master.disconnect();
      this.limiter.disconnect();
    } catch { /* context may already be closed */ }
  }
}
