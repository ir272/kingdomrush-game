import * as THREE from 'three';
import { SwapList } from '../../core/Pool.js';
import { enemyDef, applyResist, ENEMY_TYPES } from './enemyDefs.js';
import { HEX, col, hpColor } from '../../core/Palette.js';
import { clamp01, damp, rotateToward, TAU } from '../../core/MathUtils.js';
import { buildProto } from './EnemyModels.js';
import { PartBatches, OverlayBatch } from './EnemyBatches.js';
import { poseEnemy } from './EnemyAnim.js';
import { shadowDisc, leftQuad, shade } from './EnemyGeometry.js';

/**
 * Enemy spawning, locomotion, blocking, animation and death.
 *
 * OWNER: enemy agent.
 *
 * The blocking mechanic is the heart of Kingdom Rush: a melee-capable enemy
 * that a soldier engages STOPS ADVANCING and duels. Everything about lane
 * pacing depends on that, so `blockedBy` is checked before any path movement.
 *
 * RENDERING MODEL — see EnemyModels.js for the models and EnemyBatches.js for
 * why nothing here ever creates a Mesh. Per enemy this system owns:
 *   - a rig: a small tree of empty Object3Ds, cloned from a per-type prototype
 *   - N instances: every rig node tagged with a part key writes one matrix into
 *     that part's InstancedMesh
 *   - one instanced ground contact-shadow ellipse (bible §3.2) — and for flyers
 *     that shadow, detached far below the body, is the whole airborne read
 *   - up to four instanced health-bar laminae, only while damaged (bible §4.2:
 *     "health bars only appear on damaged units")
 */
const HIT_DECAY = 5.0;        // hit flash / squash: ~0.20 s
const ATK_TIME = 0.46;        // one melee swing
const SPAWN_TIME = 0.30;      // bible §6: units fade/pop in over ~0.3 s
const BAR_H = 0.20;           // contract §5a: ~0.2 units tall
const BAR_OUTLINE = 0.05;
/** See the DEPTH FLATTEN block in render(). 0 = off, 1 = pure 2D painter order. */
const DEPTH_FLATTEN = 0.55;

export class EnemySystem {
  constructor() {
    this.name = 'enemies';
    this.list = new SwapList();
    this.root = null;
    this._spawnSeq = 0;
    this.focus = null;      // capture-only camera pin, see focusOn()
  }

  get count() { return this.list.length; }

  init(game) {
    this.game = game;
    this.root = new THREE.Group();
    this.root.name = 'enemies';           // GBuffer reads this: actors get inked
    game.scene.add(this.root);
    this.overlay = new THREE.Group();
    this.overlay.name = 'enemy-overlay';
    game.scene.add(this.overlay);

    this.batches = new PartBatches(this.root);
    this.protos = Object.create(null);
    for (const id of ENEMY_TYPES) this._registerType(id);

    this._initOverlay();

    this._camQ = new THREE.Quaternion();
    this._right = new THREE.Vector3();
    this._up = new THREE.Vector3();
    this._fwd = new THREE.Vector3();
    this._m = new THREE.Matrix4();
    this._v = new THREE.Vector3();
    this._sc = new THREE.Vector3();
  }

  // ------------------------------------------------------------- type setup
  _registerType(id) {
    const def = enemyDef(id);
    const M = this.game.materials;
    const built = buildProto(id);

    // One stylised material per enemy type. `vertexColors` is switched on so a
    // whole limb — skin, leather, iron, bone — is one geometry and one draw;
    // `instanceColor` then rides on top of it for the per-enemy hit flash and
    // status tint. The `enemy:` key gives this type its own cache entry so the
    // flag never leaks into another lane's material.
    // ------------------------------------------------------------------
    // THE COLOUR LAW (contract §5a), and why this material is not the
    // material any other lane uses.
    // ------------------------------------------------------------------
    // "Actors must be MORE SATURATED and HIGHER VALUE than the ground they
    // stand on." Two rounds running, the measurement came back inverted:
    // enemies at median V42-55 against terrain at V54-63, and goblins walking
    // a V96 path at V50 — 45 points darker than the dirt under their feet.
    // The reference does the opposite by 15-26 points (kr-01's pigs are V87 on
    // V72 grass). Nothing about the albedo explains it: the goblin's hide is
    // authored at V92. The whole 40-point loss happens between albedo and
    // pixel, in the shading, so that is where it has to be fixed.
    //
    // Three changes, each doing a different part of the job:
    //
    //  1. keyGain 1.42 -> 2.30. The lit band is what the eye reads as "the
    //     colour of the thing"; at 1.42 a fully-keyed goblin cheek landed at
    //     V70 and everything off-axis fell away from there.
    //  2. A real EMISSIVE FLOOR at 0.22 of the type's own skin tone. This is
    //     the "warm key lift" of the critique: an additive term that cannot be
    //     shadowed, tinted to the model's own hue so it lifts value and
    //     saturation together instead of washing the model toward grey. It is
    //     what stops the shadow side falling below V55 — a flat 0.22 of a V90
    //     hide is ~0.06 linear, which is the difference between a V30 umbra
    //     and a V55 one and costs nothing.
    //  3. bands 4 -> 3 and terminator/brush down. Finding 6: "faceted gouraud
    //     shading with visible triangle seams reads as generic low-poly". Three
    //     steps with a soft riser and almost no terminator jitter gives the
    //     broad flat areas bible §3.4 asks for; the deliberate value break now
    //     comes from the authored vertical gradient in weld() instead of from
    //     whatever angle a triangle happens to sit at.
    //
    // The rim stays hot and narrow (bible §2.2's "thin bright rim"): widening
    // it washes every angled low-poly facet toward cream.
    const skinLit = def.palette.skin;
    const big = def.kind === 'boss' || def.kind === 'elite';
    const body = M.stylized({
      color: 0xffffff, roughness: def.kind === 'armored' || def.kind === 'boss' ? 0.6 : 0.88,
      metalness: def.kind === 'armored' ? 0.2 : 0.0,
      // flat:false is deliberate and is new this round. flatShading recomputes
      // the normal from screen derivatives, which throws away the front-biased
      // normals weld() now authors (see the NORMAL FLATTENING note there) and
      // puts the triangle seams straight back.
      bands: 3, rim: 2.00, rimPower: 3.0, flat: false,
      brush: 0.03, terminator: 0.05, shadowTint: 0.24, keyGain: 2.10,
      // The floor is smaller on the big types: an elite or a boss covers enough
      // screen that a strong additive term reads as a lamp rather than as a
      // sunlit hide, and they have the pixel area to carry real modelling.
      emissive: skinLit, emissiveIntensity: big ? 0.16 : 0.22,
      enemy: id,
    });
    body.vertexColors = true;
    body.needsUpdate = true;

    let glow = null;
    const cap = def.kind === 'boss' ? 4 : def.kind === 'elite' ? 10 : 28;
    for (const key of built.keys) {
      const isGlow = key.endsWith(':glow');
      if (isGlow && !glow) {
        glow = M.stylized({
          color: 0xffffff, emissive: def.palette.glow, emissiveIntensity: 1.15,
          roughness: 0.35, bands: 2, rim: 0.15, flat: true, brush: 0,
          enemyGlow: id,
        });
        glow.vertexColors = true;
        glow.needsUpdate = true;
      }
      this.batches.define(key, built.geos[key], isGlow ? glow : body, isGlow ? cap * 2 : cap);
    }
    this.protos[id] = built;
  }

