import * as THREE from 'three';
import { HEX, col } from '../../core/Palette.js';
import { clamp01, Ease, TAU } from '../../core/MathUtils.js';

/**
 * The two universal player spells (style bible §8.5).
 *
 * OWNER: units/spells agent.
 *
 * RAIN OF FIRE is a *strike*, not an instant AoE tick: a telegraph ring flashes
 * on the ground, then meteors visibly fall in over ~0.6 s and each one lands
 * with its own impact. That read — "something is arriving" then "it hit" — is
 * what makes the spell feel like it costs something. The falling rocks are
 * pooled meshes (six of them, briefly); all the fire, smoke and dust comes from
 * `game.vfx.emit`, which is the vfx lane's vocabulary, not ours.
 *
 * REINFORCEMENTS drops two real conscripts (unitDefs' spear-and-buckler
 * archetype, deliberately a different silhouette from any barracks tier) with a
 * fall-in animation, and they block for real for their lifetime.
 */
export const SPELLS = {
  rainOfFire: {
    id: 'rainOfFire', name: 'Rain of Fire', cooldown: 14,
    radius: 4.2, damage: [70, 110], damageType: 'true', waves: 6,
    telegraph: 0.40, fallTime: 0.42, dropHeight: 8.5,
    blurb: 'Meteors batter an area.',
  },
  reinforcements: {
    id: 'reinforcements', name: 'Reinforcements', cooldown: 11,
    count: 2, hp: 115, damage: [7, 12], armor: 0.1, lifetime: 22,
    radius: 1.6,
    blurb: 'Two conscripts hold the line.',
  },
};

const MAX_METEORS = 10;

export class SpellSystem {
  constructor() {
    this.name = 'spells';
    this.cooldowns = { rainOfFire: 0, reinforcements: 0 };
    this.pending = null;   // spell id awaiting a ground click
    this.active = [];
    this._meteorFree = [];
  }

  init(game) {
    this.game = game;
    this.root = new THREE.Group();
    this.root.name = 'spellFx';
    game.scene.add(this.root);

    this.reticle = makeReticle(game);
    this.reticle.visible = false;
    game.scene.add(this.reticle);

    this.telegraph = makeTelegraph(game);
    this.telegraph.visible = false;
    game.scene.add(this.telegraph);

    // Pooled meteors: a handful of glowing rocks, alive for well under a
    // second. Allocating them per cast would be a GC sawtooth in a spell spam.
    const geo = new THREE.IcosahedronGeometry(0.56, 0);
    const mat = game.materials.stylized({
      color: HEX.fireSmoke, emissive: HEX.fireMid, emissiveIntensity: 0.85,
      roughness: 0.9, bands: 3, rim: 1.2, flat: true,
    });
    for (let i = 0; i < MAX_METEORS; i++) {
      const m = new THREE.Mesh(geo, mat);
      m.visible = false;
      m.frustumCulled = false;
      this.root.add(m);
      this._meteorFree.push(m);
    }
  }

  ready(id) { return (this.cooldowns[id] ?? 0) <= 0; }
  cooldownFrac(id) {
    const s = SPELLS[id];
    return s ? 1 - Math.max(0, this.cooldowns[id]) / s.cooldown : 1;
  }

  /** Enter targeting mode; the next ground click casts. */
  beginCast(id) {
    if (!this.ready(id)) { this.game.events.emit('spell:notReady', { id }); return false; }
    this.pending = id;
    this.reticle.visible = true;
    this.reticle.scale.setScalar(SPELLS[id].radius ?? 2.5);
    this.reticle.userData.setKind?.(id);
    this.game.events.emit('spell:targeting', { id });
    return true;
  }

  cancelCast() {
    this.pending = null;
    this.reticle.visible = false;
    this.game.events.emit('spell:cancelled', {});
  }

  castAt(x, z) {
    const id = this.pending;
    if (!id || !this.ready(id)) return false;
    this.pending = null;
    this.reticle.visible = false;
    this.cooldowns[id] = SPELLS[id].cooldown;

    const y = this.game.world.heightAt(x, z);
    if (id === 'rainOfFire') this._rainOfFire(x, y, z);
    else if (id === 'reinforcements') this._reinforcements(x, y, z);

    this.game.events.emit('spell:cast', { id, x, z });
    return true;
  }

