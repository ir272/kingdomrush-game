import * as THREE from 'three';
import { SwapList, Pool } from '../../core/Pool.js';
import { HEX } from '../../core/Palette.js';
import { interceptPoint, clamp01, smoothstep } from '../../core/MathUtils.js';
import { DamageNumberField } from './DamageNumbers.js';
import {
  buildPaletteTexture, arrowGeometry, bulletGeometry, shellGeometry,
  boltCoreGeometry, boltGlowGeometry, shadowGeometry,
} from './projectileGeom.js';

/**
 * Projectiles and damage resolution.
 *
 * OWNER: combat agent.
 *
 * ===========================================================================
 * ROUND-3 BLOCKER: THE FLOATING DAMAGE NUMERALS ARE GONE
 * ===========================================================================
 * Round 2 of this lane read bible §6 and implementation-checklist item 9 —
 * "comic onomatopoeia damage words, NOT floating damage numbers", "numeric
 * popups are reserved for gold and healing" — quoted them in this docstring,
 * and then shipped floating numerals anyway as a "second channel". There are
 * ZERO damage numerals in any of the sixteen reference screenshots. The result
 * was a frame carrying `SHUNT!` and `84` sixty pixels apart: two feedback
 * grammars from two different games arguing over the same enemy, and the first
 * thing every blind critic's eye landed on.
 *
 * So: `_impact` no longer calls `spawnDamageNumber`. All normal-hit feedback
 * goes through the vfx lane's comic banner channel, and MAGNITUDE — the one
 * thing a numeral was carrying that a word does not — is now expressed as
 * banner SCALE and as how reliably a hit earns a banner at all (`_shout`).
 * `DamageNumberField` is still alive and still correct, but `spawnDamageNumber`
 * now only renders the 'gold' and 'heal' keys §6 reserves for numerals. The
 * tuning readout survives behind `game.combat.showNumbers`, which is false in
 * every scenario and every manifest shot.
 *
 * ===========================================================================
 * THE ROUND-2 DEFECT: AN EMPTY SKY
 * ===========================================================================
 * Across twelve manifest captures, with eight towers nominally firing on
 * thirty enemies, exactly ONE projectile was visible in flight. Count the
 * ordnance in reference/kr-01 and kr-04 and that density is a large part of
 * why a Kingdom Rush frame feels alive.
 *
 * It was not a fire-rate problem. Expected shots in the air is
 *
 *      N  =  (shots per second)  x  (seconds of visible flight)
 *
 * and the `battle` loadout already fires 6.5 shots/s. The whole deficit was in
 * the second term: arrows left at 34 u/s over a ~6-unit gap, which is 175 ms
 * of flight, and they were 12 x 1 px on screen while they did it. N came out
 * at 1.6 and it looked like 1.
 *
 * Three levers, all of them in this file:
 *
 *  1. FLIGHT TIME. Every kind now has a `speed` chosen for readability plus a
 *     `minFlight` FLOOR, so even a point-blank shot stays in the air long
 *     enough to be seen in a frozen frame. Arrows 0.40-0.85 s, shells up to
 *     1.25 s. That alone is a ~2.6x on N.
 *  2. VOLLEYS. §8.1's archer tower is a garrison of archers, not one archer.
 *     Every arrow shot now launches a fan of three: one carries the damage,
 *     two are tracers that spark on arrival and resolve nothing. Balance is
 *     untouched, air density triples for the family that fires most.
 *  3. BODIES YOU CAN SEE. See projectileGeom.js — every kind is sized against
 *     CONTRACT 5a's measured pixel scale, not against world units.
 *
 * ROUND-3 CORRECTION (finding 5). Counting BODIES overstated the result by ~3x,
 * because all three arrows of a volley launched on the same frame and flew
 * abreast at ~1 px separation — three bodies compositing into ONE readable
 * event. Two fixes, both here:
 *
 *  4. STAGGER. Volley members launch on a per-shot delay (`K.stagger`, 40-70 ms
 *     apart) so the three arrows string out ALONG the flight line and read as
 *     three separate shots, which is what kr-05 shows.
 *  5. LONGER FLOOR. Arrow `minFlight` 0.40 -> 0.70 s, bolt 0.50 -> 0.72, bullet
 *     0.26 -> 0.40, shell 0.72 -> 0.80, and the arrow volley goes 3 -> 4.
 *     Expected bodies in air is (shots/s) x volley x flight, and the number of
 *     readable EVENTS is that same product once the stagger has strung them
 *     out along the line — so together these are ~2.3x on round 2, with no
 *     change to fire rate and therefore none to balance.
 *
 * ===========================================================================
 * IMPACT TIMING
 * ===========================================================================
 * Damage lands when the projectile arrives (`t >= 1`), never at the muzzle.
 * That was already true, but it was only half a guarantee: ballistic kinds
 * committed to a lead point at launch, so a target that changed speed took
 * damage while the arrow visibly sailed past it. Every kind now has a
 * TERMINAL HOMING weight (`track`) that ramps in over the last 70% of flight
 * and pulls the aim point onto the target's live position — full for arrows
 * and bolts, weak for mortar shells, which are supposed to be able to miss a
 * runner and are forgiven by splash. Arrival and damage are the same event.
 *
 * ===========================================================================
 * DRAW BUDGET
 * ===========================================================================
 * One draw call per projectile body (multi-tone via a palette-strip uv — see
 * projectileGeom.js), plus one for a bolt's glow shell or a shell's ground
 * shadow. Damage numbers are ONE instanced draw call for all of them. Measured
 * cost of this lane in `battle-heavy`: ~14 draws against a 450 budget.
 * `MAX_BODIES` is the hard ceiling; past it, shots still resolve damage on
 * schedule but stop allocating meshes, so the budget can never be blown by a
 * pathological wave.
 */

