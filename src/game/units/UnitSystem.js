import * as THREE from 'three';
import { SwapList } from '../../core/Pool.js';
import { HEX, col, hpColor } from '../../core/Palette.js';
import { clamp, clamp01, rotateToward, smoothstep, Ease, TAU } from '../../core/MathUtils.js';
import { contactDiscGeometry, bladeArcGeometry } from './unitBuild.js';
import { unitModel, disposeModels, buildRallyBanner, barracksArchetype, UNIT_ARCHETYPES } from './unitDefs.js';

/**
 * Friendly ground units: barracks soldiers, spell conscripts, and the hero.
 *
 * OWNER: units agent.
 *
 * ===========================================================================
 * THE BLOCKING DUEL
 * ===========================================================================
 * Style bible §8.3: "This is the mechanic. If you get nothing else right, get
 * this right." Everything else in the game is a tower defense; the melee knot
 * on the path is what makes it Kingdom Rush. So the duel is not a damage
 * exchange with two idle loops on top — it is choreographed:
 *
 *   1. STATION, don't collide. A soldier that engages walks to a computed
 *      station on the *far* side of its enemy — between the enemy and the exit
 *      — at a spacing where the two weapons visibly cross. That is what makes
 *      a screenshot read as "these units are physically holding the lane"
 *      rather than "these units happen to be near each other".
 *   2. FACE EACH OTHER. Soldier yaw locks to the enemy; EnemySystem already
 *      turns a blocked enemy to face its blocker.
 *   3. WIND-UP / STRIKE / RECOVER / GUARD, on a per-unit clock whose phase is
 *      seeded from the unit. Two combatants are never in the same part of the
 *      cycle, so a frozen frame shows one striking and one recovering — an
 *      exchange, not a freeze-frame of two identical poses.
 *   4. REACT. A landed blow staggers; a blocked blow punches the shield
 *      forward and throws sparks. Death is a stagger, a backwards fall, and a
 *      sink — never a ragdoll (§6).
 *
 * A 1:1 lock is enforced through `enemy.blockedBy`, and heavy units need
 * `def.blockCost` soldiers *simultaneously in the duel state* before they halt
 * at all — which is what lets a troll walk through a thin line.
 *
 * ===========================================================================
 * DRAW-CALL SHAPE
 * ===========================================================================
 * CONTRACT §6 allows 350 draws for the whole frame. A unit is FIVE meshes —
 * legL / legR / torso / shieldArm / weaponArm — all vertex-coloured off one
 * shared material, all sharing per-archetype geometry (see unitDefs.js). No
 * unit casts a shadow-map shadow; instead every unit gets an instanced contact
 * ellipse (§3.2), and all health bars are two more instanced draws for the
 * entire army. Nine soldiers plus a hero is ~50 draws, not ~200.
 */

/**
 * THE BACK-TILT — style bible §1.2, and the single most important line in this
 * file for how a unit *looks*.
 *
 * Kingdom Rush draws its ground plane at ~53 degrees but its **characters at
 * near-elevation, 15-25 degrees**: "in every single reference image you see
 * enemies' faces and chests, never the tops of their heads." A literal 3D
 * humanoid standing upright under our 53-degree orthographic camera shows the
 * player its scalp and its shoulders, which is exactly the diorama read the
 * bible warns against.
 *
 * The bible's prescription for 2D is a billboard tilted ~30 degrees back toward
 * the camera. The 3D equivalent is to rotate the whole figure about the
 * camera's screen-horizontal axis (world X, since yaw is pinned to 0) so its
 * local up swings toward the view plane: the feet stay planted, the chest and
 * the face turn into view, and the silhouette goes from "blob seen from above"
 * to "character".
 *
 * A FULL billboard would be -53 degrees, which cancels the camera pitch exactly
 * and makes a unit a flat paper doll on the grass. -0.50 rad (-28.6 deg) leaves
 * ~24 degrees of apparent elevation — inside the bible's 15-25 band, so the
 * figure still sits in the world and still has a top, but you read its face and
 * its chest rather than its scalp. The sign matters and is easy to get
 * backwards: POSITIVE here tips the head toward the camera and makes the
 * foreshortening worse.
 */
const LEAN = -0.50;

/**
 * PRESENTATION YAW CLAMP — style bible §1.2, categorical: "in every single
 * reference image you see enemies' faces and chests, never the tops of their
 * heads" and never their backs. Round 1 drove `g.rotation.y` straight off the
 * gameplay heading, so the hero spent most of the battle captures showing the
 * camera its back.
 *
 * Kingdom Rush is 2D and solves this by only ever authoring left- and
 * right-facing sprites: a character that "walks away" is drawn as a mirrored
 * 3/4 front. `presentYaw()` is the 3D equivalent — gameplay keeps the true
 * heading, presentation folds it into a camera-facing cone. It is a PURE
 * function of the heading (no smoothed state) so the frame stays byte-identical
 * across runs, per CONTRACT §2.
 */
/**
 * ROUND 3: the cone was too wide. At 70 degrees off camera you are looking at a
 * unit's shoulder and its ear, and the critic reported the hero "frequently
 * shows us its back" — which is the one thing bible §1.2 forbids categorically.
 * A three-quarter view is 45 degrees; 0.78 rad (45 deg) is now the free band and
 * 0.92 rad (53 deg) the hard ceiling, so a unit ordered to walk directly away
 * from the camera still presents three-quarters of its chest and all of its
 * face. The gameplay heading is untouched — only presentation folds.
 */
const YAW_FREE = 0.78;   // 45 deg: below this, show the true heading
const YAW_MAX = 0.92;    // 53 deg: hard ceiling, reached only when facing away

function presentYaw(h) {
  let a = h % TAU;
  if (a > Math.PI) a -= TAU;
  if (a < -Math.PI) a += TAU;
  const m = Math.abs(a);
  if (m <= YAW_FREE) return a;
  const k = (YAW_MAX - YAW_FREE) / (Math.PI - YAW_FREE);
  return Math.sign(a) * (YAW_FREE + (m - YAW_FREE) * k);
}

/**
 * Lateral separation between adjacent rally slots, in world units. 2.05 units
 * is 48 px at the battle camera, wider than any soldier in the roster (the
 * widest, the paladin, measures 49 px including its tower shield) — so two
 * neighbours can never merge into one silhouette. See `_rallySlot`.
 */
const RALLY_SPREAD = 2.05;
const RALLY_LEASH = 8.0;       // how far a soldier will chase from its rally
const HERO_LEASH = 7.5;
const HERO_AGGRO = 5.0;
const MAX_SHADOWS = 48;
const MAX_BARS = 40;
const MAX_PIPS = 72;
const LIFE_PIPS = 12;

const HERO_ABILITIES = [
  {
    // 0.12 s of the duration is a crouch before the spin starts — bible §6
    // wants anticipation → release → recoil, and a spin that begins on frame
    // one has no weight at all.
    id: 'whirlwind', name: 'Whirlwind', cooldown: 9.0, duration: 0.84, wind: 0.12,
    radius: 3.1, damage: [58, 86], knock: 0.22,
    blurb: 'A spinning cleave that staggers everything around him.',
  },
  {
    id: 'warcry', name: "Aldric's Valour", cooldown: 17.0, duration: 0.9,
    radius: 8.0, heal: 0.34, buff: 1.45, buffTime: 6.0, blurb: 'Heals and enrages every nearby defender.',
  },
];

export class UnitSystem {
  constructor() {
    this.name = 'units';
    this.list = new SwapList();
    this.hero = null;
    this._spawnSeq = 0;
    this._touched = [];
    this._blocked = [];
    this._heroHome = null;
  }

  get count() { return this.list.length; }

  // ============================================================== lifecycle
  init(game) {
    this.game = game;
    this.rng = game.rng.fork(0x5041); // 'PA' — independent of tower/enemy rolls

    this.root = new THREE.Group();
    this.root.name = 'units';           // GBuffer treats this subtree as actors
    game.scene.add(this.root);

    this.fx = new THREE.Group();
    this.fx.name = 'unitsFx';
    this.fx.userData.ink = false;
    game.scene.add(this.fx);

    this.overlay = new THREE.Group();
    this.overlay.name = 'unitsOverlay';
    game.scene.add(this.overlay);

    // ---- one material for the entire army -------------------------------
    // Colour lives in the vertex stream, so a single stylised program covers
    // every archetype and every tier. Cloned (not constructed) so the
    // painterly light model on StylizedMaterial's prototype comes with it.
    // The rim is pushed well above the default: bible §2.2 asks for "a thin
    // bright rim" on actor silhouettes, and against the dark under-canopy grass
    // the navy tabards were sitting at almost the same value as the terrain
    // behind them. This is the cheapest change that makes friendlies pop.
    this.mat = game.materials.stylized({
      color: 0xffffff, roughness: 0.78, metalness: 0.04,   // white = identity for the vertex tint
      bands: 4, rim: 2.05, rimPower: 2.15, rimColor: HEX.sunWarm,
      terminator: 0.11, brush: 0.06, shadowTint: 0.40,
    }).clone();
    this.mat.vertexColors = true;
    this.mat.name = 'unitVertexColor';

    this._visualPool = new Map();   // arch -> array of parked rigs
    this._buildShadowBatch();
    this._buildBarBatch();
    this._buildLifePips();
    this._buildRallyMarker();
    this._buildWhirlFx();

    // ---- wiring ---------------------------------------------------------
    game.events.on('tower:built', ({ tower }) => {
      if (tower.family === 'barracks') this._initBarracks(tower);
    });
    game.events.on('tower:upgraded', ({ tower }) => {
      if (tower.family === 'barracks') this._refreshBarracks(tower);
    });
    game.events.on('tower:sold', ({ tower }) => {
      for (let i = this.list.length - 1; i >= 0; i--) {
        if (this.list.items[i].home === tower) this._despawn(this.list.items[i], i);
      }
      if (this.rallyOwner === tower) this._hideRally();
    });
    game.events.on('tower:selected', ({ tower }) => {
      if (tower && tower.family === 'barracks') this._showRally(tower);
      else this._hideRally();
    });
    // The hero is the one unit under continuous direct player control (§8.4).
    game.events.on('input:worldClicked', ({ x, z }) => this.moveHero(x, z));
    game.events.on('level:loaded', () => { this._heroHome = null; this.spawnHero(); });
  }

