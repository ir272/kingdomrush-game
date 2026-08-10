import { HEX } from '../core/Palette.js';
import { SHAPE } from './shapes.js';
import { DECAL } from './DecalField.js';
import { WORD_SETS } from './TextField.js';

/**
 * THE EFFECT LIBRARY.
 *
 * Every entry is a named, tunable, pooled effect. `game.vfx.emit(name, pos,
 * opts)` is the only door in; nothing outside src/vfx touches particles.
 *
 * THE THREE RULES EVERY ENTRY OBEYS (style bible §7)
 *
 *  A. FEW, LARGE, HARD-EDGED. A KR explosion is six overlapping circles, not
 *     six hundred sprites. If an effect here spawns more than ~50 particles it
 *     is wrong, and if its blobs are under ~0.3 world units (7 px) they are
 *     invisible noise. Count and size are the whole art direction.
 *
 *  B. HARD BRIGHT CORE, SOFT FALLOFF, SHORT LIFE. Cores pop in over 2-4 frames
 *     (`pop`), peak inside 100 ms, and are gone by 300 ms. Only smoke, scorch
 *     and ground hazards are allowed to outlive 1 s (§7's explicit exception).
 *
 *  C. ADDITIVE ONLY WHERE IT EMITS. `gain > 1.25` crosses the bloom threshold
 *     in PostStack. That is reserved for things that are literally light:
 *     detonation cores, magic, muzzle flash, holy flash. Smoke, dust, debris
 *     and fireball BODIES are normal-blended and inked, because in kr-04 they
 *     are visibly opaque objects that occlude what is behind them.
 *
 * Every effect also carries a DIRECTIONAL component where one exists, because
 * §4 readability depends on a hit reading as coming FROM somewhere.
 */

const TAU = Math.PI * 2;

// --------------------------------------------------------------- utilities

/** Unit direction from opts, defaulting to "straight down out of the sky". */
function dirOf(o, out) {
  let dx = o?.dir?.x ?? o?.dx ?? 0;
  let dy = o?.dir?.y ?? o?.dy ?? -1;
  let dz = o?.dir?.z ?? o?.dz ?? 0;
  const l = Math.hypot(dx, dy, dz);
  if (l < 1e-5) { dx = 0; dy = -1; dz = 0; }
  else { dx /= l; dy /= l; dz /= l; }
  out[0] = dx; out[1] = dy; out[2] = dz;
  return out;
}

/** Any unit vector perpendicular to d. */
function perp(d, out) {
  // Cross d with whichever cardinal axis it is least aligned with.
  const ax = Math.abs(d[1]) < 0.9 ? 0 : 1, ay = Math.abs(d[1]) < 0.9 ? 1 : 0;
  const px = d[1] * 0 - d[2] * ay;
  const py = d[2] * ax - d[0] * 0;
  const pz = d[0] * ay - d[1] * ax;
  const l = Math.hypot(px, py, pz) || 1;
  out[0] = px / l; out[1] = py / l; out[2] = pz / l;
  return out;
}

const _d = new Float32Array(3);
const _p1 = new Float32Array(3);
const _p2 = new Float32Array(3);
const _dn = new Float32Array(3);

/** Random direction inside a cone of half-angle `spread` around d. */
function coneDir(rng, dRaw, spread, out) {
  const dl = Math.hypot(dRaw[0], dRaw[1], dRaw[2]) || 1;
  _dn[0] = dRaw[0] / dl; _dn[1] = dRaw[1] / dl; _dn[2] = dRaw[2] / dl;
  const d = _dn;
  perp(d, _p1);
  // second perpendicular = d x p1
  _p2[0] = d[1] * _p1[2] - d[2] * _p1[1];
  _p2[1] = d[2] * _p1[0] - d[0] * _p1[2];
  _p2[2] = d[0] * _p1[1] - d[1] * _p1[0];
  const a = rng.range(0, TAU);
  const r = Math.tan(spread) * Math.sqrt(rng.next());
  const cx = Math.cos(a) * r, cy = Math.sin(a) * r;
  let ox = d[0] + _p1[0] * cx + _p2[0] * cy;
  let oy = d[1] + _p1[1] * cx + _p2[1] * cy;
  let oz = d[2] + _p1[2] * cx + _p2[2] * cy;
  const l = Math.hypot(ox, oy, oz) || 1;
  out[0] = ox / l; out[1] = oy / l; out[2] = oz / l;
  return out;
}

const _cd = new Float32Array(3);

/**
 * Rate gate for the SPENDY part of a continuous status aura.
 *
 * The body tint has to be redrawn every single tick (see the STATUSES block),
 * but the flame tongues, bubbles and motes that garnish it must not be: at
 * 60 Hz a burning goblin was emitting 120 fire tongues a second, whose additive
 * kernels summed into a white blob that erased the unit. `slot` is derived from
 * the enemy's index so twenty afflicted units do not all garnish on the same
 * frame — an aura that pulses in lockstep across a wave reads as a strobe.
 */
function garnish(v, o, every) {
  return ((v.game.engine.tick + (o.slot ?? 0)) % every) === 0;
}

/**
 * Where meteor `i` of `n` lands inside a Rain of Fire.
 *
 * Deterministic and RNG-free ON PURPOSE: the telegraph markers and the meteors
 * themselves are spawned from two different call sites almost a second apart,
 * and if they drew from the shared stream they would disagree the moment any
 * other effect fired in between — a telegraph that lies about where the rock
 * lands is worse than no telegraph.
 *
 * Golden-angle azimuth with sqrt-spaced radii spreads the volley evenly across
 * the WHOLE disc (§2 finding: round 1 stacked them near the centre and covered
 * about half the declared AoE).
 */
function meteorSite(p, r, i, n) {
  const a = i * 2.39996323 + 0.7;
  // Alternate outside-in rather than walking outward: the volley is staggered
  // in time, so a sequential radius would put every early impact in the middle
  // of the disc and a frame captured mid-barrage would still under-read the
  // AoE. k = n-1, 0, n-2, 1, ... is a permutation for any n.
  const k = (i & 1) ? (i >> 1) : (n - 1 - (i >> 1));
  const rr = r * 0.82 * Math.sqrt((k + 0.42) / Math.max(1, n));
  return [p.x + Math.cos(a) * rr, p.z + Math.sin(a) * rr];
}

// ============================================================ the library

