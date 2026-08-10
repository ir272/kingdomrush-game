import * as THREE from 'three';
import { HEX } from '../core/Palette.js';
import { RNG } from '../core/RNG.js';
import { RampTable } from './ramps.js';
import { ParticleField } from './ParticleField.js';
import { RibbonField, TRAIL_STYLES } from './RibbonField.js';
import { DecalField, DECAL } from './DecalField.js';
import { TextField, WORD_SETS } from './TextField.js';
import { EFFECTS, ALIASES } from './effects.js';
import { SHAPE } from './shapes.js';
import { StageCard } from './StageCard.js';

/**
 * VFX — particles, trails, ground decals, comic damage words.
 *
 * OWNER: vfx agent. Everything visual and transient in the frame that is not a
 * model, a surface or a HUD element lives here, and the only entry point for
 * other lanes is `game.vfx.emit(name, pos, opts)`.
 *
 * ---------------------------------------------------------------------------
 * BUDGET
 * ---------------------------------------------------------------------------
 * Seven draw calls, total, for the entire VFX layer no matter how busy the
 * battle gets:
 *
 *   2  particles   (additive + normal Points batches)
 *   2  trails      (additive + normal shared ribbon buffers)
 *   2  decals      (additive + normal InstancedMesh)
 *   1  floating text (one atlas, instanced quads)
 *
 * That is the reason for all the typed-array machinery: the alternative — a
 * mesh per effect — costs more draw calls for one mortar hit than the whole
 * system costs here for a boss wave.
 *
 * ---------------------------------------------------------------------------
 * DETERMINISM
 * ---------------------------------------------------------------------------
 * VFX runs on its OWN forked RNG stream, re-derived whenever the harness
 * reseeds. Two consequences, both deliberate:
 *   - adding or retuning an effect can never shift which enemies spawn, so a
 *     VFX change cannot invalidate another lane's screenshots;
 *   - a frozen capture is byte-identical run to run, because nothing here reads
 *     wall-clock time. Effect ages accumulate from the fixed 1/60 dt.
 *
 * ---------------------------------------------------------------------------
 * AUTOMATIC ATTACHMENTS
 * ---------------------------------------------------------------------------
 * Trails and status auras are CONTINUOUS, but `emit()` is a one-shot API, and
 * the combat and enemy lanes are not ours to edit. So this system polls two
 * read-only collections each fixed step — `game.combat.projectiles` and
 * `game.enemies.list` — and maintains ribbons and status emitters against them.
 * When those lanes are ready to push instead, `attachTrail()` / `trailPoint()`
 * are already here; the poller skips anything already attached.
 */

const MAX_PARTICLES = 5200;

export class VFXSystem {
  constructor() {
    this.name = 'vfx';
    this.ramps = new RampTable();
    this.parts = new ParticleField(MAX_PARTICLES, this.ramps);
    this.ribbons = new RibbonField(this.ramps);
    this.decals = new DecalField(this.ramps);
    this.text = new TextField();

    this._sched = [];
    this._schedFree = [];
    this._trails = new Map();     // projectile object -> { ribbon, stamp, kind }
    this._pollStamp = 0;

    // Recent projectile headings, so an impact can spray back along the shot
    // even though the combat lane does not (yet) pass a direction.
    this._dirN = 0;
    this._dirBuf = new Float32Array(64 * 6);

    this._wordCd = 0;
    this._right = new THREE.Vector3(1, 0, 0);
    this._up = new THREE.Vector3(0, 1, 0);
    this._fwd = new THREE.Vector3(0, 0, -1);
    this._tints = new Map();

    // Word placement bookkeeping (see `word()`): live label positions in
    // screen-ish coordinates, and one shuffled bag per flavour so two
    // simultaneous hits never shout the same syllable.
    this._labelN = 0;
    this._labels = new Float32Array(24 * 3);
    this._bags = new Map();
  }

