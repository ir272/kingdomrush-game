import * as THREE from 'three';
import { SwapList } from '../../core/Pool.js';
import { towerStats, investedGold, SELL_REFUND, TOWER_FAMILIES } from './towerDefs.js';
import { HEX } from '../../core/Palette.js';
import { rotateToward, TAU, clamp01 } from '../../core/MathUtils.js';
import { buildTowerModel } from './towerModels.js';
import { disposePrims } from './geom.js';

/**
 * Tower placement, upgrades, targeting, firing cadence — and all of the
 * presentation that makes a tower feel like a building full of people rather
 * than a turret prefab.
 *
 * OWNER: tower agent.
 *
 * THREE THINGS THIS FILE IS RESPONSIBLE FOR BEYOND GAMEPLAY
 * ---------------------------------------------------------
 * 1. ASSEMBLY. `towerModels.js` hands back a few merged, vertex-coloured
 *    buffers per variant (body / head / shooter / glow / banner). This file
 *    turns those into the minimum number of meshes that can still animate
 *    independently, and REFERENCE-COUNTS the geometry so sixteen archer towers
 *    share one set of buffers and selling the last one frees them.
 *
 * 2. FIRING FEEL. Style bible §6: "strict anticipation -> release -> recoil ->
 *    settle. Archers draw back over ~0.15 s, snap in 1 frame, recover over
 *    ~0.25 s. Artillery has a large anticipation (barrel rises), a hard recoil
 *    that kicks the whole sprite back, plus muzzle flash and smoke. Mage
 *    towers have a charge glow that builds on the crystal for ~0.3 s."
 *    All of it is driven from two scalars advanced in `fixedUpdate` —
 *    `charge` and `sinceFire` — and evaluated with analytic springs in
 *    `render`. No clocks, no randomness: the same tick produces the same pose.
 *
 * 3. THE RANGE INDICATOR. kr-15 is not a wire torus: it is a soft filled
 *    translucent ellipse with a bright defined edge, readable over both grass
 *    and path. Built here as two ground quads with procedurally generated
 *    alpha ramps — one multiplied fill, one additive rim.
 */

// Anticipation window per family, seconds (bible §6). Clamped to the fire
// interval so a fast tower never charges longer than its own cooldown.
const ANTICIPATION = { archer: 0.2, mage: 0.42, artillery: 0.5, barracks: 0 };

export class TowerSystem {
  constructor() {
    this.name = 'towers';
    this.list = new SwapList();
    /** @type {Map<string,{model:object, refs:number}>} */
    this._models = new Map();
  }

  get count() { return this.list.length; }

  init(game) {
    this.game = game;
    this.root = new THREE.Group();
    this.root.name = 'towers';
    game.scene.add(this.root);

    const M = game.materials;
    // ONE material for every stone, timber, iron and cloth surface on every
    // tower. All colour comes from baked vertex colour, so the whole family
    // set costs a single shader program.
    // THE VALUE FIX, MATERIAL HALF.
    //
    // The scene key points (-0.42, 0.79, -0.44), so a tower's camera-facing +Z
    // wall has N.L = -0.44 and is fully unlit — its only light is the ambient
    // term, which the stylised shader hue-rotates toward blue-violet. Pushing
    // the baked albedo to its 1.0 ceiling still measured that wall at #4a5974
    // (V 45, blue-dominant), against kr-11's V 48-56 warm grey. Albedo alone
    // cannot get there, so two material-side moves finish the job:
    //   shadowTint 0.28 -> 0.12  keeps the shadow a warm grey instead of navy
    //                            (§3.2 asks for a hue rotation, not a dive
    //                            into the void palette);
    //   a low warm emissive     lifts the floor of the whole model by a fixed
    //                            amount, which is what stops the p10 from
    //                            sitting in near-black without flattening the
    //                            lit side.
    // Both are per-material, not shader edits — the shader's behaviour on
    // back-facing walls is still filed as NEEDS-render.
    this.matBody = M.stylized({
      color: 0xffffff, roughness: 0.9, metalness: 0.0, bands: 3, flat: true,
      rim: 0.62, rimPower: 2.6, shadowTint: 0.12, brush: 0.11, terminator: 0.19,
      keyGain: 1.12, emissive: HEX.sunWarm, emissiveIntensity: 0.105,
      tag: 'towerBody',
    });
    this.matBody.vertexColors = true;
    this.matBody.needsUpdate = true;

    // Cloth gets its own material with a hotter emissive floor. A banner is
    // the barracks family's entire silhouette gesture (§4.2) and it always
    // hangs on a tower's camera-facing side, which is the side the key never
    // reaches — on the shared body material it measured V 55, i.e. the same
    // value as the masonry it is supposed to read against. It costs no extra
    // draw call because the banner is already its own mesh.
    this.matBanner = M.stylized({
      color: 0xffffff, roughness: 0.94, metalness: 0.0, bands: 3, flat: true,
      rim: 0.7, rimPower: 2.4, shadowTint: 0.08, brush: 0.14, terminator: 0.22,
      keyGain: 1.15, emissive: HEX.sunWarm, emissiveIntensity: 0.24,
      tag: 'towerBanner',
    });
    this.matBanner.vertexColors = true;
    this.matBanner.needsUpdate = true;

    this._glowMats = new Map();

    this._initIndicators();
    this._initFxRings();
  }