  _initOverlay() {
    const M = this.game.materials;
    const ov = (o) => { const m = M.overlay(o); m.vertexColors = true; m.needsUpdate = true; return m; };

    // --- contact shadows (bible §3.2) -------------------------------------
    // "A dark, soft-edged ellipse DIRECTLY UNDER the unit, about 70-90% of the
    // sprite's foot width." Round 1 drew discs 2-3x the foot width, offset
    // down-right like a cast shadow, with a 42%-of-radius feather; a crowd of
    // eight merged into one continuous grey stain. Now: `def.shadow` is
    // authored at 0.7-0.9 of foot width, there is NO offset, and the falloff is
    // squeezed into the outer 15% of the radius so the edge lands in ~3 px.
    // Alpha is held low enough that two overlapping discs still read as two.
    // WAVE C: the disc is now a three-stop profile (see shadowDisc) so a clot
    // of five enemies still shows five countable dark cores instead of one
    // continuous stain, and the total alpha is down because five overlapping
    // 0.50 skirts saturated to near-solid.
    const shCol = shade(HEX.shadowTint, 0.70);
    const shMat = ov({ color: 0xffffff, opacity: 1, depthTest: true, tag: 'enemyShadow' });
    this.shGround = new OverlayBatch(this.overlay, shadowDisc(shCol, 0.52, 22, 0.14, 0.44, 0.44), shMat, { capacity: 48, renderOrder: -6 });
    // The flyer's disc is the single mandated airborne cue (bible §4.2/§3.5) and
    // round 2 shipped it invisible: zoomed on enemies-flyers there was "no
    // shadow ellipse anywhere below the bodies", because a 0.36 core with a
    // 0.24 feather and a 0.55 skirt on green grass is a 4% value drop. It is
    // now ~60% of a walker's opacity with a hard-edged core — soft enough to
    // read as distant, dark enough to exist.
    this.shAir = new OverlayBatch(this.overlay, shadowDisc(shCol, 0.34, 22, 0.20, 0.62, 0.80), shMat, { capacity: 16, renderOrder: -5 });

    // --- health bars. kr-01/kr-02: a dark outline, a red track and a green
    // fill, ~34 px wide and ~5 px tall, sitting just clear of the silhouette.
    const quad = () => { const g = leftQuad(); whiteColors(g); return g; };
    this.barInk = new OverlayBatch(this.overlay, quad(), ov({ color: HEX.uiInk, opacity: 0.92, tag: 'barInk' }), { capacity: 32, renderOrder: 20 });
    this.barTrack = new OverlayBatch(this.overlay, quad(), ov({ color: HEX.hpLow, opacity: 1, tag: 'barTrack' }), { capacity: 32, renderOrder: 21 });
    this.barFill = new OverlayBatch(this.overlay, quad(), ov({ color: 0xffffff, opacity: 1, tag: 'barFill' }), { capacity: 32, renderOrder: 22 });
    // one pip batch serves both roles: steel armour pips on the left of the bar
    // and colour-coded status pips on the right, both tinted per instance.
    this.barPip = new OverlayBatch(this.overlay, quad(), ov({ color: 0xffffff, opacity: 1, tag: 'barPip' }), { capacity: 64, renderOrder: 23 });
    this._overlays = [this.shGround, this.shAir, this.barInk, this.barTrack, this.barFill, this.barPip];
  }