  /**
   * Back-compat: scenarios.js resets the system with `game.vfx.count = 0`.
   * Reading it gives the live particle count for the perf HUD.
   */
  get count() { return this.parts.n; }
  set count(v) { if (v === 0) this.clear(); }
  get particleCount() { return this.parts.n; }

  init(game) {
    this.game = game;
    this.rng = new RNG(0x1);
    this._reseed();

    this.parts.init(game);
    this.ribbons.init(game);
    this.decals.init(game);
    this.text.init(game);

    game.events.on('debug:reseed', () => this._reseed());
    game.events.on('enemy:died', (e) => this._onEnemyDied(e));
    this._syncCamBasis();
  }

  _reseed() {
    // Forked from the engine seed, never drawn from it: see the determinism
    // note above.
    this.rng.reset((this.game.rng.seed ^ 0x9e37f1c5) >>> 0);
  }

  // ------------------------------------------------------------------ API

  /**
   * Fire a named effect.
   * @param {string} name  e.g. 'explosion', 'impact:magic', 'muzzle:shell'
   * @param {{x:number,y:number,z:number}} pos
   * @param {object} [opts] effect-specific; `dir` gives impacts their direction
   */
  emit(name, pos, opts) {
    if (!pos) return;
    let fx = EFFECTS[name];
    if (!fx) {
      const alias = ALIASES[name];
      if (alias) fx = EFFECTS[alias];
    }
    if (!fx) {
      // 'impact:arrow' -> 'impact', 'muzzle:foo' -> 'muzzle'
      const head = name.indexOf(':') >= 0 ? name.slice(0, name.indexOf(':')) : null;
      if (head) fx = EFFECTS[head];
    }
    if (!fx) return;

    // Impacts get a direction for free from the projectile heading cache.
    let o = opts;
    if (!o?.dir && name.startsWith('impact')) {
      const d = this._recallDir(pos.x, pos.y, pos.z);
      if (d) o = o ? { ...o, dir: d } : { dir: d };
    }
    fx(this, pos, o ?? EMPTY);
  }

  /** Run `fn` after `delay` simulated seconds. Deterministic; no wall clock. */
  schedule(delay, fn) {
    const s = this._schedFree.pop() ?? { t: 0, fn: null };
    s.t = delay; s.fn = fn;
    this._sched.push(s);
  }

  /**
   * Ground height with a small lift so decals do not z-fight the terrain.
   *
   * `groundOverride` exists for the contact sheet: when the gallery lays a
   * staging card over the level, scorches, shock rings, poison pools and rune
   * circles have to land ON the card, not on the terrain 3.5 units below it.
   */
  groundY(x, z) {
    if (this.groundOverride !== undefined) return this.groundOverride;
    const w = this.game.world;
    return w?.heightAt ? w.heightAt(x, z) : 0;
  }

  /**
   * Screen-space angle of a world direction, for orienting streak sprites.
   * Constant camera basis, so this is two dot products.
   * Negated because the fragment shader rotates UV space, not the shape.
   */
  screenAngle(dx, dy, dz) {
    const r = this._right, u = this._up;
    return -Math.atan2(dx * u.x + dy * u.y + dz * u.z, dx * r.x + dy * r.y + dz * r.z);
  }

  /**
   * An offset of `d` world units straight toward the camera.
   *
   * Particles depth-test against the scene, so a sprite spawned at an enemy's
   * centre is clipped in half by that enemy's own front geometry. Status body
   * tints and orbiting stars have to be painted ON the unit, so they get nudged
   * out along the view axis first. The camera never rotates, so this vector is
   * constant and the returned scratch object is safe to reuse within a frame.
   */
  camNudge(d = 0.8) {
    _nudge.x = -this._fwd.x * d; _nudge.y = -this._fwd.y * d; _nudge.z = -this._fwd.z * d;
    return _nudge;
  }