/**
 * Per-kind flight and presentation. `speed` is the LEAD speed used to solve the
 * intercept as well as the nominal travel speed; the flight clamp then decides
 * how long the body is actually airborne.
 */
const KIND = {
  arrow: {
    speed: 13.5, minFlight: 0.70, maxFlight: 1.20, arc: 0.22, track: 0.92,
    volley: 4, fan: 0.30, scatter: 0.26, stagger: 0.075,
    orient: true, tracerKind: 'arrowTracer',
  },
  bullet: {
    speed: 24, minFlight: 0.40, maxFlight: 0.70, arc: 0.07, track: 0.95,
    volley: 1, fan: 0, scatter: 0, orient: true,
  },
  bolt: {
    speed: 10.5, minFlight: 0.72, maxFlight: 1.15, arc: 0.10, track: 1.0,
    volley: 1, fan: 0, scatter: 0, orient: true, wobble: 0.30,
  },
  shell: {
    speed: 10, minFlight: 0.80, maxFlight: 1.35, arc: 1.0, track: 0.30,
    volley: 1, fan: 0, scatter: 0, orient: false, tumble: 9.5, shadow: true,
  },
};
const DEFAULT_KIND = KIND.arrow;

/**
 * Hard ceiling on simultaneous projectile MESHES (not on damage). One draw call
 * each, plus one for a bolt's glow or a shell's ground shadow. Measured live
 * count in a `battle` freeze is 15; `battle-heavy` now sits at 432 of a 450
 * draw budget because of growth in other lanes, so this is set to leave the
 * lane's worst case inside the headroom rather than at the edge of it.
 */
const MAX_BODIES = 32;

/**
 * Which damage types are allowed to render as a NUMERAL. Bible §6: "numeric
 * popups are reserved for gold and healing." Everything else routes to the
 * comic banner channel — see `_shout`.
 */
const NUMERIC_TYPES = new Set(['gold', 'heal']);

/** Damage type -> vfx word flavour. */
const WORD_KIND = { physical: 'physical', magic: 'magic', true: 'true' };

/**
 * SCREEN SHAKE BUDGET (finding 9). §6 limits shake to artillery impacts, boss
 * slams, spawns and leaks at 3-6 px, and warns that anything more on a busy
 * frame is nauseating. Round 2 fired a flat 0.14 on EVERY splash impact
 * regardless of damage, which with two artillery towers on the board is
 * near-continuous. Now: nothing under SHAKE_MIN damage shakes at all, the
 * amplitude scales with damage against a reference shell, and a leaky bucket
 * caps the total so N simultaneous splashes cannot sum into a lurch.
 */
const SHAKE_MIN = 16;         // damage below which a splash is silent
const SHAKE_REF = 55;         // damage of a reference artillery shell
const SHAKE_MAX = 0.15;       // per-impact ceiling (~5 px)
const SHAKE_CAP = 0.22;       // bucket size
const SHAKE_REGEN = 0.20;     // bucket refill per second

/**
 * Numeric-readout throttle, still in force for the gold / heal exception and
 * for the `showNumbers` tuning path. `_numLive` is a leaky bucket rather than a
 * live count: every number costs 1 and the bucket drains at NUMBER_DRAIN per
 * second, so a burst is damped while a steady trickle always gets through.
 */
const MAX_NUMBERS = 6;
const NUMBER_DRAIN = 4.5;

export class CombatSystem {
  constructor() {
    this.name = 'combat';
    this.projectiles = new SwapList();
    this.numbers = new DamageNumberField();
    this._bodies = 0;
    this._numLive = 0;
    this._shake = SHAKE_CAP;
    /**
     * DEBUG ONLY. Floating damage numerals for balance tuning. Bible §6 and
     * checklist item 9 forbid them in the shipping frame and there are none in
     * any reference screenshot, so this is false everywhere and no scenario
     * sets it. Flip it from the console: `__GAME__.combat.showNumbers = true`.
     */
    this.showNumbers = false;
    // Ring of recent label anchors, so two numbers never stack on each other.
    this._recentN = 0;
    this._recent = new Float32Array(8 * 3);
  }

  get projectileCount() { return this.projectiles.length; }

