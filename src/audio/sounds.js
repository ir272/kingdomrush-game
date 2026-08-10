/**
 * The sound catalogue.
 *
 * Each entry is a recipe: `build(S, ch, t, o)` schedules layers on the synth
 * `S` into the pooled channel `ch`, starting at absolute context time `t`.
 * `o` carries the per-shot options plus `o.r`, a deterministic 0..1 from the
 * audio RNG stream — used for pitch variance so twenty arrows in a wave are
 * twenty arrows and not one arrow played twenty times.
 *
 * Metadata on each entry:
 *   bus       mixer bus ('sfx' | 'ui' | 'music' | 'ambient')
 *   gain      channel level. May exceed 1: these are calibrated so that every
 *             sound lands in a sane band at the destination, and the quiet
 *             layered ones (an arrow thwack sums to ~0.07 peak on its own)
 *             need the lift. The mixer's limiter catches the sums.
 *   dur       total tail length; the voice pool reclaims the channel after it
 *   throttle  minimum seconds between two plays of this name
 *   priority  0 chatter (dropped first) / 1 normal / 2 must-hear
 *   duck      0..1 amount to pull the music+ambient bed down
 *   spatial   false to force a centred, un-attenuated play (UI, stingers)
 *
 * Design rule, from the wave-B critique: perceived weight comes from the LOW
 * layer, not the transient. Every impact here is transient + body + tail, and
 * the body is the loudest of the three.
 */

// ---------------------------------------------------------------- helpers

/** Deterministic +/- cents from the per-shot random. */
const cents = (r, amount) => (r * 2 - 1) * amount;
/** Deterministic frequency jitter multiplier. */
const jit = (r, amount) => 1 + (r * 2 - 1) * amount;

const SILENT = { bus: 'sfx', gain: 0, dur: 0.01, throttle: 0, priority: 0, duck: 0, silent: true, build() {} };

// ------------------------------------------------------------- catalogue