  // -------------------------------------------------------- rain of fire
  _rainOfFire(x, y, z) {
    const s = SPELLS.rainOfFire;
    const rng = this.game.rng;

    // Telegraph first (§8.5: "a ground ring, then meteors falling in").
    this.telegraph.position.set(x, y + 0.06, z);
    this.telegraph.scale.setScalar(s.radius);
    this.telegraph.visible = true;
    this.active.push({ type: 'telegraph', t: 0, life: s.telegraph + s.fallTime + 0.5 });

    for (let i = 0; i < s.waves; i++) {
      // Spiral the impacts outward so the volley reads as a sweep across the
      // circle rather than six rocks landing in a random clump.
      const a = (i / s.waves) * TAU * 1.35 + rng.range(-0.2, 0.2);
      const r = s.radius * (0.18 + 0.72 * Math.sqrt((i + 0.4) / s.waves));
      const tx = x + Math.cos(a) * r;
      const tz = z + Math.sin(a) * r;
      const mesh = this._meteorFree.pop() ?? null;
      if (mesh) { mesh.visible = false; mesh.scale.setScalar(rng.range(0.85, 1.3)); }
      this.active.push({
        type: 'meteor', t: -s.telegraph - i * 0.075, fired: false,
        x: tx, y: this.game.world.heightAt(tx, tz), z: tz,
        fall: s.fallTime, h: s.dropHeight * rng.range(0.9, 1.1),
        lean: rng.range(-2.2, 2.2), leanZ: rng.range(-2.2, 2.2),
        spin: rng.range(-7, 7),
        radius: s.radius * 0.52,
        damage: rng.range(s.damage[0], s.damage[1]) / s.waves * 1.55,
        mesh, trailT: 0,
      });
    }
    this.game.vfx?.emit?.('rainOfFireTelegraph', new THREE.Vector3(x, y, z), { radius: s.radius });
    this.game.audio?.play?.('spellFire');
  }

  // ------------------------------------------------------ reinforcements
  /**
   * Bible §7 lists "summoning circles (the gold rune circles in kr-01, kr-02,
   * kr-10)" as core VFX vocabulary, and §6 wants an overshoot on arrival.
   * Round 1 had two conscripts simply appear next to the goblins with no
   * circle, no flash, no pop and no marker that they were temporary, which
   * read as a bug rather than an ability. The order now is: gold rune ellipse
   * scales in (UnitSystem.summonCircle, called from spawnTempSoldiers) →
   * conscripts fall in → landing squash-and-pop plus a dust ring at the feet →
   * a draining gold pip dial under each contact shadow for the 22 s lifetime.
   */
  _reinforcements(x, y, z) {
    const s = SPELLS.reinforcements;
    const units = this.game.units.spawnTempSoldiers(x, z, s.count, {
      hp: s.hp, damage: s.damage, armor: s.armor, lifetime: s.lifetime, archetype: 'conscript',
    });
    for (const u of units) this.active.push({ type: 'conscript', unit: u, t: 0, life: s.lifetime });

    const p = new THREE.Vector3(x, y, z);
    // NOTE: `emit` silently no-ops on an unknown effect head, so a typo here is
    // an invisible ability rather than a crash. Round 2 asked for `dustRing`,
    // which is not in the vfx vocabulary at all; the dust comes from
    // `buildPuff` (twelve radial puffs plus an expanding ground ring).
    this.game.vfx?.emit?.('spawnPuff:reinforce', p, { radius: s.radius * 1.3 });
    this.game.vfx?.emit?.('upgradeBurst:reinforce', p, { radius: s.radius });
    this.game.vfx?.emit?.('buildPuff:reinforce', p);
    this.game.renderer.addShake(0.10);
    this.game.audio?.play?.('spellReinforce');
  }

  // ------------------------------------------------------------ simulation
  fixedUpdate(dt) {
    for (const k in this.cooldowns) if (this.cooldowns[k] > 0) this.cooldowns[k] -= dt;

    for (let i = this.active.length - 1; i >= 0; i--) {
      const a = this.active[i];
      a.t += dt;

      if (a.type === 'meteor') {
        if (a.t < 0) continue;
        if (!a.fired) {
          // Falling: a lit rock plus an ember trail requested from the vfx lane.
          const k = clamp01(a.t / a.fall);
          if (a.mesh) {
            const yy = a.y + a.h * (1 - k * k);
            a.mesh.visible = true;
            a.mesh.position.set(a.x - a.lean * (1 - k) * 0.5, yy, a.z - a.leanZ * (1 - k) * 0.5);
            a.mesh.rotation.set(a.t * a.spin, a.t * a.spin * 0.7, 0);
            a.trailT += dt;
            if (a.trailT >= 0.028) {
              a.trailT = 0;
              _v.copy(a.mesh.position);
              this.game.vfx?.emit?.('muzzle:meteorTrail', _v, { yaw: 0 });
            }
          }
          if (a.t >= a.fall) {
            a.fired = true;
            _v.set(a.x, a.y, a.z);
            if (a.mesh) { a.mesh.visible = false; this._meteorFree.push(a.mesh); a.mesh = null; }
            for (const e of this.game.enemies.query(a.x, a.z, a.radius)) {
              const dealt = this.game.enemies.damage(e, a.damage, SPELLS.rainOfFire.damageType, 'rainOfFire');
              if (dealt > 0) this.game.combat.spawnDamageNumber(e.pos, dealt, 'true');
            }
            this.game.vfx?.emit?.('meteorImpact', _v, { radius: a.radius });
            this.game.renderer.addShake(0.22);
            this.game.audio?.play?.('explosion', { position: _v });
          }
        } else if (a.t > a.fall + 0.7) {
          this.active.splice(i, 1);
        }
        continue;
      }

      if (a.type === 'telegraph') {
        if (a.t >= a.life) { this.telegraph.visible = false; this.active.splice(i, 1); }
        continue;
      }

      if (a.type === 'conscript') {
        const u = a.unit;
        if (!u.alive && u.state !== 'dying') { this.active.splice(i, 1); continue; }
        if (a.t >= a.life) {
          // Time is up: they do not vanish, they fall like anyone else.
          this.game.units.kill(u, 'expired');
          u.home = null;
          this.active.splice(i, 1);
        }
      }
    }
  }

