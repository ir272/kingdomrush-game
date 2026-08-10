import { Mixer, BUS_NAMES } from './Mixer.js';
import { VoicePool } from './VoicePool.js';
import { Synth } from './Synth.js';
import { MusicBed } from './Music.js';
import { SOUNDS, ALIASES } from './sounds.js';
import { spatialise } from './spatial.js';
import { wireEvents } from './wiring.js';

/**
 * Procedural audio. No asset downloads — every waveform in the game is
 * synthesised at runtime (see Synth.js).
 *
 * Why this lane exists at all: Kingdom Rush's animation reads as weighty
 * largely because everything LANDS with a sound. Wave B's blind A/B sheets read
 * our combat as floaty, and impact audio buys more perceived weight per hour
 * than another round of animation would.
 *
 * ── Headless capture safety (this is load-bearing) ────────────────────────
 * `tools/shot.mjs` runs Chromium headless with `--mute-audio` and never issues
 * a user gesture, so an AudioContext there would be born suspended and useless.
 * We therefore do not construct one until a real pointerdown/keydown arrives.
 * Every entry point — `play`, `update`, the event handlers — bails on
 * `!this.active` in its first statement, which means during a capture this
 * system costs one boolean test per call, allocates nothing, and cannot throw.
 * Nothing in here is reachable from `render()`.
 *
 * ── Determinism ───────────────────────────────────────────────────────────
 * Noise tables and per-shot pitch variance both come from seeded RNG streams
 * forked off `game.rng`, so nothing here touches `Math.random` and nothing
 * here perturbs the gameplay RNG stream that the visual critics depend on.
 * Scheduling uses `ctx.currentTime`, which is the audio clock, not the pinned
 * `game.time()` render clock — see the note at the top of Music.js.
 */
export class AudioSystem {
  constructor(opts = {}) {
    this.name = 'audio';

    /** Master switch. Set false to make the whole lane inert. */
    this.enabled = opts.enabled !== false;
    /** True only once a real AudioContext exists and is running. */
    this.active = false;

    this.ctx = null;
    this.mixer = null;
    this.pool = null;
    this.synth = null;
    this.music = null;

    this.volumes = {
      master: opts.master ?? 0.55,
      sfx: opts.sfx ?? 1.0,
      ui: opts.ui ?? 0.78,
      music: opts.music ?? 0.34,
      ambient: opts.ambient ?? 0.30,
    };

    /** name -> ctx time of last play, for per-sound throttling. */
    this._lastPlay = new Map();
    this._rng = null;
    this._unlockBound = null;
    this._offEvents = null;
    /** Set by wiring before the context exists so state survives the unlock. */
    this._wantAmbient = false;
    this._wantMusic = false;
    this._intensity = 0.35;
    /**
     * Reused recipe-options object. `play()` is called from fixedUpdate during
     * a 30-enemy wave; contract §6 forbids per-frame allocation in that path,
     * so the options handed to a recipe are a single long-lived object rather
     * than a fresh literal per shot.
     */
    this._ro = { r: 0, opts: null };

    this.stats = { played: 0, dropped: 0, throttled: 0, unknown: 0 };
  }

  // ------------------------------------------------------------------ init

  init(game) {
    this.game = game;
    // A fork keeps per-shot pitch variance off the gameplay stream: consuming
    // it can never shift where an enemy spawns or which loot rolls.
    this._rng = game.rng.fork(0xA0D10);

    // Subscribe immediately. Handlers are no-ops until unlock, but wiring them
    // now means the very first sound after a gesture is correct rather than
    // waiting for the next event of that type.
    this._offEvents = wireEvents(this, game);

    if (!this.enabled) return;

    const unlock = () => this.unlock();
    this._unlockBound = unlock;
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('keydown', unlock, { passive: true });
    window.addEventListener('touchstart', unlock, { passive: true });

    // Free the hardware when the tab is hidden; resume when it comes back.
    this._visBound = () => {
      if (!this.ctx) return;
      if (document.hidden) this.ctx.suspend?.();
      else this.ctx.resume?.();
    };
    document.addEventListener('visibilitychange', this._visBound);
  }