  clear() {
    for (const u of this.list.items) this._destroyVisual(u);
    this.list.clear();
    this.hero = null;
    this._touched.length = 0;
    for (const e of this._blocked) e.blockedBy = null;
    this._blocked.length = 0;
    this._hideRally();
  }

  dispose() {
    this.clear();
    this._visualPool?.clear();
    disposeModels();
    this.root?.parent?.remove(this.root);
    this.fx?.parent?.remove(this.fx);
    this.overlay?.parent?.remove(this.overlay);
  }

  // ============================================================== barracks
  _initBarracks(tower) {
    const path = this.game.world.mainPath;
    const proj = path.projectPoint(tower.x, tower.z);
    const p = path.pointAt(proj.distance);
    tower.rally = { x: p.x, z: p.z, d: proj.distance };
    tower.soldierSlots = [];
    this._refreshBarracks(tower);
  }

  _refreshBarracks(tower) {
    const want = tower.stats.soldiers ?? 3;
    const arch = barracksArchetype(tower.tier, tower.spec);
    let have = 0;
    for (const u of this.list.items) {
      if (u.home !== tower) continue;
      have++;
      u.maxHp = tower.stats.soldierHp;
      u.hp = Math.min(u.hp * 1.25, u.maxHp);
      u.damage = tower.stats.soldierDamage;
      u.armor = tower.stats.soldierArmor ?? 0;
      if (u.arch !== arch) this._reskin(u, arch);
    }
    for (let i = have; i < want; i++) this.spawnSoldier(tower, i);
  }

  /**
   * Rally re-issue (§8.3): the player chooses *where* the traffic jam happens.
   * Snapped to the lane when close to it, because a rally point off in the
   * grass is almost always a misclick.
   */
  setRally(tower, x, z) {
    if (!tower || tower.family !== 'barracks') return;
    const path = this.game.world.mainPath;
    const proj = path.projectPoint(x, z);
    const onPath = path.pointAt(proj.distance);
    const d = Math.hypot(onPath.x - x, onPath.z - z);
    const snap = d < 4.0;
    tower.rally = snap
      ? { x: onPath.x, z: onPath.z, d: proj.distance }
      : { x, z, d: proj.distance };
    const y = this.game.world.heightAt(tower.rally.x, tower.rally.z);
    this.game.vfx?.emit?.('rallyFlag', new THREE.Vector3(tower.rally.x, y, tower.rally.z));
    this._showRally(tower, 3.0);
    for (const u of this.list.items) if (u.home === tower && u.state === 'hold') u.state = 'return';
    this.game.events.emit('barracks:rally', { tower, rally: tower.rally });
  }

  // ============================================================== spawning
  /**
   * Where a soldier appears when it musters. A barracks is 4-6 units wide
   * (CONTRACT 5a), so spawning at `tower.x/z` puts the soldier *inside* the
   * building and the whole run-out is invisible. Step out to the wall on the
   * side the rally point is on.
   */
  _doorOf(tower, out) {
    const tx = tower.x ?? 0, tz = tower.z ?? 0;
    if (tower.doorX !== undefined) return out.set(tower.doorX, 0, tower.doorZ);
    const r = tower.rally;
    let dx = r ? r.x - tx : 0, dz = r ? r.z - tz : 1;
    const l = Math.hypot(dx, dz);
    if (l < 1e-3) { dx = 0; dz = 1; } else { dx /= l; dz /= l; }
    return out.set(tx + dx * 1.9, 0, tz + dz * 1.9);
  }

  /** @param {object} tower barracks (or a spell-provided stand-in) */
  spawnSoldier(tower, slot = 0) {
    const s = tower.stats;
    const arch = tower.archetype ?? barracksArchetype(tower.tier ?? 0, tower.spec ?? null);
    const u = this._makeUnit(arch, {
      kind: 'soldier', home: tower, slot,
      hp: s.soldierHp, damage: s.soldierDamage, armor: s.soldierArmor ?? 0,
      attackInterval: arch === 'barbarian' ? 1.15 : arch === 'militia' ? 1.05 : 0.95,
      speed: arch === 'barbarian' ? 4.0 : 3.7,
    });
    // Run out of the barracks door, not pop into existence at the rally point.
    const from = this._doorOf(tower, _v2);
    u.pos.set(from.x, 0, from.z);
    u.pos.y = this.game.world.heightAt(u.pos.x, u.pos.z);
    u.prevPos.copy(u.pos);
    const slotPos = this._rallySlot(u, _v1);
    u.heading = Math.atan2(slotPos.x - u.pos.x, slotPos.z - u.pos.z);
    u.state = 'spawning'; u.stateT = 0;
    this._buildVisual(u);
    this.list.add(u);
    return u;
  }

  /** Reinforcements spell (§8.5): two temporary blockers, dropped in. */
  spawnTempSoldiers(x, z, count, opts = {}) {
    const out = [];
    const home = {
      stats: {
        soldiers: count, soldierHp: opts.hp ?? 110, soldierDamage: opts.damage ?? [7, 12],
        soldierArmor: opts.armor ?? 0.1, respawn: Infinity,
      },
      rally: { x, z }, family: 'barracks', x, z, tier: 0, spec: null,
      archetype: opts.archetype ?? 'conscript', temporary: true,
    };
    const path = this.game.world.mainPath;
    const proj = path.projectPoint(x, z);
    home.rally.d = proj.distance;
    // The gold rune circle goes down FIRST (bible §7 lists summoning circles as
    // core vocabulary). Round 1's Reinforcements had two conscripts simply
    // exist next to the goblins, with no circle, no flash and no arrival pop —
    // it read as a bug rather than an ability.
    const gy = this.game.world.heightAt(x, z);
    // The circle has to ENCLOSE the arrival formation. Round 3 widened the
    // rally spread to 2.05 units to stop soldiers merging into one stripe, and
    // the old fixed 2.0-unit circle promptly ended up smaller than the pair of
    // conscripts standing in it — a summon telegraph that the summoned units
    // are standing outside of reads as two unrelated things happening at once.
    this.summonCircle(x, gy, z, 1.30 + (count - 1) * RALLY_SPREAD * 0.5 + 0.85);
    for (let i = 0; i < count; i++) {
      const u = this.spawnSoldier(home, i);
      u.temporary = true;
      u.life = opts.lifetime ?? 22;
      u.lifeMax = u.life;
      // Drop in from above rather than run out of a door there isn't.
      const slot = this._rallySlot(u, _v1);
      u.pos.set(slot.x, this.game.world.heightAt(slot.x, slot.z) + 4.6, slot.z);
      u.prevPos.copy(u.pos);
      u.state = 'dropping'; u.stateT = 0;
      u.dropFrom = u.pos.y;
      u.popT = 0;
      out.push(u);
    }
    return out;
  }

  /**
   * Scenario/debug helper: park one archetype at a spot, facing a fixed way,
   * so the critics can grade scale and silhouette side by side.
   */
  spawnShowcase(arch, x, z, heading = 0) {
    const home = {
      stats: { soldiers: 1, soldierHp: 220, soldierDamage: [9, 14], soldierArmor: 0.2, respawn: Infinity },
      rally: { x, z, d: 0 }, family: 'barracks', x, z, tier: 0, spec: null, archetype: arch,
    };
    const u = this.spawnSoldier(home, 0);
    u.showcase = true;
    u.pos.set(x, this.game.world.heightAt(x, z), z);
    u.prevPos.copy(u.pos);
    u.heading = heading; u.prevHeading = heading;
    u.state = 'hold'; u.stateT = 0;
    return u;
  }

  // ================================================================== hero
  spawnHero() {
    if (this.hero) return this.hero;
    const path = this.game.world.mainPath;
    if (!this._heroHome) {
      // Stand him where the lane is already interesting: two thirds along,
      // just off the path so he does not block the read of the road.
      const p = path.pointAt(path.length * 0.60);
      const t = path.tangentAt(path.length * 0.60);
      this._heroHome = { x: p.x - t.z * 2.6, z: p.z + t.x * 2.6 };
    }
    const u = this._makeUnit('hero', {
      kind: 'hero', home: null, slot: 0,
      hp: 940, damage: [26, 42], armor: 0.35,
      attackInterval: 0.82, speed: 4.5,
    });
    u.blockChance = 0.34;
    u.abilityCd = { whirlwind: 0, warcry: 0 };
    u.buffT = 0; u.buffMul = 1;
    u.pos.set(this._heroHome.x, 0, this._heroHome.z);
    u.pos.y = this.game.world.heightAt(u.pos.x, u.pos.z);
    u.prevPos.copy(u.pos);
    u.holdX = u.pos.x; u.holdZ = u.pos.z;
    u.heading = Math.PI;
    u.state = 'dropping'; u.stateT = 0;
    u.pos.y += 5.0; u.dropFrom = u.pos.y;
    this._buildVisual(u);
    this.list.add(u);
    this.hero = u;
    this.game.events.emit('hero:spawned', { hero: u, name: UNIT_ARCHETYPES.hero.name });
    return u;
  }

  /** Click-to-move. The hero is the only freely-commandable unit (§8.4). */
  moveHero(x, z) {
    const h = this.hero;
    if (!h || !h.alive) return false;
    h.holdX = x; h.holdZ = z;
    h.orderT = 0.6;
    if (h.state === 'hold' || h.state === 'return' || h.state === 'duel' || h.state === 'chase') {
      this._releaseTarget(h);
      h.state = 'return';
    }
    this.game.events.emit('hero:moved', { x, z });
    return true;
  }

  castHeroAbility(id) {
    const h = this.hero;
    const def = HERO_ABILITIES.find((a) => a.id === id);
    if (!h || !h.alive || !def || (h.abilityCd[id] ?? 0) > 0 || h.abilityT > 0) return false;
    h.abilityCd[id] = def.cooldown;
    h.abilityId = id;
    h.abilityT = def.duration;
    h.abilityFired = false;
    this.game.events.emit('hero:ability', { id, hero: h });
    return true;
  }