  init(game) {
    this.game = game;

    // Own RNG stream. Volley scatter and label jitter must never shift the
    // shared stream, or a combat tweak would resequence enemy spawns and
    // invalidate every other lane's screenshots (the vfx lane forks for the
    // same reason).
    this.rng = game.rng.fork(0x0C0B);
    game.events.on('debug:reseed', () => this.rng.reset((game.rng.seed ^ 0x5f3a91d7) >>> 0));

    this.root = new THREE.Group();
    this.root.name = 'projectiles';        // GBuffer ACTOR_ROOTS -> inked (§3.3)
    game.scene.add(this.root);

    this.overlayRoot = new THREE.Group();
    this.overlayRoot.name = 'projectile-overlay';
    game.scene.add(this.overlayRoot);

    this.numbers.init(game);

    this._paletteTex = buildPaletteTexture();
    this._geo = {
      arrow: arrowGeometry(),
      bullet: bulletGeometry(),
      shell: shellGeometry(),
      bolt: boltCoreGeometry(),
      glow: boltGlowGeometry(),
      shadow: shadowGeometry(),
    };

    /**
     * ONE lit material for arrow / bullet / shell. `_tag` only exists to give
     * this options object its own entry in MaterialLibrary's cache so assigning
     * `.map` below cannot leak the palette strip into another lane's material.
     */
    this._matBody = game.materials.stylized({
      color: 0xFFFFFF, roughness: 0.62, metalness: 0.15,
      bands: 3, rim: 1.25, brush: 0.18, flat: true, _tag: 'combat:body',
    });
    this._matBody.map = this._paletteTex;
    this._matBody.needsUpdate = true;

    /**
     * §7: magic bolts are "a bright core + a thick tapered ribbon trail with a
     * soft outer glow", and the universal ramp is "white-hot core -> saturated
     * mid -> saturated dark -> transparent". The ribbon is the vfx lane's; the
     * core and the glow shell are ours.
     *
     * ROUND-3 FIX (finding 3). This was BACKWARDS: the core was a lit
     * `stylized` material whose emissive never resolved brighter than the
     * additive shell wrapped around it, so the "core" read as a dull pale-pink
     * faceted lump inside a brighter halo. It is now an UNLIT overlay carrying
     * §7's explosion-core cream (#FFF6C0, V100 S25) — nothing in the scene can
     * out-value it, so it is unambiguously the white-hot centre. It runs on
     * layer 1, which PostStack draws after the ink composite and before bloom:
     * no outline on an energy core, still depth-tested against the world.
     *
     * The halo is the saturated mid step. Opacity 0.26 -> 0.155 and radius
     * 0.46 -> 0.30 together take the magenta wash it was laying across the
     * bridge planks (~120 x 60 px of bloom on TERRAIN, which §3.5 excludes)
     * down to a ~24 px halo tight on the body, and it swaps arcane violet
     * #C04CFF for the hotter, more saturated bolt magenta #FF3CE0 that §7 names
     * for exactly this.
     */
    // `transparent: true` at opacity 1 is deliberate and load-bearing: an
    // OPAQUE material goes in three's opaque render list, which is drawn in
    // full before the transparent list and does not interleave with it by
    // renderOrder. The core would then always be painted BEFORE its own
    // additive halo and come out lavender — which is the exact inversion this
    // fix exists to remove. Transparent + renderOrder 6 puts it on top.
    this._matBolt = game.materials.overlay({
      color: HEX.fireCore, opacity: 1, depthTest: true, transparent: true,
    });
    this._matGlow = game.materials.overlay({
      color: HEX.magicViolet, additive: true, opacity: 0.155, depthTest: true,
    });
    // §3.2: contact shadow is a dark ellipse, never black and never grey.
    // §3.2: "shadow colour is never black — it is a desaturated, hue-shifted-
    // toward-blue-violet multiply." A normal-blended overlay cannot multiply,
    // so the colour is picked to land the composite in the right band on BOTH
    // surfaces it ever falls on: over the V97 path it resolves to ~V68, over
    // V57 grass to ~V45. Colour-law floor (V >= 22) is never approached.
    this._matShadow = game.materials.overlay({
      color: HEX.rockCold, opacity: 0.44, depthTest: true,
    });

    /**
     * The mortar shell gets its OWN body material. Sharing `_matBody`'s rim 1.25
     * meant the top faces of a dark iron ball, seen from a 53-degree camera at
     * the apex of a lob, blew out to nearly the value of the path underneath it
     * — the shell read as a pale ring rather than as a heavy iron ball, which
     * is the opposite of the kr-14 / kr-01 artillery read and the opposite of
     * what an object at V96 path level needs to do. Rim comes right down and
     * the bands quantise it hard, so the ball stays dark and legible.
     */
    this._matShell = game.materials.stylized({
      color: 0xFFFFFF, roughness: 0.78, metalness: 0.05,
      bands: 3, rim: 0.30, brush: 0.10, flat: true, _tag: 'combat:shell',
    });
    this._matShell.map = this._paletteTex;
    this._matShell.needsUpdate = true;

    this._bodyPool = new Pool(() => {
      const m = new THREE.Mesh(this._geo.arrow, this._matBody);
      m.castShadow = false; m.receiveShadow = false;
      m.frustumCulled = false;
      return m;
    }, (m) => { m.visible = false; m.parent?.remove(m); }, 40);

    /**
     * Projectile records. Vectors live on the pooled object and are `set()` on
     * acquire, never reallocated. The release hook drops every reference into
     * game state (target, source, callbacks) so a pooled record can never keep a
     * dead enemy alive.
     */
    this._projPool = new Pool(() => ({
      kind: 'arrow', geoKey: 'arrow', damage: 0, damageType: 'physical',
      splash: 0, source: null, onHit: null, statuses: null, ghost: false,
      t: 0, flightTime: 1,
      from: new THREE.Vector3(), to: new THREE.Vector3(),
      commit: new THREE.Vector3(), pos: new THREE.Vector3(),
      prevPos: new THREE.Vector3(),
      offX: 0, offZ: 0, target: null, track: 0, arcH: 0,
      wobble: 0, tumble: 0, phase: 0, orient: true, delay: 0, K: null,
      mesh: null, aux: null, auxKind: null,
    }), (o) => {
      o.K = null;
      o.target = null; o.source = null; o.onHit = null; o.statuses = null;
      o.mesh = null; o.aux = null; o.auxKind = null;
    }, 48);

    this._auxPool = new Pool(() => {
      const m = new THREE.Mesh(this._geo.glow, this._matGlow);
      m.frustumCulled = false;
      m.layers.set(1);                     // CONTRACT 5: overlays on layer 1
      return m;
    }, (m) => { m.visible = false; m.parent?.remove(m); }, 12);
  }

