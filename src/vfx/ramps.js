import { col } from '../core/Palette.js';

/**
 * Colour RAMPS — the single most important thing about Kingdom Rush VFX.
 *
 * Style bible §7, verbatim: "every effect goes white-hot core -> saturated mid
 * -> saturated dark -> transparent, in 3-4 discrete-ish steps."
 *
 * So a particle does not lerp between two colours. It walks a FOUR-STOP ramp,
 * and the walk is deliberately *sharpened* in `evalTo()` so the transitions
 * read as painted steps rather than as a smooth gradient. That sharpening is
 * what makes a blob look drawn instead of simulated; without it every explosion
 * turns into the same orange mush every engine produces.
 *
 * Stops are authored in sRGB hex (art-tool values) and stored LINEAR, because
 * that is what the shader consumes.
 *
 * A `gain` > 1 is how a core becomes genuinely emissive: the post stack's bloom
 * high-passes on max channel at 1.25 (see PostStack), so a stop multiplied past
 * that threshold blooms and everything below it does not. Be disciplined —
 * ramps here stay <= 1.0 and callers opt into gain per particle.
 */

/**
 * IMPORTANT: stop 0 is pure white ONLY on the ramps whose job is a white-hot
 * core. Everything else starts at its own saturated tint.
 *
 * Reason: `evalTo` holds each stop for the first third of its segment, so a
 * particle authored at `rt0: 0` sits on stop 0 for most of its early life. When
 * every ramp began at #FFFFFF, every effect in the game — poison, frost, stun
 * stars, arcane bolts — spent its most visible frames as an identical white
 * blob. §4.2 hangs readability on "a single unique accent colour per family";
 * a white-headed ramp destroys exactly that.
 *
 * Convention: rt0 0.00 = stop 0, 0.34 = stop 1, 0.67 = stop 2, 1.00 = stop 3.
 */
/** @type {Record<string, [number,number,number,number]>} */
const DEFS = {
  // --- fire / explosion (bible §7: #FFF6C0 -> #FFD23F -> #F2802B -> #5A4030)
  fire:      [0xFFF6C0, 0xFFD23F, 0xF2802B, 0x5A4030],
  fireHot:   [0xFFFFFF, 0xFFF3B0, 0xFFC61E, 0xF2621C],   // core: white-headed
  flame:     [0xFFF3B0, 0xFFC61E, 0xF2621C, 0xA02010],   // §7 tongue ramp, verbatim
  ember:     [0xFFE68A, 0xFFC61E, 0xF2621C, 0x4A1408],
  /**
   * THE CAULIFLOWER BODY. Round 1 authored this as
   * [#FFD23F, #F2802B, #8A4418, #3A2010] and then walked it at rt1 = 1.0 over a
   * half-second life, so by the time anyone screenshotted it the mass had
   * already reached stop 2 and read as flat mid-brown. The bible's ramp has
   * FOUR steps and the #FFD23F one is doing all the work in kr-04 — so the two
   * bright steps are duplicated at the head, which biases the first ~40% of any
   * walk into yellow instead of racing past it.
   */
  gold2:     [0xFFD23F, 0xFFA828, 0xF2802B, 0x8A4418],
  /** The yellow crescent pass — never walks off #FFD23F while it is alive. */
  lick:      [0xFFE071, 0xFFD23F, 0xFFC61E, 0xF2802B],

  // --- smoke (bible §7: round opaque puffs #6B6055 -> #A79C90) ---------
  smoke:     [0xB0A08A, 0x8A7660, 0x5E4A3A, 0x2E2620],
  smokeDark: [0x7A6B58, 0x5A4030, 0x3A2A20, 0x1C1512],
  dust:      [0xF6EBD0, 0xDCC9A2, 0xAD9673, 0x6E6047],
  /** §9 finding: debris must read LIGHT on dark smoke, not like a grass decal. */
  debris:    [0xC8BEB0, 0xA79C90, 0x7A7066, 0x4A443E],

  // --- magic schools ---------------------------------------------------
  arcane:    [0xFFC0F4, 0xFF3CE0, 0xC22FB0, 0x5E1470],
  arcaneHot: [0xFFFFFF, 0xFFC0F4, 0xFF3CE0, 0x9A2BC0],
  violet:    [0xEBD0FF, 0xC04CFF, 0x8A34D0, 0x3E2050],
  holy:      [0xFFF6D2, 0xFFD84A, 0xE0A014, 0x9A6A18],
  holyHot:   [0xFFFFFF, 0xFFF3D0, 0xFFD84A, 0xC99B4D],
  frost:     [0xDFFDFF, 0x7DEBFF, 0x25C4F0, 0x18507A],
  poison:    [0xD8FF8C, 0x8CE01E, 0x3E7A14, 0x1B3A08],
  nature:    [0xD8FFA8, 0x7CFF3C, 0x2E8F22, 0x11380C],
  lightning: [0xFFFFFF, 0xEAFBFF, 0x4CC8FF, 0x1E5A82],
  soul:      [0xEBFEFF, 0x9BF2E8, 0x35BCD8, 0x2A5C9E],
  voidfx:    [0xE8C0FF, 0xB05CE8, 0x681D83, 0x151248],

  // --- materials -------------------------------------------------------
  gold:      [0xFFF6B0, 0xFFEA26, 0xC99B4D, 0x6C5334],
  steel:     [0xFFFFFF, 0xF2ECD0, 0xB9BDBD, 0x4A4746],   // sparks: white-headed
  rock:      [0x9A9192, 0x746A6C, 0x483F41, 0x201B1D],
  wood:      [0xB08A52, 0x6B512F, 0x47402E, 0x22190F],
  bone:      [0xFFFAEA, 0xE6DCC0, 0xA89B8E, 0x554C46],
  blood:     [0xC0392B, 0x8A2018, 0x4A1210, 0x1A0806],
  ichor:     [0xC8F06A, 0x7FA824, 0x3E5C10, 0x141F06],

  // --- signalling ------------------------------------------------------
  white:     [0xFFFFFF, 0xFFFFFF, 0xFFF3D0, 0xFFE8B0],
  ally:      [0xDCEBFF, 0x6BA8F0, 0x2E6DB4, 0x123058],
  danger:    [0xFFD8B0, 0xE8701C, 0xC0392B, 0x3A0E08],
  scorch:    [0x3A2A1E, 0x281C14, 0x18110C, 0x0C0806],
  /** Rain-of-Fire ground telegraph. Saturated enough to survive over water. */
  aoe:       [0xF2621C, 0xC0301A, 0xA02010, 0x7A1808],

  /**
   * STATUS BODY TINTS. §6: "slowed/poisoned enemies get a persistent colour
   * TINT". We cannot reach into the enemy material from this lane, so the tint
   * is painted the way Kingdom Rush actually paints it — look at the ogre in
   * kr-02 and the two units in kr-04: they are covered by big flat SATURATED
   * blobs of the status colour, not subtly hue-shifted. These ramps are
   * deliberately flat (all four stops in a narrow band) because a body tint
   * that walks its ramp strobes.
   */
  tintPoison: [0x9BFF52, 0x7CFF3C, 0x5FD424, 0x3E7A14],
  tintChill:  [0x9BF0FF, 0x4CE0FF, 0x30B4E0, 0x1E6E96],
  tintBurn:   [0xFFD86A, 0xFFC61E, 0xF2802B, 0xC04010],
};