  /** Snapshot for the UI lane's hero portrait / ability bar. */
  heroState() {
    const h = this.hero;
    return {
      name: UNIT_ARCHETYPES.hero.name,
      alive: !!h?.alive,
      hp: h ? h.hp : 0,
      maxHp: h ? h.maxHp : 0,
      respawnIn: h && !h.alive ? Math.max(0, h.respawnT) : 0,
      abilities: HERO_ABILITIES.map((a) => ({
        id: a.id, name: a.name, blurb: a.blurb, cooldown: a.cooldown,
        remaining: h ? Math.max(0, h.abilityCd[a.id] ?? 0) : a.cooldown,
        frac: h ? 1 - clamp01((h.abilityCd[a.id] ?? 0) / a.cooldown) : 0,
      })),
    };
  }

  // =============================================================== the sim
  fixedUpdate(dt) {
    const items = this.list.items;

    for (let i = items.length - 1; i >= 0; i--) {
      const u = items[i];
      if (u.state === 'dying') { this._tickDying(u, dt, i); continue; }
      if (u.state === 'dead') { this._tickDead(u, dt, i); continue; }

      u.prevPos.copy(u.pos);
      u.prevHeading = u.heading;
      u.moving = 0;

      // decay reactions
      if (u.popT > 0) u.popT = Math.max(0, u.popT - dt);
      if (u.staggerT > 0) u.staggerT = Math.max(0, u.staggerT - dt * 3.6);
      if (u.blockT > 0) u.blockT = Math.max(0, u.blockT - dt * 3.4);
      if (u.orderT > 0) u.orderT -= dt;
      if (u.buffT > 0) { u.buffT -= dt; if (u.buffT <= 0) u.buffMul = 1; }
      if (u.temporary && u.life !== undefined) {
        u.life -= dt;
        if (u.life <= 0) { this.kill(u, 'expired'); continue; }
      }

      switch (u.state) {
        case 'spawning': this._tickSpawning(u, dt); break;
        case 'dropping': this._tickDropping(u, dt); break;
        default: this._tickActive(u, dt); break;
      }
    }

    if (this.hero) this._tickHeroAbilities(this.hero, dt);
    this._separate(dt);
    this._resolveBlocking();
    if (this.rallyT > 0) { this.rallyT -= dt; if (this.rallyT <= 0) this._hideRally(); }
    if (this.runeRing?.visible) {
      this.runeT += dt;
      if (this.runeT >= this.runeLife) this.runeRing.visible = false;
    }
  }

  // ---------------------------------------------------------- state ticks
  _tickSpawning(u, dt) {
    u.stateT += dt;
    const target = this._rallySlot(u, _v1);
    const dx = target.x - u.pos.x, dz = target.z - u.pos.z;
    const d = Math.hypot(dx, dz);
    if (u.stateT > 0.18 && d > 0.12) {
      this._move(u, dx / d, dz / d, dt, 1.25);
      u.heading = rotateToward(u.heading, Math.atan2(dx, dz), 10 * dt);
    }
    if (u.stateT >= 0.55) { u.state = 'return'; u.stateT = 0; }
  }

  _tickDropping(u, dt) {
    u.stateT += dt;
    const t = clamp01(u.stateT / 0.42);
    const gy = this.game.world.heightAt(u.pos.x, u.pos.z);
    u.pos.y = gy + (u.dropFrom - gy) * (1 - Ease.inQuad(t));
    if (t >= 1) {
      u.pos.y = gy;
      u.state = 'return'; u.stateT = 0;
      // Bible §6: everything overshoots. An arrival that lands at scale 1 has
      // no impact; this squashes and pops back over ~0.26 s, and throws a dust
      // ring at the feet so the ground registers the landing.
      u.popT = 0.26;
      // `buildPuff` is the dust-and-ring effect; there is no `dustRing` in the
      // vfx vocabulary and `emit` silently no-ops on an unknown head, so the
      // round-2 call next to this one had been doing nothing at all.
      this.game.vfx?.emit?.('buildPuff:unitLand', u.pos);
      if (u.kind === 'hero') this.game.vfx?.emit?.('summonFlash:heroLand', u.pos, { radius: 1.5 });
      this.game.renderer.addShake(u.kind === 'hero' ? 0.16 : 0.06);
      this.game.audio?.play?.('unitLand', { position: u.pos });
    }
  }

  _tickActive(u, dt) {
    this._acquireTarget(u);
    const t = u.target;

    if (t) {
      const station = this._duelStation(u, t, _v1);
      const dx = t.pos.x - u.pos.x, dz = t.pos.z - u.pos.z;
      const dEnemy = Math.hypot(dx, dz) || 1e-4;
      const gap = this._gapTo(u, t);

      // Always look at the thing you are fighting.
      u.heading = rotateToward(u.heading, Math.atan2(dx, dz), (u.state === 'duel' ? 11 : 8) * dt);

      const sx = station.x - u.pos.x, sz = station.z - u.pos.z;
      const dStation = Math.hypot(sx, sz);

      if (u.state !== 'duel') {
        u.state = 'chase';
        if (dStation > 0.10) this._move(u, sx / dStation, sz / dStation, dt, 1.0);
        if (dEnemy <= gap * 1.18) { u.state = 'duel'; u.stateT = 0; this._beginDuel(u); }
      } else {
        // In the duel: creep toward the station so the pair stays composed as
        // the enemy shuffles, but never charge through it.
        if (dStation > 0.16) this._move(u, sx / dStation, sz / dStation, dt, Math.min(1, dStation * 0.7));
        if (dEnemy > gap * 1.7) { u.state = 'chase'; }
        this._tickAttack(u, t, dt);
      }
      u.stateT += dt;
      return;
    }

    // No target: hold the line at the rally slot / hero hold point.
    const slot = u.kind === 'hero'
      ? _v1.set(u.holdX, 0, u.holdZ)
      : this._rallySlot(u, _v1);
    const dx = slot.x - u.pos.x, dz = slot.z - u.pos.z;
    const d = Math.hypot(dx, dz);
    if (d > 0.16) {
      u.state = 'return';
      this._move(u, dx / d, dz / d, dt, 1.0);
      u.heading = rotateToward(u.heading, Math.atan2(dx, dz), 8 * dt);
    } else {
      if (u.state !== 'hold') { u.state = 'hold'; u.stateT = 0; }
      u.stateT += dt;
      // Face the way the enemies will come from.
      if (!u.showcase) u.heading = rotateToward(u.heading, this._facingAtRally(u), 4 * dt);
    }
  }

  _beginDuel(u) {
    // Seeded, per-unit offset so a soldier and its enemy are never in the same
    // part of their cycles — that is what makes the pair read as an exchange.
    u.atkT = -(0.16 + u.phase * 0.30) * u.attackInterval;
    u.struck = true;
    this.game.audio?.play?.('meleeEngage', { position: u.pos });
  }

  _tickAttack(u, t, dt) {
    const I = u.attackInterval;
    u.atkT += dt;
    if (u.atkT >= I) { u.atkT -= I; u.struck = false; }
    const strikeAt = 0.36 * I;
    if (!u.struck && u.atkT >= strikeAt) {
      u.struck = true;
      if (!t.alive || t.dying) return;
      const roll = this.rng.range(u.damage[0], u.damage[1]) * u.buffMul;
      const dealt = this.game.enemies.damage(t, roll, 'physical', u);
      _v2.set((u.pos.x + t.pos.x) * 0.5, (u.pos.y + t.pos.y) * 0.5 + u.model.height * 0.48, (u.pos.z + t.pos.z) * 0.5);
      this.game.vfx?.emit?.('meleeHit:soldier', _v2);
      this.game.audio?.play?.('melee', { position: u.pos });
      void dealt;
    }
  }

  _tickDying(u, dt, i) {
    u.dieT += dt;
    if (u.dieT >= 1.15) {
      this._destroyVisual(u);
      if (u.kind === 'hero') {
        u.state = 'dead'; u.respawnT = 20;
      } else if (!u.temporary && u.home && this.game.towers.list.items.includes(u.home)) {
        u.state = 'dead'; u.respawnT = u.home.stats.respawn ?? 10;
      } else {
        this.list.removeAt(i);
        return true;
      }
    }
    return false;
  }

  _tickDead(u, dt, i) {
    u.respawnT -= dt;
    if (u.respawnT > 0) return;
    if (u.kind === 'hero') {
      u.pos.set(this._heroHome.x, 0, this._heroHome.z);
      u.pos.y = this.game.world.heightAt(u.pos.x, u.pos.z) + 5.0;
      u.dropFrom = u.pos.y;
      u.holdX = this._heroHome.x; u.holdZ = this._heroHome.z;
      u.prevPos.copy(u.pos);
      u.hp = u.maxHp; u.alive = true; u.dieT = 0;
      u.state = 'dropping'; u.stateT = 0;
      for (const k in u.abilityCd) u.abilityCd[k] = Math.min(u.abilityCd[k], 3);
      this._buildVisual(u);
      this.game.vfx?.emit?.('upgradeBurst:heroRespawn', u.pos);
      this.game.events.emit('hero:respawned', { hero: u });
      return;
    }
    if (!u.home || !this.game.towers.list.items.includes(u.home)) { this.list.removeAt(i); return; }
    const door = this._doorOf(u.home, _v2);
    u.pos.set(door.x, 0, door.z);
    u.pos.y = this.game.world.heightAt(u.pos.x, u.pos.z);
    u.prevPos.copy(u.pos);
    u.hp = u.maxHp; u.alive = true; u.dieT = 0;
    u.state = 'spawning'; u.stateT = 0;
    const slot = this._rallySlot(u, _v1);
    u.heading = Math.atan2(slot.x - u.pos.x, slot.z - u.pos.z);
    this._buildVisual(u);
    this.game.vfx?.emit?.('spawnPuff:soldier', u.pos);
  }