  clear() {
    for (const t of this.list.items) this._destroyVisual(t);
    this.list.clear();
    for (const p of this.game.world.plots) p.tower = null;
    this.select(null);
  }

  // ------------------------------------------------------------- building
  canBuild(plot, familyId) {
    if (!plot || plot.tower) return false;
    const stats = towerStats(familyId, 0);
    return this.game.state.canAfford(stats.cost);
  }

  build(plot, familyId, { free = false } = {}) {
    if (!plot || plot.tower) return null;
    const stats = towerStats(familyId, 0);
    if (!free && !this.game.state.spendGold(stats.cost, 'build')) return null;

    const t = {
      id: `t${this.list.length}_${familyId}`,
      family: familyId, tier: 0, spec: null,
      plot, x: plot.x, z: plot.z, y: plot.y,
      stats,
      cooldown: 0,
      target: null,
      turretYaw: plot.angle ?? 0,
      buildT: 0,          // 0..1 construction pop
      upgradeT: 0,        // 1 -> 0 transformation flash
      charge: 0,          // 0..1 firing anticipation
      sinceFire: 9,       // seconds since the last shot
      recoil: 0,          // legacy scalar other lanes may read
      abilityCd: {},
      group: null,
      model: null,
      modelKey: null,
      // Deterministic per-tower phase so sixteen towers do not idle in lockstep.
      phase: ((plot.index ?? 0) * 2.399963) % TAU,
    };
    // Face the lane by default so a freshly-built garrison is not staring at
    // a hedge in the very frame the player just paid for.
    const path = this.game.world.mainPath;
    if (path) {
      const near = path.pointAt(path.projectPoint(t.x, t.z).distance, _v);
      if (Math.abs(near.x - t.x) + Math.abs(near.z - t.z) > 1e-3) {
        t.turretYaw = Math.atan2(near.x - t.x, near.z - t.z);
      }
    }

    this._buildVisual(t);
    plot.tower = t;
    plot.mesh.visible = false;
    this.list.add(t);
    this.game.state.towersBuilt++;

    // Construction moment: a dust ring on the ground plus the vfx lane's puff.
    this._spawnRing(t.x, t.y + 0.26, t.z, 'build', t.model.hitR * 1.5);
    this.game.vfx?.emit?.('buildPuff', new THREE.Vector3(t.x, t.y, t.z));
    // Bible §7 wants "round, opaque puffs (#6B6055 -> #A79C90), 4-8 per burst"
    // on a construction. The ring alone does not sell the impact — the critic
    // called round 1's build moment "a faint pale disc with no puffs". Puffs
    // are the vfx lane's to own, so this is a request; it is a no-op until
    // that effect exists (NEEDS-vfx: towerBuildDust).
    this.game.vfx?.emit?.('towerBuildDust', new THREE.Vector3(t.x, t.y, t.z),
      { radius: t.model.hitR * 0.9, count: 7 });
    this.game.audio?.play?.('build');
    this.game.events.emit('tower:built', { tower: t });
    return t;
  }

  upgradeCost(t, specId = null) {
    if (t.tier < 2) return TOWER_FAMILIES[t.family].tiers[t.tier + 1].cost;
    if (t.tier === 2) {
      const spec = TOWER_FAMILIES[t.family].specializations.find((s) => s.id === specId);
      return spec?.cost ?? Infinity;
    }
    return Infinity;
  }

  upgrade(t, specId = null) {
    const cost = this.upgradeCost(t, specId);
    if (!isFinite(cost)) return false;
    if (!this.game.state.spendGold(cost, 'upgrade')) return false;
    t.tier += 1;
    if (t.tier === 3) t.spec = specId ?? TOWER_FAMILIES[t.family].specializations[0].id;
    t.stats = towerStats(t.family, t.tier, t.spec);
    // Replay most of the construction pop and light the transformation flash:
    // an upgrade must never be a silent mesh swap.
    t.buildT = 0.42;
    t.upgradeT = 1;
    t.sinceFire = 9;
    t.charge = 0;
    this._buildVisual(t);
    this._spawnRing(t.x, t.y + 0.26, t.z, 'upgrade', t.model.hitR * 1.7);
    this.game.vfx?.emit?.('upgradeBurst', new THREE.Vector3(t.x, t.y + t.model.height * 0.45, t.z));
    this.game.vfx?.emit?.('buildPuff', new THREE.Vector3(t.x, t.y, t.z));
    this.game.vfx?.emit?.('towerBuildDust', new THREE.Vector3(t.x, t.y, t.z),
      { radius: t.model.hitR, count: 8 });
    this.game.audio?.play?.('upgrade');
    this.game.events.emit('tower:upgraded', { tower: t });
    if (this.game.state.selectedEntity === t) this.select(t);
    return true;
  }