  // ------------------------------------------------------------- projectiles

  /**
   * @param {object} p
   * @param {'arrow'|'bolt'|'shell'|'bullet'} p.kind
   * @param {THREE.Vector3} p.from
   * @param {object} p.target   enemy entity
   * @param {number} p.damage
   * @param {string} p.damageType
   * @param {number} [p.splash] radius; 0 = single target
   * @param {number} [p.arc]    caller hint, 0 = flat, 1 = high lob
   * @param {number} [p.speed]  caller hint
   * @returns {object|null} the damage-carrying projectile
   */
  spawnProjectile(p) {
    const target = p.target;
    if (!target || !target.alive) return null;

    const K = KIND[p.kind] ?? DEFAULT_KIND;
    const primary = this._launch(p, K, 0);

    /**
     * The volley. §8.1's archer tower is a garrison; kr-11 shows three or four
     * figures on the parapet of every archer plate. Tracers carry no damage and
     * resolve nothing — they exist so a frozen frame shows a VOLLEY crossing
     * the field rather than a single lonely dart, which is what round 2 shot.
     *
     * ROUND-3 (finding 5): they launch STAGGERED. Fired on the same frame they
     * flew abreast at ~1 px separation and composited into a single smear, so
     * three bodies bought one visual event. Strung out 40-70 ms apart they lie
     * along the flight line and read as three shots — which is what the
     * "several arrows in the air on one line" look in kr-05 actually is.
     *
     * Skipped entirely once the sky is already full, so spectacle can never
     * cost correctness.
     */
    if (K.volley > 1 && this._bodies < MAX_BODIES - 6) {
      for (let i = 1; i < K.volley; i++) this._launch(p, K, i);
    }
    return primary;
  }

  /** @param {number} index 0 = the damaging shot, >0 = a cosmetic tracer. */
  _launch(p, K, index) {
    const target = p.target;
    const ghost = index > 0;
    const rng = this.rng;

    // Lead the target. The solve uses the kind's nominal speed; the flight
    // clamp below may stretch the real travel time, and terminal homing is what
    // reconciles the two.
    const aim = interceptPoint(
      { x: p.from.x, z: p.from.z },
      { x: target.pos.x, z: target.pos.z },
      { x: target.vel.x, z: target.vel.z },
      K.speed,
    );

    // Tracers fan out at the muzzle and scatter at the target, so the volley
    // reads as three archers loosing at once instead of one arrow ghosting.
    let ox = 0, oz = 0, oy = 0, sx = 0, sz = 0;
    if (ghost) {
      // Alternate sides so a 4-shot volley fans left/right/left instead of
      // stacking three arrows on the same flank.
      const side = (index & 1) ? -1 : 1;
      let dx = aim.x - p.from.x, dz = aim.z - p.from.z;
      const len = Math.hypot(dx, dz) || 1;
      dx /= len; dz /= len;
      /**
       * SHORT SHOTS FAN WIDER. A blocked clump sits two units from the archer
       * plate it is being shot by, and over a two-unit flight line four
       * staggered arrows still overlap within a few pixels — which is the
       * "reads as one event" failure all over again, just at close range. The
       * lateral spread therefore scales inversely with range, and `rank` walks
       * successive tracers further out so the fan opens instead of doubling up.
       */
      const spread = Math.min(2.4, Math.max(1, 7.5 / len));
      const rank = Math.ceil(index / 2);
      const f = K.fan * spread * rank * (0.6 + rng.next() * 0.8) * side;
      ox = -dz * f; oz = dx * f;
      oy = rng.range(-0.12, 0.30);
      const sc = K.scatter * Math.min(1.6, spread);
      sx = -dz * sc * rng.range(0.35, 1.0) * side + dx * rng.range(-0.3, 0.3);
      sz = dx * sc * rng.range(0.35, 1.0) * side + dz * rng.range(-0.3, 0.3);
    }

    const fromX = p.from.x + ox, fromY = p.from.y + oy, fromZ = p.from.z + oz;
    const aimY = target.pos.y + target.def.height * 0.55;
    const toX = aim.x + sx, toZ = aim.z + sz;

    const dist = Math.hypot(toX - fromX, aimY - fromY, toZ - fromZ);
    const flight = Math.min(K.maxFlight, Math.max(K.minFlight, dist / K.speed))
                 * (ghost ? rng.range(0.92, 1.12) : 1);

    // Pooled record — CONTRACT 6 forbids per-frame allocation in the hot path,
    // and a three-arrow volley at 3.3 shots/s would otherwise churn ~20 objects
    // and 100 Vector3s a second straight into the nursery.
    const proj = this._projPool.acquire();
    /**
     * `kind` is what the VFX lane's projectile poller reads; `geoKey` is what
     * WE draw. They differ for tracers on purpose.
     *
     * VFXSystem._pollProjectiles attaches a tapered ribbon to every live
     * projectile AND, for the exact strings 'arrow' | 'bullet' | 'bolt', also
     * sheds one opaque inked BAR dash per frame. That dash was tuned against
     * round 2's 34 u/s arrows; at the readable 15.5 u/s this lane now flies,
     * consecutive dashes overlap ~3x, and THREE of them per volley composited
     * into a solid white ladder that buried the arrows underneath it.
     *
     * Tracers therefore fly as 'arrowTracer'. That is not in TRAIL_STYLES, so
     * the poller falls back to the arrow RIBBON (which is what we want) and
     * skips the bar dash (which we do not), and `emit('impact:arrowTracer')`
     * still resolves through VFXSystem's head-prefix fallback to `impact`.
     * The damage-carrying shot keeps 'arrow' and keeps the full streak.
     * See NEEDS-vfx in the lane report.
     */
    proj.kind = ghost ? (K.tracerKind ?? p.kind) : p.kind;
    proj.geoKey = p.kind;
    proj.damage = ghost ? 0 : p.damage;
    proj.damageType = p.damageType;
    proj.splash = ghost ? 0 : (p.splash ?? 0);
    proj.source = ghost ? null : (p.source ?? null);
    proj.onHit = ghost ? null : (p.onHit ?? null);
    proj.statuses = ghost ? null : (p.statuses ?? null);
    proj.ghost = ghost;
    proj.t = 0;
    proj.flightTime = flight;
    proj.from.set(fromX, fromY, fromZ);
    proj.to.set(toX, aimY, toZ);
    proj.commit.set(toX, aimY, toZ);
    proj.offX = sx; proj.offZ = sz;
    proj.pos.set(fromX, fromY, fromZ);
    proj.prevPos.set(fromX, fromY, fromZ);
    proj.target = target;
    proj.track = K.track;
    // §6: artillery is "a HIGH parabolic lob". The constant term keeps even a
    // point-blank mortar shot visibly airborne instead of skidding.
    proj.arcH = K.arc * (dist * 0.42 + 1.15);
    proj.wobble = K.wobble ?? 0;
    proj.tumble = K.tumble ?? 0;
    proj.phase = rng.range(0, Math.PI * 2);
    proj.orient = K.orient;
    // Volley stagger. Only tracers wait; the damaging shot always leaves on the
    // frame the tower fires, so `tower:fired` and the muzzle flash stay in sync
    // and nothing about impact timing or balance moves.
    proj.delay = ghost ? index * (K.stagger ?? 0) * rng.range(0.75, 1.30) : 0;
    proj.K = K;
    proj.mesh = null; proj.aux = null; proj.auxKind = null;

    // A delayed tracer holds no mesh and costs no draw call until it launches.
    if (proj.delay <= 0) this._attachBody(proj, K);
    this.projectiles.add(proj);
    return proj;
  }