  // -------------------------------------------------------- hero abilities
  _tickHeroAbilities(h, dt) {
    for (const a of HERO_ABILITIES) if (h.abilityCd[a.id] > 0) h.abilityCd[a.id] -= dt;
    if (!h.alive) return;

    if (h.abilityT > 0) {
      h.abilityT -= dt;
      const def = HERO_ABILITIES.find((a) => a.id === h.abilityId);
      if (def && !h.abilityFired && h.abilityT <= def.duration * 0.55) {
        h.abilityFired = true;
        if (def.id === 'whirlwind') this._doWhirlwind(h, def);
        else this._doWarcry(h, def);
      }
      if (h.abilityT <= 0) { h.abilityId = null; h.abilityT = 0; }
      return;
    }

    // Auto-cast: a hero the player never micromanages must still look heroic.
    if (h.abilityCd.whirlwind <= 0) {
      let n = 0;
      for (const e of this.game.enemies.list.items) {
        if (!e.alive || e.dying || e.flying) continue;
        const dx = e.pos.x - h.pos.x, dz = e.pos.z - h.pos.z;
        if (dx * dx + dz * dz <= 9.6) n++;
      }
      if (n >= 2) { this.castHeroAbility('whirlwind'); return; }
    }
    if (h.abilityCd.warcry <= 0) {
      let hurt = h.hp < h.maxHp * 0.62 ? 1 : 0;
      for (const u of this.list.items) {
        if (u === h || !u.alive || u.kind !== 'soldier') continue;
        if (u.hp < u.maxHp * 0.7) {
          const dx = u.pos.x - h.pos.x, dz = u.pos.z - h.pos.z;
          if (dx * dx + dz * dz <= 64) hurt++;
        }
      }
      if (hurt >= 2) this.castHeroAbility('warcry');
    }
  }

  _doWhirlwind(h, def) {
    const hits = this.game.enemies.query(h.pos.x, h.pos.z, def.radius);
    for (const e of hits) {
      const dmg = this.rng.range(def.damage[0], def.damage[1]) * h.buffMul;
      const dealt = this.game.enemies.damage(e, dmg, 'physical', h);
      this.game.enemies.applyStatus(e, { type: 'stun', t: 0.45, key: 'whirlwind' });
      // Knockback: bible §6 puts a 3-6 px nudge on every hit reaction, and a
      // whirlwind that does not physically shove the ring back is just a
      // damage tick with a spin animation on top. 0.22 units = ~5 px.
      if (e.distance !== undefined) e.distance = Math.max(0.1, e.distance - (def.knock ?? 0.22));
      this.game.vfx?.emit?.('meleeHit:whirlwind', e.pos);
      if (dealt > 0) this.game.combat.spawnDamageNumber(e.pos, dealt, 'physical');
    }
    _v2.set(h.pos.x, h.pos.y + 0.9, h.pos.z);
    this.game.vfx?.emit?.('upgradeBurst:whirlwind', _v2, { radius: def.radius });
    // Dust thrown off the ground by the spin. `buildPuff` fires twelve puffs on
    // a ring plus chips plus an expanding ground decal, which is exactly the
    // "large readable blobs" vocabulary bible §7 asks for and is the difference
    // between an ultimate and a damage tick with a rotation on it.
    this.game.vfx?.emit?.('buildPuff:whirlwind', h.pos);
    this.game.renderer.addShake(0.2);
    this.game.audio?.play?.('heroWhirlwind', { position: h.pos });
  }

  _doWarcry(h, def) {
    const r2 = def.radius * def.radius;
    for (const u of this.list.items) {
      if (!u.alive) continue;
      const dx = u.pos.x - h.pos.x, dz = u.pos.z - h.pos.z;
      if (u !== h && dx * dx + dz * dz > r2) continue;
      u.hp = Math.min(u.maxHp, u.hp + u.maxHp * def.heal);
      u.buffMul = def.buff;
      u.buffT = def.buffTime;
      _v2.set(u.pos.x, u.pos.y + u.model.height * 0.7, u.pos.z);
      this.game.vfx?.emit?.('heal:warcry', _v2);
    }
    _v2.set(h.pos.x, h.pos.y + 1.2, h.pos.z);
    this.game.vfx?.emit?.('upgradeBurst:warcry', _v2, { radius: def.radius });
    this.game.audio?.play?.('heroWarcry', { position: h.pos });
  }

  // ------------------------------------------------------------- targeting
  _acquireTarget(u) {
    const anchor = u.kind === 'hero' ? _v3.set(u.holdX, 0, u.holdZ) : this._rallyPoint(u, _v3);
    const leash = u.kind === 'hero' ? HERO_LEASH : RALLY_LEASH;

    const t = u.target;
    if (t && t.alive && !t.dying) {
      const dx = t.pos.x - anchor.x, dz = t.pos.z - anchor.z;
      if (dx * dx + dz * dz < (leash * 1.35) * (leash * 1.35)) return;
    }
    this._releaseTarget(u);
    if (u.kind === 'hero' && u.orderT > 0) return;  // obeying a move order first

    // Furthest along the lane, so the line holds the leading edge of the wave.
    const range = u.kind === 'hero' ? HERO_AGGRO : leash;
    let best = null, bestD = -Infinity;
    for (const e of this.game.enemies.list.items) {
      if (!e.alive || e.dying || e.flying || !e.def.blockable) continue;
      // A 1:1 lock, `blockCost`:1 for heavies. Anything already fully engaged
      // is somebody else's problem — go find what is leaking past.
      if ((e._engN ?? 0) >= (e.def.blockCost ?? 1)) continue;
      const dx = e.pos.x - anchor.x, dz = e.pos.z - anchor.z;
      if (dx * dx + dz * dz > range * range) continue;
      if (e.distance > bestD) { bestD = e.distance; best = e; }
    }
    u.target = best;
    if (best) { best._engN = (best._engN ?? 0) + 1; u.state = 'chase'; }
  }

  _releaseTarget(u) {
    const t = u.target;
    if (t) {
      if (t.blockedBy === u) t.blockedBy = null;
      if (t._engN > 0) t._engN--;
    }
    u.target = null;
    if (u.state === 'duel' || u.state === 'chase') u.state = 'return';
  }

  _gapTo(u, e) {
    return u.model.duelGap + (e.def.radius ?? 0.45) * 1.25;
  }