  sell(t) {
    const refund = Math.floor(investedGold(t.family, t.tier, t.spec) * SELL_REFUND);
    this.game.state.addGold(refund, 'sell');
    t.plot.tower = null;
    t.plot.mesh.visible = true;
    this._spawnRing(t.x, t.y + 0.26, t.z, 'build', (t.model?.hitR ?? 1.9) * 1.4);
    this._destroyVisual(t);
    this.list.remove(t);
    if (this.game.state.selectedEntity === t) this.select(null);
    this.game.vfx?.emit?.('buildPuff', new THREE.Vector3(t.x, t.y, t.z));
    this.game.events.emit('tower:sold', { tower: t, refund });
    return refund;
  }

  select(t) {
    this.game.state.selectedEntity = t;
    const ind = this.indicator;
    if (t) {
      ind.group.visible = true;
      ind.group.position.set(t.x, t.y, t.z);
      // The indicator DRAPES over the terrain rather than floating as a flat
      // disc: a flat quad gets sliced by any rise in the ground and the ring
      // reads as a broken shape with a hard straight cut through it.
      this._drapeDisc(ind.fillGeo, t, t.stats.range * RING_PAD);
      const br = (t.model?.hitR ?? 1.9) + 0.34;
      ind.base.scale.set(br, 1, br);
      ind.spawnT = 0;
    } else {
      ind.group.visible = false;
    }
    this.game.events.emit('tower:selected', { tower: t });
  }

  // ----------------------------------------------------------- simulation
  fixedUpdate(dt) {
    for (const t of this.list.items) {
      if (t.buildT < 1) t.buildT = Math.min(1, t.buildT + dt * 2.15);
      if (t.upgradeT > 0) t.upgradeT = Math.max(0, t.upgradeT - dt * 1.35);
      if (t.sinceFire < 9) t.sinceFire += dt;
      if (t.recoil > 0) t.recoil = Math.max(0, t.recoil - dt * 5);

      if (t.family === 'barracks') continue; // barracks act through UnitSystem

      t.cooldown -= dt;

      const s = t.stats;
      const valid = (e) => (s.targetsAir ? true : !e.flying);
      if (!t.target || !t.target.alive || t.target.dying || !valid(t.target) ||
          distSq(t.target.pos.x, t.target.pos.z, t.x, t.z) > s.range * s.range) {
        t.target = this.game.enemies.firstInRange(t.x, t.z, s.range, valid);
      }

      // Anticipation: the charge builds while the tower is locked on and the
      // cooldown is nearly up, and bleeds away the instant the target is lost.
      const ant = Math.min(ANTICIPATION[t.family] ?? 0.2, s.interval * 0.62);
      const want = (t.target && ant > 0 && t.cooldown < ant) ? clamp01(1 - Math.max(0, t.cooldown) / ant) : 0;
      t.charge += (want - t.charge) * Math.min(1, dt * (want > t.charge ? 13 : 9));

      if (!t.target) continue;

      const desired = Math.atan2(t.target.pos.x - t.x, t.target.pos.z - t.z);
      t.turretYaw = rotateToward(t.turretYaw, desired, 7 * dt);

      if (t.cooldown <= 0 && Math.abs(angleDiff(t.turretYaw, desired)) < 0.35 && t.buildT > 0.85) {
        t.cooldown = s.interval;
        this._fire(t, t.target);
      }
    }

    for (const r of this._rings) {
      if (r.t < 0) continue;
      r.t += dt;
      if (r.t > r.dur) { r.t = -1; r.mesh.visible = false; }
    }

    const ind = this.indicator;
    if (ind.group.visible && ind.spawnT < 1) ind.spawnT = Math.min(1, ind.spawnT + dt * 5.2);
  }

  _fire(t, target) {
    const s = t.stats;
    const dmg = this.game.rng.range(s.damage[0], s.damage[1]);
    const mz = t.model.muzzle;
    const muzzle = _v.set(
      t.x + Math.sin(t.turretYaw) * mz.r,
      t.y + mz.y,
      t.z + Math.cos(t.turretYaw) * mz.r,
    );

    this.game.combat.spawnProjectile({
      kind: s.projectile,
      from: muzzle,
      target,
      damage: dmg,
      damageType: s.damageType,
      splash: s.splash ?? 0,
      source: t,
      arc: s.projectile === 'shell' ? 0.55 : s.projectile === 'arrow' ? 0.18 : 0,
      speed: s.projectile === 'shell' ? 16 : s.projectile === 'bolt' ? 20 : 34,
    });

    t.recoil = 1;
    t.sinceFire = 0;
    t.charge = 1;
    this.game.vfx?.emit?.('muzzle:' + s.projectile, muzzle, { yaw: t.turretYaw });
    if (t.family === 'artillery') {
      // Requested from the vfx lane; a no-op until that effect exists.
      this.game.vfx?.emit?.('cannonSmoke', muzzle, { yaw: t.turretYaw, radius: 1.2 });
    }
    this.game.audio?.play?.('fire:' + t.family, { position: muzzle });
    this.game.events.emit('tower:fired', { tower: t, target });
  }