  /**
   * Cross-lane hook for the enemies lane (NEEDS-enemies).
   *
   * §6 wants the persistent status tint applied to the enemy's own material.
   * That uniform lives in a lane we do not own, so until it exists this stores
   * the request and fires `vfx:tint` for whoever wants to consume it; the
   * visible tint meanwhile is painted by `EFFECTS.bodyTint`. When the enemy
   * material grows a tint uniform, the paint-on path can be dropped and this
   * becomes the single source of truth without any caller changing.
   *
   * @param {object} enemy @param {number} rgb hex @param {number} strength 0..1
   */
  setTint(enemy, rgb, strength = 0.35) {
    if (!enemy) return;
    if (strength <= 0) this._tints.delete(enemy);
    else this._tints.set(enemy, { rgb, strength });
    this.game.events.emit('vfx:tint', { enemy, rgb, strength });
  }

  /** @returns {{rgb:number,strength:number}|null} */
  tintOf(enemy) { return this._tints.get(enemy) ?? null; }

  // ---- trails ------------------------------------------------------------

  /** Explicit trail attach for lanes that want to drive their own. */
  attachTrail(owner, kind = 'arrow') {
    if (this._trails.has(owner)) return this._trails.get(owner).ribbon;
    const h = this.ribbons.acquire(kind);
    if (h < 0) return -1;
    this._trails.set(owner, { ribbon: h, stamp: this._pollStamp, kind, smoke: 0 });
    return h;
  }

  trailPoint(owner, x, y, z) {
    const t = this._trails.get(owner);
    if (t) this.ribbons.push(t.ribbon, x, y, z);
  }

  releaseTrail(owner) {
    const t = this._trails.get(owner);
    if (!t) return;
    this.ribbons.detach(t.ribbon);
    this._trails.delete(owner);
  }

  /** A trail drawn all at once — used for meteor descents and dashes. */
  streak(x0, y0, z0, x1, y1, z1, style = 'meteor', samples = 12) {
    const h = this.ribbons.acquire(style);
    if (h < 0) return;
    for (let i = 0; i <= samples; i++) {
      const t = i / samples;
      this.ribbons.push(h, x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, z0 + (z1 - z0) * t);
    }
    this.ribbons.detach(h);
  }

  /** A rising soul with its own trailing ribbon. */
  wisp(x, y, z, scale = 1) {
    const h = this.ribbons.acquire('soul');
    const w = { x, y, z, t: 0, life: 1.05, ribbon: h, scale, vx: this.rng.range(-0.4, 0.4), vz: this.rng.range(-0.4, 0.4) };
    (this._wisps ??= []).push(w);
  }

  /** Launch a visual meteor that falls and detonates on arrival. */
  launchMeteor(x, gy, z, radius = 2.2) {
    const lean = this.rng.range(-0.4, 0.4);
    const m = {
      x: x - lean * 10, y: gy + 17, z: z - 6,
      tx: x, ty: gy + 0.25, tz: z,
      t: 0, life: 0.42, radius,
      rot: this.rng.range(0, Math.PI * 2),
      spin: this.rng.range(-7, 7),
      ribbon: this.ribbons.acquire('meteor'),
    };
    (this._meteors ??= []).push(m);
    // A moving shadow on the ground under the incoming rock. It is the only cue
    // that says "this is falling at YOU" rather than "a light is passing by",
    // and §6 calls the tracking shadow out explicitly for airborne projectiles.
    this.decals.spawn({ x, y: gy + 0.045, z, radius: 0.55, endRadius: radius * 0.62,
      life: m.life, shape: DECAL.GLOW, ramp: 'scorch', rt0: 0, rt1: 0.3,
      alpha: 0.30, endAlpha: 0.55, hold: 0.1 });
  }

  // ---- text --------------------------------------------------------------