  /**
   * Keep bodies out of each other. Without this the knot collapses into one
   * interpenetrating pile the moment three soldiers pick three enemies that
   * are walking abreast — and a pile is unreadable, which defeats the entire
   * point of the blocking mechanic. Cheap: at most a dozen friendly units.
   */
  _separate(dt) {
    const items = this.list.items;
    for (let i = 0; i < items.length; i++) {
      const a = items[i];
      if (!a.alive || a.state === 'dropping') continue;
      for (let j = i + 1; j < items.length; j++) {
        const b = items[j];
        if (!b.alive || b.state === 'dropping') continue;
        // 1.55x, not 1.05x: at 1.05 two neighbours can legally stand with a
        // 2 px gap between their silhouettes, which is how three soldiers
        // became one stripe. This is the hard floor under _rallySlot's spread.
        const rr = (a.model.radius + b.model.radius) * 1.55;
        let dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z;
        const d2 = dx * dx + dz * dz;
        if (d2 >= rr * rr) continue;
        const d = Math.sqrt(d2) || 1e-3;
        // Deterministic tie-break when two units land exactly on each other.
        if (d < 1e-3) { dx = a.phase - 0.5; dz = b.phase - 0.5; }
        const push = Math.min((rr - d) * 0.5, 2.6 * dt);
        const nx = dx / d, nz = dz / d;
        a.pos.x -= nx * push; a.pos.z -= nz * push;
        b.pos.x += nx * push; b.pos.z += nz * push;
      }
      // Never stand inside the thing you are duelling.
      const t = a.target;
      if (t && t.alive) {
        const gap = this._gapTo(a, t) * 0.72;
        const dx = a.pos.x - t.pos.x, dz = a.pos.z - t.pos.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < gap * gap && d2 > 1e-6) {
          const d = Math.sqrt(d2);
          const push = Math.min(gap - d, 3.4 * dt);
          a.pos.x += (dx / d) * push;
          a.pos.z += (dz / d) * push;
        }
      }
      a.pos.y = this.game.world.heightAt(a.pos.x, a.pos.z);
    }
  }

  /**
   * Where a blocker should stand: between its enemy and the exit, offset to a
   * free shoulder. Standing *in front* is the whole visual argument for
   * "these units are physically holding the lane".
   */
  _duelStation(u, e, out) {
    // A soldier that is actually swinging steps 0.3 units INTO its enemy, so
    // the engaged pair visibly detaches from the soldiers still holding the
    // line. That separation is what makes the 1:1 lock legible in a still.
    const gap = this._gapTo(u, e) - (u.state === 'duel' ? 0.30 : 0);
    let fx, fz;
    if (e.path) {
      const t = e.path.tangentAt(e.distance, _v4);
      fx = t.x; fz = t.z;
    } else {
      fx = u.pos.x - e.pos.x; fz = u.pos.z - e.pos.z;
      const l = Math.hypot(fx, fz) || 1; fx /= l; fz /= l;
    }
    // Fan out: units sharing a target take opposite shoulders, and units on
    // separate targets still stagger by slot so three duels are three readable
    // pairs rather than one smear. Widened in round 3 from 0.98/0.42 — at the
    // old spacing two soldiers on the same troll overlapped by a third of their
    // width and the "1:1 lock" that bible §8.3 calls the defining mechanic was
    // invisible in a still.
    const side = u.duelSide * 1.42 + (u.duelSide === 0 ? ((u.slot % 2) ? 0.78 : -0.78) : 0);
    out.set(
      e.pos.x + fx * gap - fz * side,
      0,
      e.pos.z + fz * gap + fx * side,
    );
    return out;
  }

  /**
   * A blocked enemy stops advancing (EnemySystem checks `blockedBy` before it
   * moves). Heavy units need `blockCost` soldiers actually *in* the duel, so a
   * troll shrugs past a two-man line — the counter-design that stops blocking
   * from being a universal answer (§8.3).
   */
  _resolveBlocking() {
    for (let i = 0; i < this._blocked.length; i++) this._blocked[i].blockedBy = null;
    this._blocked.length = 0;
    const touched = this._touched;
    for (let i = 0; i < touched.length; i++) { touched[i]._engN = 0; touched[i]._engDuel = 0; touched[i]._engFirst = null; }
    touched.length = 0;

    const tick = this.game.engine.tick;
    const items = this.list.items;
    for (let i = 0; i < items.length; i++) {
      const u = items[i];
      const t = u.target;
      if (!t || !u.alive) continue;
      if (t._engTick !== tick) {
        t._engTick = tick; t._engN = 0; t._engDuel = 0; t._engFirst = null;
        touched.push(t);
      }
      u.duelSide = t._engN === 0 ? 0 : (t._engN % 2 === 1 ? -1 : 1) * Math.ceil(t._engN / 2);
      t._engN++;
      if (u.state === 'duel') { t._engDuel++; if (!t._engFirst) t._engFirst = u; }
    }
    for (let i = 0; i < touched.length; i++) {
      const e = touched[i];
      const cost = e.def.blockCost ?? 1;
      if (e._engDuel >= cost && e._engFirst) { e.blockedBy = e._engFirst; this._blocked.push(e); }
    }
  }

  // ------------------------------------------------------------- formation
  _rallyPoint(u, out) {
    const r = u.home?.rally;
    if (r) return out.set(r.x, 0, r.z);
    return out.set(u.pos.x, 0, u.pos.z);
  }

  /**
   * FORMATION — round 3, and this is the second-biggest item in the lane.
   *
   * Bible §8.3: soldier blocking is *the* mechanic, and kr-12 draws its
   * blocking clumps as clearly separated 2-4 unit scrums you can count at a
   * glance. Round 2 used a 1.35-unit spread with a symmetric 0.72 depth arc and
   * the critic still measured three rallied soldiers as one 40x95 px blue-grey
   * stripe. Two reasons, and both had to be fixed:
   *
   *  1. NOT ENOUGH LATERAL ROOM. 1.35 units is 32 px, but a tier-3 soldier with
   *     a tower shield is ~30 px wide and the separation pass only guaranteed
   *     1.05x the sum of radii (~29 px). Two neighbours could legally stand
   *     with a 2 px gap. `SPREAD` is now 2.05 units (48 px) and `_separate`
   *     enforces 1.55x, so the minimum gap between any two friendlies is wider
   *     than either of them.
   *
   *  2. THE DEPTH ARC WAS SYMMETRIC, so slots 0 and 2 shared a Z and therefore
   *     shared a screen baseline — the exact condition under which two
   *     silhouettes read as one taller silhouette. The stagger now ALTERNATES:
   *     odd slots step 1.0 unit back (19 px up the screen), so no two soldiers
   *     in a three-man line stand on the same line at all.
   *
   * Lateral is along the path normal and depth along the tangent, so the line
   * always presents its broad side to the oncoming wave regardless of which way
   * the lane happens to run.
   */
  _rallySlot(u, out) {
    const r = u.home?.rally;
    if (!r) return out.set(u.pos.x, 0, u.pos.z);
    const n = u.home?.stats?.soldiers ?? 3;
    const path = this.game.world.mainPath;
    const d = r.d ?? path.projectPoint(r.x, r.z).distance;
    const t = path.tangentAt(d, _v4);
    const centred = u.slot - (n - 1) * 0.5;
    const off = centred * RALLY_SPREAD;
    const back = ((u.slot & 1) ? 1.00 : 0) + Math.abs(centred) * 0.22;
    return out.set(
      r.x - t.z * off + t.x * back,
      0,
      r.z + t.x * off + t.z * back,
    );
  }

  _facingAtRally(u) {
    if (u.kind === 'hero') return u.heading;
    const r = u.home?.rally;
    if (!r) return u.heading;
    const path = this.game.world.mainPath;
    const d = r.d ?? path.projectPoint(r.x, r.z).distance;
    const t = path.tangentAt(d, _v4);
    return Math.atan2(-t.x, -t.z);   // look back down the lane
  }

  _move(u, nx, nz, dt, scale = 1) {
    const sp = u.speed * scale * (u.staggerT > 0 ? 0.35 : 1);
    u.pos.x += nx * sp * dt;
    u.pos.z += nz * sp * dt;
    u.pos.y = this.game.world.heightAt(u.pos.x, u.pos.z);
    u.walkPhase += dt * (7.2 + sp * 0.85);
    u.moving = 1;
  }

  // ================================================================ damage
  /** Called by EnemySystem when an enemy lands a melee hit. */
  damageUnit(u, amount, source) {
    if (!u || !u.alive || u.state === 'dying') return;

    // Shield block: a real mitigation *and* the animation hook. Deterministic
    // off the system's own forked stream.
    const blocked = u.blockChance > 0 && this.rng.next() < u.blockChance;
    const armor = Math.min(0.9, u.armor ?? 0);
    const taken = amount * (1 - armor) * (blocked ? 0.25 : 1);
    u.hp -= taken;

    if (source) {
      u.hitDirX = u.pos.x - source.pos.x;
      u.hitDirZ = u.pos.z - source.pos.z;
      const l = Math.hypot(u.hitDirX, u.hitDirZ) || 1;
      u.hitDirX /= l; u.hitDirZ /= l;
    }
    if (blocked) {
      u.blockT = 1;
      _v2.set(u.pos.x, u.pos.y + u.model.height * 0.52, u.pos.z);
      if (source) { _v2.x += (source.pos.x - u.pos.x) * 0.35; _v2.z += (source.pos.z - u.pos.z) * 0.35; }
      this.game.vfx?.emit?.('impact:shieldBlock', _v2);
      this.game.audio?.play?.('shieldBlock', { position: u.pos });
    } else {
      u.staggerT = 1;
      _v2.set(u.pos.x, u.pos.y + u.model.height * 0.55, u.pos.z);
      this.game.vfx?.emit?.('meleeHit:onSoldier', _v2);
    }

    if (u.hp <= 0) this.kill(u, source);
  }

  kill(u, source) {
    if (!u.alive) return;
    u.hp = 0;
    u.alive = false;
    u.state = 'dying';
    u.dieT = 0;
    this._releaseTarget(u);
    u.target = null;
    _v2.set(u.pos.x, u.pos.y + 0.4, u.pos.z);
    this.game.vfx?.emit?.('buildPuff:unitDeath', _v2);
    if (u.kind === 'hero') {
      this.game.vfx?.emit?.('leak:heroDown', u.pos);
      this.game.renderer.addShake(0.24);
      this.game.events.emit('hero:died', { hero: u, source });
    }
    this.game.events.emit('unit:died', { unit: u, source });
  }

  // =============================================================== visuals
  _makeUnit(arch, o) {
    const model = unitModel(arch);
    const u = {
      kind: o.kind, arch, model,
      home: o.home ?? null, slot: o.slot ?? 0,
      hp: o.hp, maxHp: o.hp,
      damage: o.damage, armor: o.armor ?? 0,
      blockChance: arch === 'barbarian' ? 0.12 : arch === 'paladin' ? 0.42 : arch === 'conscript' ? 0.18 : 0.30,
      attackInterval: o.attackInterval ?? 1.0,
      speed: o.speed ?? 3.7,
      alive: true, state: 'return', stateT: 0, dieT: 0, respawnT: 0,
      atkT: 0, struck: true, popT: 0, life: undefined, lifeMax: 0,
      staggerT: 0, blockT: 0, hitDirX: 0, hitDirZ: 1,
      orderT: 0, abilityT: 0, abilityId: null, abilityFired: false,
      abilityCd: {}, buffT: 0, buffMul: 1,
      target: null, duelSide: 0,
      pos: new THREE.Vector3(), prevPos: new THREE.Vector3(),
      heading: 0, prevHeading: 0, moving: 0,
      walkPhase: 0, phase: 0,
      group: null, nodes: null, temporary: false,
    };
    u.phase = this.rng.next();
    u.walkPhase = u.phase * TAU;
    u.atkT = u.phase * u.attackInterval;
    this._spawnSeq++;
    return u;
  }

  _reskin(u, arch) {
    u.arch = arch;
    u.model = unitModel(arch);
    if (u.group) { this._destroyVisual(u); this._buildVisual(u); }
  }

  /**
   * POOLED RIGS (CONTRACT §5: "anything that can exist in quantity must be
   * pooled"). A barracks soldier respawns on a ~10 s timer and Reinforcements
   * summons two more on demand, so `_buildVisual` was running constantly and
   * allocating five fresh Object3Ds each time. Rigs now go back to a per-
   * archetype freelist on despawn and get re-posed on reuse; a late wave
   * recycles instead of feeding the GC.
   */
  _buildVisual(u) {
    const pool = this._visualPool.get(u.arch);
    const rig = pool && pool.length ? pool.pop() : this._makeRig(u.model);
    rig.obj.visible = true;
    rig.obj.position.copy(u.pos);
    rig.obj.rotation.x = LEAN;
    rig.g.rotation.set(0, presentYaw(u.heading), 0);
    rig.g.scale.setScalar(1);
    this.root.add(rig.obj);
    u.obj = rig.obj;
    u.group = rig.g;
    u.nodes = rig.nodes;
    u.rig = rig;
  }

  _makeRig(m) {
    // Two-level root: `obj` carries the world position and the fixed camera
    // lean (see LEAN); `g` carries heading and everything animated. Keeping the
    // lean OUTSIDE the yaw is what makes it a screen-space tilt rather than a
    // forward slouch that swings around with the unit's facing.
    const obj = new THREE.Group();
    obj.rotation.x = LEAN;
    const g = new THREE.Group();
    g.rotation.order = 'YXZ';
    obj.add(g);
    const nodes = {};
    for (const key of ['legL', 'legR', 'torso', 'armL', 'armR']) {
      const n = new THREE.Mesh(m.geo[key], this.mat);
      n.rotation.order = 'YXZ';
      n.frustumCulled = false;
      nodes[key] = n;
    }
    const P = m.pivots;
    nodes.legL.position.set(P.legL[0], P.legL[1], P.legL[2]);
    nodes.legR.position.set(P.legR[0], P.legR[1], P.legR[2]);
    nodes.torso.position.set(P.torso[0], P.torso[1], P.torso[2]);
    nodes.armL.position.set(P.armL[0] - P.torso[0], P.armL[1] - P.torso[1], P.armL[2] - P.torso[2]);
    nodes.armR.position.set(P.armR[0] - P.torso[0], P.armR[1] - P.torso[1], P.armR[2] - P.torso[2]);
    nodes.torso.add(nodes.armL, nodes.armR);
    g.add(nodes.legL, nodes.legR, nodes.torso);
    return { obj, g, nodes, arch: m.id };
  }

  _destroyVisual(u) {
    const rig = u.rig;
    if (rig) {
      rig.obj.parent?.remove(rig.obj);
      rig.obj.visible = false;
      let pool = this._visualPool.get(rig.arch);
      if (!pool) { pool = []; this._visualPool.set(rig.arch, pool); }
      if (pool.length < 12) pool.push(rig);
    } else if (u.obj) {
      u.obj.parent?.remove(u.obj);
    }
    u.obj = null; u.group = null; u.nodes = null; u.rig = null;
  }

  _despawn(u, i) {
    this._releaseTarget(u);
    this._destroyVisual(u);
    if (this.hero === u) this.hero = null;
    this.list.removeAt(i);
  }

  // ---------------------------------------------------- instanced overlays
  /**
   * CONTACT SHADOW + AO HALO — bible §3.2, checklist item 4 ("the single
   * cheapest, highest-impact effect"), and the round-1 blocker.
   *
   * Two things were wrong before. (1) The batch lived on LAYER 0 in the world
   * pass with `allowOverride = false`, which puts it on the G-buffer's skip
   * list; it was competing with the terrain's own depth and simply never
   * showed. Enemies have had a visible ellipse the whole time because theirs
   * sits on layer 1 in the overlay pass — so friendlies were pasted onto the
   * grass while the goblin 40 px away was glued to it. (2) The material was a
   * hand-rolled `MeshBasicMaterial` with an `allowOverride` escape hatch, which
   * CONTRACT §5 exists to prevent; it now comes from `game.materials.overlay()`
   * and is only cloned so the shared cache entry does not get `vertexColors`
   * forced on it.
   */
  _buildShadowBatch() {
    const geo = contactDiscGeometry(shadowInk(), 0.96, 24, 0.27, 0.40);
    const mat = this.game.materials.overlay({
      color: 0xffffff, opacity: 1, depthTest: true, side: THREE.DoubleSide,
    }).clone();
    mat.vertexColors = true;
    mat.needsUpdate = true;
    const im = new THREE.InstancedMesh(geo, mat, MAX_SHADOWS);
    im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    im.frustumCulled = false;
    im.renderOrder = -6;         // under every other overlay, over the terrain
    im.count = 0;
    im.layers.set(1);
    im.userData.ink = false;
    this.overlay.add(im);
    this.shadowBatch = im;
  }

  /**
   * Lifetime dial for summoned units (§8.5: reinforcements last ~20 s, and the
   * player has to be able to see that clock). Twelve pips around the contact
   * shadow, draining anticlockwise. Instanced, so the whole thing is one draw
   * however many temporaries are on the field.
   */
  _buildLifePips() {
    const g = new THREE.PlaneGeometry(1, 1);
    g.rotateX(-Math.PI / 2);
    const m = new THREE.InstancedMesh(g, this.game.materials.overlay({
      color: HEX.uiGoldLight, opacity: 0.95, depthTest: true, additive: true,
    }), MAX_PIPS);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.frustumCulled = false;
    m.renderOrder = -5;
    m.count = 0;
    m.layers.set(1);
    this.overlay.add(m);
    this.lifePips = m;
  }

  /**
   * WHIRLWIND (bible §6 anticipation→release→recoil, §7 "large readable
   * hard-edged blobs"). Round 1 spun the rig and drew a thin gold ground ring,
   * which communicated nothing. Two tapered blade-arc crescents ride the spin
   * at 0.5 and 0.75 of hero height and a dust ellipse expands off the feet.
   * Built once, parked invisible; it exists for 0.72 s at a time.
   */
  _buildWhirlFx() {
    const g = new THREE.Group();
    g.visible = false;
    const mkArc = (rIn, rOut) => {
      const mesh = new THREE.Mesh(
        bladeArcGeometry(rIn, rOut, 2.5, 26, HEX.holy, HEX.uiGoldDark),
        // NOT additive. Additive gold over the path (the brightest surface in
        // the frame) sums straight past the bloom threshold and the whole
        // ultimate becomes one white hole with the hero lost inside it. Bible
        // §7 wants "large, readable, HARD-EDGED blobs" on a 3-4 step ramp, and
        // that is a solid gold crescent with a dark trailing edge.
        (() => {
          const m = this.game.materials.overlay({
            color: 0xffffff, opacity: 1, depthTest: false,
          }).clone();
          m.vertexColors = true; m.needsUpdate = true;
          return m;
        })(),
      );
      mesh.frustumCulled = false;
      mesh.layers.set(1);
      mesh.renderOrder = 24;
      return mesh;
    };
    this.whirlArcHi = mkArc(1.35, 2.30);
    this.whirlArcLo = mkArc(1.05, 1.95);
    const dust = new THREE.Mesh(
      new THREE.RingGeometry(0.84, 1.0, 40),
      this.game.materials.overlay({ color: HEX.smokeLight, opacity: 0.5 }).clone(),
    );
    dust.rotation.x = -Math.PI / 2;
    dust.layers.set(1);
    dust.renderOrder = -4;
    dust.frustumCulled = false;
    this.whirlDust = dust;
    g.add(this.whirlArcHi, this.whirlArcLo, dust);
    this.overlay.add(g);
    this.whirlFx = g;
  }

  /**
   * SUMMONING CIRCLE (bible §7: "summoning circles — the gold rune circles in
   * kr-01, kr-02, kr-10" are core vocabulary). Reinforcements previously just
   * had two conscripts appear, which reads as a bug rather than an ability.
   */
  summonCircle(x, y, z, radius = 1.9) {
    if (!this.runeRing) {
      const g = new THREE.Group();
      // Hard gold lines, NOT additive. An additive disc on the path — the
      // brightest surface in the frame — feeds the bloom and turns the whole
      // target area into a white hole, which is the one thing a summon
      // telegraph must never do (same reasoning as the Rain of Fire ring).
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.88, 1.0, 48),
        this.game.materials.overlay({ color: HEX.uiGoldLight, opacity: 1 }).clone());
      const inner = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.50, 40),
        this.game.materials.overlay({ color: HEX.holy, opacity: 1 }).clone());
      const wash = new THREE.Mesh(new THREE.CircleGeometry(0.98, 36),
        this.game.materials.overlay({ color: HEX.uiGold, opacity: 1, additive: true }).clone());
      // Eight runes on the rim: the thing that makes it read as a *summon*
      // rather than a generic AoE decal.
      const runes = new THREE.Group();
      for (let i = 0; i < 8; i++) {
        const r = new THREE.Mesh(new THREE.PlaneGeometry(0.11, 0.26),
          this.game.materials.overlay({ color: HEX.uiGoldLight, opacity: 1 }).clone());
        const a = (i / 8) * TAU;
        r.position.set(Math.cos(a) * 0.70, Math.sin(a) * 0.70, 0.001);
        r.rotation.z = a;
        runes.add(r);
      }
      g.add(wash, inner, ring, runes);
      g.rotation.x = -Math.PI / 2;
      g.traverse((o) => { o.layers.set(1); o.renderOrder = -3; });
      g.userData.parts = [wash, inner, ring, ...runes.children];
      g.userData.spin = runes;
      this.fx.add(g);
      this.runeRing = g;
    }
    this.runeRing.position.set(x, y + 0.05, z);
    this.runeRing.userData.radius = radius;
    this.runeRing.visible = true;
    this.runeT = 0;
    // 1.55 s, not 0.82. The conscripts take 0.42 s to fall and then pop, and at
    // 0.82 s the circle was already 70% faded by the time they landed in it —
    // so the frame that grades the ability showed a ghost. It now holds at full
    // strength until they are on the ground and fades under them.
    this.runeLife = 1.55;
  }

  _buildBarBatch() {
    const geo = new THREE.PlaneGeometry(1, 1);
    const mk = (color, opacity, order) => {
      const m = new THREE.InstancedMesh(geo, this.game.materials.overlay({ color, opacity }).clone(), MAX_BARS);
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.frustumCulled = false;
      m.renderOrder = order;
      m.count = 0;
      m.layers.set(1);
      this.overlay.add(m);
      return m;
    };
    this.barTrack = mk(HEX.hpTrack, 0.88, 20);
    // White base: the fill's real colour is per-instance (see setColorAt).
    this.barFill = mk(0xffffff, 1, 21);
    // Per-instance colour so one draw covers the whole green→amber→red ramp.
    this.barFill.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_BARS * 3), 3);
    this.barFill.instanceColor.setUsage(THREE.DynamicDrawUsage);
  }

  // -------------------------------------------------------- rally markers
  _buildRallyMarker() {
    const g = new THREE.Group();
    g.name = 'rallyMarker';
    g.visible = false;
    this.rallyBanner = buildRallyBanner(this.mat);
    this.rallyBanner.userData.ink = true;
    const bannerPivot = new THREE.Group();
    bannerPivot.rotation.x = LEAN;          // same screen-elevation as the units
    // Camera-LEFT of the rally centre (the camera has no yaw, so -X is screen
    // left): parked on the rally point the banner disappears inside the soldier
    // clump, which is exactly what happened in round 1's units-rally capture.
    bannerPivot.position.x = -1.05;
    bannerPivot.add(this.rallyBanner);
    g.add(bannerPivot);

    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.86, 1.0, 48),
      this.game.materials.overlay({ color: HEX.allyBlue, opacity: 0.85, additive: true }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.scale.setScalar(1.25);
    ring.layers.set(1);
    const fill = new THREE.Mesh(
      new THREE.CircleGeometry(1, 40),
      this.game.materials.overlay({ color: HEX.allyBlue, opacity: 0.14, additive: true }),
    );
    fill.rotation.x = -Math.PI / 2;
    fill.scale.setScalar(1.25);
    fill.layers.set(1);
    g.add(ring, fill);

    // Dotted leash back to the barracks (§5.6).
    const N = 26;
    const pos = new Float32Array(N * 6 * 3);
    const dg = new THREE.BufferGeometry();
    dg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    // Team blue, not white: a white dotted line competes with the path, which
    // is the brightest surface in the frame by design (bible §2.2).
    const dashes = new THREE.Mesh(dg, this.game.materials.overlay({ color: HEX.allyBlue, opacity: 0.85 }));
    dashes.layers.set(1);
    dashes.frustumCulled = false;
    dashes.renderOrder = 3;
    this.rallyDashes = dashes;
    this._dashN = N;
    this.fx.add(dashes);
    dashes.visible = false;

    this.rallyMarker = g;
    this.rallyOwner = null;
    this.rallyT = 0;
    this.fx.add(g);
  }

  _showRally(tower, timed = 0) {
    if (!tower?.rally) return;
    const y = this.game.world.heightAt(tower.rally.x, tower.rally.z);
    this.rallyMarker.position.set(tower.rally.x, y + 0.02, tower.rally.z);
    this.rallyMarker.visible = true;
    this.rallyOwner = tower;
    this.rallyT = timed;
    this._layDashes(tower.x, tower.z, tower.rally.x - 1.05, tower.rally.z);
  }

  _hideRally() {
    if (!this.rallyMarker) return;
    this.rallyMarker.visible = false;
    this.rallyDashes.visible = false;
    this.rallyOwner = null;
    this.rallyT = 0;
  }

  _layDashes(x0, z0, x1, z1) {
    const N = this._dashN;
    const arr = this.rallyDashes.geometry.attributes.position.array;
    const dx = x1 - x0, dz = z1 - z0;
    const len = Math.hypot(dx, dz) || 1;
    const ux = dx / len, uz = dz / len;
    const px = -uz, pz = ux;
    const step = len / N;
    const half = Math.min(0.16, step * 0.34);
    const w = 0.075;
    let o = 0;
    for (let i = 0; i < N; i++) {
      const c = (i + 0.5) * step;
      const cx = x0 + ux * c, cz = z0 + uz * c;
      const y = this.game.world.heightAt(cx, cz) + 0.05;
      const ax = cx - ux * half, az = cz - uz * half;
      const bx = cx + ux * half, bz = cz + uz * half;
      const q = [
        ax + px * w, y, az + pz * w, bx + px * w, y, bz + pz * w, bx - px * w, y, bz - pz * w,
        ax + px * w, y, az + pz * w, bx - px * w, y, bz - pz * w, ax - px * w, y, az - pz * w,
      ];
      for (let k = 0; k < 18; k++) arr[o++] = q[k];
    }
    this.rallyDashes.geometry.attributes.position.needsUpdate = true;
    this.rallyDashes.geometry.computeBoundingSphere();
    this.rallyDashes.visible = true;
  }

  // ============================================================= animation
  render(alpha) {
    const cam = this.game.camera;
    const items = this.list.items;
    let ns = 0, nb = 0, np = 0;

    for (let i = 0; i < items.length; i++) {
      const u = items[i];
      const g = u.group;
      if (!g) continue;
      const o = u.obj;
      const m = u.model;
      const N = u.nodes;

      // --- root transform ------------------------------------------------
      if (u.state === 'dying') {
        o.position.copy(u.pos);
      } else {
        o.position.lerpVectors(u.prevPos, u.pos, alpha);
        // Gameplay heading in, camera-facing presentation yaw out (see
        // presentYaw): the unit never turns its back on the player.
        g.rotation.y = presentYaw(u.prevHeading + shortAngle(u.prevHeading, u.heading) * alpha);
      }

      let scale = 1;
      let rootTiltX = 0, rootTiltZ = 0;
      let bob = 0;

      if (u.state === 'dying') {
        // Stagger → fall backwards → lie → sink. Never a ragdoll (§6).
        const t = u.dieT;
        const stag = clamp01(t / 0.16);
        const fall = clamp01((t - 0.14) / 0.40);
        const sink = clamp01((t - 0.76) / 0.38);
        rootTiltX = -0.22 * stag - 1.34 * Ease.outCubic(fall);
        rootTiltZ = 0.24 * Ease.outQuad(fall) * (u.phase > 0.5 ? 1 : -1);
        o.position.y = u.pos.y - sink * (m.height * 0.85);
        o.position.x = u.pos.x + u.hitDirX * 0.32 * Ease.outQuad(clamp01(t / 0.34));
        o.position.z = u.pos.z + u.hitDirZ * 0.32 * Ease.outQuad(clamp01(t / 0.34));
        N.armL.rotation.x = 0.9 * fall;
        N.armR.rotation.x = -0.5 + 1.5 * fall;
        N.torso.rotation.x = 0.28 * fall;
        N.torso.rotation.y = 0;
        N.legL.rotation.x = -0.5 * fall; N.legR.rotation.x = -0.25 * fall;
        g.rotation.x = rootTiltX; g.rotation.z = rootTiltZ;
        g.scale.setScalar(1);
        continue;
      }

      if (u.state === 'spawning') {
        const t = clamp01(u.stateT / 0.34);
        scale = 0.42 + 0.58 * Ease.outPop(t);
      } else if (u.state === 'dropping') {
        const t = clamp01(u.stateT / 0.42);
        scale = 1;
        rootTiltX = -0.35 * (1 - t);
      } else if (u.popT > 0) {
        // Landing squash-and-pop (§6).
        const k = 1 - u.popT / 0.26;
        scale = 1 + Math.sin(k * Math.PI) * 0.16 * (k < 0.32 ? -1 : 1);
      }

      // --- locomotion ----------------------------------------------------
      const walking = (u.state === 'return' || u.state === 'chase' || u.state === 'spawning') && u.moving > 0;
      const stride = walking ? 0.82 : 0;
      const sw = Math.sin(u.walkPhase);
      bob = walking ? Math.abs(Math.sin(u.walkPhase)) * m.height * 0.045 : 0;

      let legLx = sw * stride, legRx = -sw * stride;
      let torsoX = walking ? 0.14 : 0.045;
      let torsoY = walking ? -sw * 0.16 : 0;
      let torsoZ = 0;
      let armLx = walking ? -sw * 0.32 : -0.10;
      let armRx = walking ? sw * 0.42 - 0.24 : -0.26;
      let armLz = 0, armRz = 0;
      let lunge = 0;

      // --- idle at the rally ---------------------------------------------
      if (u.state === 'hold' || (!walking && u.state !== 'duel')) {
        const br = Math.sin(u.stateT * 1.9 + u.phase * TAU) * 0.5 + 0.5;
        torsoX = 0.03 + br * 0.035;
        bob = br * m.height * 0.008;
        armLx = -0.12 - br * 0.05;
        armRx = -0.28 + br * 0.06;
      }

      // --- the duel cycle -------------------------------------------------
      if (u.state === 'duel') {
        const I = u.attackInterval;
        const p = clamp01(u.atkT / I);
        const a = duelPose(p);
        armRx = a.arm;
        armRz = a.armZ;
        torsoY = a.twist;
        torsoX = 0.05 + a.leanX;
        lunge = a.lunge * m.height * 0.14;
        armLx = -0.10 - a.twist * 0.5;
        legLx = a.stanceL; legRx = a.stanceR;
        bob = a.bob * m.height * 0.02;
      }

      // --- hero ability poses ---------------------------------------------
      if (u.abilityT > 0 && u.kind === 'hero') {
        const def = HERO_ABILITIES.find((x) => x.id === u.abilityId);
        const dur = def?.duration ?? 1;
        const t = 1 - clamp01(u.abilityT / dur);
        if (u.abilityId === 'whirlwind') {
          const wind = (def?.wind ?? 0.12) / dur;
          if (t < wind) {
            // ANTICIPATION: coil down and wind the blade back before anything
            // spins. 0.12 s of crouch is what gives the release its weight.
            const w = Ease.outQuad(t / wind);
            armRx = -0.30 - 0.85 * w; armRz = 0.55 * w; armLz = -0.25 * w;
            torsoX = 0.10 + 0.30 * w; torsoY = -0.55 * w;
            legLx = 0.30 * w; legRx = -0.34 * w;
            bob = -0.16 * w * m.height * 0.20;
            scale = 1;
          } else {
            const s = clamp01((t - wind) / (1 - wind));
            g.rotation.y += smoothstep(clamp01(s * 1.25)) * TAU * 2.2;
            armRx = 0.15; armRz = -1.42; armLz = 1.15;
            torsoX = 0.14; legLx = 0.26; legRx = -0.26;
            bob = Math.sin(s * Math.PI) * 0.20;
          }
        } else {
          const s = Math.sin(clamp01(t * 1.6) * Math.PI);
          armRx = -2.1 * s - 0.2; armRz = 0.25 * s;
          armLx = -0.9 * s; torsoX = -0.22 * s;
          bob = s * 0.10;
        }
      }

      // --- reactions ------------------------------------------------------
      if (u.staggerT > 0) {
        const s = Ease.outQuad(u.staggerT);
        torsoX -= 0.55 * s;
        torsoY += 0.24 * s * (u.phase > 0.5 ? 1 : -1);
        armLx += 0.35 * s;
        lunge -= 0.16 * s;
      }
      if (u.blockT > 0) {
        const b = Ease.outQuad(u.blockT);
        armLx -= 0.85 * b;
        armLz = -0.30 * b;
        torsoX -= 0.16 * b;
        torsoY += 0.16 * b;
      }

      // --- commit ----------------------------------------------------------
      N.legL.rotation.x = legLx;
      N.legR.rotation.x = legRx;
      N.torso.rotation.set(torsoX, torsoY, torsoZ);
      N.armL.rotation.set(armLx, 0, armLz);
      N.armR.rotation.set(armRx, 0, armRz);
      g.rotation.x = rootTiltX;
      g.rotation.z = rootTiltZ;
      g.scale.setScalar(scale);
      o.position.y += bob;
      if (lunge !== 0) {
        o.position.x += Math.sin(g.rotation.y) * lunge;
        o.position.z += Math.cos(g.rotation.y) * lunge;
      }

      // --- contact shadow + AO halo (bible §3.2, checklist item 4) ----------
      // The disc is ~3x the model radius across: the inner 42% is the hard
      // contact ellipse (roughly 80% of the foot width, per the bible) and the
      // rest is the AO fade, which lands at ~18 px at the battle camera. y is
      // lifted clear of terrain slope; the material is depth-tested but
      // depth-write-free so it never punches a hole in anything.
      if (ns < MAX_SHADOWS && u.state !== 'dropping') {
        const w = m.radius * 3.05 * scale;
        _mtx.makeScale(w, 1, w * 0.46);
        _mtx.setPosition(o.position.x, u.pos.y + 0.08, o.position.z + m.radius * 0.06);
        this.shadowBatch.setMatrixAt(ns++, _mtx);
      }

      // --- summon lifetime dial --------------------------------------------
      if (u.temporary && u.life !== undefined && u.lifeMax && u.alive && np + LIFE_PIPS <= MAX_PIPS) {
        const frac = clamp01(u.life / u.lifeMax);
        const lit = Math.ceil(frac * LIFE_PIPS);
        const rr = m.radius * 1.62;
        for (let k = 0; k < lit; k++) {
          const a = -(k / LIFE_PIPS) * TAU + Math.PI * 0.5;
          _pos.set(o.position.x + Math.cos(a) * rr, u.pos.y + 0.10,
            o.position.z + m.radius * 0.16 + Math.sin(a) * rr * 0.46);
          _q2.setFromAxisAngle(_up, -a);
          _scl.set(0.075, 1, 0.15);
          _mtx.compose(_pos, _q2, _scl);
          this.lifePips.setMatrixAt(np++, _mtx);
        }
      }

      // --- health bar (only when damaged — §4.2) ----------------------------
      if (nb < MAX_BARS && u.hp < u.maxHp - 0.01 && u.state !== 'dying') {
        const frac = clamp01(u.hp / u.maxHp);
        const isHero = u.kind === 'hero';
        // Bible §4.1: 32-46 px wide, 4-5 px tall. At 23.5 px/unit that is
        // 1.4-2.0 x ~0.19 world units. Round 1's 3.2 px bar was under spec.
        const w = isHero ? 2.00 : 1.55;
        const h = isHero ? 0.215 : 0.19;
        // The lean drops the head, so the bar tracks the leaned head height.
        const y = o.position.y + m.height * Math.cos(LEAN) + (isHero ? 0.55 : 0.40);
        _pos.set(o.position.x, y, o.position.z + m.height * Math.sin(LEAN) * 0.85);
        _scl.set(w, h, 1);
        _mtx.compose(_pos, cam.quaternion, _scl);
        this.barTrack.setMatrixAt(nb, _mtx);
        // Fill drains from the right, so it has to slide along the camera's
        // screen-right axis, not world X.
        _rv.set(1, 0, 0).applyQuaternion(cam.quaternion);
        const shift = (w * 0.86) * (1 - frac) * 0.5;
        _pos.x -= _rv.x * shift; _pos.y -= _rv.y * shift; _pos.z -= _rv.z * shift;
        _scl.set(w * 0.86 * frac, h * 0.58, 1);
        _mtx.compose(_pos, cam.quaternion, _scl);
        this.barFill.setMatrixAt(nb, _mtx);
        // Bible §2.1 specifies one health-bar ramp for the whole game —
        // #95FF4D → amber → #E03A2F — and no blue variant. Round 1 tinted
        // healthy allies team-blue, which is taste overriding the bible
        // (CONTRACT §8). Team identity is carried by the tabard and the shield,
        // where it belongs.
        _c.copy(col(hpColor(frac)));
        this.barFill.setColorAt(nb, _c);
        nb++;
      }
    }

    this.shadowBatch.count = ns;
    if (ns) this.shadowBatch.instanceMatrix.needsUpdate = true;
    this.lifePips.count = np;
    if (np) this.lifePips.instanceMatrix.needsUpdate = true;
    this.barTrack.count = nb;
    this.barFill.count = nb;
    if (nb) {
      this.barTrack.instanceMatrix.needsUpdate = true;
      this.barFill.instanceMatrix.needsUpdate = true;
      this.barFill.instanceColor.needsUpdate = true;
    }

    this._renderWhirl();
    this._renderRune();

    // Banner flutter — presentation only, seeded off the sim clock.
    if (this.rallyMarker?.visible) {
      const t = this.game.time();
      this.rallyBanner.rotation.y = Math.sin(t * 1.7) * 0.16;
      this.rallyMarker.scale.setScalar(1 + Math.sin(t * 2.6) * 0.012);
    }
  }

  /**
   * The whirlwind's actual read: two tapered gold crescents sweeping with the
   * spin at 0.5 and 0.75 of hero height, plus a low dust ellipse expanding off
   * the feet. Without these the ultimate was a thin ground ring and one spark.
   */
  _renderWhirl() {
    const h = this.hero;
    const on = !!(h && h.alive && h.abilityId === 'whirlwind' && h.abilityT > 0 && h.group);
    this.whirlFx.visible = on;
    if (!on) return;
    const def = HERO_ABILITIES[0];
    const t = 1 - clamp01(h.abilityT / def.duration);
    const wind = def.wind / def.duration;
    const s = clamp01((t - wind) / (1 - wind));
    const spin = smoothstep(clamp01(s * 1.25)) * TAU * 2.2;
    const ramp = Math.sin(clamp01(s * 1.12) * Math.PI);      // in and out
    const H = h.model.height;
    const g = this.whirlFx;
    g.position.set(h.obj.position.x, h.pos.y, h.obj.position.z);

    const setArc = (mesh, yFrac, phase, scale) => {
      mesh.position.y = H * yFrac * Math.cos(LEAN);
      mesh.position.z = -H * yFrac * Math.sin(LEAN) * 0.9;
      mesh.rotation.y = -spin + phase;
      mesh.scale.setScalar(scale * (0.72 + 0.28 * ramp));
      mesh.material.opacity = 0.20 + 0.68 * ramp;
    };
    setArc(this.whirlArcHi, 0.75, 0, 0.92);
    setArc(this.whirlArcLo, 0.50, 1.05, 1.06);

    const d = this.whirlDust;
    d.scale.setScalar(def.radius * (0.34 + 0.78 * Ease.outCubic(s)));
    d.material.opacity = 0.30 * (1 - s) * (s > 0.02 ? 1 : 0);
    d.position.y = 0.06;
  }

  /** Summoning-circle life: scale in over ~0.18 s, hold ~0.7 s, fade over 0.7 s. */
  _renderRune() {
    const g = this.runeRing;
    if (!g || !g.visible) return;
    const t = this.runeT;
    const k = Ease.outPop(clamp01(t / 0.18));
    const fade = 1 - clamp01((t - 0.80) / 0.70);
    g.scale.set(g.userData.radius * k, g.userData.radius * k, 1);
    g.userData.spin.rotation.z = t * 1.4;
    const parts = g.userData.parts;
    for (let i = 0; i < parts.length; i++) parts[i].material.opacity = fade * (i === 0 ? 0.12 : 0.92);
  }
}