/**
 * THE ONE EXPOSURE LEVER.
 *
 * Additive VFX is composited into a HalfFloat LINEAR buffer and only tone-mapped
 * at the very end by the OutputPass (ACES). ACES desaturates hard above ~1.0, so
 * an additive core authored at linear 2.5 does not read as "bright orange" — it
 * reads as WHITE, and every effect in the game collapses to the same colourless
 * blob. That is the single most common way a particle system ruins an art
 * direction, and it is exactly what the first pass of this system did.
 *
 * Authoring gains stay expressive (a core is `gain: 2.6`, a mote `gain: 1.5`)
 * and this constant scales the whole additive layer into the band where hue
 * survives: peaks land around 1.3-1.8, which is just over PostStack's 1.25 bloom
 * threshold, so cores bloom and nothing else does.
 *
 * Retune HERE, never per-effect.
 */
export const ADDITIVE_EXPOSURE = 0.60;

const STOPS = 4;
const STRIDE = STOPS * 3;
const CAPACITY = 96;

export class RampTable {
  constructor() {
    this.data = new Float32Array(CAPACITY * STRIDE);
    this.ids = new Map();
    this.n = 0;
    for (const k in DEFS) this.define(k, DEFS[k]);
  }

  /** @param {number[]} hexes exactly four sRGB hex stops */
  define(name, hexes) {
    if (this.ids.has(name)) return this.ids.get(name);
    const id = this.n++;
    if (id >= CAPACITY) { this.n = CAPACITY - 1; return 0; }
    const base = id * STRIDE;
    for (let s = 0; s < STOPS; s++) {
      const c = col(hexes[Math.min(s, hexes.length - 1)]);
      this.data[base + s * 3] = c.r;
      this.data[base + s * 3 + 1] = c.g;
      this.data[base + s * 3 + 2] = c.b;
    }
    this.ids.set(name, id);
    return id;
  }

  /** @returns {number} ramp id; unknown names fall back to `fire`. */
  id(name) {
    if (typeof name === 'number') return name;
    const hit = this.ids.get(name);
    return hit === undefined ? 0 : hit;
  }

  /**
   * Ad-hoc two-colour ramp for callers that pass raw hex. Cached, so the table
   * does not grow without bound during a battle.
   */
  pair(a, b) {
    const key = `~${a.toString(16)}_${b.toString(16)}`;
    const hit = this.ids.get(key);
    if (hit !== undefined) return hit;
    const ca = col(a), cb = col(b);
    const mid = (t) => (
      (Math.round((ca.r + (cb.r - ca.r) * t) * 255) << 16) |
      (Math.round((ca.g + (cb.g - ca.g) * t) * 255) << 8) |
      Math.round((ca.b + (cb.b - ca.b) * t) * 255)
    );
    // Stored as if authored in sRGB, so round-trip through `col()` is close
    // enough for an ad-hoc ramp — exactness only matters for the named ones.
    return this.define(key, [a, mid(0.34), mid(0.67), b]);
  }

  /**
   * Sample ramp `id` at `t` in [0,1] into `out` (length >= 3), scaled by `gain`.
   *
   * The `f` remap is the "discrete-ish" part: inside each of the three segments
   * the colour holds for the first third, snaps across the middle third, and
   * holds again. Three visible steps, no visible banding artefacts.
   */
  evalTo(id, t, gain, out) {
    const d = this.data;
    const base = id * STRIDE;
    const u = (t < 0 ? 0 : t > 1 ? 1 : t) * 3;
    let i = u | 0; if (i > 2) i = 2;
    let f = u - i;
    f = f < 0.30 ? 0 : f > 0.70 ? 1 : (f - 0.30) * 2.5;
    f = f * f * (3 - 2 * f);
    const o = base + i * 3;
    out[0] = (d[o] + (d[o + 3] - d[o]) * f) * gain;
    out[1] = (d[o + 1] + (d[o + 4] - d[o + 1]) * f) * gain;
    out[2] = (d[o + 2] + (d[o + 5] - d[o + 2]) * f) * gain;
    return out;
  }
}