  clear() {
    this.focus = null;
    this.list.clear();
    this.batches.begin(); this.batches.end();
    for (const o of this._overlays) { o.begin(); o.end(); }
  }

  // ------------------------------------------------------------------ spawn
  /**
   * @param {string} type   key into ENEMY_DEFS
   * @param {object} [opts] { pathId, distance, lateral, hpScale, speedScale }
   */
  spawn(type, opts = {}) {
    const def = enemyDef(type);
    const path = this.game.world.paths.find((p) => p.id === opts.pathId) ?? this.game.world.mainPath;
    if (!path) return null;

    const hpScale = opts.hpScale ?? 1;
    // Per-entity cosmetic values come from a hash of the spawn index, not from
    // a shared RNG stream: deterministic, and it cannot desync another lane.
    const seq = this._spawnSeq++;
    const seedA = hash01(seq * 2 + 1);
    const seedB = hash01(seq * 2 + 977);

    const e = {
      id: `e${this.game.engine.tick}_${seq}_${type}`,
      def, type,
      path,
      distance: opts.distance ?? 0,
      lateral: opts.lateral ?? this.game.rng.range(-1, 1) * (path.width * 0.28),
      hp: def.hp * hpScale,
      maxHp: def.hp * hpScale,
      speed: def.speed * (opts.speedScale ?? 1),
      speedMul: 1,
      alive: true,
      dying: false,
      dieT: 0,
      deathStyle: def.deathStyle,
      deathTime: def.deathTime,
      blockedBy: null,
      attackCd: 0,
      abilityCd: def.ability?.cooldown ?? 0,
      statuses: [],
      pos: new THREE.Vector3(),
      vel: new THREE.Vector3(),
      prevPos: new THREE.Vector3(),
      groundY: 0,
      heading: 0,
      flying: !!def.flying,
      flyHeight: def.flyHeight ?? 0,
      // presentation
      seedA, seedB,
      walkPhase: seedA * TAU,
      gaitVar: 0.90 + seedB * 0.22,
      moveAmt: 1,
      hitT: 0, atkT: 0, spawnT: 0,
      hitX: 0, hitZ: 0,
      frozen: false,
      fallDir: seedA < 0.5 ? 1 : -1,
      sideDir: seedB < 0.5 ? 1 : -1,
      scaleRef: def.height * 0.5,
      impacted: false,
      group: null, nodes: null, allNodes: null, partNodes: null, partKeys: null, partGlow: null,
    };

    if (e.flying) {
      // Bible §8.7: flyers ignore the path and cut a straight line across the map.
      e.flyFrom = path.pointAt(0).clone();
      e.flyTo = path.pointAt(path.length).clone();
      e.flyLen = Math.max(1e-3, Math.hypot(e.flyTo.x - e.flyFrom.x, e.flyTo.z - e.flyFrom.z));
    }
    this._place(e);
    e.prevPos.copy(e.pos);
    e.heading = e.flying
      ? Math.atan2(e.flyTo.x - e.flyFrom.x, e.flyTo.z - e.flyFrom.z)
      : path.headingAt(e.distance);

    this._buildRig(e);
    this.list.add(e);
    this.game.vfx?.emit?.('spawnPuff', e.pos);
    this.game.events.emit('enemy:spawned', { enemy: e });
    return e;
  }

  _place(e) {
    if (e.flying) {
      const u = clamp01(e.distance / e.path.length);
      const x = e.flyFrom.x + (e.flyTo.x - e.flyFrom.x) * u;
      const z = e.flyFrom.z + (e.flyTo.z - e.flyFrom.z) * u;
      // a slow lateral drift keeps a flight of harpies from being a ruler line
      const nx = -(e.flyTo.z - e.flyFrom.z) / e.flyLen, nz = (e.flyTo.x - e.flyFrom.x) / e.flyLen;
      const w = Math.sin(u * 6.0 + e.seedA * TAU) * 1.6 + e.lateral;
      e.pos.set(x + nx * w, 0, z + nz * w);
      e.groundY = this.game.world.heightAt(e.pos.x, e.pos.z);
      e.pos.y = e.groundY + e.flyHeight + Math.sin(e.distance * 0.7 + e.seedB * TAU) * 0.35;
    } else {
      e.path.pointAtOffset(e.distance, e.lateral, e.pos);
      e.groundY = this.game.world.heightAt(e.pos.x, e.pos.z);
      e.pos.y = e.groundY;
    }
  }

  // -------------------------------------------------------------- rig setup
  _buildRig(e) {
    const proto = this.protos[e.type];
    const root = proto.proto.clone(true);
    const nodes = Object.create(null);
    const partNodes = [];
    const partKeys = [];
    const partGlow = [];
    const allNodes = [];

    root.traverse((o) => {
      if (o.name) nodes[o.name] = o;
      const key = o.userData.part;
      if (key) { partNodes.push(o); partKeys.push(key); partGlow.push(key.endsWith(':glow')); }
    });
    // Everything below `body` is animated, so snapshot its rest transform once.
    nodes.body.traverse((o) => {
      o._rest = {
        px: o.position.x, py: o.position.y, pz: o.position.z,
        rx: o.rotation.x, ry: o.rotation.y, rz: o.rotation.z, s: o.scale.x,
      };
      allNodes.push(o);
    });

    e.group = root;
    e.nodes = nodes;
    e.allNodes = allNodes;
    e.partNodes = partNodes;
    e.partKeys = partKeys;
    e.partGlow = partGlow;
    nodes.tilt.rotation.x = -e.def.tilt;   // the near-elevation presentation tilt
  }