  /**
   * §6 / checklist item 9: comic onomatopoeia, not floating numbers. Throttled
   * hard — kr-04 has FOUR words on screen, not forty. A word storm would
   * violate the one rule VFX must never break: never obscure the gameplay.
   */
  word(pos, kind = 'physical', o = {}) {
    if (o.chance !== undefined && !this.rng.bool(o.chance)) return;
    if (this._wordCd > 0 && !o.force) return;
    if (this.text.n > 7) return;
    const style = WORD_STYLE[kind] ?? WORD_STYLE.physical;
    this._wordCd = o.cooldown ?? 0.16;

    // §10 finding: PLACEMENT. kr-04 never puts a KBOOM! on top of its own
    // blast — every one of the four sits in clean space up and to the LEFT of
    // the thing it labels. So the anchor is lifted clear of the effect (scaled
    // by the blast radius when the caller knows it) and shifted along the
    // camera's screen-left axis.
    const lift = (o.lift ?? 1.35) + (o.blastR ?? 0) * 0.55;
    const left = 0.6 + (o.blastR ?? 0) * 0.35;
    let wx = pos.x - this._right.x * left;
    let wy = (pos.y ?? 0) + lift + 0.8;
    let wz = pos.z - this._right.z * left;

    // ...and then a crude screen-space repulsion against every label already
    // live, walking each new word up-left until it stops colliding. Two words
    // stacked on each other is worse than one word in the wrong place.
    for (let pass = 0; pass < 4; pass++) {
      let hit = false;
      for (let i = 0; i < this._labelN; i++) {
        const o3 = i * 3;
        const dx = wx - this._labels[o3], dy = wy - this._labels[o3 + 1], dz = wz - this._labels[o3 + 2];
        if (dx * dx + dz * dz < 5.2 && Math.abs(dy) < 1.15) { hit = true; break; }
      }
      if (!hit) break;
      // Fan out, do not stack: alternating the lateral sign each pass spreads a
      // cluster of simultaneous words across the frame the way kr-04's four
      // KBOOM!s are spread, instead of building one vertical column of banners.
      const lat = (pass & 1) ? 1.5 : -1.5;
      wy += 0.72;
      wx += this._right.x * lat;
      wz += this._right.z * lat;
    }
    if (this._labelN < 24) {
      const o3 = this._labelN++ * 3;
      this._labels[o3] = wx; this._labels[o3 + 1] = wy; this._labels[o3 + 2] = wz;
    }

    this.text.push({
      word: this._drawWord(kind),
      x: wx, y: wy, z: wz,
      size: o.size ?? 1.35,
      life: 0.9,
      rise: 1.1,
      tilt: this.rng.range(-0.13, 0.13),
      banner: style.banner,
      text: style.text,
    });
  }

  /**
   * Draw from a shuffled bag per flavour rather than sampling with replacement.
   * §10 finding: round 1 put two identical KROOM!s side by side in one frame,
   * which reads as a repeated asset. Kingdom Rush varies the word per hit.
   */
  _drawWord(kind) {
    const set = WORD_SETS[kind] ?? WORD_SETS.physical;
    let bag = this._bags.get(kind);
    if (!bag || !bag.length) {
      bag = set.slice();
      // Fisher-Yates on the VFX stream — deterministic, never Math.random.
      for (let i = bag.length - 1; i > 0; i--) {
        const j = this.rng.int(0, i);
        const t = bag[i]; bag[i] = bag[j]; bag[j] = t;
      }
      this._bags.set(kind, bag);
    }
    return bag.pop();
  }

  // ------------------------------------------------------------ simulation

  fixedUpdate(dt) {
    this._wordCd -= dt;

    // Refresh the label-collision set from whatever text is actually live, so
    // `word()` repels against words AND gold numerals without keeping its own
    // parallel lifetime bookkeeping.
    this._labelN = Math.min(24, this.text.n);
    for (let i = 0; i < this._labelN; i++) {
      const it = this.text.items[i];
      const o3 = i * 3;
      this._labels[o3] = it.x; this._labels[o3 + 1] = it.y; this._labels[o3 + 2] = it.z;
    }

    // scheduled phases (meteor volleys, secondary detonations, gas bursts)
    for (let i = this._sched.length - 1; i >= 0; i--) {
      const s = this._sched[i];
      s.t -= dt;
      if (s.t > 0) continue;
      const fn = s.fn; s.fn = null;
      this._sched.splice(i, 1);
      this._schedFree.push(s);
      fn();
    }

    this._updateMeteors(dt);
    this._updateWisps(dt);
    this._pollProjectiles(dt);
    this._pollStatuses(dt);

    this.parts.fixedUpdate(dt);
    this.ribbons.fixedUpdate(dt);
    this.decals.fixedUpdate(dt);
    this.text.fixedUpdate(dt);
  }