export const EFFECTS = {

  // -------------------------------------------------------------- EXPLOSION
  /**
   * THE MONEY SHOT (kr-04). Nine layers, in strict back-to-front reading order:
   * ground glow, shock ring, crater, dust skirt, fireball cauliflower, hot core,
   * sparks, debris chips, smoke rolls — then a scorch that outlives all of it.
   *
   * §7: "a cluster of overlapping circles forming a cauliflower mass, ramping
   * white-hot core -> yellow -> orange -> dark smoke-brown, with 3-6 dark round
   * smoke puffs peeling off the top and a few dark debris chips flung out.
   * Lifetime ~0.5 s, big scale-up in the first 3 frames then a slow
   * shrink-and-fade. Often paired with a flat expanding ring on the ground."
   */
  explosion: (v, p, o = {}) => {
    const r = Math.max(0.9, o.radius ?? 2.2);
    const gy = v.groundY(p.x, p.z);
    const rng = v.rng;
    const y = p.y;

    // 1. GROUND FOOTPRINT (§12 finding — round 1 left the path pristine).
    //    Hard expanding #FFD23F ring, a light pool, and a scorch that outlives
    //    the whole effect. §7: "often paired with a flat expanding RING on the
    //    ground plane (ellipse, 0.8 squash)" — we get the squash for free from
    //    the 53-degree camera because these are real quads in XZ.
    v.decals.spawn({ x: p.x, y: gy + 0.05, z: p.z, radius: r * 0.85, endRadius: r * 1.15,
      life: 0.28, shape: DECAL.GLOW, ramp: 'fire', rt0: 0.34, rt1: 0.9,
      gain: 1.0, alpha: 0.17, additive: true });
    v.decals.spawn({ x: p.x, y: gy + 0.075, z: p.z, radius: r * 0.45, endRadius: r * 2.0,
      life: 0.25, shape: DECAL.RING, ramp: 'lick', rt0: 0.20, rt1: 0.95,
      gain: 1.5, alpha: 1, additive: true, rot: rng.range(0, TAU) });
    v.decals.spawn({ x: p.x, y: gy + 0.035, z: p.z, radius: r * 0.62,
      life: 0.5, shape: DECAL.CRATER, ramp: 'scorch', rt0: 0, rt1: 0.4,
      alpha: 0.50, endAlpha: 0.40, rot: rng.range(0, TAU) });
    // §3.4 detail density is inversely proportional to gameplay importance —
    // a scorch that competes with the path for attention is a bug, not polish.
    v.decals.spawn({ x: p.x, y: gy + 0.03, z: p.z, radius: r * 0.85, endRadius: r * 0.95,
      life: 5.0, shape: DECAL.SCORCH, ramp: 'scorch', rt0: 0.2, rt1: 1.0,
      alpha: 0.34, endAlpha: 0, hold: 0.45, rot: rng.range(0, TAU) });

    // 2. WHITE-HOT CORE. §6 finding: cores are now 0.3-0.4x the outer radius
    //    with a HARD edge, not a 90 px featureless wash. Two of them, one
    //    smaller and whiter than the other, and they are the only truly
    //    emissive part of the blast.
    v.parts.spawn({ x: p.x, y: y + r * 0.30, z: p.z, size: r * 0.30, endSize: r * 0.11,
      life: 0.14, pop: 0.020, hold: 0.45, ramp: 'fireHot', rt0: 0.0, rt1: 0.45, gain: 1.9,
      shape: SHAPE.CORE, additive: true, alpha: 1, endAlpha: 0, drag: 6 });
    v.parts.spawn({ x: p.x, y: y + r * 0.34, z: p.z, size: r * 0.16, endSize: r * 0.06,
      life: 0.10, pop: 0.014, hold: 0.5, ramp: 'white', gain: 1.7,
      shape: SHAPE.CORE, additive: true, alpha: 1, endAlpha: 0, drag: 7 });

    // 3. THE CAULIFLOWER. Look at kr-04: the mass is only TWO colours — a
    //    cluster of gold-orange lobes, and dark warm-brown lobes stacked above
    //    and behind them. Not a gradient, not a fireball with smoke fading out
    //    of it: two flat reads, hard-edged, overlapping.
    //
    //    ROUND 2: every one of these now runs alpha 1 with `hold`, so it stays
    //    OPAQUE for the first ~60% of its life. Round 1 ran them at 0.7-0.92
    //    with a quadratic fade from frame zero, which is why you could read
    //    riverbank pebbles and grass decals straight through the blast and the
    //    six countable lobes collapsed into one brown wash.
    const GOLD = 6;
    for (let i = 0; i < GOLD; i++) {
      const a = (i / GOLD) * TAU + rng.range(-0.25, 0.25);
      const rr = i === 0 ? 0 : r * rng.range(0.30, 0.55);
      const sz = r * rng.range(1.20, 1.55);
      const cx = p.x + Math.cos(a) * rr, cz = p.z + Math.sin(a) * rr;
      const cy = y + r * (0.16 + rng.range(0, 0.26));
      v.parts.spawn({
        x: cx, y: cy, z: cz,
        vx: Math.cos(a) * r * 1.5, vy: r * rng.range(0.4, 1.2), vz: Math.sin(a) * r * 1.5,
        size: sz, endSize: sz * 0.66, life: rng.range(0.40, 0.54), pop: 0.045, hold: 0.60,
        // rt1 0.62 keeps the body inside the ramp's two BRIGHT steps for its
        // whole life. Walking to 1.0 is what turned round 1's fireball brown.
        ramp: 'gold2', rt0: 0.0, rt1: 0.72, gain: 1.05,
        shape: SHAPE.BLOB, ink: 0.95, alpha: 1, endAlpha: 0,
        drag: 4.2, gravity: 1.0, rot: rng.range(0, TAU), spin: rng.range(-1.4, 1.4),
      });
      // §4 finding: THE YELLOW CRESCENTS. In kr-04 the #FFD23F licks sitting on
      // the lower-left of each puff are what make the mass read as fire rather
      // than as dirt. Key is top-left (§3.1), so the flame shows on the shadow
      // side. No ink — a lick is light, not an object.
      if (i < 4) {
        v.parts.spawn({
          x: cx - r * 0.16, y: cy - r * 0.14, z: cz + r * 0.10,
          vx: Math.cos(a) * r * 1.2, vy: r * rng.range(0.2, 0.8), vz: Math.sin(a) * r * 1.2,
          size: sz * 0.52, endSize: sz * 0.22, life: rng.range(0.20, 0.30), pop: 0.030, hold: 0.55,
          ramp: 'lick', rt0: 0.30, rt1: 0.75, gain: 1.10,
          shape: SHAPE.CRESC, ink: 0, alpha: 1, endAlpha: 0,
          drag: 4.4, gravity: 0.8, rot: rng.range(-0.5, 0.5), spin: rng.range(-1.0, 1.0),
        });
      }
    }
    // dark lobes: sit HIGHER and slightly behind, so the gold reads in front.
    // Their `pop` is long (0.13 s = 8 frames) which is the mass-budget lever the
    // critic asked for: the first four frames of the blast are ~70% fire, and
    // the smoke only takes over after ~0.25 s.
    const DARK = 4;
    for (let i = 0; i < DARK; i++) {
      const a = (i / DARK) * TAU + 0.7 + rng.range(-0.25, 0.25);
      const rr = r * rng.range(0.30, 0.55);
      const sz = r * rng.range(1.05, 1.40);
      v.parts.spawn({
        x: p.x + Math.cos(a) * rr, y: y + r * (0.55 + rng.range(0, 0.3)), z: p.z + Math.sin(a) * rr - r * 0.2,
        vx: Math.cos(a) * r * 1.1, vy: r * rng.range(0.9, 1.8), vz: Math.sin(a) * r * 1.1,
        size: sz * 0.55, endSize: sz * 1.15, life: rng.range(0.55, 0.80), pop: 0.17, hold: 0.55,
        ramp: 'smokeDark', rt0: 0.05, rt1: 1.0, gain: 1.0,
        shape: SHAPE.PUFF, ink: 1.0, alpha: 1, endAlpha: 0,
        drag: 2.6, gravity: 0.8, rot: rng.range(0, TAU), spin: rng.range(-1.3, 1.3),
      });
    }

    // 4. dust skirt — hugs the ground, sells the blast as a ground event.
    //    Kept DELIBERATELY small and dark: kr-04's detonation has no cream
    //    halo, and round 2's first attempt at this ringed the fireball with
    //    seven pale puffs that read as popcorn and buried the gold lobes.
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * TAU + rng.range(-0.3, 0.3);
      const sp = r * rng.range(2.1, 3.3);
      v.parts.spawn({
        x: p.x + Math.cos(a) * r * 0.3, y: gy + 0.18, z: p.z + Math.sin(a) * r * 0.3,
        vx: Math.cos(a) * sp, vy: rng.range(0.3, 1.1), vz: Math.sin(a) * sp,
        size: r * 0.34, endSize: r * 0.62, life: rng.range(0.4, 0.58), pop: 0.05, hold: 0.45,
        ramp: 'dust', rt0: 0.70, rt1: 1.0, shape: SHAPE.PUFF, ink: 0.95,
        alpha: 0.9, endAlpha: 0, drag: 3.4, gravity: 0.3,
        rot: rng.range(0, TAU), spin: rng.range(-1.6, 1.6),
      });
    }

    // 5. smoke rolls peeling off the top — opaque, slow, they ROLL not diffuse
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * TAU + rng.range(-0.35, 0.35);
      v.parts.spawn({
        x: p.x + Math.cos(a) * r * 0.45, y: y + r * 0.85, z: p.z + Math.sin(a) * r * 0.45,
        vx: Math.cos(a) * r * 0.85, vy: rng.range(1.8, 3.2), vz: Math.sin(a) * r * 0.85,
        // MASS BUDGET (§4 finding). The smoke rolls scale AND fade in over
        // 0.26 s, so the first four frames of a detonation are ~70% fire and
        // the smoke only takes the frame over after ~0.25 s — which is the
        // order kr-04 reads in. Round 1 had them at half alpha by frame four,
        // so every explosion was smoke-dominant before it had finished igniting.
        size: r * 0.34, endSize: r * 1.05, life: rng.range(0.75, 1.0), pop: 0.26, hold: 0.55,
        ramp: 'smoke', rt0: 0.30, rt1: 1.0, shape: SHAPE.PUFF, ink: 1.0,
        alpha: 1, endAlpha: 0, drag: 1.5, gravity: 0.6,
        rot: rng.range(0, TAU), spin: rng.range(-1.1, 1.1),
      });
    }

    // 6. sparks: short radiating streaks, oriented along their own velocity.
    //    Yellow, not white — §4's ramp, and it keeps them distinct from the
    //    steel sparks a physical hit throws.
    for (let i = 0; i < 10; i++) {
      const a = rng.range(0, TAU), el = rng.range(0.1, 1.1);
      const sp = rng.range(7, 14);
      const dx = Math.cos(a) * sp, dy = el * sp * 0.75, dz = Math.sin(a) * sp;
      v.parts.spawn({
        x: p.x, y: y + r * 0.25, z: p.z, vx: dx, vy: dy, vz: dz,
        size: rng.range(0.6, 1.0), endSize: 0.12, life: rng.range(0.14, 0.26), pop: 0.02,
        ramp: 'lick', rt0: 0.0, rt1: 0.9, gain: 1.9, shape: SHAPE.SPARK,
        additive: true, alpha: 1, endAlpha: 0, drag: 5.5, gravity: -7,
        rot: v.screenAngle(dx, dy, dz),
      });
    }

    // 7. DEBRIS. §9 finding: round 1 flung 14 dark 3-pointed chips, which is
    //    the same motif and value as the level's own grass clutter, so they
    //    read as "grass showing through the smoke". kr-04 uses ~5 discrete
    //    LIGHT pebbles. Fewer, smaller, warm grey, inked — light on dark.
    for (let i = 0; i < 5; i++) {
      const a = rng.range(0, TAU), sp = rng.range(4.5, 9.5);
      v.parts.spawn({
        x: p.x, y: y + 0.2, z: p.z,
        vx: Math.cos(a) * sp, vy: rng.range(5, 10), vz: Math.sin(a) * sp,
        size: rng.range(0.26, 0.40), endSize: rng.range(0.24, 0.36),
        life: rng.range(0.8, 1.1), pop: 0.02, hold: 0.7,
        ramp: 'debris', rt0: 0.28, rt1: 0.75, shape: SHAPE.CHIP, ink: 1.0,
        alpha: 1, endAlpha: 0, drag: 0.35, gravity: -26,
        rot: rng.range(0, TAU), spin: rng.range(-16, 16),
        floorY: gy + 0.05, bounce: 0.32,
      });
    }
    // ...plus the cheap bright channel: short yellow dashes, no mass, no ink.
    for (let i = 0; i < 5; i++) {
      const a = rng.range(0, TAU), sp = rng.range(5, 11);
      const dx = Math.cos(a) * sp, dy = rng.range(3, 8), dz = Math.sin(a) * sp;
      v.parts.spawn({
        x: p.x, y: y + r * 0.35, z: p.z, vx: dx, vy: dy, vz: dz,
        size: rng.range(0.34, 0.52), endSize: 0.06, life: rng.range(0.24, 0.40), pop: 0.02,
        ramp: 'lick', rt0: 0.15, rt1: 1.0, gain: 1.7, shape: SHAPE.SPARK,
        additive: true, alpha: 1, endAlpha: 0, drag: 2.4, gravity: -12,
        rot: v.screenAngle(dx, dy, dz),
      });
    }

    v.game.renderer?.addShake?.(Math.min(0.22, 0.055 * r));
    v.word(p, 'splash', { size: 1.05 + r * 0.06, blastR: r });
  },

  /** Rain-of-Fire hit: a visible descent streak, then the detonation. */
  meteorImpact: (v, p, o = {}) => {
    const r = (o.radius ?? 2.3) * 1.0;
    const rng = v.rng;
    // The meteor arrived this instant; draw the sky-streak it came in on so a
    // frozen frame still reads as "something fell here" (kr-04's telegraphed
    // artillery). The ribbon is pre-filled and immediately detached to fade.
    const lean = rng.range(-0.35, 0.35);
    v.streak(p.x - lean * 9, p.y + 15, p.z - 5.5, p.x, p.y + 0.2, p.z, 'meteor', 12);
    // A tail of fire left hanging in the air along the descent.
    for (let i = 0; i < 7; i++) {
      const k = i / 7;
      v.parts.spawn({
        x: p.x - lean * 9 * k + rng.range(-0.2, 0.2), y: p.y + 0.4 + 15 * k, z: p.z - 5.5 * k,
        vx: rng.range(-0.4, 0.4), vy: rng.range(0.6, 1.8), vz: rng.range(-0.4, 0.4),
        size: 0.9 - k * 0.35, endSize: 1.5 - k * 0.5, life: 0.34 + k * 0.18, pop: 0.03,
        ramp: k < 0.4 ? 'fire' : 'smokeDark', rt0: 0.2, rt1: 1.0,
        shape: SHAPE.PUFF, ink: 0.7, alpha: 0.9, endAlpha: 0, drag: 2.0,
        rot: rng.range(0, TAU), spin: rng.range(-1, 1),
      });
    }
    EFFECTS.explosion(v, p, { radius: r });
    // Burning ground for a beat after — §7 allows persistent hazards past 1 s.
    const gy = v.groundY(p.x, p.z);
    v.decals.spawn({ x: p.x, y: gy + 0.055, z: p.z, radius: r * 0.6, endRadius: r * 0.42,
      life: 1.4, shape: DECAL.GLOW, ramp: 'fire', rt0: 0.55, rt1: 1.0,
      gain: 1.0, alpha: 0.22, additive: true });
    for (let i = 0; i < 5; i++) {
      v.schedule(i * 0.18, () => {
        const a = rng.range(0, TAU), rr = rng.range(0, r * 0.6);
        EFFECTS.flameTongue(v, { x: p.x + Math.cos(a) * rr, y: gy, z: p.z + Math.sin(a) * rr },
          { scale: 0.9 });
      });
    }
  },

  /**
   * A single fire tongue — the atom of every burning thing.
   *
   * §7: tongues are "rounded, not wispy", ramping #FFF3B0 -> #FFC61E -> #F2621C
   * -> #A02010. Crucially they are PAINTED, so the tongue body is normal-blended
   * and inked, with only a small additive kernel at its base. Additive tongues
   * stack: three overlapping ones on one burning enemy sum past the bloom
   * threshold and the whole unit turns into a white smear.
   */
  flameTongue: (v, p, o = {}) => {
    const s = o.scale ?? 1;
    const rng = v.rng;
    v.parts.spawn({
      x: p.x + rng.range(-0.08, 0.08) * s, y: p.y + 0.28 * s, z: p.z + rng.range(-0.08, 0.08) * s,
      vy: rng.range(1.4, 2.4) * s, vx: rng.range(-0.25, 0.25), vz: rng.range(-0.25, 0.25),
      size: rng.range(0.85, 1.2) * s, endSize: 0.20 * s,
      life: rng.range(0.26, 0.40), pop: 0.045, hold: 0.5,
      // rt0 0.30, not 0: the §7 tongue ramp opens on #FFF3B0, and a persistent
      // burn that spends a third of every tongue's life on the pale head reads
      // as a white smear rather than as fire. The cream stop is for the
      // instant of ignition; a burning enemy lives in the #FFC61E band.
      ramp: 'flame', rt0: 0.30, rt1: 1.0, gain: 1.0,
      shape: SHAPE.FLAME, ink: 0.9, alpha: 1, endAlpha: 0, drag: 1.2,
      rot: rng.range(-0.16, 0.16),
    });
    // Small HARD kernel, not a 15 px soft disc: §6 finding says the additive
    // layer carries punch, the normal-blended tongue carries the mass.
    v.parts.spawn({
      x: p.x, y: p.y + 0.24 * s, z: p.z,
      size: 0.30 * s, endSize: 0.08 * s, life: 0.14, pop: 0.025,
      ramp: 'fireHot', rt0: 0.1, rt1: 1.0, gain: 1.5, shape: SHAPE.CORE,
      additive: true, alpha: 0.9, endAlpha: 0, drag: 2,
    });
    if (rng.bool(0.5)) {
      v.parts.spawn({
        x: p.x, y: p.y + 0.7 * s, z: p.z, vy: rng.range(1.0, 1.8),
        size: 0.42 * s, endSize: 0.85 * s, life: 0.55, pop: 0.06, hold: 0.4,
        ramp: 'smokeDark', rt0: 0.2, rt1: 1.0, shape: SHAPE.PUFF, ink: 0.9,
        alpha: 0.85, endAlpha: 0, drag: 1.4, gravity: 0.5,
        rot: rng.range(0, TAU), spin: rng.range(-1, 1),
      });
    }
  },

  // ------------------------------------------------------------- MUZZLES
  /** Dispatcher: `muzzle:arrow|bolt|shell|bullet`. */
  muzzle: (v, p, o = {}) => EFFECTS['muzzle:arrow'](v, p, o),

  /**
   * Archer: no powder. §5 finding — this is now a SINGLE 14 px bowstring
   * streak along the shot line and nothing else. An archer fires three times a
   * second; anything louder than one dash competes with the enemy it is
   * shooting at.
   */
  'muzzle:arrow': (v, p, o = {}) => {
    const yaw = o.yaw ?? 0;
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    v.parts.spawn({ x: p.x + fx * 0.3, y: p.y, z: p.z + fz * 0.3,
      size: 0.62, endSize: 0.20, life: 0.085, pop: 0.012, ramp: 'steel', rt0: 0.1, rt1: 0.9,
      gain: 1.5, shape: SHAPE.BAR, additive: true, alpha: 1, endAlpha: 0, drag: 8,
      rot: v.screenAngle(fx, 0.05, fz) });
    v.parts.spawn({ x: p.x + fx * 0.35, y: p.y - 0.05, z: p.z + fz * 0.35,
      vx: fx * 1.6, vz: fz * 1.6, vy: 0.4,
      size: 0.28, endSize: 0.55, life: 0.22, pop: 0.03, hold: 0.4,
      ramp: 'dust', rt0: 0.25, rt1: 1, shape: SHAPE.PUFF, ink: 0.9,
      alpha: 0.8, endAlpha: 0, drag: 4, rot: v.rng.range(0, TAU), spin: v.rng.range(-2, 2) });
  },

  /** Musketeer: powder. Hard white star, forward smoke cone, gritty sparks. */
  'muzzle:bullet': (v, p, o = {}) => {
    const rng = v.rng;
    const yaw = o.yaw ?? 0;
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    // Powder: a small hard white star (the ONLY muzzle that still gets one) and
    // a forward flame tongue, both capped well under a trash enemy's height.
    v.parts.spawn({ x: p.x + fx * 0.3, y: p.y, z: p.z + fz * 0.3,
      size: 0.95, endSize: 0.20, life: 0.075, pop: 0.014, ramp: 'fireHot', gain: 2.0,
      shape: SHAPE.STAR, additive: true, alpha: 1, endAlpha: 0, drag: 9,
      rot: v.screenAngle(fx, 0, fz) });
    v.parts.spawn({ x: p.x + fx * 0.45, y: p.y, z: p.z + fz * 0.45,
      size: 0.85, endSize: 0.25, life: 0.10, pop: 0.02, ramp: 'flame', rt0: 0.0, rt1: 0.9,
      gain: 1.3, shape: SHAPE.FLAME, additive: true, alpha: 1, endAlpha: 0, drag: 8,
      rot: v.screenAngle(fx, 0.1, fz) - Math.PI / 2 });
    for (let i = 0; i < 5; i++) {
      _d[0] = fx; _d[1] = 0.12; _d[2] = fz;
      coneDir(rng, _d, 0.38, _cd);
      const sp = rng.range(6, 11);
      v.parts.spawn({ x: p.x + fx * 0.3, y: p.y, z: p.z + fz * 0.3,
        vx: _cd[0] * sp, vy: _cd[1] * sp, vz: _cd[2] * sp,
        size: rng.range(0.45, 0.7), endSize: 0.06, life: 0.16, pop: 0.015,
        ramp: 'fireHot', gain: 1.9, shape: SHAPE.SPARK, additive: true,
        alpha: 1, endAlpha: 0, drag: 7, gravity: -6,
        rot: v.screenAngle(_cd[0], _cd[1], _cd[2]) });
    }
    for (let i = 0; i < 4; i++) {
      _d[0] = fx; _d[1] = 0.25; _d[2] = fz;
      coneDir(rng, _d, 0.5, _cd);
      v.parts.spawn({ x: p.x + fx * 0.4, y: p.y + 0.05, z: p.z + fz * 0.4,
        vx: _cd[0] * 3.2, vy: _cd[1] * 3.2 + 0.6, vz: _cd[2] * 3.2,
        size: 0.38, endSize: 0.8, life: 0.42, pop: 0.04,
        ramp: 'smoke', rt0: 0.1, rt1: 1, shape: SHAPE.PUFF, ink: 0.55,
        alpha: 0.7, endAlpha: 0, drag: 3.0, gravity: 0.5,
        rot: rng.range(0, TAU), spin: rng.range(-2, 2) });
    }
  },

  /** Mage: §6 "a charge glow that builds on the crystal", released as a bloom ring. */
  'muzzle:bolt': (v, p, o = {}) => {
    const rng = v.rng;
    const yaw = o.yaw ?? 0;
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    v.parts.spawn({ x: p.x, y: p.y, z: p.z, size: 1.0, endSize: 1.9,
      life: 0.18, pop: 0.03, ramp: 'arcane', rt0: 0.0, rt1: 0.9, gain: 1.7,
      shape: SHAPE.RING, additive: true, alpha: 1, endAlpha: 0, drag: 4 });
    // Opaque magenta lobe, so the mage family's accent colour survives the
    // additive layer instead of blooming to white.
    v.parts.spawn({ x: p.x + fx * 0.2, y: p.y, z: p.z + fz * 0.2, size: 0.75, endSize: 0.22,
      life: 0.16, pop: 0.025, hold: 0.45, ramp: 'arcane', rt0: 0.20, rt1: 0.85,
      shape: SHAPE.BLOB, ink: 1.0, alpha: 1, endAlpha: 0, drag: 6,
      rot: rng.range(0, TAU) });
    v.parts.spawn({ x: p.x + fx * 0.2, y: p.y, z: p.z + fz * 0.2, size: 0.36, endSize: 0.10,
      life: 0.12, pop: 0.018, ramp: 'arcaneHot', rt0: 0, rt1: 0.6, gain: 1.9,
      shape: SHAPE.CORE, additive: true, alpha: 1, endAlpha: 0, drag: 6 });
    for (let i = 0; i < 7; i++) {
      const a = rng.range(0, TAU);
      v.parts.spawn({
        x: p.x + fx * 0.15, y: p.y + rng.range(-0.15, 0.25), z: p.z + fz * 0.15,
        vx: Math.cos(a) * rng.range(1.2, 3.0) + fx * 1.6, vy: rng.range(0.4, 1.6),
        vz: Math.sin(a) * rng.range(1.2, 3.0) + fz * 1.6,
        size: rng.range(0.18, 0.3), endSize: 0.03, life: rng.range(0.2, 0.34), pop: 0.02,
        ramp: 'arcane', rt0: 0.2, rt1: 1.0, gain: 1.6, shape: SHAPE.MOTE,
        additive: true, alpha: 1, endAlpha: 0, drag: 3.2, gravity: 0.8,
      });
    }
  },

  /** Artillery: §6 "a hard recoil ... plus a muzzle flash and smoke ring." */
  'muzzle:shell': (v, p, o = {}) => {
    const rng = v.rng;
    const yaw = o.yaw ?? 0;
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    const gy = v.groundY(p.x, p.z);

    // §5 finding: ONE fire tongue plus a smoke ring at the barrel yaw. The
    // tongue is the read; the core is a 0.5-unit hard kernel behind it, not a
    // 2.5-unit soft disc that swallows the tower.
    v.parts.spawn({ x: p.x + fx * 0.5, y: p.y + 0.15, z: p.z + fz * 0.5,
      size: 0.55, endSize: 0.15, life: 0.10, pop: 0.018, ramp: 'fireHot', gain: 2.2,
      shape: SHAPE.CORE, additive: true, alpha: 1, endAlpha: 0, drag: 7 });
    for (let i = 0; i < 2; i++) {
      v.parts.spawn({ x: p.x + fx * (0.75 + i * 0.45), y: p.y + 0.22 + i * 0.12, z: p.z + fz * (0.75 + i * 0.45),
        vx: fx * 5, vy: 1.2, vz: fz * 5,
        size: 1.45 - i * 0.45, endSize: 0.3, life: 0.17, pop: 0.022, hold: 0.4,
        ramp: 'flame', rt0: 0, rt1: 0.9, gain: 1.0, shape: SHAPE.FLAME,
        ink: 0.85, alpha: 1, endAlpha: 0, drag: 5,
        rot: v.screenAngle(fx, 0.6, fz) - Math.PI / 2 });
    }
    // smoke ring blown out of the barrel
    for (let i = 0; i < 6; i++) {
      _d[0] = fx; _d[1] = 0.30; _d[2] = fz;
      coneDir(rng, _d, 0.62, _cd);
      v.parts.spawn({ x: p.x + fx * 0.55, y: p.y + 0.18, z: p.z + fz * 0.55,
        vx: _cd[0] * 4.6, vy: _cd[1] * 4.6 + 0.9, vz: _cd[2] * 4.6,
        size: 0.62, endSize: 1.35, life: rng.range(0.5, 0.72), pop: 0.05,
        ramp: 'smoke', rt0: 0.05, rt1: 1.0, shape: SHAPE.PUFF, ink: 0.7,
        alpha: 0.9, endAlpha: 0, drag: 2.6, gravity: 0.6,
        rot: rng.range(0, TAU), spin: rng.range(-1.8, 1.8) });
    }
    for (let i = 0; i < 6; i++) {
      _d[0] = fx; _d[1] = 0.2; _d[2] = fz;
      coneDir(rng, _d, 0.45, _cd);
      const sp = rng.range(8, 14);
      v.parts.spawn({ x: p.x + fx * 0.6, y: p.y + 0.2, z: p.z + fz * 0.6,
        vx: _cd[0] * sp, vy: _cd[1] * sp, vz: _cd[2] * sp,
        size: rng.range(0.6, 1.0), endSize: 0.08, life: 0.18, pop: 0.015,
        ramp: 'fireHot', gain: 2.0, shape: SHAPE.SPARK, additive: true,
        alpha: 1, endAlpha: 0, drag: 6, gravity: -8,
        rot: v.screenAngle(_cd[0], _cd[1], _cd[2]) });
    }
    // recoil kicks dust off the ground under the tower
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * TAU;
      v.parts.spawn({ x: p.x, y: gy + 0.12, z: p.z,
        vx: Math.cos(a) * 3.4, vy: 0.5, vz: Math.sin(a) * 3.4,
        size: 0.5, endSize: 1.0, life: 0.4, pop: 0.05,
        ramp: 'dust', rt0: 0.15, rt1: 1, shape: SHAPE.PUFF, ink: 0.5,
        alpha: 0.6, endAlpha: 0, drag: 4, gravity: 0.2,
        rot: rng.range(0, TAU), spin: rng.range(-2, 2) });
    }
    v.decals.spawn({ x: p.x, y: gy + 0.05, z: p.z, radius: 1.2, endRadius: 2.6,
      life: 0.22, shape: DECAL.RING, ramp: 'fire', gain: 1.3, alpha: 0.6, additive: true });
    v.game.renderer?.addShake?.(0.05);
  },

  // ------------------------------------------------------------- IMPACTS
  /** Generic dispatcher; `impact:<kind>` and `impact:<damageType>` both resolve. */
  impact: (v, p, o = {}) => EFFECTS['impact:physical'](v, p, o),
  'impact:arrow': (v, p, o = {}) => EFFECTS['impact:physical'](v, p, o),
  'impact:bullet': (v, p, o = {}) => EFFECTS['impact:physical'](v, p, { ...o, power: 1.35 }),
  'impact:shell': (v, p, o = {}) => EFFECTS.explosion(v, p, o),
  'impact:bolt': (v, p, o = {}) => EFFECTS['impact:magic'](v, p, o),

  /**
   * PHYSICAL — spark + dust + a brief chip, all sprayed BACK along the incoming
   * direction so the hit reads as arriving from the shooter (§4 readability).
   */
  'impact:physical': (v, p, o = {}) => {
    const rng = v.rng;
    const k = o.power ?? 1;
    dirOf(o, _d);
    const bx = -_d[0], by = -_d[1], bz = -_d[2];   // back-spray axis

    // §5 finding: NO STAR. Round 1 gave physical, magic, holy, frost and all
    // four muzzles the same 60-80 px white 4-point flare, so a routine arrow
    // hit was visually louder than the enemy it hit. Physical is now
    // spark-streaks + debris chips ONLY (§7: "4-8 short radiating lines"), and
    // the whole effect is capped at ~0.9x a trash enemy's height.
    v.parts.spawn({ x: p.x, y: p.y, z: p.z, size: 0.42 * k, endSize: 0.10,
      life: 0.09, pop: 0.014, ramp: 'steel', rt0: 0.0, rt1: 0.9, gain: 1.6,
      shape: SHAPE.CORE, additive: true, alpha: 1, endAlpha: 0, drag: 8 });

    for (let i = 0; i < 6; i++) {
      _d[0] = bx; _d[1] = by + 0.35; _d[2] = bz;
      coneDir(rng, _d, 0.72, _cd);
      const sp = rng.range(4.5, 9) * k;
      v.parts.spawn({ x: p.x, y: p.y, z: p.z,
        vx: _cd[0] * sp, vy: _cd[1] * sp, vz: _cd[2] * sp,
        size: rng.range(0.50, 0.80) * k, endSize: 0.07, life: rng.range(0.12, 0.22), pop: 0.014,
        ramp: 'steel', rt0: 0.0, rt1: 1, gain: 1.7, shape: SHAPE.SPARK,
        additive: true, alpha: 1, endAlpha: 0, drag: 7, gravity: -8,
        rot: v.screenAngle(_cd[0], _cd[1], _cd[2]) });
    }
    for (let i = 0; i < 2; i++) {
      _d[0] = bx; _d[1] = 0.5; _d[2] = bz;
      coneDir(rng, _d, 0.9, _cd);
      v.parts.spawn({ x: p.x, y: p.y, z: p.z,
        vx: _cd[0] * 2.6, vy: _cd[1] * 2.6, vz: _cd[2] * 2.6,
        size: 0.45 * k, endSize: 0.85 * k, life: 0.34, pop: 0.035, hold: 0.4,
        ramp: 'dust', rt0: 0.2, rt1: 1, shape: SHAPE.PUFF, ink: 0.9,
        alpha: 0.95, endAlpha: 0, drag: 4.5, gravity: -1.2,
        rot: rng.range(0, TAU), spin: rng.range(-3, 3) });
    }
    // Three hard fragments that fly off and land.
    const gy = v.groundY(p.x, p.z);
    for (let i = 0; i < 3; i++) {
      v.parts.spawn({ x: p.x, y: p.y, z: p.z,
        vx: bx * 3 + rng.range(-2.2, 2.2), vy: rng.range(2.5, 5), vz: bz * 3 + rng.range(-2.2, 2.2),
        size: rng.range(0.20, 0.28), endSize: rng.range(0.18, 0.24), life: 0.6, pop: 0.015, hold: 0.6,
        ramp: 'debris', rt0: 0.15, rt1: 0.85, shape: SHAPE.CHIP, ink: 1,
        alpha: 1, endAlpha: 0, drag: 0.5, gravity: -22,
        rot: rng.range(0, TAU), spin: rng.range(-14, 14), floorY: gy + 0.04, bounce: 0.25 });
    }

    v.word(p, 'physical', { chance: 0.16 });
  },

  /**
   * MAGIC — a saturated magenta BLOB core plus a thin ring. §7 gives each
   * school one hue and the hue is the whole read: #FF3CE0 arcane, #FFD84A
   * holy, #4CE0FF frost, #7CFF3C nature. The body is opaque and inked so the
   * colour survives; additive alone reads as a lens flare (kr-04's arcane hit
   * is a solid magenta blob cluster with a white sparkle, not a glow).
   */
  'impact:magic': (v, p, o = {}) => {
    const rng = v.rng;
    const ramp = o.ramp ?? 'arcane';
    dirOf(o, _d);
    const bx = -_d[0], by = -_d[1], bz = -_d[2];

    v.parts.spawn({ x: p.x, y: p.y, z: p.z, size: 0.9, endSize: 2.1,
      life: 0.22, pop: 0.03, ramp, rt0: 0.20, rt1: 1.0, gain: 1.7,
      shape: SHAPE.RING, additive: true, alpha: 1, endAlpha: 0, drag: 3 });
    v.parts.spawn({ x: p.x, y: p.y, z: p.z, size: 0.46, endSize: 0.12,
      life: 0.12, pop: 0.02, ramp, rt0: 0.0, rt1: 0.6, gain: 2.0,
      shape: SHAPE.CORE, additive: true, alpha: 1, endAlpha: 0, drag: 6 });
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * TAU + rng.range(-0.3, 0.3);
      const sz = rng.range(0.72, 1.00);
      v.parts.spawn({ x: p.x + Math.cos(a) * 0.24, y: p.y + rng.range(-0.12, 0.24), z: p.z + Math.sin(a) * 0.24,
        vx: Math.cos(a) * 2.4, vy: rng.range(0.5, 1.4), vz: Math.sin(a) * 2.4,
        size: sz, endSize: sz * 0.45, life: rng.range(0.20, 0.28), pop: 0.03, hold: 0.5,
        ramp, rt0: 0.20, rt1: 0.85, gain: 1.0, shape: SHAPE.BLOB, ink: 1.0,
        alpha: 1, endAlpha: 0, drag: 5.5, gravity: 0.6,
        rot: rng.range(0, TAU), spin: rng.range(-2, 2) });
    }
    for (let i = 0; i < 7; i++) {
      _d[0] = bx * 0.5; _d[1] = by * 0.5 + 0.5; _d[2] = bz * 0.5;
      coneDir(rng, _d, 1.35, _cd);
      const sp = rng.range(2.5, 6.5);
      v.parts.spawn({ x: p.x, y: p.y, z: p.z,
        vx: _cd[0] * sp, vy: _cd[1] * sp, vz: _cd[2] * sp,
        size: rng.range(0.20, 0.34), endSize: 0.04, life: rng.range(0.25, 0.45), pop: 0.02,
        ramp, rt0: 0.20, rt1: 1.0, gain: 1.7, shape: SHAPE.MOTE,
        additive: true, alpha: 1, endAlpha: 0, drag: 2.6, gravity: 1.2 });
    }
    v.word(p, 'magic', { chance: 0.16 });
  },

  /**
   * TRUE / HOLY — a gold VERTICAL BAR flash. A column of light is the one
   * silhouette in this library nothing else uses, which is the whole point:
   * §5 finding says differentiate by SHAPE, not by brightness.
   */
  'impact:true': (v, p, o = {}) => EFFECTS['impact:holy'](v, p, o),
  'impact:holy': (v, p, o = {}) => {
    const rng = v.rng;
    // The bar. BAR runs along local +X, so rotate a quarter turn to stand it up.
    v.parts.spawn({ x: p.x, y: p.y + 0.35, z: p.z, size: 2.0, endSize: 0.7,
      life: 0.16, pop: 0.022, ramp: 'holyHot', rt0: 0.0, rt1: 0.85, gain: 1.9,
      shape: SHAPE.BAR, additive: true, alpha: 1, endAlpha: 0, drag: 7,
      rot: Math.PI / 2 });
    v.parts.spawn({ x: p.x, y: p.y + 0.30, z: p.z, size: 1.35, endSize: 0.4,
      life: 0.13, pop: 0.018, ramp: 'white', gain: 1.7,
      shape: SHAPE.BAR, additive: true, alpha: 1, endAlpha: 0, drag: 8,
      rot: Math.PI / 2 });
    v.parts.spawn({ x: p.x, y: p.y, z: p.z, size: 0.8, endSize: 2.2,
      life: 0.22, pop: 0.026, ramp: 'holy', rt0: 0.20, rt1: 1.0, gain: 1.6,
      shape: SHAPE.RING, additive: true, alpha: 1, endAlpha: 0, drag: 3 });
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU;
      v.parts.spawn({ x: p.x, y: p.y, z: p.z,
        vx: Math.cos(a) * 4.5, vy: rng.range(0.4, 1.4), vz: Math.sin(a) * 4.5,
        size: 0.62, endSize: 0.07, life: 0.16, pop: 0.014,
        ramp: 'holy', rt0: 0.0, rt1: 0.9, gain: 1.8, shape: SHAPE.SPARK, additive: true,
        alpha: 1, endAlpha: 0, drag: 7,
        rot: v.screenAngle(Math.cos(a), 0.2, Math.sin(a)) });
    }
    v.word(p, 'true', { chance: 0.16 });
  },

  /** FROST — four SHARD diamonds in #4CE0FF, and nothing that looks like fire. */
  'impact:frost': (v, p, o = {}) => {
    const rng = v.rng;
    v.parts.spawn({ x: p.x, y: p.y, z: p.z, size: 0.8, endSize: 1.9,
      life: 0.22, pop: 0.028, ramp: 'frost', rt0: 0.20, rt1: 1.0, gain: 1.6,
      shape: SHAPE.RING, additive: true, alpha: 1, endAlpha: 0, drag: 3 });
    v.parts.spawn({ x: p.x, y: p.y, z: p.z, size: 0.38, endSize: 0.10,
      life: 0.11, pop: 0.016, ramp: 'frost', rt0: 0.0, rt1: 0.5, gain: 1.9,
      shape: SHAPE.CORE, additive: true, alpha: 1, endAlpha: 0, drag: 7 });
    // Four big opaque crystals, splayed. This is the whole silhouette.
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * TAU + 0.45;
      v.parts.spawn({ x: p.x + Math.cos(a) * 0.20, y: p.y + rng.range(-0.1, 0.3), z: p.z + Math.sin(a) * 0.20,
        vx: Math.cos(a) * rng.range(2.4, 4.2), vy: rng.range(1.4, 3.2), vz: Math.sin(a) * rng.range(2.4, 4.2),
        size: rng.range(0.62, 0.86), endSize: rng.range(0.30, 0.44),
        life: rng.range(0.30, 0.44), pop: 0.025, hold: 0.55,
        ramp: 'frost', rt0: 0.10, rt1: 0.9, shape: SHAPE.SHARD, ink: 1.0,
        alpha: 1, endAlpha: 0, drag: 1.8, gravity: -8,
        rot: a + rng.range(-0.4, 0.4), spin: rng.range(-5, 5) });
    }
    v.word(p, 'magic', { chance: 0.10 });
    void o;
  },

  'impact:miss': (v, p) => {
    const rng = v.rng;
    const gy = v.groundY(p.x, p.z);
    for (let i = 0; i < 4; i++) {
      const a = rng.range(0, TAU);
      v.parts.spawn({ x: p.x, y: gy + 0.1, z: p.z,
        vx: Math.cos(a) * 1.8, vy: rng.range(0.5, 1.4), vz: Math.sin(a) * 1.8,
        size: 0.3, endSize: 0.6, life: 0.34, pop: 0.04,
        ramp: 'dust', rt0: 0.2, rt1: 1, shape: SHAPE.PUFF, ink: 0.5,
        alpha: 0.62, endAlpha: 0, drag: 4, gravity: 0.2,
        rot: rng.range(0, TAU), spin: rng.range(-2, 2) });
    }
  },

  /** Soldier / enemy melee exchange: a fast bright slash, nothing else. */
  meleeHit: (v, p, o = {}) => {
    const rng = v.rng;
    const y = p.y + (o.height ?? 0.9);
    const a = rng.range(0, TAU);
    v.parts.spawn({ x: p.x, y, z: p.z, size: 1.8, endSize: 1.4,
      life: 0.10, pop: 0.016, ramp: 'steel', gain: 2.0, shape: SHAPE.SPARK,
      additive: true, alpha: 1, endAlpha: 0, drag: 9, rot: a });
    v.parts.spawn({ x: p.x, y, z: p.z, size: 1.25, endSize: 0.2,
      life: 0.11, pop: 0.016, ramp: 'white', gain: 1.8, shape: SHAPE.STAR,
      additive: true, alpha: 0.95, endAlpha: 0, drag: 9, rot: rng.range(0, TAU) });
    v.parts.spawn({ x: p.x, y, z: p.z, size: 1.5, endSize: 0.35,
      life: 0.13, pop: 0.02, ramp: 'fire', rt0: 0.20, rt1: 0.95, gain: 1.3,
      shape: SHAPE.SOFT, additive: true, alpha: 0.9, endAlpha: 0, drag: 7 });
    for (let i = 0; i < 4; i++) {
      const b = a + rng.range(-0.8, 0.8);
      v.parts.spawn({ x: p.x, y, z: p.z,
        vx: Math.cos(b) * rng.range(3, 6), vy: rng.range(0.5, 2.2), vz: Math.sin(b) * rng.range(3, 6),
        size: rng.range(0.3, 0.5), endSize: 0.04, life: 0.14, pop: 0.014,
        ramp: 'steel', gain: 1.6, shape: SHAPE.SPARK, additive: true,
        alpha: 1, endAlpha: 0, drag: 7, gravity: -6,
        rot: v.screenAngle(Math.cos(b), 0.3, Math.sin(b)) });
    }
    v.word({ x: p.x, y, z: p.z }, 'physical', { chance: 0.07, size: 0.85 });
  },

  // --------------------------------------------------------------- DEATHS
  /**
   * §6 death is never a ragdoll. Three authored modes:
   *   collapse -> dust puff + a splat decal + a few droplets
   *   burst    -> gib cloud + ring, for magic and explosive kills
   *   special  -> caster souls dissolve upward as a wisp
   */
  enemyDeath: (v, p, o = {}) => {
    const def = o.def ?? {};
    if (def.boss) return EFFECTS.bossDeath(v, p, o);
    if (def.ability?.type === 'heal' || def.caster) return EFFECTS.soulRelease(v, p, o);
    const scale = Math.max(0.7, (def.radius ?? 0.45) / 0.45);
    if (o.burst || def.tier >= 3) EFFECTS.gibBurst(v, p, { ...o, scale });
    else EFFECTS.dustDeath(v, p, { ...o, scale });
  },

  dustDeath: (v, p, o = {}) => {
    const rng = v.rng;
    const s = o.scale ?? 1;
    const gy = v.groundY(p.x, p.z);
    const skin = o.def?.palette?.skin ?? HEX.orcGreen;
    const gore = v.ramps.pair(skin, HEX.blood);

    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * TAU + rng.range(-0.3, 0.3);
      v.parts.spawn({ x: p.x + Math.cos(a) * 0.2 * s, y: gy + 0.2 * s, z: p.z + Math.sin(a) * 0.2 * s,
        vx: Math.cos(a) * rng.range(1.4, 2.8) * s, vy: rng.range(0.6, 1.8) * s, vz: Math.sin(a) * rng.range(1.4, 2.8) * s,
        size: 0.95 * s, endSize: 1.85 * s, life: rng.range(0.42, 0.60), pop: 0.05,
        ramp: 'dust', rt0: 0.05, rt1: 1.0, shape: SHAPE.PUFF, ink: 0.7,
        alpha: 0.95, endAlpha: 0, drag: 3.2, gravity: 0.35,
        rot: rng.range(0, TAU), spin: rng.range(-2, 2) });
    }
    // §7 blood is "very restrained": 3-5 round droplets and one small decal.
    for (let i = 0; i < 4; i++) {
      const a = rng.range(0, TAU);
      v.parts.spawn({ x: p.x, y: gy + 0.5 * s, z: p.z,
        vx: Math.cos(a) * rng.range(1.5, 3.5), vy: rng.range(2, 4), vz: Math.sin(a) * rng.range(1.5, 3.5),
        size: 0.38 * s, endSize: 0.26 * s, life: 0.5, pop: 0.02,
        ramp: gore, rt0: 0.3, rt1: 1.0, shape: SHAPE.DROP, ink: 1,
        alpha: 1, endAlpha: 0, drag: 0.8, gravity: -18,
        floorY: gy + 0.03, rot: rng.range(-0.4, 0.4) });
    }
    v.decals.spawn({ x: p.x, y: gy + 0.028, z: p.z, radius: 1.15 * s, endRadius: 1.35 * s,
      life: 2.4, shape: DECAL.SPLAT, ramp: gore, rt0: 0.55, rt1: 1.0,
      alpha: 0.75, endAlpha: 0, hold: 0.5, rot: rng.range(0, TAU) });
  },

  gibBurst: (v, p, o = {}) => {
    const rng = v.rng;
    const s = o.scale ?? 1;
    const gy = v.groundY(p.x, p.z);
    const skin = o.def?.palette?.skin ?? HEX.orcGreen;
    const gore = v.ramps.pair(skin, HEX.blood);
    const y = gy + 0.55 * s;

    v.parts.spawn({ x: p.x, y, z: p.z, size: 1.9 * s, endSize: 3.6 * s,
      life: 0.24, pop: 0.025, ramp: 'white', gain: 1.5, shape: SHAPE.RING,
      additive: true, alpha: 0.9, endAlpha: 0, drag: 4 });
    for (let i = 0; i < 9; i++) {
      const a = rng.range(0, TAU), sp = rng.range(2.5, 6) * s;
      v.parts.spawn({ x: p.x, y, z: p.z,
        vx: Math.cos(a) * sp, vy: rng.range(2, 6) * s, vz: Math.sin(a) * sp,
        size: rng.range(0.36, 0.58) * s, endSize: rng.range(0.24, 0.38) * s,
        life: rng.range(0.45, 0.7), pop: 0.02,
        ramp: gore, rt0: 0.1, rt1: 1.0, shape: SHAPE.CHIP, ink: 1,
        alpha: 1, endAlpha: 0, drag: 0.9, gravity: -20,
        rot: rng.range(0, TAU), spin: rng.range(-13, 13),
        floorY: gy + 0.04, bounce: 0.2 });
    }
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU;
      v.parts.spawn({ x: p.x, y, z: p.z,
        vx: Math.cos(a) * 2.2 * s, vy: rng.range(0.8, 2.2), vz: Math.sin(a) * 2.2 * s,
        size: 0.95 * s, endSize: 1.8 * s, life: 0.5, pop: 0.05,
        ramp: 'dust', rt0: 0.1, rt1: 1, shape: SHAPE.PUFF, ink: 0.7,
        alpha: 0.92, endAlpha: 0, drag: 3, gravity: 0.4,
        rot: rng.range(0, TAU), spin: rng.range(-2, 2) });
    }
    v.decals.spawn({ x: p.x, y: gy + 0.028, z: p.z, radius: 1.5 * s,
      life: 2.6, shape: DECAL.SPLAT, ramp: gore, rt0: 0.55, rt1: 1.0,
      alpha: 0.8, endAlpha: 0, hold: 0.5, rot: rng.range(0, TAU) });
  },

  /** Caster death: the soul comes loose and drifts off on a trail. */
  soulRelease: (v, p, o = {}) => {
    const rng = v.rng;
    const gy = v.groundY(p.x, p.z);
    const s = o.scale ?? 1;
    v.parts.spawn({ x: p.x, y: gy + 0.8, z: p.z, size: 2.0, endSize: 3.4,
      life: 0.32, pop: 0.03, ramp: 'soul', rt0: 0.2, rt1: 1.0, gain: 1.7,
      shape: SHAPE.RING, additive: true, alpha: 0.95, endAlpha: 0, drag: 3 });
    v.wisp(p.x, gy + 0.7, p.z, 1.9 * s);
    for (let i = 0; i < 10; i++) {
      const a = rng.range(0, TAU);
      v.parts.spawn({ x: p.x + Math.cos(a) * 0.3, y: gy + rng.range(0.2, 1.1), z: p.z + Math.sin(a) * 0.3,
        vx: Math.cos(a) * 0.7, vy: rng.range(1.6, 3.2), vz: Math.sin(a) * 0.7,
        size: rng.range(0.22, 0.38), endSize: 0.03, life: rng.range(0.5, 0.9), pop: 0.03,
        ramp: 'soul', rt0: 0.22, rt1: 1.0, gain: 1.6, shape: SHAPE.MOTE,
        additive: true, alpha: 1, endAlpha: 0, drag: 1.4, gravity: 1.4 });
    }
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * TAU;
      v.parts.spawn({ x: p.x, y: gy + 0.15, z: p.z,
        vx: Math.cos(a) * 1.8, vy: 0.5, vz: Math.sin(a) * 1.8,
        size: 0.8, endSize: 1.5, life: 0.42, pop: 0.05,
        ramp: 'dust', rt0: 0.2, rt1: 1, shape: SHAPE.PUFF, ink: 0.6,
        alpha: 0.8, endAlpha: 0, drag: 3.4,
        rot: rng.range(0, TAU), spin: rng.range(-2, 2) });
    }
  },

  bossDeath: (v, p, o = {}) => {
    const rng = v.rng;
    const gy = v.groundY(p.x, p.z);
    EFFECTS.gibBurst(v, p, { ...o, scale: 2.1 });
    v.decals.spawn({ x: p.x, y: gy + 0.07, z: p.z, radius: 1.5, endRadius: 9,
      life: 0.55, shape: DECAL.RING, ramp: 'holy', gain: 1.8, alpha: 1, additive: true });
    for (let i = 0; i < 4; i++) {
      v.schedule(i * 0.12, () => {
        const a = rng.range(0, TAU), rr = rng.range(0.4, 1.8);
        EFFECTS.explosion(v, { x: p.x + Math.cos(a) * rr, y: gy + 0.4, z: p.z + Math.sin(a) * rr },
          { radius: 1.5 });
      });
    }
    v.game.renderer?.addShake?.(0.4);
  },

  // ------------------------------------------------------------- STATUSES
  /**
   * =========================================================================
   * STATUSES — the round-1 blocker, and the only part of this lane that is a
   * GAMEPLAY-READABILITY requirement rather than polish.
   * =========================================================================
   *
   * §6: "Slowed/poisoned enemies get a persistent colour TINT (green for
   * poison, cyan for slow)." Round 1 shipped ornaments only — one 12 px orange
   * teardrop at the hip, three 6 px shards on the ground — and at the shipping
   * zoom four differently-afflicted goblins were pixel-for-pixel the same shade
   * of green. A player could not tell which enemies their mage tower was
   * slowing. That is a bug, not a missing flourish.
   *
   * HOW THE TINT IS DONE. We cannot reach into the enemy material — that is the
   * enemies lane (see NEEDS-enemies; `game.vfx.setTint()` is registered for
   * them to consume when they are ready). But look at how Kingdom Rush actually
   * draws this: the ogre in kr-02 and the two units at the top of kr-04 are
   * COVERED by big flat saturated blobs of the status colour. It is painted on
   * top, not hue-shifted underneath. So that is what `bodyTint` does: two large
   * shapes, sized off the unit, nudged toward the camera so they sit in front
   * of the model, redrawn every tick with a ONE-STEP lifetime so they never
   * stack or strobe.
   *
   * Each of the four must survive the §4.2 test: identifiable as a 40 px blob
   * from the body treatment alone, before you look at the ornaments.
   */

  /** Two camera-facing blobs covering a unit's torso and head. One tick long. */
  bodyTint: (v, p, o = {}) => {
    const h = Math.max(o.height ?? 1.2, 1.8);
    const w = Math.max(o.radius ?? 0.45, 0.42) * 2.0;
    const a = o.alpha ?? 0.5;
    // Toward the camera, so the tint paints OVER the model rather than being
    // depth-clipped by its front half.
    const n = v.camNudge(0.85);
    v.parts.spawn({
      x: p.x + n.x, y: p.y + h * 0.46 + n.y, z: p.z + n.z,
      size: Math.max(w * 1.45, h * 0.86), endSize: Math.max(w * 1.45, h * 0.86),
      life: 0.019, pop: 0.0005, ramp: o.ramp, rt0: 0.34, rt1: 0.34,
      shape: SHAPE.ROUND, ink: 0.85, alpha: a, endAlpha: a, drag: 0,
      rot: o.rot ?? 0.4,
    });
    v.parts.spawn({
      x: p.x + n.x + w * 0.10, y: p.y + h * 0.86 + n.y, z: p.z + n.z,
      size: Math.max(w * 1.02, h * 0.58), endSize: Math.max(w * 1.02, h * 0.58),
      life: 0.019, pop: 0.0005, ramp: o.ramp, rt0: 0.10, rt1: 0.10,
      shape: SHAPE.ROUND, ink: 0.85, alpha: a * 0.92, endAlpha: a * 0.92, drag: 0,
      rot: -(o.rot ?? 0.4),
    });
  },

  /**
   * BURN. Warm #FFC61E rim on the body plus 2-3 teardrop FLAME tongues standing
   * on the SILHOUETTE EDGE (§7 tongues are "rounded, not wispy"). Round 1 put a
   * single tongue at the hip, inside the outline, where it disappeared.
   */
  statusBurn: (v, p, o = {}) => {
    const rng = v.rng;
    const h = Math.max(o.height ?? 1.2, 1.8);
    const w = Math.max(o.radius ?? 0.45, 0.42) * 2.0;
    EFFECTS.bodyTint(v, p, { ...o, ramp: 'tintBurn', alpha: 0.40, rot: 0.25 });
    if (!garnish(v, o, 5)) return;
    // Tongues on the left and right edges of the silhouette, alternating so the
    // fire looks like it is licking around the unit rather than pulsing.
    const side = (v.game.engine.tick % 30) < 15 ? 1 : -1;
    for (let i = 0; i < 2; i++) {
      const sx = side * (i === 0 ? 1 : -1) * w * 0.62;
      EFFECTS.flameTongue(v, {
        x: p.x + sx, y: p.y + h * (0.22 + i * 0.30), z: p.z - 0.12,
      }, { scale: 0.60 + h * 0.30 });
    }
    if (rng.bool(0.5)) {
      v.parts.spawn({ x: p.x + rng.range(-0.3, 0.3), y: p.y + h * 0.85, z: p.z,
        vy: rng.range(1.6, 3.0), vx: rng.range(-0.4, 0.4), vz: rng.range(-0.4, 0.4),
        size: 0.22, endSize: 0.03, life: 0.55, pop: 0.02,
        ramp: 'ember', rt0: 0.1, rt1: 1, gain: 1.8, shape: SHAPE.MOTE,
        additive: true, alpha: 1, endAlpha: 0, drag: 1.2, gravity: 0.8 });
    }
  },

  /**
   * POISON. §7: "translucent bubbling green blobs ... a few rising bubble
   * circles that POP. Affected units get a green tint." Body goes to #7CFF3C at
   * ~35%; three inked bubbles rise off it and burst.
   */
  statusPoison: (v, p, o = {}) => {
    const rng = v.rng;
    const h = Math.max(o.height ?? 1.2, 1.8);
    EFFECTS.bodyTint(v, p, { ...o, ramp: 'tintPoison', alpha: 0.46, rot: 0.55 });
    if (!garnish(v, o, 5)) return;
    if (rng.bool(0.8)) {
      // A rising bubble: opaque, inked, and it grows as it climbs, then pops
      // (endSize > size with a hard alpha cut reads as a burst at this scale).
      const bx = rng.range(-0.35, 0.35), bz = rng.range(-0.25, 0.25);
      v.parts.spawn({ x: p.x + bx, y: p.y + h * rng.range(0.35, 0.7), z: p.z + bz - 0.3,
        vy: rng.range(1.1, 1.9), size: rng.range(0.26, 0.40), endSize: rng.range(0.46, 0.62),
        life: rng.range(0.42, 0.58), pop: 0.04, hold: 0.75,
        ramp: 'tintPoison', rt0: 0.20, rt1: 0.85, shape: SHAPE.ROUND, ink: 1.0,
        alpha: 1, endAlpha: 0, drag: 1.0, gravity: 0.4 });
    }
    if (rng.bool(0.4)) {
      v.parts.spawn({ x: p.x + rng.range(-0.4, 0.4), y: p.y + h * 0.30, z: p.z - 0.25,
        vy: rng.range(-1.2, -0.5), size: rng.range(0.24, 0.34), endSize: 0.08,
        life: rng.range(0.35, 0.5), pop: 0.03,
        ramp: 'poison', rt0: 0.20, rt1: 1.0, shape: SHAPE.DROP, ink: 1.0,
        alpha: 1, endAlpha: 0, drag: 0.6, gravity: -5, rot: 0 });
    }
  },

  /**
   * CHILL / SLOW. Body toward #4CE0FF at ~30%, three orbiting SHARD crystals,
   * and a frost crust on the contact shadow — §3.2 says every actor already has
   * a contact ellipse, so freezing it is the cheapest place to say "this unit
   * is stuck to the ground".
   */
  statusSlow: (v, p, o = {}) => {
    const rng = v.rng;
    const h = Math.max(o.height ?? 1.2, 1.8);
    const ph = o.phase ?? 0;
    EFFECTS.bodyTint(v, p, { ...o, ramp: 'tintChill', alpha: 0.42, rot: -0.35 });
    const n = v.camNudge(0.9);
    for (let i = 0; i < 3; i++) {
      const a = ph + (i / 3) * TAU;
      const rr = 0.62 + (o.radius ?? 0.45) * 0.8;
      v.parts.spawn({ x: p.x + Math.cos(a) * rr + n.x * 0.5,
        y: p.y + h * (0.28 + 0.26 * i) + n.y * 0.5,
        z: p.z + Math.sin(a) * rr * 0.6 + n.z * 0.5,
        size: 0.62, endSize: 0.62, life: 0.019, pop: 0.0005,
        ramp: 'frost', rt0: 0.18, rt1: 0.18, gain: 1.0, shape: SHAPE.SHARD, ink: 1.0,
        alpha: 1, endAlpha: 1, drag: 0, rot: a * 1.7 });
    }
    // Crust on the contact shadow, refreshed twice a second.
    if ((v.game.engine.tick % 30) === (o.slot ?? 0)) {
      const gy = v.groundY(p.x, p.z);
      v.decals.spawn({ x: p.x, y: gy + 0.042, z: p.z, radius: 0.95, endRadius: 1.05,
        life: 0.62, shape: DECAL.FROST, ramp: 'frost', rt0: 0.15, rt1: 0.6,
        alpha: 0.85, endAlpha: 0.4, hold: 0.5, rot: ph * 0.3 });
    }
    if (garnish(v, o, 5) && rng.bool(0.7)) {
      v.parts.spawn({ x: p.x + rng.range(-0.5, 0.5), y: p.y + h * rng.range(0.3, 0.9), z: p.z - 0.3,
        vy: rng.range(-1.2, -0.4), size: 0.18, endSize: 0.03, life: 0.5, pop: 0.02,
        ramp: 'frost', rt0: 0.0, rt1: 1, gain: 1.5, shape: SHAPE.MOTE,
        additive: true, alpha: 0.9, endAlpha: 0, drag: 1.0, gravity: -1.2 });
    }
  },

  /**
   * STUN. §6's orbiting stars, drawn fresh from a computed orbit every tick.
   * Normal-blended and INKED, not additive: kr's stun stars are solid yellow
   * cartoon stars with a black outline, and an additive one at this size is a
   * white fleck that vanishes over the pale path.
   */
  statusStun: (v, p, o = {}) => {
    const h = Math.max(o.height ?? 1.2, 1.8);
    const ph = o.phase ?? 0;
    const n = v.camNudge(0.7);
    for (let i = 0; i < 3; i++) {
      const a = ph + (i / 3) * TAU;
      const rr = 0.62 + (o.radius ?? 0.45) * 0.85;
      v.parts.spawn({
        x: p.x + Math.cos(a) * rr + n.x,
        y: p.y + h + 0.40 + Math.sin(a * 2) * 0.10 + n.y,
        z: p.z + Math.sin(a) * rr * 0.55 + n.z,
        // Life is ONE fixed step. These are redrawn every tick from a computed
        // orbit, so anything longer stacks into a smear.
        size: 0.80, endSize: 0.80, life: 0.019, pop: 0.0005,
        ramp: 'gold', rt0: 0.20, rt1: 0.20, gain: 1.0, shape: SHAPE.STAR, ink: 1.0,
        alpha: 1, endAlpha: 1, drag: 0, rot: a * 2.2,
      });
    }
  },

  // ---------------------------------------------------------------- SPELLS
  /**
   * §8.5 Rain of Fire telegraph: "a ground ring, then meteors falling in over
   * ~0.5 s". The big ring plus one small marker per impact point, so the player
   * can read exactly where each meteor lands before it lands.
   */
  rainOfFireTelegraph: (v, p, o = {}) => {
    const r = o.radius ?? 4.2;
    const rng = v.rng;
    const gy = v.groundY(p.x, p.z);
    // §2 finding: the round-1 telegraph was a ~10%-alpha near-white arc that
    // disappeared over the river. This is a HARD marker at the full declared
    // radius — #A02010 fill at ~30% and an #F2621C rim the AOE decal shader
    // pushes to 2.6x, i.e. 3-4 px of saturated orange. Normal-blended, so it
    // darkens water instead of washing out over it.
    v.decals.spawn({ x: p.x, y: gy + 0.06, z: p.z, radius: r, endRadius: r,
      life: 2.1, shape: DECAL.AOE, ramp: 'aoe', rt0: 0.55, rt1: 0.9,
      gain: 1.0, alpha: 0.9, endAlpha: 0.25, hold: 0.55, spin: 0.5 });
    // A second, additive rim on top so it also reads over the dark riverbank.
    v.decals.spawn({ x: p.x, y: gy + 0.065, z: p.z, radius: r * 0.99, endRadius: r * 0.99,
      life: 2.1, shape: DECAL.RING, ramp: 'danger', rt0: 0.2, rt1: 0.8,
      gain: 1.2, alpha: 0.7, endAlpha: 0.15, hold: 0.5, additive: true });

    // One small marker per impact point, distributed the same way the meteors
    // are (golden angle, sqrt-spaced), so the player reads exactly where each
    // rock lands before it lands.
    const marks = o.marks ?? 5;
    for (let i = 0; i < marks; i++) {
      const [mx, mz] = meteorSite(p, r, i, marks);
      v.decals.spawn({ x: mx, y: v.groundY(mx, mz) + 0.07, z: mz,
        radius: r * 0.26, endRadius: r * 0.20, life: 1.7, shape: DECAL.AOE,
        ramp: 'aoe', rt0: 0.2, rt1: 0.8, gain: 1.0, alpha: 0.95, endAlpha: 0.2, hold: 0.5 });
    }
    // embers sucked upward off the marked ground
    for (let i = 0; i < 14; i++) {
      const a = rng.range(0, TAU), rr = Math.sqrt(rng.next()) * r;
      v.parts.spawn({ x: p.x + Math.cos(a) * rr, y: gy + 0.1, z: p.z + Math.sin(a) * rr,
        vy: rng.range(1.6, 3.4), size: rng.range(0.18, 0.30), endSize: 0.03,
        life: rng.range(0.5, 0.9), pop: 0.03, ramp: 'ember', rt0: 0.1, rt1: 1,
        gain: 1.7, shape: SHAPE.MOTE, additive: true, alpha: 1, endAlpha: 0,
        drag: 0.8, gravity: 1.6 });
    }
  },

  /**
   * Self-driven Rain of Fire, for the gallery and for any caller that wants the
   * whole spell rather than the pieces: telegraph -> falling meteors with
   * individual trails -> individual impacts.
   *
   * §2 finding: round 1 staggered the volley over 0.96 s, so the one-second
   * capture caught exactly ONE impact. The whole volley now lands inside ~0.5 s
   * (bible §8.5: "meteors falling in over ~0.5 s"), which means any frame taken
   * during the barrage shows 2-3 detonations plus 2-3 rocks still in the air.
   */
  rainOfFire: (v, p, o = {}) => {
    const r = o.radius ?? 4.2;
    const n = o.meteors ?? 5;
    EFFECTS.rainOfFireTelegraph(v, p, { radius: r, marks: n });
    for (let i = 0; i < n; i++) {
      const [mx, mz] = meteorSite(p, r, i, n);
      const my = v.groundY(mx, mz);
      v.schedule(0.45 + i * (0.5 / Math.max(1, n - 1)),
        () => v.launchMeteor(mx, my, mz, r * 0.44));
    }
  },

  /** §8.5 Reinforcements: a gold summoning flash on a rune circle. */
  summonFlash: (v, p, o = {}) => {
    const rng = v.rng;
    const gy = v.groundY(p.x, p.z);
    const r = o.radius ?? 1.6;
    v.decals.spawn({ x: p.x, y: gy + 0.055, z: p.z, radius: r * 0.4, endRadius: r * 1.5,
      life: 0.9, shape: DECAL.RUNE, ramp: 'holy', rt0: 0.0, rt1: 1.0,
      gain: 1.6, alpha: 1, endAlpha: 0, hold: 0.35, additive: true, spin: 1.6 });
    v.decals.spawn({ x: p.x, y: gy + 0.05, z: p.z, radius: r * 1.9,
      life: 0.5, shape: DECAL.GLOW, ramp: 'holy', rt0: 0.1, rt1: 1.0,
      gain: 1.3, alpha: 0.7, additive: true });
    // vertical column of light
    for (let i = 0; i < 5; i++) {
      v.parts.spawn({ x: p.x, y: gy + 0.3 + i * 0.55, z: p.z,
        size: (1.5 - i * 0.16) * r, endSize: 0.3, life: 0.28 + i * 0.03, pop: 0.03,
        ramp: 'holy', rt0: 0.0, rt1: 0.85, gain: 2.0 - i * 0.18, shape: SHAPE.SOFT,
        additive: true, alpha: 1, endAlpha: 0, drag: 4, vy: 1.4 });
    }
    for (let i = 0; i < 16; i++) {
      const a = rng.range(0, TAU), rr = Math.sqrt(rng.next()) * r;
      v.parts.spawn({ x: p.x + Math.cos(a) * rr, y: gy + 0.1, z: p.z + Math.sin(a) * rr,
        vy: rng.range(2.4, 5.0), vx: Math.cos(a) * 0.6, vz: Math.sin(a) * 0.6,
        size: rng.range(0.24, 0.40), endSize: 0.03, life: rng.range(0.4, 0.75), pop: 0.02,
        ramp: 'holy', rt0: 0.30, rt1: 1.0, gain: 1.8, shape: SHAPE.MOTE,
        additive: true, alpha: 1, endAlpha: 0, drag: 1.4, gravity: 1.0 });
    }
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU;
      v.parts.spawn({ x: p.x, y: gy + 0.12, z: p.z,
        vx: Math.cos(a) * 3.2 * r, vy: 0.5, vz: Math.sin(a) * 3.2 * r,
        size: 0.55 * r, endSize: 1.1 * r, life: 0.45, pop: 0.05,
        ramp: 'dust', rt0: 0.1, rt1: 1, shape: SHAPE.PUFF, ink: 0.5,
        alpha: 0.7, endAlpha: 0, drag: 3.6, gravity: 0.2,
        rot: rng.range(0, TAU), spin: rng.range(-2, 2) });
    }
  },

  /** Kept for SpellSystem/UnitSystem compatibility — now the full summon. */
  spawnPuff: (v, p, o = {}) => EFFECTS.summonFlash(v, p, { radius: o.radius ?? 1.15 }),

  // ------------------------------------------------------- TOWERS / ECONOMY
  buildPuff: (v, p) => {
    const rng = v.rng;
    const gy = v.groundY(p.x, p.z);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * TAU + rng.range(-0.2, 0.2);
      v.parts.spawn({ x: p.x + Math.cos(a) * 1.2, y: gy + 0.2, z: p.z + Math.sin(a) * 1.2,
        vx: Math.cos(a) * rng.range(3, 5.5), vy: rng.range(0.8, 2.0), vz: Math.sin(a) * rng.range(3, 5.5),
        size: rng.range(0.7, 1.0), endSize: rng.range(1.4, 1.9), life: rng.range(0.5, 0.75), pop: 0.05,
        ramp: 'dust', rt0: 0.05, rt1: 1.0, shape: SHAPE.PUFF, ink: 0.6,
        alpha: 0.95, endAlpha: 0, drag: 3.4, gravity: 0.35,
        rot: rng.range(0, TAU), spin: rng.range(-2, 2) });
    }
    for (let i = 0; i < 6; i++) {
      const a = rng.range(0, TAU);
      v.parts.spawn({ x: p.x, y: gy + 0.3, z: p.z,
        vx: Math.cos(a) * rng.range(2, 5), vy: rng.range(3, 6), vz: Math.sin(a) * rng.range(2, 5),
        size: 0.24, endSize: 0.2, life: 0.7, pop: 0.02,
        ramp: 'rock', rt0: 0.2, rt1: 1, shape: SHAPE.CHIP, ink: 1,
        alpha: 1, endAlpha: 0, drag: 0.6, gravity: -20,
        rot: rng.range(0, TAU), spin: rng.range(-12, 12), floorY: gy + 0.05, bounce: 0.25 });
    }
    v.decals.spawn({ x: p.x, y: gy + 0.05, z: p.z, radius: 1.6, endRadius: 3.4,
      life: 0.4, shape: DECAL.RING, ramp: 'dust', gain: 1.0, alpha: 0.5, additive: true });
  },

  upgradeBurst: (v, p) => {
    const rng = v.rng;
    const gy = v.groundY(p.x, p.z);
    v.decals.spawn({ x: p.x, y: gy + 0.055, z: p.z, radius: 1.0, endRadius: 3.0,
      life: 0.8, shape: DECAL.RUNE, ramp: 'gold', rt0: 0.0, rt1: 1.0,
      gain: 1.5, alpha: 1, endAlpha: 0, hold: 0.3, additive: true, spin: 2.2 });
    for (let i = 0; i < 22; i++) {
      const a = rng.range(0, TAU), rr = Math.sqrt(rng.next()) * 1.5;
      v.parts.spawn({ x: p.x + Math.cos(a) * rr, y: gy + 0.15, z: p.z + Math.sin(a) * rr,
        vy: rng.range(3.5, 7.5), vx: Math.cos(a) * 0.8, vz: Math.sin(a) * 0.8,
        size: rng.range(0.26, 0.44), endSize: 0.04, life: rng.range(0.5, 0.85), pop: 0.02,
        ramp: 'gold', rt0: 0.30, rt1: 1.0, gain: 1.7, shape: SHAPE.MOTE,
        additive: true, alpha: 1, endAlpha: 0, drag: 1.2, gravity: 0.8 });
    }
    for (let i = 0; i < 5; i++) {
      v.parts.spawn({ x: p.x + rng.range(-0.7, 0.7), y: gy + rng.range(0.4, 2.2), z: p.z + rng.range(-0.7, 0.7),
        size: rng.range(0.5, 0.85), endSize: 0.1, life: rng.range(0.3, 0.5), pop: 0.03,
        ramp: 'gold', rt0: 0, rt1: 0.8, gain: 1.9, shape: SHAPE.STAR,
        additive: true, alpha: 1, endAlpha: 0, drag: 3, vy: 1.5,
        rot: rng.range(0, TAU), spin: rng.range(-3, 3) });
    }
  },

  /** §6: "gold pickups arc briefly upward then float up ~30 px over 0.8 s." */
  goldPop: (v, p, o = {}) => {
    const amount = Math.max(0, Math.round(o.amount ?? 0));
    const rng = v.rng;
    const y = p.y + (o.height ?? 1.0);
    v.parts.spawn({ x: p.x - 0.3, y, z: p.z, vy: 2.6, size: 1.05, endSize: 0.72,
      life: 0.65, pop: 0.035, ramp: 'gold', rt0: 0.1, rt1: 0.6, gain: 1.15,
      shape: SHAPE.COIN, ink: 1, alpha: 1, endAlpha: 0, drag: 2.4, gravity: 1.0,
      rot: 0, spin: 3.0 });
    for (let i = 0; i < 5; i++) {
      const a = rng.range(0, TAU);
      v.parts.spawn({ x: p.x, y, z: p.z,
        vx: Math.cos(a) * rng.range(1.2, 2.6), vy: rng.range(1.5, 3.2), vz: Math.sin(a) * rng.range(1.2, 2.6),
        size: rng.range(0.22, 0.36), endSize: 0.03, life: rng.range(0.3, 0.5), pop: 0.02,
        ramp: 'gold', rt0: 0.30, rt1: 1.0, gain: 1.8, shape: SHAPE.MOTE,
        additive: true, alpha: 1, endAlpha: 0, drag: 2.4, gravity: 0.8 });
    }
    if (amount > 0) {
      // §10 finding: round 1 spawned the numeral on the same frame as the
      // damage word, so a thin dull-yellow "24" landed on top of a BLAST!
      // banner and neither was legible. §6 keeps numerals for gold and healing
      // only; they are a SECOND beat, half a second after the hit, by which
      // time the word has already risen and started fading.
      v.schedule(0.5, () => {
        v.text.pushNumber(String(amount), {
          x: p.x + 0.85, y: y + 0.55, z: p.z, size: 1.15, life: 0.85, rise: 1.5,
          banner: HEX.uiGoldBright, text: HEX.uiGoldBright,
        });
        // ...and the coin sits beside it, per §6's "gold #FFE500 with a black
        // outline" plus the coin icon from the kr-05 pickup popup.
        v.parts.spawn({ x: p.x - 0.25, y: y + 0.55, z: p.z, vy: 1.6,
          size: 0.85, endSize: 0.70, life: 0.8, pop: 0.03, hold: 0.6,
          ramp: 'gold', rt0: 0.1, rt1: 0.5, shape: SHAPE.COIN, ink: 1,
          alpha: 1, endAlpha: 0, drag: 2.4, gravity: 0.6, rot: 0, spin: 2.2 });
      });
    }
  },

  /** §6 numeric popups are reserved for gold and HEALING. */
  heal: (v, p, o = {}) => {
    const rng = v.rng;
    const h = o.height ?? 0.9;
    for (let i = 0; i < 6; i++) {
      const a = rng.range(0, TAU), rr = rng.range(0.15, 0.5);
      v.parts.spawn({ x: p.x + Math.cos(a) * rr, y: p.y + h * 0.3, z: p.z + Math.sin(a) * rr,
        vy: rng.range(1.8, 3.2), size: rng.range(0.26, 0.40), endSize: 0.04,
        life: rng.range(0.45, 0.7), pop: 0.025, ramp: 'nature', rt0: 0.20, rt1: 1.0,
        gain: 1.7, shape: SHAPE.MOTE, additive: true, alpha: 1, endAlpha: 0,
        drag: 1.2, gravity: 0.5 });
    }
    v.parts.spawn({ x: p.x, y: p.y + h * 0.5, z: p.z, size: 1.4, endSize: 2.6,
      life: 0.3, pop: 0.03, ramp: 'nature', rt0: 0.20, rt1: 1.0, gain: 1.6,
      shape: SHAPE.RING, additive: true, alpha: 0.85, endAlpha: 0, drag: 3, vy: 0.8 });
  },

  shamanCast: (v, p, o = {}) => {
    const rng = v.rng;
    const r = o.radius ?? 5.5;
    const gy = v.groundY(p.x, p.z);
    v.decals.spawn({ x: p.x, y: gy + 0.06, z: p.z, radius: 0.8, endRadius: r,
      life: 0.55, shape: DECAL.RING, ramp: 'nature', rt0: 0, rt1: 1,
      gain: 1.4, alpha: 0.9, additive: true });
    v.decals.spawn({ x: p.x, y: gy + 0.055, z: p.z, radius: 1.4, endRadius: 2.0,
      life: 0.7, shape: DECAL.RUNE, ramp: 'nature', gain: 1.3,
      alpha: 0.9, endAlpha: 0, additive: true, spin: 1.4 });
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * TAU;
      v.parts.spawn({ x: p.x, y: gy + 0.6, z: p.z,
        vx: Math.cos(a) * r * 0.9, vy: rng.range(0.4, 1.4), vz: Math.sin(a) * r * 0.9,
        size: rng.range(0.28, 0.46), endSize: 0.04, life: 0.45, pop: 0.02,
        ramp: 'nature', rt0: 0.20, rt1: 1, gain: 1.6, shape: SHAPE.MOTE,
        additive: true, alpha: 1, endAlpha: 0, drag: 2.4, gravity: 0.6 });
    }
  },

  rallyFlag: (v, p) => {
    const rng = v.rng;
    const gy = v.groundY(p.x, p.z);
    v.decals.spawn({ x: p.x, y: gy + 0.055, z: p.z, radius: 0.6, endRadius: 1.7,
      life: 0.5, shape: DECAL.RING, ramp: 'ally', gain: 1.3, alpha: 0.9, additive: true });
    for (let i = 0; i < 10; i++) {
      const a = rng.range(0, TAU);
      v.parts.spawn({ x: p.x + Math.cos(a) * 0.3, y: gy + 0.15, z: p.z + Math.sin(a) * 0.3,
        vy: rng.range(1.6, 3.2), size: rng.range(0.20, 0.32), endSize: 0.03,
        life: rng.range(0.35, 0.6), pop: 0.02, ramp: 'ally', rt0: 0.20, rt1: 1.0,
        gain: 1.7, shape: SHAPE.MOTE, additive: true, alpha: 1, endAlpha: 0,
        drag: 1.6, gravity: 0.7 });
    }
  },

  /** §6 leaks: "a red vignette flashes at the exit edge." Ours is a ground burst. */
  leak: (v, p) => {
    const rng = v.rng;
    const gy = v.groundY(p.x, p.z);
    v.decals.spawn({ x: p.x, y: gy + 0.06, z: p.z, radius: 1.0, endRadius: 5.5,
      life: 0.55, shape: DECAL.RING, ramp: 'danger', rt0: 0, rt1: 1,
      gain: 1.6, alpha: 1, additive: true });
    v.parts.spawn({ x: p.x, y: gy + 0.9, z: p.z, size: 3.0, endSize: 0.8,
      life: 0.22, pop: 0.03, ramp: 'danger', gain: 1.8, shape: SHAPE.SOFT,
      additive: true, alpha: 1, endAlpha: 0, drag: 5 });
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * TAU;
      v.parts.spawn({ x: p.x, y: gy + 0.5, z: p.z,
        vx: Math.cos(a) * rng.range(3, 6), vy: rng.range(1, 3), vz: Math.sin(a) * rng.range(3, 6),
        size: rng.range(0.4, 0.7), endSize: 0.05, life: 0.3, pop: 0.02,
        ramp: 'danger', rt0: 0.1, rt1: 1, gain: 1.5, shape: SHAPE.SPARK,
        additive: true, alpha: 1, endAlpha: 0, drag: 4, gravity: -4,
        rot: v.screenAngle(Math.cos(a), 0.2, Math.sin(a)) });
    }
    v.game.renderer?.addShake?.(0.18);
  },

  /** Persistent poison cloud on the ground — §7's 3-8 s hazard. */
  poisonCloud: (v, p, o = {}) => {
    const r = o.radius ?? 2.2;
    const life = o.life ?? 4.0;
    const gy = v.groundY(p.x, p.z);
    v.decals.spawn({ x: p.x, y: gy + 0.04, z: p.z, radius: r * 0.9, endRadius: r,
      life, shape: DECAL.POOL, ramp: 'poison', rt0: 0.34, rt1: 1.0,
      alpha: 0.9, endAlpha: 0, hold: 0.6, rot: v.rng.range(0, TAU) });
    const bursts = Math.floor(life / 0.22);
    for (let i = 0; i < bursts; i++) {
      v.schedule(i * 0.22, () => {
        const a = v.rng.range(0, TAU), rr = Math.sqrt(v.rng.next()) * r * 0.8;
        v.parts.spawn({ x: p.x + Math.cos(a) * rr, y: gy + 0.25, z: p.z + Math.sin(a) * rr,
          vy: v.rng.range(0.5, 1.3),
          size: v.rng.range(0.8, 1.35), endSize: v.rng.range(1.2, 1.8),
          life: v.rng.range(0.7, 1.05), pop: 0.06,
          ramp: 'poison', rt0: 0.34, rt1: 1.0, shape: SHAPE.PUFF, ink: 0.8,
          alpha: 0.8, endAlpha: 0, drag: 1.6, gravity: 0.3,
          rot: v.rng.range(0, TAU), spin: v.rng.range(-1.2, 1.2) });
      });
    }
  },

  /** Chain-lightning style zigzag between two points (§7 hard-edged polyline). */
  lightningBolt: (v, p, o = {}) => {
    const to = o.to ?? { x: p.x, y: p.y + 3, z: p.z };
    const rng = v.rng;
    const steps = 7;
    let px = p.x, py = p.y, pz = p.z;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const jx = (rng.next() - 0.5) * 0.85 * (1 - Math.abs(t - 0.5) * 2 + 0.2);
      const jz = (rng.next() - 0.5) * 0.85 * (1 - Math.abs(t - 0.5) * 2 + 0.2);
      const nx = p.x + (to.x - p.x) * t + jx;
      const ny = p.y + (to.y - p.y) * t + (rng.next() - 0.5) * 0.4;
      const nz = p.z + (to.z - p.z) * t + jz;
      const dx = nx - px, dy = ny - py, dz = nz - pz;
      const len = Math.hypot(dx, dy, dz);
      v.parts.spawn({ x: (px + nx) * 0.5, y: (py + ny) * 0.5, z: (pz + nz) * 0.5,
        size: len * 1.15, endSize: len * 1.1, life: 0.13, pop: 0.012,
        ramp: 'lightning', rt0: 0, rt1: 1, gain: 2.6, shape: SHAPE.BAR,
        additive: true, alpha: 1, endAlpha: 0, drag: 0,
        rot: v.screenAngle(dx, dy, dz) });
      px = nx; py = ny; pz = nz;
    }
    v.parts.spawn({ x: to.x, y: to.y, z: to.z, size: 1.5, endSize: 0.3,
      life: 0.15, pop: 0.015, ramp: 'lightning', gain: 2.4, shape: SHAPE.STAR,
      additive: true, alpha: 1, endAlpha: 0, drag: 8, rot: rng.range(0, TAU) });
  },
};

/** Alias table so `emit('impact:magic')`, `emit('damageWord')` etc. all resolve. */
export const ALIASES = {
  meteor: 'meteorImpact',
  fire: 'flameTongue',
  summon: 'summonFlash',
  gold: 'goldPop',
  reinforcements: 'summonFlash',
};