  // ----------------------------------------------------------- simulation
  fixedUpdate(dt) {
    const items = this.list.items;
    for (let i = items.length - 1; i >= 0; i--) {
      const e = items[i];

      if (e.spawnT < 1) e.spawnT = Math.min(1, e.spawnT + dt / SPAWN_TIME);
      if (e.hitT > 0) e.hitT = Math.max(0, e.hitT - dt * HIT_DECAY);
      if (e.atkT > 0) e.atkT = Math.max(0, e.atkT - dt / ATK_TIME);

      if (e.dying) {
        e.dieT += dt;
        this._deathBeat(e);
        if (e.dieT >= e.deathTime) { this.list.removeAt(i); }
        continue;
      }

      // Capture aid (same class of hook as `focusOn`): a scenario can pin a
      // unit in place so a lineup/ruler frame survives the harness `--advance`.
      // It holds the walk pose it was frozen in rather than snapping to idle.
      if (e.frozen) { e.prevPos.copy(e.pos); e.moveAmt = 1; continue; }

      e.prevPos.copy(e.pos);
      this._tickStatuses(e, dt);

      const held = !!(e.blockedBy && e.blockedBy.alive);
      if (held) {
        this._tickMelee(e, dt);
        this._fanOut(e, dt);
      } else {
        e.blockedBy = null;
        const step = e.speed * e.speedMul * dt;
        e.distance += step;
        this._place(e);
        e.vel.subVectors(e.pos, e.prevPos).multiplyScalar(1 / dt);
        if (!e.flying) {
          const targetHeading = e.path.headingAt(e.distance);
          e.heading = rotateToward(e.heading, targetHeading, 6 * dt);
        }
        // Stride, not framerate: the gait advances with distance covered, so a
        // slowed enemy visibly walks slower instead of moonwalking.
        e.walkPhase += (e.speed * e.speedMul / e.def.stride) * TAU * dt * e.gaitVar;

        if (e.distance >= e.path.length) { this._leak(e); this.list.removeAt(i); continue; }
      }
      // idle sway keeps a blocked enemy alive on screen without it drifting
      if (held) e.walkPhase += dt * 1.4;
      e.moveAmt = damp(e.moveAmt, held || e.speedMul < 0.05 ? 0 : 1, 0.0008, dt);

      if (e.def.ability) this._tickAbility(e, dt);
      e.speedMul = 1; // statuses re-apply every tick
    }
  }

  _tickStatuses(e, dt) {
    for (let i = e.statuses.length - 1; i >= 0; i--) {
      const s = e.statuses[i];
      s.t -= dt;
      if (s.type === 'slow') e.speedMul *= (1 - s.amount);
      else if (s.type === 'stun') e.speedMul = 0;
      else if (s.type === 'dot') {
        s.acc = (s.acc ?? 0) + dt;
        if (s.acc >= 0.5) { s.acc -= 0.5; this.damage(e, s.dps * 0.5, s.damageType, s.source); }
      }
      if (s.t <= 0) e.statuses.splice(i, 1);
    }
  }

  _tickMelee(e, dt) {
    const t = e.blockedBy;
    e.attackCd -= dt;
    const dx = t.pos.x - e.pos.x, dz = t.pos.z - e.pos.z;
    e.heading = rotateToward(e.heading, Math.atan2(dx, dz), 8 * dt);
    if (e.attackCd <= 0 && e.def.melee) {
      e.attackCd = e.def.melee.interval;
      e.atkT = 1;
      this.game.units?.damageUnit?.(t, e.def.melee.damage, e);
      this.game.events.emit('enemy:attack', { enemy: e, target: t });
    }
  }

  /**
   * A stalled group must FAN OUT, not queue.
   *
   * Bible §8.3 and the reference plates: kr-01 and kr-12 show blocking as a
   * 2-4 unit SCRUM spread across the path width, every combatant visible. Wave
   * C round 2 produced the opposite — "a single-file column with each unit
   * almost exactly occluding the one behind it, and the troll drawn overlapping
   * goblins that are nominally in front of it". Same-Z stacking is also what
   * makes the painter's order ambiguous, so this fixes two findings at once.
   *
   * The rule is a soft lateral separation applied ONLY while blocked: two
   * enemies within a body radius of each other push apart across the lane, and
   * each is pulled gently back toward its own resting offset when it is clear.
   * It runs in fixedUpdate on `lateral`, which is the same channel pathing
   * already uses, so nothing about blocking or projectile targeting changes.
   */
  _fanOut(e, dt) {
    const halfW = Math.max(0.8, e.path.width * 0.42);
    let push = 0;
    for (const o of this.list.items) {
      if (o === e || o.dying || o.flying) continue;
      const dd = o.distance - e.distance;
      if (dd * dd > 3.24) continue;                       // within 1.8 along the lane
      const dl = e.lateral - o.lateral;
      const want = (e.def.radius + o.def.radius) * 1.15;
      const ad = Math.abs(dl);
      if (ad >= want) continue;
      // deterministic tie-break when two bodies are exactly co-lateral
      const dir = ad > 1e-3 ? Math.sign(dl) : (e.seedA < o.seedA ? -1 : 1);
      push += dir * (want - ad) * 2.4;
    }
    if (push !== 0) {
      e.lateral = Math.max(-halfW, Math.min(halfW, e.lateral + push * dt));
      this._place(e);           // `held` skips the normal path update
    }
  }