  /** Follow the cursor while a cast is pending. */
  updateReticle(x, z) {
    if (!this.pending) return;
    this.reticle.position.set(x, this.game.world.heightAt(x, z) + 0.06, z);
  }

  render() {
    if (!this.telegraph.visible && !this.reticle.visible) return;
    const t = this.game.time();
    if (this.telegraph.visible) {
      const pulse = 0.65 + 0.35 * Math.sin(t * 26);
      this.telegraph.userData.ring.material.opacity = 0.42 + 0.32 * pulse;
      this.telegraph.userData.inner.rotation.z = -t * 1.6;
    }
    if (this.reticle.visible) {
      this.reticle.userData.spin.rotation.z = t * 0.9;
      const k = 1 + Math.sin(t * 3.4) * 0.02;
      this.reticle.userData.spin.scale.setScalar(k);
    }
  }

  dispose() {
    this.reticle?.parent?.remove(this.reticle);
    this.telegraph?.parent?.remove(this.telegraph);
    this.root?.parent?.remove(this.root);
  }
}

// ---------------------------------------------------------------------------
function makeReticle(game) {
  const g = new THREE.Group();
  const spin = new THREE.Group();
  const outer = new THREE.Mesh(new THREE.RingGeometry(0.93, 1.0, 64),
    game.materials.overlay({ color: HEX.fireYellow, opacity: 0.95, additive: true }));
  const inner = new THREE.Mesh(new THREE.CircleGeometry(1, 64),
    game.materials.overlay({ color: HEX.fireMid, opacity: 0.14, additive: true }));
  // Four tick marks so the reticle reads as a targeting device, not a puddle.
  const ticks = new THREE.Group();
  for (let i = 0; i < 4; i++) {
    const tk = new THREE.Mesh(new THREE.PlaneGeometry(0.055, 0.30),
      game.materials.overlay({ color: HEX.fireCore, opacity: 0.9, additive: true }));
    tk.position.set(Math.cos(i * Math.PI / 2) * 1.06, Math.sin(i * Math.PI / 2) * 1.06, 0);
    tk.rotation.z = i * Math.PI / 2 + Math.PI / 2;
    tk.layers.set(1);
    ticks.add(tk);
  }
  spin.add(outer, ticks);
  g.add(inner, spin);
  g.rotation.x = -Math.PI / 2;
  g.traverse((o) => o.layers.set(1));
  g.userData.spin = spin;
  g.userData.setKind = (id) => {
    const c = col(id === 'reinforcements' ? HEX.allyBlue : HEX.fireYellow);
    outer.material = game.materials.overlay({
      color: id === 'reinforcements' ? HEX.allyBlue : HEX.fireYellow, opacity: 0.95, additive: true,
    });
    inner.material = game.materials.overlay({
      color: id === 'reinforcements' ? HEX.allyBlue : HEX.fireMid, opacity: 0.16, additive: true,
    });
    void c;
  };
  return g;
}

/**
 * The "incoming" ground ring that precedes the volley.
 *
 * Deliberately restrained: this sits on the brightest surface in the frame (the
 * path) and feeds the bloom pass. An additive disc at any real opacity turns
 * the whole target area into a white hole and you lose the enemies you were
 * aiming at — which is the one thing a targeting telegraph must never do.
 */
function makeTelegraph(game) {
  const g = new THREE.Group();
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.93, 1.0, 64),
    game.materials.overlay({ color: HEX.fireYellow, opacity: 0.8, additive: true }).clone());
  const inner = new THREE.Mesh(new THREE.RingGeometry(0.62, 0.68, 48),
    game.materials.overlay({ color: HEX.fireMid, opacity: 0.35, additive: true }));
  const wash = new THREE.Mesh(new THREE.CircleGeometry(0.98, 40),
    game.materials.overlay({ color: HEX.fireEdge, opacity: 0.10 }));
  const cross = new THREE.Group();
  for (let i = 0; i < 3; i++) {
    const b = new THREE.Mesh(new THREE.PlaneGeometry(1.94, 0.028),
      game.materials.overlay({ color: HEX.fireYellow, opacity: 0.18, additive: true }));
    b.rotation.z = (i / 3) * Math.PI;
    cross.add(b);
  }
  inner.add(cross);
  g.add(wash, inner, ring);
  g.rotation.x = -Math.PI / 2;
  g.traverse((o) => o.layers.set(1));
  g.userData.ring = ring;
  g.userData.inner = inner;
  void Ease;
  return g;
}

const _v = new THREE.Vector3();