  // -------------------------------------------------------------- visuals
  /** Retain (build if needed) the merged buffers for a variant. */
  _acquireModel(family, tier, spec) {
    const key = `${family}:${tier}:${tier >= 3 ? spec ?? '-' : '-'}`;
    let rec = this._models.get(key);
    if (!rec) {
      rec = { model: buildTowerModel(family, tier, spec), refs: 0 };
      this._models.set(key, rec);
    }
    rec.refs++;
    return { key, model: rec.model };
  }

  _releaseModel(key) {
    const rec = this._models.get(key);
    if (!rec) return;
    if (--rec.refs <= 0) {
      rec.model.dispose();
      this._models.delete(key);
    }
  }

  _glowMat(hex, intensity) {
    const k = `${hex}|${intensity}`;
    let m = this._glowMats.get(k);
    if (!m) {
      m = this.game.materials.stylized({
        color: hex, emissive: hex, emissiveIntensity: intensity,
        roughness: 0.32, metalness: 0.0, bands: 3, rim: 0.85, flat: true,
        keyGain: 1.25, tag: 'towerGlow' + k,
      });
      m.vertexColors = true;
      m.needsUpdate = true;
      this._glowMats.set(k, m);
    }
    return m;
  }

  _destroyVisual(t) {
    if (t.group) { t.group.parent?.remove(t.group); t.group = null; }
    if (t.modelKey) { this._releaseModel(t.modelKey); t.modelKey = null; }
    t.model = null;
    t.parts = null;
  }

  _buildVisual(t) {
    const prevKey = t.modelKey;
    if (t.group) { t.group.parent?.remove(t.group); t.group = null; }

    const { key, model } = this._acquireModel(t.family, t.tier, t.spec);
    if (prevKey) this._releaseModel(prevKey);
    t.modelKey = key;
    t.model = model;

    const g = new THREE.Group();
    g.name = 'tower:' + t.id;

    const body = new THREE.Mesh(model.body, this.matBody);
    body.castShadow = true;
    body.receiveShadow = true;
    g.add(body);

    const parts = { body, head: null, shooter: null, glow: null, banner: null };

    if (model.head) {
      // PIVOT + MESH, not two meshes. The turret needs a yaw AND a firing
      // offset expressed in the yawed frame; round 1 bought that with a
      // separate `shooter` mesh riding the head, which cost a draw call per
      // tower per pass. An Object3D pivot costs nothing to draw, so the yaw
      // lives on the pivot and the draw/recoil pose is a local transform on
      // one merged buffer. Measured: -80 draws on a 16-tower board.
      const pivot = new THREE.Group();
      pivot.position.y = model.head.y;
      const head = new THREE.Mesh(model.head.geo, this.matBody);
      // Only the body casts: the garrison's shadow lands on its own parapet
      // and the extra shadow-map draws are not worth the budget (CONTRACT §6).
      head.castShadow = false;
      pivot.add(head);
      g.add(pivot);
      parts.pivot = pivot;
      parts.head = head;
      parts.headY = model.head.y;
      parts.headFire = model.head.fire ?? null;
    }

    if (model.shooter) {
      const sh = new THREE.Mesh(model.shooter.geo, this.matBody);
      const p = model.shooter.pos;
      sh.position.set(p[0], p[1], p[2]);
      sh.castShadow = false;
      // The shooter rides the turret pivot when there is one so it turns with
      // the aim without inheriting the head's own firing offset.
      (parts.pivot ?? g).add(sh);
      parts.shooter = sh;
      parts.shooterBase = [p[0], p[1], p[2]];
    }

    if (model.glow) {
      const gl = new THREE.Mesh(model.glow.geo, this._glowMat(model.glow.color, model.glow.emissive));
      const p = model.glow.pos;
      gl.position.set(p[0], p[1], p[2]);
      (model.glow.parent === 'head' && parts.pivot ? parts.pivot : g).add(gl);
      parts.glow = gl;
      parts.glowY = p[1];
    }

    if (model.banner) {
      const bn = new THREE.Mesh(model.banner.geo, this.matBanner);
      bn.castShadow = false;
      const p = model.banner.pos;
      bn.position.set(p[0], p[1], p[2]);
      bn.rotation.y = model.banner.yaw;
      g.add(bn);
      parts.banner = bn;
      parts.bannerYaw = model.banner.yaw;
    }

    t.parts = parts;
    g.position.set(t.x, t.y, t.z);
    this.root.add(g);
    t.group = g;
  }