  _tickAbility(e, dt) {
    e.abilityCd -= dt;
    if (e.abilityCd > 0) return;
    e.abilityCd = e.def.ability.cooldown;
    const a = e.def.ability;
    if (a.type === 'heal') {
      const r2 = a.radius * a.radius;
      for (const o of this.list.items) {
        if (o === e || o.dying) continue;
        const dx = o.pos.x - e.pos.x, dz = o.pos.z - e.pos.z;
        if (dx * dx + dz * dz <= r2 && o.hp < o.maxHp) {
          o.hp = Math.min(o.maxHp, o.hp + a.amount);
          this.game.vfx?.emit?.('heal', o.pos);
        }
      }
      this.game.vfx?.emit?.('shamanCast', e.pos, { radius: a.radius });
    }
  }

  // -------------------------------------------------------------- damage
  /** @returns {number} damage actually dealt after resistances. */
  damage(e, amount, type = 'physical', source = null) {
    if (!e.alive || e.dying) return 0;
    const dealt = applyResist(amount, type, e.def);
    e.hp -= dealt;

    // Bible §6: a 2-frame bright flash plus a 3–6 px knock-back nudge. Both are
    // presentation; the sim position is untouched so blocking stays exact.
    // A zero-damage tick (a pure tint status) must not strobe the enemy.
    if (dealt > 0) {
      e.hitT = 1;
      const sp = source?.pos;
      if (sp) {
        const dx = e.pos.x - sp.x, dz = e.pos.z - sp.z;
        const d = Math.hypot(dx, dz) || 1;
        e.hitX = dx / d; e.hitZ = dz / d;
      } else {
        e.hitX = Math.sin(e.heading); e.hitZ = Math.cos(e.heading);
      }
    }

    this.game.events.emit('enemy:damaged', { enemy: e, amount: dealt, type, source });
    if (e.hp <= 0) this._kill(e, source, type);
    return dealt;
  }

  applyStatus(e, status) {
    if (!e.alive || e.dying) return;
    const existing = e.statuses.find((s) => s.type === status.type && s.key === status.key);
    if (existing) { existing.t = Math.max(existing.t, status.t); Object.assign(existing, { amount: Math.max(existing.amount ?? 0, status.amount ?? 0) }); }
    else e.statuses.push({ ...status });
  }

  _kill(e, source, type = 'physical') {
    e.alive = false;
    e.dying = true;
    e.dieT = 0;
    e.impacted = false;
    e.blockedBy = null;
    e.prevPos.copy(e.pos);
    // Bible §6: magic and explosive kills BURST — no corpse. Elites and bosses
    // always earn the full collapse, whatever killed them.
    e.deathStyle = (type === 'magic' && e.def.kind !== 'elite' && e.def.kind !== 'boss')
      ? 'burst' : e.def.deathStyle;
    e.deathTime = e.deathStyle === 'burst' ? 0.36 : e.def.deathTime;
    this.game.state.kills++;
    this.game.state.addGold(e.def.bounty, 'kill');
    // Bible §7 forbids soft-particle haze, and round 1 buried eight staggered
    // kills under a 400 px brown fog. A trash-tier physical kill therefore gets
    // the SMALL hard-edged version — a handful of opaque puffs plus the §7
    // physical-kill decal (one dark-red splat and a few round droplets) — and
    // nothing else. Elites, bosses, casters and magic kills still earn the full
    // authored effect, which is where the spectacle belongs.
    const heavy = e.def.kind === 'elite' || e.def.kind === 'boss' || e.def.tier >= 3;
    if (e.deathStyle === 'burst' || heavy || e.def.ability) {
      this.game.vfx?.emit?.('enemyDeath', e.pos, { def: e.def });
    } else {
      this.game.vfx?.emit?.('dustDeath', e.pos, { def: e.def, scale: 0.55 });
    }
    if (e.deathStyle === 'burst') this.game.vfx?.emit?.('impact', e.pos);
    this.game.audio?.play?.('enemyDeath', { position: e.pos });
    this.game.events.emit('enemy:died', { enemy: e, source, bounty: e.def.bounty });
  }

  /** One-shot beats inside the death animation (the body hitting the dirt). */
  _deathBeat(e) {
    if (e.impacted) return;
    const st = e.deathStyle;
    if (st === 'burst') return;
    const at = st === 'topple' ? e.deathTime * 0.40
      : st === 'plummet' ? e.deathTime * 0.42
        : e.deathTime * 0.28;
    if (e.dieT < at) return;
    e.impacted = true;
    // Only a body with real mass throws dirt when it lands. Trash used to fire
    // a second full puff here on top of the kill effect, which is half of where
    // the round-1 death fog came from.
    if (e.def.kind === 'boss' || e.def.kind === 'elite') {
      _tmp.set(e.pos.x, e.groundY, e.pos.z);
      this.game.vfx?.emit?.('buildPuff', _tmp);
    }
  }

  _leak(e) {
    this.game.state.loseLives(e.def.leakDamage, e);
    this.game.vfx?.emit?.('leak', e.pos);
    this.game.events.emit('enemy:leaked', { enemy: e });
  }