export const SOUNDS = {

  // =====================================================================
  // 1. THE IMPACT LAYER — tower fire and per-hit
  // =====================================================================

  /**
   * Bow release. Three parts the ear expects: the string snap (bandpassed
   * click), the limb thock (short pitched body), the fletching whoosh.
   */
  'shot:arrow': {
    bus: 'sfx', gain: 2.2, dur: 0.26, throttle: 0.028, priority: 1, duck: 0,
    build(S, ch, t, o) {
      const r = o.r;
      S.noise(ch, t, { kind: 'white', dur: 0.035, gain: 0.34, attack: 0.0005, filter: 'bandpass', f0: 2100 * jit(r, 0.10), q: 5 });
      S.tone(ch, t, { f0: 215 * jit(r, 0.07), f1: 92, type: 'triangle', dur: 0.065, gain: 0.20, attack: 0.001 });
      S.noise(ch, t + 0.012, { kind: 'pink', dur: 0.16, gain: 0.075, filter: 'highpass', f0: 1200, f1: 3600, q: 0.7 });
    },
  },

  /** Musket crack. Loud, short, dirty — the transient does the work here. */
  'shot:bullet': {
    bus: 'sfx', gain: 1.3, dur: 0.42, throttle: 0.05, priority: 2, duck: 0.16,
    build(S, ch, t, o) {
      const r = o.r;
      S.noise(ch, t, { kind: 'white', dur: 0.022, gain: 0.80, attack: 0.0004, filter: 'highpass', f0: 1500, q: 0.6, drive: 4 });
      S.noise(ch, t, { kind: 'brown', dur: 0.20, gain: 0.42, attack: 0.001, filter: 'lowpass', f0: 2800 * jit(r, 0.08), f1: 300, drive: 2 });
      S.thump(ch, t, { f0: 132 * jit(r, 0.06), f1: 46, dur: 0.19, gain: 0.38 });
      S.noise(ch, t + 0.03, { kind: 'crackle', dur: 0.28, gain: 0.06, filter: 'bandpass', f0: 3200, q: 1.2 });
    },
  },

  /** Magic bolt launch: a charge that snaps upward and releases a fizz. */
  'shot:bolt': {
    bus: 'sfx', gain: 2.2, dur: 0.34, throttle: 0.04, priority: 1, duck: 0,
    build(S, ch, t, o) {
      const r = o.r;
      const base = 1 * jit(r, 0.05);
      S.tone(ch, t, { f0: 190, f1: 1450 * base, type: 'sine', dur: 0.10, gain: 0.17, attack: 0.004 });
      S.tone(ch, t + 0.02, { f0: 940 * base, f1: 2700 * base, type: 'square', dur: 0.11, gain: 0.055, detune: cents(r, 18) });
      S.noise(ch, t + 0.02, { kind: 'white', dur: 0.15, gain: 0.11, filter: 'bandpass', f0: 3000, f1: 6400, q: 2.5 });
      S.clang(ch, t + 0.03, { f: 1560 * base, dur: 0.22, gain: 0.045, partials: [1, 1.87, 2.94], type: 'sine' });
    },
  },

  /** Mortar firing: the charge going off inside the barrel. */
  'shot:shell': {
    bus: 'sfx', gain: 1, dur: 0.6, throttle: 0.06, priority: 2, duck: 0.28,
    build(S, ch, t, o) {
      const r = o.r;
      S.noise(ch, t, { kind: 'white', dur: 0.03, gain: 0.45, attack: 0.0005, filter: 'highpass', f0: 1800, drive: 3 });
      S.noise(ch, t, { kind: 'brown', dur: 0.36, gain: 0.60, attack: 0.002, filter: 'lowpass', f0: 950 * jit(r, 0.08), f1: 90, drive: 3 });
      S.thump(ch, t, { f0: 92 * jit(r, 0.05), f1: 31, dur: 0.42, gain: 0.62, drive: 1.6 });
      S.noise(ch, t + 0.08, { kind: 'pink', dur: 0.34, gain: 0.08, filter: 'lowpass', f0: 700, f1: 220 });
    },
  },

  /**
   * ARROW THWACK. The single highest-value sound in the game: it fires more
   * often than anything else and it is what makes the animation feel like it
   * connects rather than passes through.
   */
  'hit:arrow': {
    bus: 'sfx', gain: 2.6, dur: 0.24, throttle: 0.026, priority: 1, duck: 0,
    build(S, ch, t, o) {
      const r = o.r;
      S.noise(ch, t, { kind: 'white', dur: 0.020, gain: 0.55, attack: 0.0004, filter: 'bandpass', f0: 1450 * jit(r, 0.14), q: 2 });
      S.thump(ch, t, { f0: 195 * jit(r, 0.10), f1: 68, dur: 0.11, gain: 0.46 });
      S.tone(ch, t + 0.006, { f0: 640 * jit(r, 0.12), f1: 330, type: 'triangle', dur: 0.055, gain: 0.11, attack: 0.001 });
      S.noise(ch, t + 0.01, { kind: 'crackle', dur: 0.07, gain: 0.06, filter: 'lowpass', f0: 5200 });
    },
  },

  /** Bullet impact: harder and flatter than an arrow, with a slap tail. */
  'hit:bullet': {
    bus: 'sfx', gain: 2.2, dur: 0.26, throttle: 0.03, priority: 1, duck: 0,
    build(S, ch, t, o) {
      const r = o.r;
      S.noise(ch, t, { kind: 'white', dur: 0.014, gain: 0.70, attack: 0.0003, filter: 'highpass', f0: 2600, drive: 3 });
      S.thump(ch, t, { f0: 155 * jit(r, 0.09), f1: 50, dur: 0.15, gain: 0.52 });
      S.noise(ch, t + 0.008, { kind: 'pink', dur: 0.10, gain: 0.19, filter: 'bandpass', f0: 820 * jit(r, 0.1), q: 1.4 });
    },
  },

  /** Magic zap landing: bright fizz collapsing into a short body. */
  'hit:bolt': {
    bus: 'sfx', gain: 2.6, dur: 0.30, throttle: 0.03, priority: 1, duck: 0,
    build(S, ch, t, o) {
      const r = o.r;
      const base = jit(r, 0.06);
      S.noise(ch, t, { kind: 'white', dur: 0.055, gain: 0.30, attack: 0.0006, filter: 'bandpass', f0: 4400 * base, f1: 1200, q: 2 });
      S.tone(ch, t, { f0: 1250 * base, f1: 175, type: 'sine', dur: 0.17, gain: 0.18, attack: 0.001 });
      S.clang(ch, t + 0.005, { f: 1820 * base, dur: 0.24, gain: 0.07, partials: [1, 1.63, 2.41], type: 'sine' });
      S.thump(ch, t, { f0: 125, f1: 58, dur: 0.11, gain: 0.16 });
    },
  },

  /**
   * MORTAR BOOM. Called directly by the combat lane on every splash impact.
   * Ducks the bed hard — this is the loudest thing on the field.
   */
  explosion: {
    bus: 'sfx', gain: 1, dur: 1.0, throttle: 0.05, priority: 2, duck: 0.42,
    build(S, ch, t, o) {
      const r = o.r;
      S.noise(ch, t, { kind: 'white', dur: 0.018, gain: 0.50, attack: 0.0004, filter: 'highpass', f0: 3000 });
      S.noise(ch, t, { kind: 'brown', dur: 0.55, gain: 0.78, attack: 0.002, filter: 'lowpass', f0: 1500 * jit(r, 0.1), f1: 70, drive: 3.5 });
      S.thump(ch, t, { f0: 112 * jit(r, 0.07), f1: 27, dur: 0.50, gain: 0.85, drive: 1.8 });
      S.noise(ch, t + 0.05, { kind: 'crackle', dur: 0.40, gain: 0.11, filter: 'bandpass', f0: 2400, q: 1.1 });
      S.noise(ch, t + 0.10, { kind: 'pink', dur: 0.70, gain: 0.10, filter: 'lowpass', f0: 520, f1: 170 });
    },
  },

  /** MELEE CLANG. Steel on steel: inharmonic partials over a short body. */
  melee: {
    bus: 'sfx', gain: 2.4, dur: 0.36, throttle: 0.04, priority: 1, duck: 0,
    build(S, ch, t, o) {
      const r = o.r;
      const f = 1150 * jit(r, 0.16);
      S.noise(ch, t, { kind: 'white', dur: 0.009, gain: 0.42, attack: 0.0003, filter: 'highpass', f0: 4000 });
      S.clang(ch, t, { f, dur: 0.30, gain: 0.22, partials: [1, 1.44, 2.09, 2.87, 3.71] });
      S.thump(ch, t, { f0: 250 * jit(r, 0.1), f1: 108, dur: 0.075, gain: 0.18 });
    },
  },

  /** Blade leaving the scabbard as a duel locks. */
  meleeEngage: {
    bus: 'sfx', gain: 2.6, dur: 0.36, throttle: 0.08, priority: 1, duck: 0,
    build(S, ch, t, o) {
      S.noise(ch, t, { kind: 'white', dur: 0.19, gain: 0.16, attack: 0.006, filter: 'bandpass', f0: 2500, f1: 5400, q: 7 });
      S.clang(ch, t + 0.03, { f: 2050 * jit(o.r, 0.1), dur: 0.30, gain: 0.06, partials: [1, 1.7, 2.6] });
    },
  },

  /** A blocked hit: all body, no ring — the shield eats the partials. */
  shieldBlock: {
    bus: 'sfx', gain: 2.2, dur: 0.30, throttle: 0.05, priority: 1, duck: 0,
    build(S, ch, t, o) {
      S.noise(ch, t, { kind: 'white', dur: 0.02, gain: 0.24, attack: 0.0004, filter: 'lowpass', f0: 1900 });
      S.clang(ch, t, { f: 430 * jit(o.r, 0.1), dur: 0.24, gain: 0.17, partials: [1, 1.31, 1.9], type: 'square', spread: 0.7 });
      S.thump(ch, t, { f0: 185, f1: 78, dur: 0.13, gain: 0.32 });
    },
  },

  /** A soldier's boots hitting the dirt at the end of a spawn hop. */
  unitLand: {
    bus: 'sfx', gain: 2, dur: 0.26, throttle: 0.05, priority: 0, duck: 0,
    build(S, ch, t, o) {
      S.thump(ch, t, { f0: 124 * jit(o.r, 0.1), f1: 44, dur: 0.18, gain: 0.36 });
      S.noise(ch, t, { kind: 'pink', dur: 0.13, gain: 0.15, filter: 'lowpass', f0: 950, f1: 300 });
    },
  },

  /** An enemy's melee connecting with a friendly — duller, meatier. */
  enemyHit: {
    bus: 'sfx', gain: 2.2, dur: 0.22, throttle: 0.05, priority: 0, duck: 0,
    build(S, ch, t, o) {
      S.thump(ch, t, { f0: 172 * jit(o.r, 0.12), f1: 66, dur: 0.10, gain: 0.30 });
      S.noise(ch, t, { kind: 'pink', dur: 0.07, gain: 0.17, filter: 'lowpass', f0: 1700, f1: 700 });
    },
  },

  // =====================================================================
  // 2. DEATHS, CONSTRUCTION, ECONOMY
  // =====================================================================

  /** Goblins and shamans: a short rising-then-falling squeal. */
  'death:gob': {
    bus: 'sfx', gain: 1.6, dur: 0.5, throttle: 0.05, priority: 1, duck: 0,
    build(S, ch, t, o) {
      const r = o.r;
      S.voice(ch, t, { f0: 660 * jit(r, 0.12), f1: 185, dur: 0.32, gain: 0.26, formant: 1600, formantTo: 680, q: 5, drive: 2.5, growl: 26 });
      S.noise(ch, t + 0.02, { kind: 'white', dur: 0.12, gain: 0.07, filter: 'bandpass', f0: 2400, f1: 900, q: 3 });
      S.thump(ch, t + 0.26, { f0: 105, f1: 46, dur: 0.16, gain: 0.20 });
    },
  },

  /** Wolves: a yelp — pitch jumps up before it collapses. */
  'death:beast': {
    bus: 'sfx', gain: 1.6, dur: 0.5, throttle: 0.05, priority: 1, duck: 0,
    build(S, ch, t, o) {
      const r = o.r;
      const b = jit(r, 0.09);
      S.voice(ch, t, { f0: 430 * b, f1: 980 * b, dur: 0.07, gain: 0.22, formant: 1500, q: 4, drive: 2, curve: 'exp' });
      S.voice(ch, t + 0.06, { f0: 980 * b, f1: 255, dur: 0.30, gain: 0.26, formant: 1800, formantTo: 620, q: 4, drive: 2.4, growl: 16 });
      S.thump(ch, t + 0.28, { f0: 96, f1: 42, dur: 0.16, gain: 0.20 });
    },
  },

  /** Orcs and shieldbearers: a low grunt with a body-drop under it. */
  'death:orc': {
    bus: 'sfx', gain: 1, dur: 0.7, throttle: 0.05, priority: 1, duck: 0.08,
    build(S, ch, t, o) {
      const r = o.r;
      S.voice(ch, t, { f0: 196 * jit(r, 0.10), f1: 76, dur: 0.46, gain: 0.30, formant: 720, formantTo: 380, q: 4, drive: 3, growl: 20 });
      S.noise(ch, t, { kind: 'pink', dur: 0.22, gain: 0.09, filter: 'bandpass', f0: 1100, f1: 480, q: 1.6 });
      S.thump(ch, t + 0.30, { f0: 92, f1: 36, dur: 0.26, gain: 0.34 });
      S.noise(ch, t + 0.30, { kind: 'pink', dur: 0.24, gain: 0.10, filter: 'lowpass', f0: 800, f1: 220 });
    },
  },

  /** Harpies: a descending screech, no ground impact — they fall off-frame. */
  'death:flyer': {
    bus: 'sfx', gain: 2.6, dur: 0.6, throttle: 0.05, priority: 1, duck: 0,
    build(S, ch, t, o) {
      const r = o.r;
      S.voice(ch, t, { f0: 1420 * jit(r, 0.10), f1: 400, dur: 0.42, gain: 0.24, formant: 3100, formantTo: 1150, q: 6, drive: 2, growl: 31 });
      S.noise(ch, t, { kind: 'white', dur: 0.30, gain: 0.09, filter: 'bandpass', f0: 4200, f1: 1400, q: 3 });
      S.noise(ch, t + 0.20, { kind: 'pink', dur: 0.26, gain: 0.07, filter: 'highpass', f0: 900 });
    },
  },

  /** Trolls: a long roar that runs out of air, then a heavy topple. */
  'death:elite': {
    bus: 'sfx', gain: 0.8, dur: 1.2, throttle: 0.08, priority: 2, duck: 0.25,
    build(S, ch, t, o) {
      const r = o.r;
      S.voice(ch, t, { f0: 136 * jit(r, 0.08), f1: 52, dur: 0.78, gain: 0.34, formant: 520, formantTo: 240, q: 3.4, drive: 3.5, growl: 17 });
      S.noise(ch, t, { kind: 'brown', dur: 0.55, gain: 0.14, filter: 'lowpass', f0: 900, f1: 260, drive: 2 });
      S.thump(ch, t + 0.62, { f0: 78, f1: 27, dur: 0.42, gain: 0.55, drive: 1.5 });
      S.noise(ch, t + 0.62, { kind: 'brown', dur: 0.40, gain: 0.18, filter: 'lowpass', f0: 700, f1: 150 });
      S.noise(ch, t + 0.64, { kind: 'crackle', dur: 0.30, gain: 0.07, filter: 'bandpass', f0: 1800 });
    },
  },

  /** The boss going down. Everything else gets out of the way for it. */
  'death:boss': {
    bus: 'sfx', gain: 1, dur: 2.2, throttle: 0.5, priority: 2, duck: 0.55,
    build(S, ch, t) {
      S.voice(ch, t, { f0: 104, f1: 38, dur: 1.15, gain: 0.38, formant: 400, formantTo: 165, q: 3, drive: 4, growl: 13 });
      S.voice(ch, t + 0.03, { f0: 52, f1: 21, dur: 1.05, gain: 0.22, formant: 260, formantTo: 110, q: 2.4, drive: 3, growl: 11 });
      S.noise(ch, t, { kind: 'brown', dur: 0.9, gain: 0.18, filter: 'lowpass', f0: 800, f1: 180, drive: 2.4 });
      // The body landing, then the armour coming apart on top of it.
      S.thump(ch, t + 1.02, { f0: 68, f1: 20, dur: 0.7, gain: 0.9, drive: 1.6 });
      S.noise(ch, t + 1.02, { kind: 'brown', dur: 0.65, gain: 0.26, filter: 'lowpass', f0: 620, f1: 110 });
      S.noise(ch, t + 1.06, { kind: 'crackle', dur: 0.55, gain: 0.13, filter: 'bandpass', f0: 2100, q: 1.1 });
      S.clang(ch, t + 1.10, { f: 380, dur: 0.7, gain: 0.07, partials: [1, 1.37, 2.13, 3.02], type: 'square', spread: 0.7 });
    },
  },

  /** Fallback for any enemy family without its own vocal. */
  'death:generic': {
    bus: 'sfx', gain: 1.5, dur: 0.5, throttle: 0.05, priority: 1, duck: 0,
    build(S, ch, t, o) {
      S.voice(ch, t, { f0: 330 * jit(o.r, 0.14), f1: 110, dur: 0.34, gain: 0.26, formant: 1100, formantTo: 520, q: 4, drive: 2.6, growl: 22 });
      S.thump(ch, t + 0.26, { f0: 98, f1: 42, dur: 0.18, gain: 0.22 });
    },
  },

  /** A friendly soldier going down: armour clatter, no vocal heroics. */
  unitDown: {
    bus: 'sfx', gain: 1.5, dur: 0.55, throttle: 0.06, priority: 1, duck: 0,
    build(S, ch, t, o) {
      S.clang(ch, t, { f: 690 * jit(o.r, 0.12), dur: 0.34, gain: 0.12, partials: [1, 1.3, 1.92, 2.61], type: 'triangle', spread: 0.7 });
      S.thump(ch, t + 0.05, { f0: 108, f1: 40, dur: 0.24, gain: 0.32 });
      S.noise(ch, t + 0.05, { kind: 'pink', dur: 0.28, gain: 0.11, filter: 'lowpass', f0: 900, f1: 230 });
    },
  },

  /** Tower construction: three timber knocks, then the stone settling. */
  build: {
    bus: 'sfx', gain: 1, dur: 0.85, throttle: 0.12, priority: 2, duck: 0.22, spatial: false,
    build(S, ch, t) {
      const knock = (at, f) => {
        S.thump(ch, at, { f0: f, f1: f * 0.35, dur: 0.085, gain: 0.34, type: 'triangle' });
        S.noise(ch, at, { kind: 'pink', dur: 0.06, gain: 0.16, filter: 'lowpass', f0: 1400, f1: 500 });
      };
      knock(t, 232);
      knock(t + 0.075, 268);
      knock(t + 0.155, 310);
      S.noise(ch, t + 0.20, { kind: 'brown', dur: 0.38, gain: 0.24, filter: 'lowpass', f0: 720, f1: 160, drive: 1.6 });
      S.thump(ch, t + 0.20, { f0: 96, f1: 38, dur: 0.34, gain: 0.30 });
      S.clang(ch, t + 0.24, { f: 880, dur: 0.34, gain: 0.055, partials: [1, 1.5, 2.2], type: 'sine' });
    },
  },

  /** Upgrade: the same stone, plus a rising figure that says "better now". */
  upgrade: {
    bus: 'sfx', gain: 1.8, dur: 1.05, throttle: 0.15, priority: 2, duck: 0.28, spatial: false,
    build(S, ch, t) {
      const notes = [523.25, 659.25, 783.99, 1046.5];
      for (let i = 0; i < notes.length; i++) {
        S.tone(ch, t + i * 0.055, { f0: notes[i], type: 'triangle', dur: 0.20, gain: 0.115, attack: 0.004 });
      }
      S.noise(ch, t, { kind: 'brown', dur: 0.30, gain: 0.17, filter: 'lowpass', f0: 640, f1: 190 });
      S.thump(ch, t, { f0: 110, f1: 44, dur: 0.26, gain: 0.24 });
      S.noise(ch, t + 0.10, { kind: 'white', dur: 0.45, gain: 0.075, filter: 'bandpass', f0: 4800, f1: 9200, q: 1.6 });
      S.clang(ch, t + 0.22, { f: 1568, dur: 0.55, gain: 0.09, partials: [1, 1.5, 2.31], type: 'sine', spread: 0.35 });
    },
  },

  /** Selling: coins going back in the purse, plus a wooden dismantle thunk. */
  sell: {
    bus: 'sfx', gain: 2.4, dur: 0.55, throttle: 0.12, priority: 1, duck: 0.12, spatial: false,
    build(S, ch, t, o) {
      const r = o.r;
      for (let i = 0; i < 5; i++) {
        S.clang(ch, t + 0.02 + i * 0.035, {
          f: 2050 * (0.9 + ((i * 7 + r * 13) % 5) * 0.08),
          dur: 0.17, gain: 0.055, partials: [1, 1.51, 2.16], type: 'triangle', spread: 0.6,
        });
      }
      S.thump(ch, t, { f0: 180, f1: 62, dur: 0.20, gain: 0.28, type: 'triangle' });
      S.noise(ch, t, { kind: 'pink', dur: 0.18, gain: 0.12, filter: 'lowpass', f0: 1100, f1: 320 });
    },
  },

  /** Gold pickup: two bright coin partials, a beat apart. Deliberately tiny. */
  gold: {
    bus: 'sfx', gain: 2.2, dur: 0.24, throttle: 0.085, priority: 0, duck: 0, spatial: false,
    build(S, ch, t, o) {
      const b = jit(o.r, 0.045);
      S.clang(ch, t, { f: 2093 * b, dur: 0.16, gain: 0.115, partials: [1, 1.48, 2.21], type: 'triangle', spread: 0.55 });
      S.clang(ch, t + 0.045, { f: 3136 * b, dur: 0.12, gain: 0.075, partials: [1, 1.52], type: 'triangle', spread: 0.6 });
    },
  },

  /** A wave bonus or a big payout: a whole handful of coins. */
  goldBig: {
    bus: 'sfx', gain: 1.8, dur: 0.6, throttle: 0.3, priority: 1, duck: 0.1, spatial: false,
    build(S, ch, t, o) {
      const r = o.r;
      for (let i = 0; i < 7; i++) {
        S.clang(ch, t + i * 0.042, {
          f: 1950 * (0.92 + ((i * 5 + r * 11) % 6) * 0.075),
          dur: 0.2, gain: 0.07, partials: [1, 1.49, 2.19], type: 'triangle', spread: 0.55,
        });
      }
      S.tone(ch, t + 0.05, { f0: 784, f1: 1568, type: 'triangle', dur: 0.35, gain: 0.05, attack: 0.02 });
    },
  },

  // =====================================================================
  // 3. WAVE, LIVES, STINGERS
  // =====================================================================

  /**
   * War horn. Two brass notes a fifth apart over a war drum. Ducks the bed
   * deeply — this is the transition marker for the whole match.
   */
  waveStart: {
    bus: 'sfx', gain: 0.7, dur: 1.9, throttle: 1.4, priority: 2, duck: 0.5, spatial: false,
    build(S, ch, t) {
      S.brass(ch, t, { f0: 174.61, dur: 0.42, gain: 0.24, attack: 0.05, release: 0.16, open: 7 });
      S.brass(ch, t, { f0: 261.63, dur: 0.42, gain: 0.10, attack: 0.06, release: 0.16, open: 6 });
      S.brass(ch, t + 0.46, { f0: 261.63, dur: 0.85, gain: 0.26, attack: 0.045, release: 0.35, open: 8 });
      S.brass(ch, t + 0.46, { f0: 392.00, dur: 0.85, gain: 0.11, attack: 0.06, release: 0.35, open: 7 });
      // War drum under both notes.
      S.thump(ch, t, { f0: 96, f1: 36, dur: 0.45, gain: 0.42, drive: 1.5 });
      S.thump(ch, t + 0.46, { f0: 88, f1: 32, dur: 0.55, gain: 0.40, drive: 1.5 });
      S.noise(ch, t, { kind: 'brown', dur: 0.9, gain: 0.07, filter: 'lowpass', f0: 420, f1: 150 });
    },
  },

  /** A life lost: a gut-punch plus two heartbeats. Never subtle. */
  lifeLost: {
    bus: 'sfx', gain: 0.9, dur: 1.3, throttle: 0.28, priority: 2, duck: 0.45, spatial: false,
    build(S, ch, t) {
      S.thump(ch, t, { f0: 146, f1: 38, dur: 0.48, gain: 0.55, drive: 2 });
      S.brass(ch, t + 0.02, { f0: 196, f1: 155.6, dur: 0.5, gain: 0.17, attack: 0.02, release: 0.28, open: 4, vibratoCents: 4 });
      S.noise(ch, t, { kind: 'brown', dur: 0.65, gain: 0.15, filter: 'lowpass', f0: 520, f1: 140, drive: 1.5 });
      S.thump(ch, t + 0.42, { f0: 74, f1: 46, dur: 0.20, gain: 0.34 });
      S.thump(ch, t + 0.62, { f0: 68, f1: 42, dur: 0.26, gain: 0.26 });
    },
  },

  /** Victory fanfare — major, rising, bells on the tail. */
  victory: {
    bus: 'sfx', gain: 0.8, dur: 2.6, throttle: 2, priority: 2, duck: 0.7, spatial: false,
    build(S, ch, t) {
      const notes = [523.25, 659.25, 783.99];
      for (let i = 0; i < notes.length; i++) {
        S.brass(ch, t + i * 0.17, { f0: notes[i], dur: 0.24, gain: 0.20, attack: 0.03, release: 0.14, open: 7 });
        S.brass(ch, t + i * 0.17, { f0: notes[i] * 0.5, dur: 0.24, gain: 0.10, attack: 0.035, release: 0.14, open: 5 });
      }
      S.brass(ch, t + 0.52, { f0: 1046.5, dur: 0.95, gain: 0.22, attack: 0.03, release: 0.55, open: 8 });
      S.brass(ch, t + 0.52, { f0: 523.25, dur: 0.95, gain: 0.15, attack: 0.04, release: 0.55, open: 6 });
      S.brass(ch, t + 0.52, { f0: 349.23, dur: 0.95, gain: 0.10, attack: 0.05, release: 0.55, open: 5 });
      S.thump(ch, t, { f0: 92, f1: 36, dur: 0.4, gain: 0.34 });
      S.thump(ch, t + 0.52, { f0: 92, f1: 34, dur: 0.5, gain: 0.38 });
      S.clang(ch, t + 0.56, { f: 1046.5, dur: 1.3, gain: 0.075, partials: [1, 1.5, 2.24, 3.01], type: 'sine', spread: 0.3 });
    },
  },

  /** Defeat: the same brass, walked downward, with the air let out of it. */
  defeat: {
    bus: 'sfx', gain: 0.8, dur: 3.0, throttle: 2, priority: 2, duck: 0.8, spatial: false,
    build(S, ch, t) {
      const notes = [196.0, 174.61, 146.83];
      for (let i = 0; i < notes.length; i++) {
        S.brass(ch, t + i * 0.28, { f0: notes[i], dur: 0.30, gain: 0.20, attack: 0.05, release: 0.2, open: 4, vibratoCents: 5 });
      }
      S.brass(ch, t + 0.92, { f0: 110, f1: 98, dur: 1.3, gain: 0.24, attack: 0.09, release: 0.7, open: 3.4, vibratoCents: 7, sweepDur: 1.6 });
      S.brass(ch, t + 0.92, { f0: 164.81, dur: 1.3, gain: 0.11, attack: 0.12, release: 0.7, open: 3 });
      S.thump(ch, t + 0.92, { f0: 74, f1: 26, dur: 0.9, gain: 0.42, drive: 1.6 });
      S.noise(ch, t + 0.92, { kind: 'brown', dur: 1.4, gain: 0.11, filter: 'lowpass', f0: 380, f1: 110 });
    },
  },

  // =====================================================================
  // Spells, hero, wave-adjacent
  // =====================================================================

  /** Rain of Fire: the sky tearing open, then the impact. */
  spellFire: {
    bus: 'sfx', gain: 0.6, dur: 1.7, throttle: 0.4, priority: 2, duck: 0.5, spatial: false,
    build(S, ch, t) {
      S.noise(ch, t, { kind: 'brown', dur: 0.5, gain: 0.30, attack: 0.12, filter: 'lowpass', f0: 320, f1: 3200, drive: 2 });
      S.tone(ch, t, { f0: 90, f1: 340, type: 'sawtooth', dur: 0.5, gain: 0.10, attack: 0.15, lowpass: 500, lowpassTo: 2400 });
      SOUNDS.explosion.build(S, ch, t + 0.46, { r: 0.5 });
      S.noise(ch, t + 0.52, { kind: 'crackle', dur: 0.85, gain: 0.10, filter: 'bandpass', f0: 1900, q: 1 });
      S.thump(ch, t + 0.70, { f0: 84, f1: 24, dur: 0.55, gain: 0.45, drive: 1.6 });
    },
  },

  /** Reinforcements: a bright summon chord landing on a shield knock. */
  spellReinforce: {
    bus: 'sfx', gain: 1, dur: 1.1, throttle: 0.4, priority: 2, duck: 0.32, spatial: false,
    build(S, ch, t) {
      S.stack(ch, t, [392, 523.25, 659.25, 783.99], { type: 'triangle', dur: 0.42, gain: 0.10, attack: 0.012, strum: 0.045 });
      S.noise(ch, t, { kind: 'white', dur: 0.45, gain: 0.07, filter: 'bandpass', f0: 3600, f1: 7800, q: 1.6 });
      S.clang(ch, t + 0.22, { f: 520, dur: 0.36, gain: 0.13, partials: [1, 1.33, 1.94], type: 'square', spread: 0.7 });
      S.thump(ch, t + 0.22, { f0: 150, f1: 58, dur: 0.24, gain: 0.30 });
    },
  },

  heroWhirlwind: {
    bus: 'sfx', gain: 1.2, dur: 0.95, throttle: 0.3, priority: 2, duck: 0.2,
    build(S, ch, t) {
      for (let i = 0; i < 3; i++) {
        S.noise(ch, t + i * 0.14, { kind: 'white', dur: 0.20, gain: 0.20, attack: 0.03, filter: 'bandpass', f0: 700 + i * 260, f1: 2600 + i * 500, q: 4 });
        S.clang(ch, t + 0.08 + i * 0.14, { f: 1250 + i * 180, dur: 0.22, gain: 0.09, partials: [1, 1.44, 2.11] });
      }
      S.thump(ch, t + 0.42, { f0: 120, f1: 44, dur: 0.3, gain: 0.3 });
    },
  },

  heroWarcry: {
    bus: 'sfx', gain: 1.3, dur: 1.1, throttle: 0.5, priority: 2, duck: 0.3,
    build(S, ch, t) {
      S.voice(ch, t, { f0: 240, f1: 172, dur: 0.75, gain: 0.32, formant: 900, formantTo: 480, q: 3.2, drive: 3, growl: 14, attack: 0.03 });
      S.brass(ch, t + 0.05, { f0: 174.61, dur: 0.55, gain: 0.12, attack: 0.06, release: 0.25, open: 5 });
      S.thump(ch, t, { f0: 96, f1: 40, dur: 0.4, gain: 0.28 });
    },
  },

  heroSpawn: {
    bus: 'sfx', gain: 1.3, dur: 1.2, throttle: 0.5, priority: 2, duck: 0.3, spatial: false,
    build(S, ch, t) {
      S.stack(ch, t, [261.63, 392, 523.25], { type: 'triangle', dur: 0.55, gain: 0.11, attack: 0.02, strum: 0.05 });
      S.brass(ch, t + 0.12, { f0: 523.25, dur: 0.5, gain: 0.14, attack: 0.04, release: 0.3, open: 7 });
      S.clang(ch, t + 0.1, { f: 640, dur: 0.4, gain: 0.09, partials: [1, 1.34, 1.98], type: 'square', spread: 0.7 });
    },
  },

  heroDown: {
    bus: 'sfx', gain: 0.9, dur: 1.3, throttle: 0.5, priority: 2, duck: 0.4,
    build(S, ch, t) {
      S.voice(ch, t, { f0: 260, f1: 92, dur: 0.55, gain: 0.30, formant: 820, formantTo: 340, q: 3.4, drive: 3, growl: 15 });
      S.brass(ch, t + 0.1, { f0: 155.56, f1: 130.81, dur: 0.7, gain: 0.15, attack: 0.05, release: 0.35, open: 3.6, sweepDur: 0.9 });
      S.clang(ch, t + 0.42, { f: 620, dur: 0.45, gain: 0.11, partials: [1, 1.31, 1.93, 2.6], type: 'triangle', spread: 0.7 });
      S.thump(ch, t + 0.44, { f0: 96, f1: 34, dur: 0.35, gain: 0.36 });
    },
  },

  /** A boss walking onto the field. Everything stops for this. */
  bossSpawn: {
    bus: 'sfx', gain: 0.7, dur: 2.4, throttle: 2, priority: 2, duck: 0.7, spatial: false,
    build(S, ch, t) {
      S.voice(ch, t + 0.1, { f0: 62, f1: 122, dur: 0.65, gain: 0.30, formant: 240, formantTo: 620, q: 2.6, drive: 4, growl: 12, attack: 0.08 });
      S.voice(ch, t + 0.70, { f0: 128, f1: 46, dur: 1.05, gain: 0.40, formant: 640, formantTo: 190, q: 3, drive: 4.5, growl: 15 });
      S.noise(ch, t + 0.70, { kind: 'brown', dur: 1.0, gain: 0.20, filter: 'lowpass', f0: 900, f1: 170, drive: 2.5 });
      S.thump(ch, t, { f0: 70, f1: 24, dur: 0.7, gain: 0.55, drive: 1.6 });
      S.thump(ch, t + 0.70, { f0: 62, f1: 20, dur: 0.9, gain: 0.6, drive: 1.6 });
    },
  },

  /** Planting a rally banner: cloth snap plus the pole going into the dirt. */
  rally: {
    bus: 'sfx', gain: 1.4, dur: 0.5, throttle: 0.12, priority: 1, duck: 0,
    build(S, ch, t, o) {
      S.noise(ch, t, { kind: 'pink', dur: 0.26, gain: 0.17, attack: 0.006, filter: 'bandpass', f0: 950 * jit(o.r, 0.1), f1: 380, q: 2 });
      S.thump(ch, t + 0.06, { f0: 210, f1: 78, dur: 0.14, gain: 0.24, type: 'triangle' });
      S.clang(ch, t + 0.06, { f: 1180, dur: 0.22, gain: 0.045, partials: [1, 1.6], type: 'sine' });
    },
  },

  /** An enemy reaching the exit — used alongside lifeLost for heavy leaks. */
  leak: {
    bus: 'sfx', gain: 0.9, dur: 1.0, throttle: 0.25, priority: 2, duck: 0.4, spatial: false,
    build(S, ch, t) {
      S.brass(ch, t, { f0: 174.61, f1: 116.54, dur: 0.55, gain: 0.20, attack: 0.03, release: 0.3, open: 3.6, vibratoCents: 6, sweepDur: 0.8 });
      S.thump(ch, t, { f0: 120, f1: 34, dur: 0.45, gain: 0.42, drive: 1.8 });
      S.noise(ch, t, { kind: 'brown', dur: 0.6, gain: 0.13, filter: 'lowpass', f0: 460, f1: 130 });
    },
  },

  // =====================================================================
  // 5. UI
  // =====================================================================

  /** Wood knock. Bible §5.7: the chrome is stained plank and hammered pewter. */
  uiClick: {
    bus: 'ui', gain: 3.2, dur: 0.14, throttle: 0.03, priority: 1, duck: 0, spatial: false,
    build(S, ch, t, o) {
      S.thump(ch, t, { f0: 490 * jit(o.r, 0.05), f1: 240, dur: 0.05, gain: 0.32, type: 'triangle' });
      S.noise(ch, t, { kind: 'pink', dur: 0.035, gain: 0.18, filter: 'lowpass', f0: 2800, f1: 900 });
      S.clang(ch, t, { f: 1650, dur: 0.09, gain: 0.03, partials: [1, 1.62], type: 'sine', spread: 0.6 });
    },
  },

  uiHover: {
    bus: 'ui', gain: 8, dur: 0.07, throttle: 0.05, priority: 0, duck: 0, spatial: false,
    build(S, ch, t) {
      S.noise(ch, t, { kind: 'white', dur: 0.022, gain: 0.06, filter: 'bandpass', f0: 3800, q: 3 });
      S.tone(ch, t, { f0: 1180, type: 'sine', dur: 0.03, gain: 0.045, attack: 0.002 });
    },
  },

  /** Radial/panel springing open — bible §6, it overshoots, so does this. */
  panelOpen: {
    bus: 'ui', gain: 2.8, dur: 0.4, throttle: 0.08, priority: 1, duck: 0, spatial: false,
    build(S, ch, t) {
      S.noise(ch, t, { kind: 'pink', dur: 0.16, gain: 0.15, attack: 0.004, filter: 'bandpass', f0: 700, f1: 1900, q: 2 });
      S.thump(ch, t, { f0: 300, f1: 540, dur: 0.10, gain: 0.14, type: 'triangle' });
      S.clang(ch, t + 0.05, { f: 700, dur: 0.22, gain: 0.06, partials: [1, 1.42, 2.1], type: 'square', spread: 0.7 });
    },
  },

  panelClose: {
    bus: 'ui', gain: 5, dur: 0.3, throttle: 0.08, priority: 0, duck: 0, spatial: false,
    build(S, ch, t) {
      S.noise(ch, t, { kind: 'pink', dur: 0.13, gain: 0.12, attack: 0.003, filter: 'bandpass', f0: 1700, f1: 620, q: 2 });
      S.thump(ch, t, { f0: 420, f1: 210, dur: 0.08, gain: 0.14, type: 'triangle' });
    },
  },

  /** Not enough gold / spell on cooldown. Two dull descending blips. */
  invalid: {
    bus: 'ui', gain: 2.6, dur: 0.28, throttle: 0.12, priority: 1, duck: 0, spatial: false,
    build(S, ch, t) {
      S.tone(ch, t, { f0: 168, type: 'square', dur: 0.075, gain: 0.10, attack: 0.002, lowpass: 1400 });
      S.tone(ch, t + 0.075, { f0: 138, type: 'square', dur: 0.10, gain: 0.10, attack: 0.002, lowpass: 1200 });
      S.noise(ch, t, { kind: 'pink', dur: 0.06, gain: 0.09, filter: 'lowpass', f0: 900 });
    },
  },

  // =====================================================================
  // Silent aliases
  // =====================================================================
  //
  // Other lanes already call these names directly. They stay registered (so
  // `play()` never falls through to "unknown sound") but produce nothing,
  // because the same beat is voiced from the corresponding event handler where
  // the payload carries what we need:
  //   fire:<family>  -> `tower:fired` knows the projectile kind, so a musketeer
  //                     cracks and a ranger twangs instead of both twanging.
  //   enemyDeath     -> `enemy:died` knows the enemy family and its vocal.
  'fire:archer': SILENT,
  'fire:barracks': SILENT,
  'fire:mage': SILENT,
  'fire:artillery': SILENT,
  enemyDeath: SILENT,
};