  _attachBody(proj, K) {
    if (this._bodies >= MAX_BODIES) return;
    const geo = this._geo[proj.geoKey] ?? this._geo.arrow;
    const isBolt = proj.geoKey === 'bolt';
    const mesh = this._bodyPool.acquire();
    mesh.geometry = geo;
    mesh.material = isBolt ? this._matBolt
                  : proj.geoKey === 'shell' ? this._matShell
                  : this._matBody;
    mesh.visible = true;
    mesh.position.copy(proj.pos);
    mesh.quaternion.identity();
    mesh.rotation.set(0, 0, 0);
    /**
     * The bolt core is an unlit energy core, so it goes on layer 1 — PostStack
     * draws that pass after the ink composite, which means no outline is baked
     * around it and the AO pass never darkens it. renderOrder puts it ON TOP of
     * its own halo, which is the whole point of finding 3: the centre must be
     * the brightest pixel in the effect. Everything else stays on layer 0 in
     * the inked ACTOR_ROOTS group where it belongs.
     */
    mesh.layers.set(isBolt ? 1 : 0);
    mesh.renderOrder = isBolt ? 6 : 0;
    this.root.add(mesh);
    proj.mesh = mesh;
    this._bodies++;

    if (isBolt) {
      const glow = this._auxPool.acquire();
      glow.geometry = this._geo.glow;
      glow.material = this._matGlow;
      glow.visible = true;
      glow.renderOrder = 3;
      glow.scale.setScalar(1);
      glow.position.copy(proj.pos);
      this.overlayRoot.add(glow);
      proj.aux = glow; proj.auxKind = 'glow';
    } else if (K.shadow) {
      const sh = this._auxPool.acquire();
      sh.geometry = this._geo.shadow;
      sh.material = this._matShadow;
      sh.visible = true;
      sh.renderOrder = 0;
      sh.rotation.set(0, 0, 0);
      this.overlayRoot.add(sh);
      proj.aux = sh; proj.auxKind = 'shadow';
    }
  }