  // -------------------------------------------------------------- queries
  query(x, z, radius, filter = null, out = []) {
    out.length = 0;
    const r2 = radius * radius;
    for (const e of this.list.items) {
      if (!e.alive || e.dying) continue;
      const dx = e.pos.x - x, dz = e.pos.z - z;
      if (dx * dx + dz * dz > r2) continue;
      if (filter && !filter(e)) continue;
      out.push(e);
    }
    return out;
  }

  /** Furthest-along-path target — the correct default for tower AI. */
  firstInRange(x, z, radius, filter = null) {
    let best = null, bestD = -Infinity;
    const r2 = radius * radius;
    for (const e of this.list.items) {
      if (!e.alive || e.dying) continue;
      const dx = e.pos.x - x, dz = e.pos.z - z;
      if (dx * dx + dz * dz > r2) continue;
      if (filter && !filter(e)) continue;
      if (e.distance > bestD) { bestD = e.distance; best = e; }
    }
    return best;
  }

  // -------------------------------------------------- per-frame presentation
  render(alpha) {
    const game = this.game;
    const cam = game.camera;
    const t = game.time();
    const camYaw = game.renderer.cam._yaw;

    this._camQ.copy(cam.quaternion);
    this._right.set(1, 0, 0).applyQuaternion(this._camQ);
    this._up.set(0, 1, 0).applyQuaternion(this._camQ);
    // the camera's view axis, used by the depth flatten below
    this._fwd.set(0, 0, -1).applyQuaternion(this._camQ);
    const fx = this._fwd.x, fy = this._fwd.y, fz = this._fwd.z;

    this.batches.begin();
    for (const o of this._overlays) o.begin();

    for (const e of this.list.items) {
      if (!e.group) continue;
      const root = e.group;

      // --- world placement -------------------------------------------------
      const px = e.prevPos.x + (e.pos.x - e.prevPos.x) * alpha;
      const py = e.prevPos.y + (e.pos.y - e.prevPos.y) * alpha;
      const pz = e.prevPos.z + (e.pos.z - e.prevPos.z) * alpha;
      const knock = e.hitT * e.hitT * 0.30 * (e.def.kind === 'boss' ? 0.25 : 1);
      let sink = 0, shrink = 1, wy = py;
      if (e.dying) {
        const D = e.deathTime;
        // Bible §6: "corpses linger", and they keep their LOCAL COLOUR while
        // they do — round 1 shrank and buried them so fast that what survived
        // the dust read as pale rubble. The corpse now holds flat for ~72% of
        // the beat and then settles into the dirt over the last ~28%, with only
        // a slight shrink, so a dead goblin is still recognisably a goblin.
        // WAVE C r3: "corpses are featureless slabs ... and by 2.0 s the path is
        // completely empty". Two causes, both fixed here and in enemyDefs:
        // deathTime is up ~65% across the roster so the body holds for ~1.2 s
        // before anything happens to it (bible §6: "corpses linger"), and the
        // sink is halved so what fades out is still a recognisable, squashed
        // version of the model rather than a plank disappearing into the dirt.
        const holdEnd = e.deathStyle === 'burst' ? D : Math.min(D * 0.62, 1.2);
        if (e.dieT > holdEnd) {
          const q = clamp01((e.dieT - holdEnd) / Math.max(1e-3, D - holdEnd));
          sink = q * q * e.def.height * 0.16;
          shrink = 1 - q * 0.06;
        }
        if (e.deathStyle === 'plummet') {
          const f = clamp01(e.dieT / (D * 0.42));
          wy = py - (py - e.groundY) * (f * f);
        }
      }
      root.position.set(px + e.hitX * knock, wy - sink, pz + e.hitZ * knock);
      root.rotation.y = camYaw;
      e.viewYaw = e.def.profile ? profileYaw(e.heading - camYaw) : presentYaw(e.heading - camYaw);
      e.nodes.face.rotation.y = e.viewYaw;

      // spawn pop with an overshoot settle (bible §6 — nothing eases linearly)
      const sp = e.spawnT;
      const pop = sp < 1 ? 0.45 + 0.55 * sp + Math.sin(sp * Math.PI) * 0.16 : 1;
      root.scale.setScalar(pop * shrink);

      poseEnemy(e, t);
      root.updateMatrixWorld(true);

      // --- instance colour: hit flash over the status tint -----------------
      // Bible §6: "slowed/poisoned enemies get a PERSISTENT colour tint (green
      // for poison, cyan for slow)". This is a sustained multiply on the same
      // instance-colour channel the hit flash uses, strong enough to be read as
      // a colour on the body at 40 px rather than inferred from a ground VFX.
      let cr = 1, cg = 1, cb = 1;
      for (const s of e.statuses) {
        if (s.type === 'slow') { cr *= 0.56; cg *= 0.96; cb *= 1.52; }
        else if (s.type === 'stun') { cr *= 1.26; cg *= 1.18; cb *= 0.88; }
        else if (s.type === 'dot') { cr *= 0.74; cg *= 1.30; cb *= 0.54; }
      }
      if (e.hitT > 0) {
        const f = e.hitT * e.hitT;
        cr += (2.6 - cr) * f; cg += (2.6 - cg) * f; cb += (2.3 - cb) * f;
      }

      // --- DEPTH FLATTEN (wave C) -------------------------------------------
      // "Three enemies together become mud — a shaman renders on top of a
      // troll's head." That is not a sorting bug, it is geometry: under a
      // 53 deg orthographic camera a point's DEPTH falls as its height rises,
      // and the presentation tilt throws a tall actor's head a further
      // h*sin(tilt) away from the viewer. A troll's head therefore sits ~2.7
      // world units behind its own feet, and every shorter enemy standing
      // within that distance behind it legitimately wins the depth test in
      // front of its face. Kingdom Rush has no such problem because it is 2D
      // and sorts strictly back-to-front by GROUND Y (bible §3.5.1).
      //
      // So: slide every rig node ALONG THE CAMERA'S VIEW AXIS toward the depth
      // of its own actor's ground point. Motion along the view axis is
      // invisible under an orthographic projection — the screen position, the
      // silhouette and the size are all bit-identical — but the depth buffer
      // now orders actors by where they stand rather than by how tall they
      // are. It is a translation, so normals and therefore the render lane's
      // shading are untouched.
      //
      // FLATTEN is deliberately short of 1: the residual keeps an actor's own
      // limbs sorting against each other (raised arm in front of chest, head
      // in front of neck) and keeps enemies from creeping in front of towers
      // they are standing behind.
      const dGround = px * fx + e.groundY * fy + pz * fz;
      const nodesArr = e.partNodes, keysArr = e.partKeys, glowArr = e.partGlow;
      for (let i = 0; i < nodesArr.length; i++) {
        const mw = nodesArr[i].matrixWorld;
        const el = mw.elements;
        const t = (dGround - (el[12] * fx + el[13] * fy + el[14] * fz)) * DEPTH_FLATTEN;
        el[12] += fx * t; el[13] += fy * t; el[14] += fz * t;
        // Emissive parts (staff orbs, boss eyes) opt out of the status tint:
        // multiplying an already-blown emissive turns the whole actor into a
        // coloured lamp, which is what a poisoned boss did on the first pass.
        // They still take the hit flash.
        if (glowArr[i]) this.batches.push(keysArr[i], mw);
        else this.batches.push(keysArr[i], mw, cr, cg, cb);
      }

      // --- contact shadow ---------------------------------------------------
      // Centred on the unit's ground position — no down-right offset. That
      // offset is the *cast* shadow rule (bible §3.2 first bullet); a character
      // contact ellipse sits directly underneath. A flyer's disc lands on the
      // ground far below the body: bible §4.2 — "a detached shadow well below
      // the body" is what makes a flying enemy unambiguous, more than the wings
      // do. It is lifted a little further off the terrain than a walker's so it
      // is not depth-rejected by whatever ground feature it happens to cross.
      const sw = e.def.shadow * shrink
        * (1 - clamp01(sink / Math.max(0.01, e.def.height * 0.30)) * 0.7);
      if (sw > 0.02) {
        this._v.set(px, e.groundY + (e.flying ? 0.11 : 0.04), pz);
        this._sc.set(sw * 0.5, 1, sw * 0.5 * e.def.shadowLong);
        this._m.compose(this._v, _idQ, this._sc);
        (e.flying ? this.shAir : this.shGround).push(this._m);
      }

      // --- health bar -------------------------------------------------------
      const frac = clamp01(e.hp / e.maxHp);
      const showBar = !e.dying && (frac < 0.999 || e.def.kind === 'boss');
      if (showBar) this._pushBar(e, px, py, pz, frac);
    }

    this.batches.end();
    for (const o of this._overlays) o.end();

    // Debug/capture path only (same class of hook as `__GAME__.setCamera`): a
    // scenario can pin the camera to a live enemy so the harness's `--advance`
    // does not walk the subject out of frame between scenario load and shutter.
    const f = this.focus;
    if (f && f.enemy && f.enemy.alive) {
      const cam = game.renderer.cam;
      cam.target.set(f.enemy.pos.x, (f.y ?? 1.0), f.enemy.pos.z + (f.dz ?? 0));
      game.renderer.updateCamera(0, true);
    }
  }