  _updateMeteors(dt) {
    const list = this._meteors;
    if (!list || !list.length) return;
    for (let i = list.length - 1; i >= 0; i--) {
      const m = list[i];
      m.t += dt;
      const k = Math.min(1, m.t / m.life);
      const x = m.x + (m.tx - m.x) * k;
      const y = m.y + (m.ty - m.y) * k;
      const z = m.z + (m.tz - m.z) * k;
      this.ribbons.push(m.ribbon, x, y, z);

      // THE ROCK. §2 finding: round 1 drew the meteor as an additive SOFT blob
      // with a white lens-flare head, which reads as a light beam, not as
      // something falling that will hurt. This is an opaque, inked, tumbling
      // CHIP body with a FLAME tongue streaming off its trailing edge and only
      // a small hard core — a drawn object, per §7.
      const ang = this.screenAngle(m.tx - m.x, m.ty - m.y, m.tz - m.z);
      m.rot += m.spin * dt;
      this.parts.spawn({ x, y, z, size: 0.92, endSize: 0.92, life: 0.019, pop: 0.0005,
        ramp: 'rock', rt0: 0.30, rt1: 0.30, shape: SHAPE.CHIP, ink: 1.0,
        alpha: 1, endAlpha: 1, drag: 0, rot: m.rot });
      // Tail: FLAME points +Y in its own frame, so rotate it to face back up
      // the descent path. Two tongues, the outer one darker.
      for (let f = 0; f < 2; f++) {
        this.parts.spawn({
          x: x - (m.tx - m.x) * 0.028 * (f + 1), y: y - (m.ty - m.y) * 0.028 * (f + 1),
          z: z - (m.tz - m.z) * 0.028 * (f + 1),
          size: 1.55 - f * 0.35, endSize: 1.55 - f * 0.35, life: 0.019, pop: 0.0005,
          ramp: f === 0 ? 'flame' : 'ember', rt0: f === 0 ? 0.20 : 0.62, rt1: f === 0 ? 0.20 : 0.62,
          shape: SHAPE.FLAME, ink: 0.85, alpha: 1, endAlpha: 1, drag: 0,
          rot: ang + Math.PI / 2 });
      }
      this.parts.spawn({ x, y, z, size: 0.40, endSize: 0.40, life: 0.019, pop: 0.0005,
        ramp: 'fireHot', rt0: 0.1, rt1: 0.1, gain: 1.9, shape: SHAPE.CORE,
        additive: true, alpha: 1, endAlpha: 1, drag: 0 });
      if ((this.game.engine.tick & 1) === 0) {
        this.parts.spawn({ x, y, z, size: 0.7, endSize: 1.3, life: 0.45, pop: 0.04, hold: 0.45,
          ramp: 'smokeDark', rt0: 0.15, rt1: 1, shape: SHAPE.PUFF, ink: 0.9,
          alpha: 0.95, endAlpha: 0, drag: 1.6, gravity: 0.6,
          rot: this.rng.range(0, 6.283), spin: this.rng.range(-1.4, 1.4) });
      }
      if (k >= 1) {
        this.ribbons.detach(m.ribbon);
        EFFECTS.explosion(this, { x: m.tx, y: m.ty, z: m.tz }, { radius: m.radius });
        list.splice(i, 1);
      }
    }
  }