  // --------------------------------------------------------------- render
  render(alpha) {
    const time = this.game.time();

    for (const t of this.list.items) {
      const g = t.group;
      const P = t.parts;
      if (!g || !P) continue;

      const f = t.sinceFire;
      // Two analytic springs drive every firing pose. `snap` is the one-frame
      // release; `kick` is the damped recoil that overshoots and settles.
      const snap = f < 1.2 ? Math.exp(-f * 13) : 0;
      const kick = f < 1.6 ? Math.exp(-f * 7.5) * Math.cos(f * 18) : 0;
      const ch = t.charge;
      const ph = t.phase;

      // --- construction pop --------------------------------------------
      const b = t.buildT;
      let sxz = 1, sy = 1, dy = 0;
      if (b < 1) {
        const e = easeOutBack(b);
        sy = e;
        sxz = e * (1 + (1 - e) * 0.55);
        dy = -(1 - Math.min(1, b * 1.6)) * 0.42;
      }
      // Upgrade flash: a second, smaller bounce layered on top.
      if (t.upgradeT > 0) {
        const u = t.upgradeT;
        const puls = Math.sin(u * Math.PI) * Math.exp(-(1 - u) * 1.2);
        sy *= 1 + puls * 0.07;
        sxz *= 1 + puls * 0.05;
      }

      // --- body kick (artillery throws the whole building back) ---------
      // AMPLITUDES ARE TUNED IN PIXELS, NOT UNITS. At the shipping battle
      // camera 1 unit ~= 23 px, so round 1's 0.11-unit artillery kick was
      // 2.5 px against bible §6's stated 4-8 px, and the 0.018-unit
      // non-artillery drop was 0.4 px — i.e. invisible. Everything below is
      // quoted with its pixel value so the next retune cannot drift.
      let bx = 0, bz = 0, by = 0;
      if (t.family === 'artillery' && kick !== 0) {
        const back = 0.31 * kick;              // 7 px
        bx = -Math.sin(t.turretYaw) * back;
        bz = -Math.cos(t.turretYaw) * back;
        by = -0.09 * Math.max(0, kick);        // 2 px down-drop
        // §6: "kicks the WHOLE TOWER SPRITE back and down". A translation
        // alone reads as a slide; the squash is what reads as weight.
        const sq = Math.max(0, kick);
        sy *= 1 - sq * 0.06;
        sxz *= 1 + sq * 0.05;
      } else if (kick !== 0) {
        by = -0.075 * Math.max(0, kick);       // 1.7 px
      }

      g.position.set(t.x + bx, t.y + dy + by, t.z + bz);
      g.scale.set(sxz, sy, sxz);

      // --- turret pivot + head -------------------------------------------
      const pivot = P.pivot;
      const head = P.head;
      if (pivot) {
        const mode = t.model.head.mode;
        if (mode === 'aim') {
          // Idle head-scan: ±0.15 rad, bled out the instant a target is found
          // so the aim still reads as deliberate.
          const scan = Math.sin(time * 0.55 + ph) * 0.15 * (1 - clamp01(ch * 2));
          pivot.rotation.y = t.turretYaw + (t.target ? 0 : scan);
        } else {
          pivot.rotation.y = Math.sin(time * 0.42 + ph) * 0.15;
        }
        // Idle garrison breath: 0.09 units = 2 px. Round 1 used 0.022 units,
        // which is half a pixel and therefore not an animation at all.
        pivot.position.y = P.headY + Math.abs(Math.sin(time * 1.25 + ph)) * 0.09;

        // The firing pose is applied to the merged buffer INSIDE the yawed
        // pivot, so "back" is always along the barrel/bow line.
        const fire = P.headFire;
        if (fire === 'draw') {
          const pull = ch * 0.26;                 // 6 px of anticipation
          const fwd = snap * 0.22;
          head.position.set(0, snap * 0.05, -pull + fwd);
          head.rotation.x = -ch * 0.2 + snap * 0.22;
          head.scale.set(1 - snap * 0.04, 1 + snap * 0.07, 1 + snap * 0.06);
        } else if (fire === 'recoil') {
          const r = 0.9 * kick;                   // ~20 px of gun travel
          head.position.set(0, -r * 0.34, -r * 0.86);
          head.rotation.x = -ch * 0.16 - 0.26 * Math.max(0, kick) + 0.07 * Math.min(0, kick);
          head.scale.setScalar(1 + snap * 0.05);
        } else if (fire) {
          head.position.set(0, 0, 0);
        }
      }

      // --- shooter -------------------------------------------------------
      const sh = P.shooter;
      if (sh) {
        const [ox, oy, oz] = P.shooterBase;
        const mode = t.model.shooter.mode;
        if (mode === 'draw') {
          // Draw back over the anticipation, snap forward on release.
          // 0.26 units of pull = 6 px, so the archer visibly leans into it.
          const pull = ch * 0.26;
          const fwd = snap * 0.22;
          sh.position.set(ox, oy + snap * 0.05, oz - pull + fwd);
          sh.rotation.x = -ch * 0.34 + snap * 0.3;
          sh.rotation.y = Math.sin(time * 1.7 + ph) * 0.11 * (1 - ch);
          const st = 1 + snap * 0.08 - ch * 0.03;
          sh.scale.set(1 - snap * 0.05, st, 1 + snap * 0.07);
        } else if (mode === 'recoil') {
          // Barrel elevates on the charge, then slams back along its own axis.
          const elev = -ch * 0.2;
          const r = 0.9 * kick;                  // ~20 px of barrel travel
          sh.position.set(ox, oy - r * 0.4, oz - r * 0.86);
          sh.rotation.x = elev - 0.3 * Math.max(0, kick) + 0.08 * Math.min(0, kick);
          sh.scale.setScalar(1 + snap * 0.06);
        } else { // 'thrust' — the mage shoves the staff forward
          const rise = ch * 0.1;
          sh.position.set(ox, oy + rise + snap * 0.06, oz + snap * 0.26 - ch * 0.09);
          sh.rotation.x = ch * 0.16 - snap * 0.44;
          sh.rotation.y = Math.sin(time * 1.4 + ph) * 0.12 * (1 - ch);
          sh.scale.setScalar(1 + snap * 0.08);
        }
      }

      // --- glow (crystal / coil / vent) -----------------------------------
      const gl = P.glow;
      if (gl) {
        const mode = t.model.glow.mode;
        if (mode === 'float') {
          gl.position.y = P.glowY + Math.sin(time * 1.45 + ph) * 0.085 - snap * 0.14;
          gl.rotation.y = time * (0.5 + ch * 2.4) + ph;
          gl.rotation.z = Math.sin(time * 0.9 + ph) * 0.12;
          const s = 1 + Math.sin(time * 2.4 + ph) * 0.035 + ch * 0.3 - snap * 0.34
            + (f < 1.4 ? Math.exp(-f * 4) * Math.cos(f * 11) * 0.09 : 0);
          gl.scale.setScalar(Math.max(0.35, s));
        } else { // 'pulse' — machinery: no bob, just a heat/charge throb
          gl.rotation.y = time * 0.7 + ph;
          const s = 1 + Math.sin(time * 3.1 + ph) * 0.05 + ch * 0.22 - snap * 0.2;
          gl.scale.setScalar(Math.max(0.4, s));
        }
      }

      // --- banner --------------------------------------------------------
      const bn = P.banner;
      if (bn) {
        // The cloth is ~1.7 units across, so a yaw sway has to be large to
        // move its free edge more than a couple of pixels. ±0.34 rad swings
        // the tip ~13 px, which is what makes a barracks read as occupied.
        const w = time * 2.15 + ph;
        bn.rotation.y = P.bannerYaw + Math.sin(w) * 0.34 + Math.sin(w * 0.53) * 0.16;
        bn.rotation.z = Math.sin(w * 1.31 + 0.7) * 0.12;
        bn.rotation.x = Math.sin(w * 0.77) * 0.06;
      }
    }

    // --- selection indicator --------------------------------------------
    const ind = this.indicator;
    if (ind.group.visible) {
      // Only the base bracket pops; the draped disc is welded to the terrain
      // and scaling it would lift its rim off the ground.
      const s = easeOutBack(ind.spawnT);
      ind.fill.material.opacity = 0.35 + s * 0.65;
      ind.base.scale.setScalar(1);
      const pulse = 0.82 + Math.sin(time * 2.6) * 0.12;
      ind.edge.material.opacity = pulse * s;
      ind.base.rotation.y = time * 0.5;
      ind.base.material.opacity = 0.5 + Math.sin(time * 3.4) * 0.14;
    }

    // --- build / upgrade shockwave rings ---------------------------------
    for (const r of this._rings) {
      if (r.t < 0) continue;
      const u = clamp01(r.t / r.dur);
      const k = r.radius * (0.55 + u * 1.35);
      r.mesh.scale.set(k, 1, k);
      r.mesh.material.opacity = (1 - u) * (1 - u * 0.55) * 1.0;
      r.mesh.position.y = r.y + u * (r.kind === 'upgrade' ? 0.9 : 0.05);
    }

    void alpha;
  }