  /** @param {object|null} enemy  pin the capture camera to this enemy, or null. */
  focusOn(enemy, opts = {}) {
    this.focus = enemy ? { enemy, y: opts.y, dz: opts.dz } : null;
  }

  /**
   * kr-01 / kr-02: a dark outline, a red track and a green fill, billboarded
   * just above the head. Armoured enemies additionally carry steel pips —
   * the shield-pip count from the encyclopedia (bible §8.6).
   */
  _pushBar(e, px, py, pz, frac) {
    const def = e.def;
    const w = def.barWidth;
    const ct = Math.cos(def.tilt), st = Math.sin(def.tilt);
    // Bible §4.1 wants 8-12 px of clear air between the silhouette and the bar.
    // A world-vertical offset projects at cos(53deg) ~ 0.60, i.e. ~14 px per
    // world unit at cameraHome, and the fit box excludes crests and weapons, so
    // the round-1 gap of 0.42 landed the bar about 2 px above the head and on
    // tall units straight through the helmet crest.
    const gap = 0.62 + def.height * 0.048;
    const ax = px, ay = py + def.height * ct + gap, az = pz - def.height * st;

    const R = this._right, U = this._up, m = this._m, v = this._v, s = this._sc;

    // outline
    v.set(ax - R.x * (w * 0.5 + BAR_OUTLINE) - U.x * BAR_OUTLINE,
      ay - R.y * (w * 0.5 + BAR_OUTLINE) - U.y * BAR_OUTLINE,
      az - R.z * (w * 0.5 + BAR_OUTLINE) - U.z * BAR_OUTLINE);
    s.set(w + BAR_OUTLINE * 2, BAR_H + BAR_OUTLINE * 2, 1);
    this.barInk.push(m.compose(v, this._camQ, s));

    // red track
    v.set(ax - R.x * w * 0.5, ay - R.y * w * 0.5, az - R.z * w * 0.5);
    s.set(w, BAR_H, 1);
    this.barTrack.push(m.compose(v, this._camQ, s));

    // green fill, left-anchored
    const c = col(hpColor(frac));
    s.set(Math.max(0.001, w * frac), BAR_H, 1);
    this.barFill.push(m.compose(v, this._camQ, s), c.r, c.g, c.b);

    // armour pips, tucked under the LEFT end of the bar (steel)
    const size = 0.15, step = 0.19;
    const oy = -BAR_OUTLINE - size - 0.03;
    const steel = col(HEX.uiSteel);
    const pips = def.armorPips | 0;
    for (let i = 0; i < pips; i++) {
      const ox = -w * 0.5 + i * step;
      v.set(ax + R.x * ox + U.x * oy, ay + R.y * ox + U.y * oy, az + R.z * ox + U.z * oy);
      s.set(size, size, 1);
      this.barPip.push(m.compose(v, this._camQ, s), steel.r, steel.g, steel.b);
    }

    // status pips under the RIGHT end, colour-coded (bible §6): cyan = slow,
    // green = poison, white = stun. Round 1 drew neutral grey squares whatever
    // the status was, which told the player nothing.
    let k = 0;
    for (let i = 0; i < e.statuses.length && k < 3; i++) {
      const c = STATUS_COL[e.statuses[i].type];
      if (!c) continue;
      const ox = w * 0.5 - size - (k++) * step;
      v.set(ax + R.x * ox + U.x * oy, ay + R.y * ox + U.y * oy, az + R.z * ox + U.z * oy);
      s.set(size, size, 1);
      this.barPip.push(m.compose(v, this._camQ, s), c.r, c.g, c.b);
    }
  }