/**
 * The attack cycle, as a pure function of normalised phase.
 *
 *   0.00–0.30  WIND-UP  weapon drives back, torso coils away, weight shifts back
 *   0.30–0.44  STRIKE   snap through, lunge forward, torso whips around
 *   0.44–0.78  RECOVER  settle back to guard
 *   0.78–1.00  GUARD    shield up, small breath
 *
 * Anticipation → release → recoil → settle, per style bible §6. The strike
 * window is deliberately ~3x shorter than the wind-up: that ratio is what makes
 * a swing read as *fast* even at 60 Hz.
 */
function duelPose(p) {
  let arm, twist, lunge, leanX, bob;
  if (p < 0.30) {
    const w = Ease.outQuad(p / 0.30);
    arm = -0.26 - 1.34 * w;
    twist = -0.40 * w;
    leanX = -0.11 * w;
    lunge = -0.16 * w;
    bob = -0.3 * w;
  } else if (p < 0.44) {
    const s = Ease.outQuint((p - 0.30) / 0.14);
    arm = -1.60 + 2.62 * s;
    twist = -0.40 + 0.92 * s;
    leanX = -0.11 + 0.40 * s;
    lunge = -0.16 + 1.16 * s;
    bob = -0.3 + 1.1 * s;
  } else if (p < 0.78) {
    const r = Ease.inOutQuad((p - 0.44) / 0.34);
    arm = 1.02 - 1.28 * r;
    twist = 0.52 - 0.52 * r;
    leanX = 0.29 - 0.29 * r;
    lunge = 1.0 - 1.0 * r;
    bob = 0.8 - 0.8 * r;
  } else {
    const b = Math.sin((p - 0.78) / 0.22 * Math.PI);
    arm = -0.26 - 0.06 * b;
    twist = 0.0;
    leanX = 0.02 * b;
    lunge = 0;
    bob = 0.25 * b;
  }
  // Feet stay planted and braced; the stance widens through the strike.
  const brace = clamp(lunge, -0.3, 1) * 0.30;
  return {
    arm, armZ: -0.12 + twist * 0.22, twist, lunge, leanX, bob,
    stanceL: 0.26 + brace, stanceR: -0.30 - brace * 0.5,
  };
}

/**
 * Bible §3.2: "shadow colour is never black — it is a desaturated,
 * hue-shifted-toward-blue-violet multiply". Same construction the enemy lane
 * uses for its contact discs, so both teams sit in the same shadow.
 */
function shadowInk() {
  const c = col(HEX.shadowTint).clone();
  c.setRGB(c.r * 0.14, c.g * 0.15, c.b * 0.26);
  return c.getHex(THREE.SRGBColorSpace);
}

function shortAngle(a, b) {
  let d = (b - a) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return d;
}

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _v4 = new THREE.Vector3();
const _rv = new THREE.Vector3();
const _pos = new THREE.Vector3();
const _scl = new THREE.Vector3();
const _mtx = new THREE.Matrix4();
const _c = new THREE.Color();
const _q2 = new THREE.Quaternion();
const _up = new THREE.Vector3(0, 1, 0);

export { HERO_ABILITIES, LEAN as UNIT_CAMERA_LEAN };