/** Names other lanes may pass that resolve to a catalogue entry. */
export const ALIASES = {
  'hit:shell': 'explosion',
  'impact:arrow': 'hit:arrow',
  'impact:bullet': 'hit:bullet',
  'impact:bolt': 'hit:bolt',
  'impact:shell': 'explosion',
  towerBuild: 'build',
  towerUpgrade: 'upgrade',
  towerSell: 'sell',
  goldPickup: 'gold',
  lifeLost_: 'lifeLost',
  buttonPress: 'uiClick',
};

/** Enemy def id -> death vocal. Everything else falls back to death:generic. */
export const DEATH_BY_ENEMY = {
  goblin: 'death:gob',
  shaman: 'death:gob',
  wolf: 'death:beast',
  orc: 'death:orc',
  shieldbearer: 'death:orc',
  harpy: 'death:flyer',
  troll: 'death:elite',
  warlord: 'death:boss',
};

/** Enemy `kind` -> death vocal, used when the id is unknown (new enemy types). */
export const DEATH_BY_KIND = {
  trash: 'death:gob',
  armored: 'death:orc',
  caster: 'death:gob',
  flyer: 'death:flyer',
  elite: 'death:elite',
  boss: 'death:boss',
};

/** Projectile kind -> (launch, impact) pair. */
export const PROJECTILE_SOUNDS = {
  arrow: ['shot:arrow', 'hit:arrow'],
  bullet: ['shot:bullet', 'hit:bullet'],
  bolt: ['shot:bolt', 'hit:bolt'],
  shell: ['shot:shell', null], // the impact is the splash `explosion`
};