  dispose() {
    this.clear();
    this.batches.dispose();
    for (const o of this._overlays) o.dispose();
    this.root?.parent?.remove(this.root);
    this.overlay?.parent?.remove(this.overlay);
  }
}

/**
 * Presentation yaw.
 *
 * Bible §6: "Sprites face left/right only (mirrored), with an occasional 3/4
 * pose for diagonal runs" — and §4.2, you never see the back of a Kingdom Rush
 * enemy's head. A literal 3D heading breaks that the moment the lane turns
 * away from the camera and you spend half the wave looking at scalps.
 *
 * So the *visual* yaw is clamped to a forward-facing cone: the left/right sense
 * of the true heading is preserved exactly, but the component pointing away
 * from the camera is capped, which turns "walking away" into a clean side
 * profile and "walking toward you" into a 3/4 view. Gameplay heading is
 * untouched — this only runs in render().
 */
// cos of the widest allowed turn. 0.40 = 66 deg, i.e. the worst case an enemy
// can present is a solid 3/4 view — you always get the face, the weapon hand
// and the shield face, which is exactly what the reference sprites do.
const FRONT_MIN = 0.40;
function presentYaw(rel) {
  let s = Math.sin(rel), c = Math.cos(rel);
  if (c < FRONT_MIN) {
    c = FRONT_MIN;
    s = (s < 0 ? -1 : 1) * Math.sqrt(1 - FRONT_MIN * FRONT_MIN);
  }
  return Math.atan2(s, c);
}

/**
 * Presentation yaw for QUADRUPEDS.
 *
 * A wolf turned three-quarters toward the camera under a 53 deg pitch is a
 * lump: you look down its spine, the legs hide under the body and the whole
 * "low and horizontal" gesture — the only thing that separates it from every
 * biped in the wave (bible §4.2) — disappears. The reference always draws its
 * four-legged enemies in SIDE PROFILE, where the legs, the back line, the
 * raised tail and the muzzle all read at 40 px. So the visual yaw is clamped
 * the other way: away from the camera axis and into a profile band, keeping
 * the left/right sense of the real heading.
 */
const PROFILE_LO = 1.12, PROFILE_HI = 1.80;   // 64 deg .. 103 deg off the axis
function profileYaw(rel) {
  let a = Math.atan2(Math.sin(rel), Math.cos(rel));      // wrap to -PI..PI
  const sgn = a < 0 ? -1 : 1;
  a = Math.abs(a);
  if (a < PROFILE_LO) a = PROFILE_LO;
  else if (a > PROFILE_HI) a = PROFILE_HI;
  return sgn * a;
}

/** Deterministic scalar hash — a per-entity "random" that touches no RNG stream. */
function hash01(i) {
  let x = (i + 0x9e3779b9) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x21f0aaad) >>> 0;
  x = Math.imul(x ^ (x >>> 15), 0x735a2d97) >>> 0;
  return ((x ^ (x >>> 15)) >>> 0) / 4294967296;
}

function whiteColors(g) {
  const n = g.attributes.position.count;
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(1), 3));
  return g;
}

const _tmp = new THREE.Vector3();
const _idQ = new THREE.Quaternion();

/** Bible §6 status colours, mirrored by the persistent body tint in render(). */
const STATUS_COL = {
  slow: col(HEX.frostCyan),
  stun: col(0xffffff),
  dot: col(HEX.poison),
};