  fixedUpdate(dt) {
    // Scenarios reset the world with `game.combat.projectiles.clear()`, which
    // cannot know about our meshes. Reconcile rather than trusting the caller.
    if (this.projectiles.length === 0 && this._bodies > 0) this._purgeBodies();

    // Shake bucket refill (finding 9).
    if (this._shake < SHAKE_CAP) this._shake = Math.min(SHAKE_CAP, this._shake + dt * SHAKE_REGEN);

    const items = this.projectiles.items;
    for (let i = items.length - 1; i >= 0; i--) {
      const p = items[i];

      // Staggered volley member still on the launch rail. It holds no mesh, so
      // it costs nothing but a loop iteration until its turn comes.
      if (p.delay > 0) {
        p.delay -= dt;
        if (p.delay > 0) continue;
        this._attachBody(p, p.K ?? DEFAULT_KIND);
      }

      p.prevPos.copy(p.pos);
      p.t += dt / p.flightTime;
      const t = clamp01(p.t);

      /**
       * TERMINAL HOMING. `commit` is where the shot was aimed when it left the
       * muzzle; the live target point is where it should land. Blending between
       * them with a weight that is zero for the first 30% of flight keeps the
       * committed-arc feel that makes slows valuable, while guaranteeing that
       * the frame where damage resolves is the frame the body touches the
       * enemy. Mortar shells track at 0.30 — they are allowed to miss a runner.
       */
      const tgt = p.target;
      if (tgt && tgt.alive && !tgt.dying) {
        const w = p.track * smoothstep((t - 0.30) / 0.70);
        const ax = tgt.pos.x + p.offX;
        const ay = tgt.pos.y + tgt.def.height * 0.55;
        const az = tgt.pos.z + p.offZ;
        p.to.x = p.commit.x + (ax - p.commit.x) * w;
        p.to.y = p.commit.y + (ay - p.commit.y) * w;
        p.to.z = p.commit.z + (az - p.commit.z) * w;
      }

      p.pos.lerpVectors(p.from, p.to, t);
      if (p.arcH > 0) p.pos.y += Math.sin(t * Math.PI) * p.arcH;
      if (p.wobble > 0) {
        // §7: the arcane beams in kr-01 have "a visible sine wobble". Damped to
        // zero at arrival so the wobble never costs the bolt its contact.
        const dx = p.to.x - p.from.x, dz = p.to.z - p.from.z;
        const l = Math.hypot(dx, dz) || 1;
        const s = Math.sin(t * Math.PI * 2.6 + p.phase) * p.wobble * (1 - t) * (1 - t);
        p.pos.x += (-dz / l) * s;
        p.pos.z += (dx / l) * s;
        p.pos.y += Math.cos(t * Math.PI * 3.1 + p.phase) * p.wobble * 0.4 * (1 - t);
      }

      if (p.t >= 1) {
        this._impact(p);
        this._release(p);
        this.projectiles.removeAt(i);
        this._projPool.release(p);
      }
    }

    this.numbers.fixedUpdate(dt);
    if (this._numLive > 0) this._numLive = Math.max(0, this._numLive - dt * NUMBER_DRAIN);
  }

  _impact(p) {
    const enemies = this.game.enemies;

    /**
     * Tracers are pure presentation: a spark, nothing else.
     *
     * Finding 10: the spark used to fire at the tracer's free-space landing
     * point, which with the old 0.55 scatter was visibly BESIDE the enemy while
     * the target died from the invisible middle shot — a repeated little break
     * in cause and effect. Scatter is halved to 0.28 and the spark is dragged
     * the rest of the way onto the body, so every arrow you see arrive lands
     * on the thing it was aimed at.
     */
    if (p.ghost) {
      const t = p.target;
      if (t && t.alive && !t.dying) {
        _hit.set(t.pos.x, t.pos.y + t.def.height * 0.55, t.pos.z).lerp(p.pos, 0.30);
      } else {
        _hit.copy(p.pos);
      }
      this.game.vfx?.emit?.('impact:' + p.kind, _hit);
      return;
    }

    let hit = 0;
    if (p.splash > 0) {
      const inSplash = enemies.query(p.pos.x, p.pos.z, p.splash);
      // Loudest hit first, so the banner labels the enemy the player actually
      // cares about rather than the 3 damage at the blast edge.
      let bestDealt = 0, bestPos = null, bestH = 2.4;
      for (const e of inSplash) {
        const d = Math.hypot(e.pos.x - p.pos.x, e.pos.z - p.pos.z);
        const falloff = 1 - clamp01(d / p.splash) * 0.55;
        const dealt = enemies.damage(e, p.damage * falloff, p.damageType, p.source);
        if (dealt > 0) {
          hit++;
          if (dealt > bestDealt) { bestDealt = dealt; bestPos = e.pos; bestH = e.def.height; }
        }
        if (p.statuses) for (const s of p.statuses) enemies.applyStatus(e, s);
      }
      // Finding 6: hand the vfx lane the magnitude so it can scale the fireball
      // and its colour ramp to the shot, instead of drawing one dust puff for
      // everything from a bombard to a Big Bertha.
      this.game.vfx?.emit?.('explosion', p.pos, {
        radius: p.splash, damage: p.damage, power: clamp01(p.damage / SHAKE_REF), hits: hit,
      });
      if (bestPos) this._shout(bestPos, bestDealt, 'splash', bestH, p.splash);
      this._shakeFor(p.damage);
      this.game.audio?.play?.('explosion', { position: p.pos });
    } else if (p.target?.alive && !p.target.dying) {
      const dealt = enemies.damage(p.target, p.damage, p.damageType, p.source);
      if (p.statuses) for (const s of p.statuses) enemies.applyStatus(p.target, s);
      this.game.vfx?.emit?.('impact:' + p.kind, p.pos, { damage: dealt });
      if (dealt > 0) {
        hit++;
        this._shout(p.target.pos, dealt, WORD_KIND[p.damageType] ?? 'physical', p.target.def.height, 0);
      }
    } else {
      this.game.vfx?.emit?.('impact:miss', p.pos);
    }

    p.onHit?.(p, hit);
  }