  /**
   * Build the audio graph. Safe to call repeatedly; only the first call does
   * work. Public so a UI "sound on" button can drive it explicitly.
   */
  unlock() {
    if (this.ctx || !this.enabled) return false;
    let ctx;
    try {
      const Ctor = window.AudioContext || window.webkitAudioContext;
      if (!Ctor) { this.enabled = false; return false; }
      ctx = new Ctor({ latencyHint: 'interactive' });
    } catch { this.enabled = false; return false; }

    try {
      this.ctx = ctx;
      this.mixer = new Mixer(ctx, this.volumes);
      this.pool = new VoicePool(ctx, this.mixer, { size: 32, reserve: 8 });
      this.synth = new Synth(ctx);
      this.music = new MusicBed(ctx, this.mixer, this.synth);
      ctx.resume?.();
      this.active = ctx.state !== 'closed';
    } catch {
      // A half-built graph is worse than none: tear it down and stay silent.
      this.ctx = null; this.mixer = null; this.pool = null;
      this.synth = null; this.music = null;
      this.active = false;
      this.enabled = false;
      return false;
    }

    this._detachUnlock();
    // Replay whatever the bed was supposed to be doing before the gesture.
    this.music.setIntensity(this._intensity);
    if (this._wantAmbient) this.music.startAmbient();
    if (this._wantMusic) this.music.startMusic();
    return true;
  }

  _detachUnlock() {
    if (!this._unlockBound) return;
    window.removeEventListener('pointerdown', this._unlockBound);
    window.removeEventListener('keydown', this._unlockBound);
    window.removeEventListener('touchstart', this._unlockBound);
    this._unlockBound = null;
  }

  // ------------------------------------------------------------------ play

  /**
   * @param {string} name  a catalogue name, e.g. 'hit:arrow'
   * @param {{position?:{x:number,y?:number,z:number}, gain?:number, pan?:number,
   *          delay?:number, spatial?:boolean}} [opts]
   * @returns {boolean} whether a voice was actually scheduled
   */
  play(name, opts) {
    // First statement, deliberately: during a capture this is the entire cost
    // of the audio lane.
    if (!this.active) return false;

    const def = SOUNDS[name] ?? SOUNDS[ALIASES[name]] ?? SOUNDS[name.split(':')[0]];
    if (!def) { this.stats.unknown++; return false; }
    if (def.silent) return false;

    const ctx = this.ctx;
    // A context can go back to sleep under us — the tab was hidden, iOS
    // interrupted us for a phone call, the OS pulled the output device.
    // Scheduling into it would silently queue every sound and then dump them
    // all at once on resume, so refuse instead.
    if (ctx.state !== 'running') return false;
    const now = ctx.currentTime;

    // Dozens of arrows landing in one tick must not stack into one clipped
    // click, so every name carries a minimum re-trigger interval.
    const last = this._lastPlay.get(name);
    if (last !== undefined && now - last < (def.throttle ?? 0.03)) { this.stats.throttled++; return false; }
    this._lastPlay.set(name, now);

    let pan = opts?.pan ?? 0;
    let level = (def.gain ?? 0.7) * (opts?.gain ?? 1);

    if (def.spatial !== false && opts?.spatial !== false && opts?.position) {
      const s = spatialise(this.game, opts.position);
      if (!s.audible) return false;
      pan = s.pan;
      level *= s.gain;
    }
    if (level <= 0.0008) return false;

    const t = now + (opts?.delay ?? 0);
    const ch = this.pool.acquire(t, {
      bus: def.bus ?? 'sfx',
      dur: def.dur ?? 0.5,
      gain: level,
      pan,
      priority: def.priority ?? 1,
    });
    if (!ch) { this.stats.dropped++; return false; }

    this._ro.r = this._rng.next();
    this._ro.opts = opts ?? null;
    try {
      def.build(this.synth, ch, t, this._ro);
    } catch {
      // Audio must never break the sim. A malformed recipe costs one silent
      // voice, not a red build.
      return false;
    }

    if (def.duck > 0) this.mixer.duck(def.duck);
    this.stats.played++;
    return true;
  }

  // ----------------------------------------------------------- bed control

  startAmbient() { this._wantAmbient = true; if (this.active) this.music.startAmbient(); }
  stopAmbient() { this._wantAmbient = false; if (this.active) this.music.stopAmbient(); }
  startMusic() { this._wantMusic = true; if (this.active) this.music.startMusic(); }
  stopMusic() { this._wantMusic = false; if (this.active) this.music.stopMusic(); }
  setMusicIntensity(v) { this._intensity = v; if (this.active) this.music.setIntensity(v); }

  /** Manual duck, for anything a lane wants to make room for. */
  duck(amount = 0.4, hold = 0.1, release = 0.5) {
    if (this.active) this.mixer.duck(amount, hold, release);
  }

  // ---------------------------------------------------------------- mixing