  // ------------------------------------------------------------ indicators
  /**
   * Re-lay the range disc so it hugs the ground under the selected tower.
   * Rebuilt on selection only — never per frame — so a few hundred height
   * samples is free, and it is the difference between "a green ellipse painted
   * on the world" (kr-15) and "a floating pane being sliced by a hillside".
   */
  _drapeDisc(geo, t, radius) {
    const pos = geo.attributes.position;
    const uv = geo.attributes.uv;
    const world = this.game.world;
    const R = DISC_RINGS, Sg = DISC_SEGS;
    let i = 0;
    // centre vertex
    pos.setXYZ(i, 0, world.heightAt(t.x, t.z) - t.y + 0.13, 0);
    uv.setXY(i, 0.5, 0.5);
    i++;
    for (let r = 1; r <= R; r++) {
      const rr = (r / R) * radius;
      for (let s = 0; s < Sg; s++) {
        const a = (s / Sg) * TAU;
        const x = Math.sin(a) * rr, z = Math.cos(a) * rr;
        pos.setXYZ(i, x, world.heightAt(t.x + x, t.z + z) - t.y + 0.13, z);
        uv.setXY(i, 0.5 + (x / radius) * 0.5, 0.5 + (z / radius) * 0.5);
        i++;
      }
    }
    pos.needsUpdate = true;
    uv.needsUpdate = true;
    geo.computeBoundingSphere();
  }