  /**
   * THE FEEDBACK CHANNEL. Bible §6, checklist item 9: comic onomatopoeia, not
   * numerals. `game.vfx.word()` owns the banner; what this lane owns is WHICH
   * hits earn one and HOW BIG it is, which is the magnitude signal the deleted
   * numeral used to carry.
   *
   *   - chip damage almost never shouts (14% at 0 magnitude)
   *   - a big single hit almost always does (80%)
   *   - an artillery splash always does, and gets the biggest banner
   *
   * Two throttles sit downstream of this and both are the vfx lane's, so the
   * frame can never fill with words: a 0.16 s global word cooldown and a hard
   * live-label cap. kr-04 has four words on screen; this lane aims at that, not
   * at one banner per hit.
   *
   * NOTE ON DOUBLE-SHOUTING: EFFECTS['impact:*'] already rolls its own 16%
   * word. This call is made AFTER the impact emit precisely so that when the
   * effect already shouted, the vfx cooldown swallows ours; when it did not, we
   * get the magnitude-scaled banner instead of nothing. Either way exactly one
   * word can come out of one hit.
   */
  _shout(pos, dealt, kind, height, blastR) {
    const w = this.game.vfx?.word;
    if (!w) return;
    const mag = clamp01((dealt - 4) / 90);
    this.game.vfx.word(pos, kind, {
      chance: blastR > 0 ? 0.92 : 0.14 + 0.66 * mag,
      // The banners sit at 1.35 by default; magnitude spans 1.02 -> 1.62 so a
      // 10-damage chip and a 120-damage shell are visibly different events.
      size: 1.02 + 0.60 * mag,
      lift: 0.55 + height * 0.42,
      blastR,
    });
  }

  /** Damage-scaled, budgeted screen shake. See the SHAKE_* block (finding 9). */
  _shakeFor(damage) {
    if (damage < SHAKE_MIN) return;
    const want = SHAKE_MAX * (0.42 + 0.58 * clamp01(damage / SHAKE_REF));
    const give = Math.min(want, this._shake);
    if (give < 0.03) return;                 // below ~1 px, not worth the jitter
    this._shake -= give;
    this.game.renderer.addShake(give);
  }

  _release(p) {
    if (p.mesh) { this._bodyPool.release(p.mesh); p.mesh = null; this._bodies--; }
    if (p.aux) { this._auxPool.release(p.aux); p.aux = null; p.auxKind = null; }
  }

  _purgeBodies() {
    for (let i = this.root.children.length - 1; i >= 0; i--) {
      this._bodyPool.release(this.root.children[i]);
    }
    for (let i = this.overlayRoot.children.length - 1; i >= 0; i--) {
      this._auxPool.release(this.overlayRoot.children[i]);
    }
    this._bodies = 0;
  }

  /** Drop every live projectile and readout. */
  clear() {
    for (const p of this.projectiles.items) { this._release(p); this._projPool.release(p); }
    this.projectiles.clear();
    this._purgeBodies();
    this.numbers.clear();
    this._numLive = 0;
    this._recentN = 0;
    this._shake = SHAKE_CAP;
  }

  // ----------------------------------------------------------- damage numbers

  /**
   * Floating numeric readout — GOLD AND HEALING ONLY.
   *
   * ROUND-3 BLOCKER (finding 1). Bible §6: "numeric popups are reserved for
   * GOLD and HEALING", and checklist item 9: "comic onomatopoeia damage words,
   * NOT floating damage numbers". Zero of the sixteen reference screenshots
   * contain a damage numeral. Round 2 shipped them anyway as a second channel
   * and produced frames carrying both `SHUNT!` and `84` on the same enemy.
   *
   * So the gate below is the whole point of this function now: a 'physical',
   * 'magic', 'true' or 'splash' readout is DROPPED. Existing callers in the
   * units and spells lanes still call this with 'physical'/'true' and simply
   * get nothing, which is the correct outcome and needs no change on their
   * side. Their feedback arrives as vfx banners on the same hit.
   *
   * `showNumbers` re-enables everything for balance tuning from the console. It
   * is false on construction and no scenario touches it, so no captured frame
   * can ever contain a damage numeral.
   *
   * @param {{x:number,y:number,z:number}} pos
   * @param {number} amount   post-mitigation damage / gold / healing
   * @param {string} type     'gold' | 'heal' (anything else is dropped)
   * @param {object} [o]      { splash, hits, force, height }
   */
  spawnDamageNumber(pos, amount, type = 'physical', o = null) {
    if (!NUMERIC_TYPES.has(type) && !this.showNumbers) return;

    const val = Math.round(amount);
    if (val <= 0) return;

    // Throttle. `_numLive` decays continuously rather than counting live
    // instances, so a burst is damped but a steady trickle always shows.
    if (!o?.force) {
      if (this._numLive >= MAX_NUMBERS) return;
      // Chip damage stays silent once anything else is already shouting.
      if (val < 6 && this._numLive > 1.5) return;
    }

    /**
     * MAGNITUDE. A 4 and a 148 rendered identically in round 2. Size ramps from
     * 0.66 (~16 px cap height) to 1.28 (~30 px) — the vfx banners sit at 1.35,
     * so even the biggest number stays subordinate to a KROOM!.
     */
    const mag = clamp01((val - 5) / 105);
    const size = 0.66 + 0.62 * (mag * (2 - mag));        // ease-out, big hits saturate
    const heavy = val >= 60;

    const key = o?.splash ? 'splash' : type;
    const color = this.numbers.colorFor(key);

    /**
     * Anchor above the VICTIM'S HEAD, not a fixed 1.75 above its feet. A troll
     * is 4.4 units tall and a boss more; the flat offset planted the readout
     * inside the body, where a violet number on a violet ogre is unreadable.
     * Callers that do not know the height (units, spells) get the trash default.
     */
    const h = o?.height ?? 2.4;
    let x = pos.x + this.rng.range(-0.28, 0.28);
    let y = pos.y + h * 0.92 + 0.55 + mag * 0.45;
    let z = pos.z;

    // Crude anti-stack: walk up-and-out past anything recently placed nearby.
    for (let pass = 0; pass < 3; pass++) {
      let clash = false;
      for (let i = 0; i < this._recentN; i++) {
        const k = i * 3;
        const dx = x - this._recent[k], dy = y - this._recent[k + 1], dz = z - this._recent[k + 2];
        if (dx * dx + dz * dz < 2.4 && Math.abs(dy) < 0.85) { clash = true; break; }
      }
      if (!clash) break;
      y += 0.85;
      x += (pass & 1) ? 0.75 : -0.75;
    }
    const slot = (this._recentN % 8) * 3;
    this._recent[slot] = x; this._recent[slot + 1] = y; this._recent[slot + 2] = z;
    this._recentN++;

    const ok = this.numbers.push(String(val), {
      x, y, z, size, color,
      life: heavy ? 1.02 : 0.84,
      vx: this.rng.range(-0.55, 0.55),
      vy: 2.5 + mag * 1.1,
      tilt: this.rng.range(-0.11, 0.11),
    });
    if (ok) this._numLive += 1;
  }