  setMasterVolume(v) { this.volumes.master = v; if (this.active) this.mixer.setMaster(v); }
  setBusVolume(bus, v) { this.volumes[bus] = v; if (this.active) this.mixer.setBusVolume(bus, v); }
  getBusVolume(bus) { return this.active ? this.mixer.getBusVolume(bus) : (this.volumes[bus] ?? 0); }

  get muted() { return this.volumes.master <= 0; }
  setMuted(m) { this.setMasterVolume(m ? 0 : 0.55); }

  resetThrottles() { this._lastPlay.clear(); }

  // ---------------------------------------------------------------- frame

  /**
   * Real-time, not fixed-step: audio scheduling is wall-clock work and must not
   * be advanced by `engine.advance()` during a capture.
   */
  update(dtReal) {
    if (!this.active) return;
    this.music.update(dtReal);
    this.pool.sweep(this.ctx.currentTime);
  }

  // ------------------------------------------------------------- debugging

  /** Snapshot for the console / a future options panel. */
  debug() {
    return {
      enabled: this.enabled,
      active: this.active,
      state: this.ctx?.state ?? 'none',
      voices: this.pool ? `${this.pool.activeCount}/${this.pool.size}` : '0/0',
      peakVoices: this.pool?.peakLive ?? 0,
      poolDropped: this.pool?.dropped ?? 0,
      music: this.music ? { on: this.music.musicOn, ambient: this.music.ambientOn, intensity: +this.music.intensity.toFixed(2) } : null,
      buses: BUS_NAMES.reduce((o, b) => { o[b] = this.getBusVolume(b); return o; }, { master: this.volumes.master }),
      ...this.stats,
    };
  }

  /** Catalogue names, for the console and the offline self-test. */
  list() { return Object.keys(SOUNDS).filter((n) => !SOUNDS[n].silent); }

  /**
   * Render every catalogue entry through an OfflineAudioContext and report peak
   * and RMS per sound.
   *
   * This is the lane's verification story: a screenshot cannot show that audio
   * works, and OfflineAudioContext needs no user gesture, so this runs fine in
   * the headless capture browser. It catches the failure modes that matter —
   * a recipe that throws, one that renders silence, one that clips.
   *
   * @param {string[]} [names]
   * @returns {Promise<Array<{name:string, peak:number, rms:number, ok:boolean, error?:string}>>}
   */
  async selfTest(names) {
    const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if (!OAC) return [{ name: '(unsupported)', peak: 0, rms: 0, ok: false, error: 'no OfflineAudioContext' }];
    const list = names ?? this.list();
    const out = [];
    for (const name of list) {
      const def = SOUNDS[name];
      const seconds = Math.min(6, (def.dur ?? 0.5) + 0.6);
      const ctx = new OAC(1, Math.ceil(44100 * seconds), 44100);
      let error = null;
      try {
        const mixer = new Mixer(ctx, { master: 1, sfx: 1, ui: 1, music: 1, ambient: 1 });
        const pool = new VoicePool(ctx, mixer, { size: 4, reserve: 0 });
        const synth = new Synth(ctx);
        const ch = pool.acquire(0, { bus: def.bus ?? 'sfx', dur: def.dur ?? 0.5, gain: def.gain ?? 0.7, pan: 0, priority: 2 });
        def.build(synth, ch, 0, { r: 0.5 });
      } catch (e) { error = String(e?.message ?? e); }
      let peak = 0, sum = 0, n = 0;
      if (!error) {
        try {
          const buf = await ctx.startRendering();
          const d = buf.getChannelData(0);
          for (let i = 0; i < d.length; i++) { const v = Math.abs(d[i]); if (v > peak) peak = v; sum += d[i] * d[i]; n++; }
        } catch (e) { error = String(e?.message ?? e); }
      }
      const rms = n ? Math.sqrt(sum / n) : 0;
      out.push({
        name,
        peak: +peak.toFixed(4),
        rms: +rms.toFixed(5),
        ok: !error && peak > 0.001 && peak <= 1.001 && isFinite(peak) && isFinite(rms),
        ...(error ? { error } : {}),
      });
    }
    return out;
  }

  dispose() {
    this._offEvents?.();
    this._offEvents = null;
    this._detachUnlock();
    if (this._visBound) { document.removeEventListener('visibilitychange', this._visBound); this._visBound = null; }
    this.active = false;
    try { this.music?.dispose(); } catch { /* */ }
    try { this.pool?.dispose(); } catch { /* */ }
    try { this.mixer?.dispose(); } catch { /* */ }
    try { this.ctx?.close?.(); } catch { /* */ }
    this.ctx = null;
  }
}