  _initIndicators() {
    const game = this.game;
    const quad = new THREE.PlaneGeometry(2, 2);
    quad.rotateX(-Math.PI / 2);
    this._quad = quad;

    const fillTex = makeRangeFillTexture();
    const edgeTex = makeRangeEdgeTexture();
    const baseTex = makeSelectBaseTexture();
    this._texes = [fillTex, edgeTex, baseTex];

    const fillMat = game.materials.overlay({
      color: 0xffffff, opacity: 1, depthTest: true, side: THREE.DoubleSide, tag: 'towerRangeFill',
    });
    fillMat.map = fillTex; fillMat.needsUpdate = true;
    const edgeMat = game.materials.overlay({
      color: 0xffffff, opacity: 0.85, depthTest: true, additive: true, side: THREE.DoubleSide, tag: 'towerRangeEdge',
    });
    edgeMat.map = edgeTex; edgeMat.needsUpdate = true;
    const baseMat = game.materials.overlay({
      color: HEX.selection, opacity: 0.55, depthTest: true, additive: true, side: THREE.DoubleSide, tag: 'towerSelectBase',
    });
    baseMat.map = baseTex; baseMat.needsUpdate = true;

    const fillGeo = makeDiscGeometry();
    this._fillGeo = fillGeo;

    const group = new THREE.Group();
    group.name = 'towerIndicator';
    const fill = new THREE.Mesh(fillGeo, fillMat);
    const edge = new THREE.Mesh(fillGeo, edgeMat);
    const base = new THREE.Mesh(quad, baseMat);
    fill.renderOrder = 2; edge.renderOrder = 3; base.renderOrder = 4;
    fill.frustumCulled = false; edge.frustumCulled = false;
    base.position.y = 0.16;
    group.add(fill, edge, base);
    group.visible = false;
    for (const o of [group, fill, edge, base]) o.layers.set(1);
    game.scene.add(group);

    this.indicator = { group, fill, edge, base, fillGeo, spawnT: 0 };
    // Kept for compatibility with anything that reached for the old name.
    this.rangeRing = group;
  }

  _initFxRings() {
    const game = this.game;
    const tex = makeShockRingTexture();
    this._texes.push(tex);
    this._ringMatBuild = game.materials.overlay({
      color: HEX.buildPlot, opacity: 0.8, depthTest: true, additive: true, side: THREE.DoubleSide, tag: 'towerFxBuild',
    });
    this._ringMatBuild.map = tex; this._ringMatBuild.needsUpdate = true;
    this._ringMatUp = game.materials.overlay({
      color: HEX.uiGoldLight, opacity: 0.9, depthTest: true, additive: true, side: THREE.DoubleSide, tag: 'towerFxUpgrade',
    });
    this._ringMatUp.map = tex; this._ringMatUp.needsUpdate = true;

    this._rings = [];
    this._ringNext = 0;
    for (let i = 0; i < 5; i++) {
      // Own material per pooled ring: they fade independently and a shared
      // opacity would make two simultaneous builds flicker each other.
      const matB = this._ringMatBuild.clone();
      const matU = this._ringMatUp.clone();
      matB.allowOverride = false;
      matU.allowOverride = false;
      const mesh = new THREE.Mesh(this._quad, matB);
      mesh.visible = false;
      mesh.renderOrder = 5;
      mesh.layers.set(1);
      this.root.add(mesh);
      this._rings.push({ mesh, matB, matU, t: -1, dur: 0.55, radius: 2, y: 0, kind: 'build' });
    }
  }

  _spawnRing(x, y, z, kind, radius) {
    const r = this._rings[this._ringNext];
    this._ringNext = (this._ringNext + 1) % this._rings.length;
    r.t = 0;
    r.dur = kind === 'upgrade' ? 0.85 : 0.55;
    r.radius = radius;
    r.y = y;
    r.kind = kind;
    r.mesh.material = kind === 'upgrade' ? r.matU : r.matB;
    r.mesh.position.set(x, y, z);
    r.mesh.visible = true;
  }

  dispose() {
    this.clear();
    for (const rec of this._models.values()) rec.model.dispose();
    this._models.clear();
    this._quad?.dispose();
    this._fillGeo?.dispose();
    for (const r of this._rings ?? []) { r.matB.dispose(); r.matU.dispose(); }
    for (const t of this._texes ?? []) t.dispose();
    this.indicator?.group.parent?.remove(this.indicator.group);
    this.root?.parent?.remove(this.root);
    disposePrims();
  }
}

// ===========================================================================
// Ground-plane indicator textures.
//
// kr-15's range indicator is a soft filled ellipse with a bright, DEFINED
// edge, not a hairline ring — it has to read over `#F5D953` path and over
// `#4EAB02` grass at the same time. That means a low-alpha multiplied
// interior (so the ground still shows through and stays readable) plus an
// additive rim (so the boundary survives on the bright path). Both ramps are
// generated here rather than authored as PNGs so there is no asset to load
// and no chance of a colour-space surprise.
// ===========================================================================

const RING_PAD = 1.09;   // the soft outer falloff lives outside the true radius
const TEX = 192;
const DISC_RINGS = 14;
const DISC_SEGS = 56;