  _updateWisps(dt) {
    const list = this._wisps;
    if (!list || !list.length) return;
    for (let i = list.length - 1; i >= 0; i--) {
      const w = list[i];
      w.t += dt;
      const k = w.t / w.life;
      w.y += (2.6 - k * 1.2) * dt;
      w.x += w.vx * dt; w.z += w.vz * dt;
      this.ribbons.push(w.ribbon, w.x, w.y, w.z);
      this.parts.spawn({ x: w.x, y: w.y, z: w.z,
        size: 1.25 * w.scale * (1 - k * 0.45), endSize: 0.3, life: 0.16, pop: 0.02,
        ramp: 'soul', rt0: 0.18, rt1: 0.9, gain: 1.8, shape: SHAPE.WISP,
        additive: true, alpha: 1 - k * 0.7, endAlpha: 0, drag: 2 });
      if (k >= 1) { this.ribbons.detach(w.ribbon); list.splice(i, 1); }
    }
  }

  /**
   * Attach/refresh a ribbon per live projectile and record its heading.
   * Runs before the combat lane's own fixedUpdate (registration order in
   * main.js), so the heading cache is always one tick fresh at impact time.
   */
  _pollProjectiles(dt) {
    const items = this.game.combat?.projectiles?.items;
    this._dirN = 0;
    if (!items) return;
    const stamp = ++this._pollStamp;

    for (let i = 0; i < items.length; i++) {
      const p = items[i];
      const kind = TRAIL_STYLES[p.kind] ? p.kind : 'arrow';
      let rec = this._trails.get(p);
      if (!rec) {
        const h = this.ribbons.acquire(kind);
        if (h < 0) continue;
        rec = { ribbon: h, stamp, kind, smoke: 0 };
        this._trails.set(p, rec);
      }
      rec.stamp = stamp;
      this.ribbons.push(rec.ribbon, p.pos.x, p.pos.y, p.pos.z);

      // heading cache for directional impacts
      const dx = p.pos.x - p.prevPos.x, dy = p.pos.y - p.prevPos.y, dz = p.pos.z - p.prevPos.z;
      const l = Math.hypot(dx, dy, dz);
      if (l > 1e-4 && this._dirN < 64) {
        const o = this._dirN++ * 6;
        this._dirBuf[o] = p.pos.x; this._dirBuf[o + 1] = p.pos.y; this._dirBuf[o + 2] = p.pos.z;
        this._dirBuf[o + 3] = dx / l; this._dirBuf[o + 4] = dy / l; this._dirBuf[o + 5] = dz / l;
      }

      /**
       * §7 finding: TRAILS AT GAMEPLAY SCALE.
       *
       * The ribbon layer is additive and thin, and over the #F5D953 path it
       * simply is not there — the critic found two 3 px slivers in a frame
       * staged with six projectiles mid-flight. So flat, fast projectiles now
       * also shed one OPAQUE, INKED BAR streak per frame, oriented along their
       * own velocity. One particle per projectile per frame is cheap, and an
       * inked dark-rimmed dash survives any background in the game.
       */
      if (l > 1e-4 && (p.kind === 'arrow' || p.kind === 'bullet' || p.kind === 'bolt')) {
        const style = p.kind === 'bolt' ? 'violet' : p.kind === 'bullet' ? 'ember' : 'steel';
        this.parts.spawn({
          x: p.pos.x - dx * 0.5, y: p.pos.y - dy * 0.5, z: p.pos.z - dz * 0.5,
          size: p.kind === 'bolt' ? 0.95 : 0.78, endSize: p.kind === 'bolt' ? 0.7 : 0.5,
          life: p.kind === 'bolt' ? 0.16 : 0.10, pop: 0.008, hold: 0.55,
          ramp: style, rt0: p.kind === 'bolt' ? 0.18 : 0.30, rt1: 0.9,
          shape: SHAPE.BAR, ink: 1.0, alpha: 1, endAlpha: 0, drag: 0,
          rot: this.screenAngle(dx, dy, dz),
        });
      }

      // §6: artillery shells lob "with a shadow that TRACKS ALONG THE GROUND
      // beneath them" — the only cue that says a shell is airborne rather than
      // lying on the path. Round 1 had no shadow at all.
      if (p.kind === 'shell') {
        rec.smoke -= dt;
        if ((this.game.engine.tick & 1) === 0) {
          const gy = this.groundY(p.pos.x, p.pos.z);
          const alt = Math.max(0, p.pos.y - gy);
          this.decals.spawn({
            x: p.pos.x, y: gy + 0.04, z: p.pos.z,
            radius: 0.34 + alt * 0.045, life: 0.055, shape: DECAL.GLOW,
            ramp: 'scorch', rt0: 0, rt1: 0,
            alpha: 0.42 / (1 + alt * 0.10), endAlpha: 0.42 / (1 + alt * 0.10), hold: 1,
          });
        }
        if (rec.smoke <= 0) {
          rec.smoke = 0.045;
          this.parts.spawn({
            x: p.pos.x, y: p.pos.y, z: p.pos.z,
            vx: this.rng.range(-0.3, 0.3), vy: this.rng.range(0.2, 0.7), vz: this.rng.range(-0.3, 0.3),
            size: 0.42, endSize: 0.78, life: 0.44, pop: 0.04, hold: 0.5,
            ramp: 'smoke', rt0: 0.15, rt1: 1.0, shape: SHAPE.PUFF, ink: 0.95,
            alpha: 1, endAlpha: 0, drag: 2.0, gravity: 0.35,
            rot: this.rng.range(0, 6.283), spin: this.rng.range(-1.4, 1.4),
          });
        }
      }
    }

    // sweep dead projectiles
    for (const [owner, rec] of this._trails) {
      if (rec.stamp !== stamp) {
        this.ribbons.detach(rec.ribbon);
        this._trails.delete(owner);
      }
    }
  }