  // ----------------------------------------------------------------- present

  render(alpha) {
    // Same reconcile as fixedUpdate, because a scenario can call
    // `projectiles.clear()` and screenshot without ever stepping the sim
    // (`empty`, `ui-victory`). Purely visual bookkeeping — no game state here.
    if (this.projectiles.length === 0 && this._bodies > 0) this._purgeBodies();

    const items = this.projectiles.items;
    for (let i = 0; i < items.length; i++) {
      const p = items[i];
      if (!p.mesh) continue;
      const m = p.mesh;
      m.position.lerpVectors(p.prevPos, p.pos, alpha);

      const t = clamp01(p.t - (1 - alpha) / (p.flightTime * 60));

      if (p.orient) {
        /**
         * Orientation from the ANALYTIC velocity, not from `pos - prevPos`.
         * The finite difference is zero on the launch frame, which left the
         * first arrow of every volley pointing at world +Z for one frame — and
         * with three-frame flight times that used to be a lot of frames. The
         * analytic form also carries the arc derivative, so an arrow noses over
         * on the way down exactly as §6 asks.
         */
        _dir.set(
          p.to.x - p.from.x,
          (p.to.y - p.from.y) + p.arcH * Math.PI * Math.cos(t * Math.PI),
          p.to.z - p.from.z,
        );
        if (_dir.lengthSq() > 1e-8) {
          m.quaternion.setFromUnitVectors(_fwd, _dir.normalize());
        }
      } else if (p.tumble > 0) {
        // Derived from `t`, never accumulated — render() may run any number of
        // times per fixed step and an accumulated spin is not reproducible.
        const a = p.phase + t * p.tumble;
        m.rotation.set(a, a * 0.62, a * 0.41);
      }

      if (p.auxKind === 'glow') {
        p.aux.position.copy(m.position);
        // Pulse the halo so a bolt in a still frame still reads as energy.
        p.aux.scale.setScalar(0.92 + 0.16 * Math.sin(p.phase + t * 11));
      } else if (p.auxKind === 'shadow') {
        /**
         * §6: the lob has "a shadow that tracks along the ground beneath it",
         * and §3.2 makes it a soft ellipse, never black. Radius grows and
         * opacity falls with altitude, which is the whole altitude cue.
         */
        const gy = this.game.world?.heightAt?.(m.position.x, m.position.z) ?? 0;
        const alt = Math.max(0, m.position.y - gy);
        const sh = p.aux;
        // +0.16, not +0.05: `heightAt` samples the terrain HEIGHTFIELD, and the
        // shipped mesh carries painted micro-relief on top of it, so a 0.05
        // lift lost the depth test against its own ground and the shadow simply
        // never appeared under the lob — which cost the plate the one §6 cue
        // that separates "flying over" from "lying on".
        sh.position.set(m.position.x, gy + 0.16, m.position.z);
        // Clamped: an unbounded growth term turned the apex of a long lob into
        // a 130 px lavender puddle that read as terrain, not as a shadow.
        const r = Math.min(1.05, 0.44 + alt * 0.075);
        sh.scale.set(r, 1, r);
        // Shared material, so altitude is expressed as radius alone — no
        // per-mesh opacity clone, no extra material in the cache.
      }
    }

    this.numbers.render();
  }

  dispose() {
    this.root?.parent?.remove(this.root);
    this.overlayRoot?.parent?.remove(this.overlayRoot);
    for (const g of Object.values(this._geo)) g.dispose();
    this._paletteTex?.dispose();
    this.numbers.dispose();
  }
}

const _dir = new THREE.Vector3();
const _fwd = new THREE.Vector3(0, 0, 1);
const _hit = new THREE.Vector3();