/** Radial-grid disc the range indicator drapes over the terrain. */
function makeDiscGeometry() {
  const R = DISC_RINGS, S = DISC_SEGS;
  const count = 1 + R * S;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  const idx = [];
  for (let s = 0; s < S; s++) idx.push(0, 1 + s, 1 + ((s + 1) % S));
  for (let r = 0; r < R - 1; r++) {
    const a0 = 1 + r * S, a1 = 1 + (r + 1) * S;
    for (let s = 0; s < S; s++) {
      const sn = (s + 1) % S;
      idx.push(a0 + s, a1 + s, a1 + sn, a0 + s, a1 + sn, a0 + sn);
    }
  }
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

function radialTexture(fn) {
  const c = document.createElement('canvas');
  c.width = c.height = TEX;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(TEX, TEX);
  const d = img.data;
  const half = TEX * 0.5;
  for (let y = 0; y < TEX; y++) {
    for (let x = 0; x < TEX; x++) {
      const dx = (x + 0.5 - half) / half;
      const dy = (y + 0.5 - half) / half;
      const r = Math.sqrt(dx * dx + dy * dy) * RING_PAD;
      const px = fn(r, Math.atan2(dy, dx));
      const i = (y * TEX + x) * 4;
      d[i] = px[0]; d[i + 1] = px[1]; d[i + 2] = px[2]; d[i + 3] = px[3];
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

const rgb = (hex) => [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
const mixc = (a, b, t) => [
  Math.round(a[0] + (b[0] - a[0]) * t),
  Math.round(a[1] + (b[1] - a[1]) * t),
  Math.round(a[2] + (b[2] - a[2]) * t),
];
const band = (v, a, b) => Math.max(0, Math.min(1, (v - a) / (b - a)));

/**
 * Soft interior fill (kr-15: "~#7FC23D at 25-30% alpha").
 *
 * ROUND 2. The previous ramp put 0.19-0.32 in the interior AND a 0.36 shoulder
 * spread over 7% of the radius, and the critic read the whole thing as "a soft
 * white-green radial wash with no defined boundary — a lighting effect on the
 * terrain, not a UI element". The interior is now flat and low so the terrain
 * genuinely reads through it, and every scrap of contrast is spent on the
 * boundary instead.
 */
function makeRangeFillTexture() {
  const inner = rgb(HEX.rangeRing);
  return radialTexture((r) => {
    if (r > 1.002) return [0, 0, 0, 0];
    const a = 0.27 * (1 - band(r, 0.994, 1.001));
    return [inner[0], inner[1], inner[2], Math.round(Math.min(1, a) * 255)];
  });
}

/**
 * Additive rim: the "brighter ring edge" of kr-15 §5.6, and the part that has
 * to survive over both #F5D953 path and #4EAB02 grass.
 *
 * The band is deliberately NARROW. At a typical 9-unit range the disc is ~415
 * px across, so a 0.016-wide radial band is about 3.4 px — the bible's stated
 * edge weight. Widening it is what turned round 1's ring into a glow.
 */
function makeRangeEdgeTexture() {
  const edge = rgb(HEX.rangeRing);
  const hot = rgb(HEX.uiAcid);
  return radialTexture((r) => {
    // `r` is normalised so 1.0 IS the true range radius (RING_PAD folds the
    // soft outer falloff into the geometry, not into this ramp).
    const core = band(r, 0.9910, 0.9965) * (1 - band(r, 1.0035, 1.0090));
    const halo = band(r, 0.93, 0.99) * (1 - band(r, 1.01, 1.07)) * 0.14;
    const a = Math.min(1, core + (1 - core) * halo);
    const c = mixc(edge, hot, core);
    return [c[0], c[1], c[2], Math.round(a * 255)];
  });
}

/** Tight ring hugging the tower footprint so the selected tower is obvious. */
function makeSelectBaseTexture() {
  const c0 = rgb(HEX.selection);
  return radialTexture((r, th) => {
    const ring = band(r, 0.80, 0.9) * (1 - band(r, 0.9, 1.0));
    // Four dashes at the quadrants read as a targeting bracket, not a halo.
    const dash = 0.5 + 0.5 * Math.cos(th * 4);
    const a = ring * (0.35 + 0.65 * dash ** 3);
    return [c0[0], c0[1], c0[2], Math.round(Math.min(1, a) * 255)];
  });
}

/**
 * Expanding shockwave used by the build and upgrade moments. Round 1 ramped
 * 0.62 -> 0.9 -> 1.0, which is a 40%-wide gradient, i.e. a wash. A defined
 * leading edge with a short trailing skirt is what reads as an impact.
 */
function makeShockRingTexture() {
  return radialTexture((r) => {
    if (r > 1.001) return [0, 0, 0, 0];   // the quad's corners must be empty
    const lead = band(r, 0.80, 0.93) * (1 - band(r, 0.955, 1.0));
    const skirt = band(r, 0.42, 0.80) * (1 - band(r, 0.86, 1.0)) * 0.34;
    return [255, 255, 255, Math.round(Math.min(1, lead + (1 - lead) * skirt) * 255)];
  });
}

// ------------------------------------------------------------------ utils
const _v = new THREE.Vector3();
const distSq = (ax, az, bx, bz) => { const dx = bx - ax, dz = bz - az; return dx * dx + dz * dz; };
const angleDiff = (a, b) => { let d = (b - a) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; };
/** Overshoot ease — style bible §6: "nothing in this UI moves linearly". */
function easeOutBack(p) {
  const t = p - 1;
  return 1 + 2.70158 * t * t * t + 1.70158 * t * t;
}