  /** Nearest cached projectile heading to an impact point. */
  _recallDir(x, y, z) {
    let best = -1, bestD = 4.0;
    for (let i = 0; i < this._dirN; i++) {
      const o = i * 6;
      const d = Math.hypot(this._dirBuf[o] - x, this._dirBuf[o + 1] - y, this._dirBuf[o + 2] - z);
      if (d < bestD) { bestD = d; best = i; }
    }
    if (best < 0) return null;
    const o = best * 6;
    _dirOut.x = this._dirBuf[o + 3]; _dirOut.y = this._dirBuf[o + 4]; _dirOut.z = this._dirBuf[o + 5];
    return _dirOut;
  }

  /**
   * Continuous status auras. §6: "slowed/poisoned enemies get a persistent
   * colour tint" — the tint itself belongs to the enemy lane; the readable
   * particle signature is ours, and it is what lets a player see at a glance
   * which half of a scrum is already burning.
   */
  _pollStatuses(dt) {
    const list = this.game.enemies?.list?.items;
    if (!list || !list.length) return;
    const tick = this.game.engine.tick;
    // 1.2 s orbit period for the stun stars, per the round-2 brief.
    const orbit = tick * (1 / 60) * (Math.PI * 2 / 1.2);

    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (!e.alive || e.dying || !e.statuses || !e.statuses.length) continue;
      const h = e.def?.height ?? 1.2;
      const rr = e.def?.radius ?? 0.45;
      _pos.copy(e.pos);

      /**
       * ROUND-2 CHANGE: the body treatment runs EVERY tick, for every status.
       *
       * Round 1 threw the whole aura away on 5 of every 6 frames to save
       * particles, which is a false economy: an aura that is only present a
       * sixth of the time is an aura the player never sees. A one-tick-lifetime
       * body tint costs two particles per statused unit per frame — 40 units
       * all afflicted is 80 live particles out of a 5200 store — and it is the
       * single thing that makes the mechanic legible.
       *
       * Only the SPENDY, randomised garnish (embers, drips, motes) is still
       * rate-limited, and by its own `rng.bool()` rather than a frame gate, so
       * it never strobes in lockstep across a wave.
       */
      const slot = (tick + i * 7) % 6;
      let tinted = 0;
      for (let s = 0; s < e.statuses.length; s++) {
        const st = e.statuses[s];
        const opt = { height: h, radius: rr, slot: (i * 7) % 30 };
        if (st.type === 'stun') {
          EFFECTS.statusStun(this, _pos, { ...opt, phase: orbit + i });
        } else if (st.type === 'slow') {
          if (tinted++) continue;
          EFFECTS.statusSlow(this, _pos, { ...opt, phase: -orbit * 0.55 + i });
        } else if (st.type === 'dot') {
          if (tinted++) continue;
          const poison = st.key === 'poison' || st.damageType === 'true' || st.poison;
          if (poison) EFFECTS.statusPoison(this, _pos, opt);
          else EFFECTS.statusBurn(this, _pos, opt);
        }
      }
      void slot;
    }
    void dt;
  }

  _onEnemyDied({ enemy, bounty }) {
    if (!enemy) return;
    // §6: "numeric popups are reserved for gold and healing." This is the
    // constant-feedback channel that makes killing feel paid.
    EFFECTS.goldPop(this, enemy.pos, { amount: bounty ?? enemy.def?.bounty ?? 0, height: (enemy.def?.height ?? 1) * 0.9 });
  }

  // ------------------------------------------------------------ presentation

  render() {
    this._syncCamBasis();
    const r = this.game.renderer;
    // Orthographic: pixels-per-unit is constant across the frame.
    const px = (r.height * r.renderer.getPixelRatio()) / Math.max(1e-3, r.cam._viewHeight);
    this.parts.setPixelScale(px);

    this.parts.render();
    this.ribbons.render();
    this.decals.render();
    this.text.render();
  }

  _syncCamBasis() {
    const q = this.game.camera.quaternion;
    this._right.set(1, 0, 0).applyQuaternion(q);
    this._up.set(0, 1, 0).applyQuaternion(q);
    this._fwd.set(0, 0, -1).applyQuaternion(q);
  }

  clear() {
    this.parts.clear();
    this.ribbons.clear();
    this.decals.clear();
    this.text.clear();
    this._sched.length = 0;
    this._trails.clear();
    this._meteors && (this._meteors.length = 0);
    this._wisps && (this._wisps.length = 0);
    this._dirN = 0;
    this._wordCd = 0;
    this._labelN = 0;
    this._bags.clear();
    this._tints.clear();
    // Debug staging is sticky by nature; a level reset must not be able to
    // carry a grey contact-sheet card or a blacked-out batch into a battle shot.
    this.hideStageCard();
    this.parts.blackout = false;
    this._reseed();
  }

  /** §4.2 silhouette test: every particle drawn as a pure black blob. */
  set silhouette(on) { this.parts.blackout = !!on; }
  get silhouette() { return this.parts.blackout; }

  /** Debug staging surface for the contact sheet. See StageCard. */
  stageCard(w, d, lift) {
    const y = (this._card ??= new StageCard()).show(this.game, w, d, lift);
    this.groundOverride = y + 0.01;
    return y;
  }

  hideStageCard() { this._card?.hide(); this.groundOverride = undefined; }

  dispose() {
    this._card?.dispose();
    this.parts.dispose();
    this.ribbons.dispose();
    this.decals.dispose();
    this.text.dispose();
  }
}

const EMPTY = {};
const _pos = new THREE.Vector3();
const _nudge = { x: 0, y: 0, z: 0 };
const _dirOut = { x: 0, y: -1, z: 0 };

/** Damage-word palettes. §6: orange-red physical, purple magic, white miss. */
const WORD_STYLE = {
  physical: { banner: 0xE8501C, text: 0xFFF2D8 },
  splash: { banner: 0xE8701C, text: 0xFFF2D8 },
  magic: { banner: 0x9B34C8, text: 0xF6E4FF },
  // Crimson, not the gold this used to be: a #FFE500 banner with a dark glyph
  // sits at almost exactly the value of the #F5D953 path (§2.2 makes the path
  // the brightest surface in the frame), so a CRIT! over the lane vanished.
  true: { banner: 0xD1123C, text: 0xFFF2D8 },
  miss: { banner: 0xB9BDBD, text: 0x2A2B2E },
  puff: { banner: 0x8C8075, text: 0xF2EBDD },
};

// Re-export so other vfx modules and future lanes can introspect the library.
export { EFFECTS };
