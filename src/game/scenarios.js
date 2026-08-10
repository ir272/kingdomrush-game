import { Phase } from './GameState.js';

/**
 * Named, reproducible game states for the screenshot harness.
 *
 * CONTRACT: a scenario must be deterministic — same seed in, same pixels out.
 * Use `game.rng` for any randomness, never Math.random. Register new scenarios
 * here so `__GAME__.listScenarios()` stays the discovery mechanism for critics.
 *
 * Every agent adding a feature should add the scenario that shows it off, or
 * the visual critics have no way to grade it.
 */
export function registerScenarios(game) {
  const S = game.scenarios;

  const resetLevel = async () => {
    game.enemies.clear();
    game.towers.clear();
    game.units.clear();
    game.combat.projectiles.clear();
    game.vfx.count = 0;
    game.spells.active.length = 0;
    await game.world.loadLevel(game.world.defaultLevelId);
    game.engine.elapsed = 0;
    game.engine.tick = 0;
  };

  /**
   * Refuse to hand a combat scenario to a critic unless combat is actually
   * visible in it.
   *
   * Rounds 1 and 2 of the actor critique were both graded on a `battle` frame
   * containing zero enemies — the towers had already cleared wave 1. Four
   * critics correctly reported "the frame is empty" and we burned a full pass
   * before anyone traced it to the scenario rather than the art. The harness
   * fails a red build loudly; it should fail an empty battle just as loudly.
   */
  const assertPopulated = (name, minEnemies = 12) => {
    const n = game.enemies.count;
    if (n < minEnemies) {
      throw new Error(
        `Scenario "${name}" is not a battle: ${n} enemies on screen, expected >= ${minEnemies}. `
        + 'Do not grade this frame — fix the scenario first.',
      );
    }
  };

  /** Bare terrain — grades the environment art with nothing on top of it. */
  S.set('empty', async () => {
    await resetLevel();
    game.state.setPhase(Phase.PREPARE);
  });

  /** Wide establishing shot of the whole level, no UI clutter. */
  S.set('level-overview', async () => {
    await resetLevel();
    game.renderer.cam.viewHeight = 52;
    game.renderer.cam.target.set(0, 0, 0);
    game.renderer.updateCamera(0, true);
  });

  /** One of each tower family at full tier — grades tower models. */
  S.set('towers-showcase', async () => {
    await resetLevel();
    game.state.gold = 99999;
    const fams = ['archer', 'barracks', 'mage', 'artillery'];
    const plots = game.world.plots;
    fams.forEach((f, i) => {
      const t = game.towers.build(plots[i * 3 % plots.length], f, { free: true });
      if (t) { t.tier = 2; t.stats = { ...t.stats }; game.towers.upgrade(t, null); }
    });
    game.engine.advance(1.5);
  });

  /**
   * Mid-battle: towers firing, enemies advancing, soldiers duelling.
   *
   * THIS FRAME IS THE PROJECT'S PRIMARY GRADING SHOT. Every blind A/B against a
   * real Kingdom Rush screenshot runs on it, so its job is to be representative
   * of a real mid-game moment — not of wave 1.
   *
   * It used to call `waves.callWave()` and advance 9s, which was wrong in a way
   * that silently poisoned two full rounds of critique: greenfields wave 1 is six
   * goblins, six upgraded towers shred them in under four seconds, and every
   * critic graded an empty island. Enemies are now placed directly, at wave-8
   * composition and durability, spread along the lane.
   *
   * `assertPopulated` below is the guard that stops that class of bug recurring.
   */
  S.set('battle', async (g, opts = {}) => {
    await resetLevel();
    game.state.gold = 99999;
    const plan = [
      ['archer', 0, 2], ['barracks', 3, 1], ['mage', 5, 2],
      ['artillery', 7, 1], ['archer', 9, 3], ['barracks', 11, 2],
      ['mage', 13, 1], ['archer', 14, 2],
    ];
    for (const [fam, plotIdx, tier] of plan) {
      const plot = game.world.plots[plotIdx % game.world.plots.length];
      const t = game.towers.build(plot, fam, { free: true });
      if (!t) continue;
      for (let k = 0; k < tier; k++) game.towers.upgrade(t, k === 2 ? null : undefined);
    }
    game.state.gold = opts.gold ?? 640;
    // Enemies are placed directly rather than spawned by the wave runner, so the
    // wave counter would otherwise read 0/5 over a lane full of orcs. The UI
    // critic caught this in every frame it graded.
    game.state.wave = opts.wave ?? 3;
    game.state.setPhase(Phase.BATTLE);

    // A wave-8-shaped field: a long ragged column with clumps, not a conga line.
    // Distances are fractions of lane length so this survives level edits.
    const L = game.world.mainPath.length;
    const COLUMN = [
      ['goblin', 0.06], ['goblin', 0.08], ['wolf', 0.10], ['goblin', 0.11],
      ['orc', 0.14], ['goblin', 0.15], ['shieldbearer', 0.18], ['orc', 0.19],
      ['goblin', 0.21], ['wolf', 0.23], ['wolf', 0.24], ['shaman', 0.27],
      ['orc', 0.29], ['goblin', 0.30], ['shieldbearer', 0.33], ['harpy', 0.35],
      ['goblin', 0.36], ['orc', 0.38], ['harpy', 0.40], ['goblin', 0.41],
      ['troll', 0.44], ['orc', 0.46], ['goblin', 0.47], ['shaman', 0.50],
      ['wolf', 0.52], ['goblin', 0.53], ['orc', 0.56], ['shieldbearer', 0.58],
      ['goblin', 0.60], ['harpy', 0.63],
    ];
    // Mid-game enemies are tanky enough to survive the frame; without this the
    // eight towers empty the lane again and we are back to grading a park.
    const hpScale = opts.hpScale ?? 5.5;
    for (const [type, frac] of COLUMN) {
      game.enemies.spawn(type, {
        distance: L * frac,
        lateral: game.rng.range(-1, 1) * 1.15,
        hpScale,
      });
    }
    // Short settle only: long enough for projectiles to be mid-flight, muzzle
    // flashes to be live and soldiers to have locked into duels; short enough
    // that the column is still a column.
    game.engine.advance(opts.warmup ?? 2.2);
    assertPopulated('battle');
  });

  /** Heavy combat with a boss and a full field — the stress/spectacle frame. */
  S.set('battle-heavy', async (g, opts = {}) => {
    await S.get('battle')(g, { warmup: 1.4, hpScale: 7 });
    const L = game.world.mainPath.length;
    for (let i = 0; i < 16; i++) {
      game.enemies.spawn(game.rng.pick(['goblin', 'orc', 'wolf', 'harpy', 'shieldbearer']), {
        distance: L * game.rng.range(0.05, 0.55), lateral: game.rng.range(-1, 1) * 1.3,
        hpScale: 7,
      });
    }
    game.enemies.spawn('troll', { distance: L * 0.30, hpScale: 7 });
    game.enemies.spawn('warlord', { distance: L * 0.20, hpScale: 7 });
    game.engine.advance(opts.warmup2 ?? 1.6);
    assertPopulated('battle-heavy', 24);
  });

  /** The tower build radial, open on a plot. */
  S.set('ui-build-menu', async () => {
    await resetLevel();
    game.state.gold = 500;
    const plot = game.world.plots[5];
    game.ui.openBuildMenu(plot);
    game.ui.update(0, game);
    game.engine.advance(0.5);
  });

  /** The upgrade panel on a tier-3 tower with both specialisations offered. */
  S.set('ui-upgrade-panel', async () => {
    await resetLevel();
    game.state.gold = 9999;
    const t = game.towers.build(game.world.plots[5], 'archer', { free: true });
    game.towers.upgrade(t); game.towers.upgrade(t);
    game.towers.select(t);
    game.ui.openUpgradePanel(t);
    game.ui.update(0, game);
    game.engine.advance(0.6);
  });

  /** Full HUD in a live battle — grades the UI as a whole composition. */
  S.set('ui-hud', async (g) => {
    await S.get('battle')(g, { warmup: 7 });
    game.spells.cooldowns.rainOfFire = 5;
    game.ui.update(0, game);
  });

  /** Spell impact frame — grades VFX at its loudest. */
  S.set('vfx-spell', async (g) => {
    await S.get('battle')(g, { warmup: 8 });
    game.spells.beginCast('rainOfFire');
    const target = game.enemies.list.items[0];
    if (target) game.spells.castAt(target.pos.x, target.pos.z);
    game.engine.advance(0.42);
  });

  /** Victory card. */
  S.set('ui-victory', async () => {
    await resetLevel();
    game.state.kills = 87; game.state.leaked = 0; game.state.goldEarned = 1240;
    game.state.score = 2310; game.state.lives = game.state.maxLives;
    game.state.setPhase(Phase.VICTORY);
  });

  /** Close-up on a single tower for model/material critique. */
  S.set('closeup-tower', async (g, opts = {}) => {
    await resetLevel();
    const fam = opts.family ?? 'mage';
    const t = game.towers.build(game.world.plots[5], fam, { free: true });
    game.towers.upgrade(t); game.towers.upgrade(t);
    game.towers.upgrade(t, null);
    game.renderer.cam.target.set(t.x, 1.4, t.z);
    game.renderer.cam.viewHeight = 13;
    game.renderer.cam.pitch = 0.42;
    game.renderer.updateCamera(0, true);
    game.engine.advance(1.2);
  });

  /**
   * Close-up on a knot of enemies for model/animation critique.
   *
   * WAVE C (enemy lane): this is one of the twelve frames the blind critics
   * grade and it was framing bare grass with a corner of one troll in it. Two
   * causes, both fixed here without touching the scenario's intent:
   *   - `cam.bounds` was left set, so the level clamp overrode the requested
   *     target and the knot slid off the top-left corner;
   *   - the camera was pinned to `list.items[2]` and the units then kept
   *     walking for the harness's own `--advance`, so the subject left frame.
   * The pack is now frozen after warm-up and the camera is centred on the
   * pack's own bounding box.
   */
  S.set('closeup-enemies', async () => {
    await resetLevel();
    const types = ['goblin', 'orc', 'wolf', 'shaman', 'troll'];
    const es = types.map((t, i) =>
      game.enemies.spawn(t, { distance: 9 + i * 1.7, lateral: (i % 2 ? 1 : -1) * 0.8 }));
    game.engine.advance(1.4);
    let cx = 0, cz = 0, n = 0;
    for (const e of es) { if (!e) continue; e.frozen = true; cx += e.pos.x; cz += e.pos.z; n++; }
    if (!n) return;
    game.renderer.cam.bounds = null;
    game.renderer.cam.minViewHeight = 4;
    game.renderer.cam.target.set(cx / n, 1.2, cz / n);
    game.renderer.cam.viewHeight = 15;
    game.renderer.updateCamera(0, true);
  });

  // ==========================================================================
  // ENEMY LANE — silhouette, scale, gait, hit/death and health-bar grading.
  // ==========================================================================

  /**
   * Lay a set of already-spawned enemies out in a straight LATERAL rank at one
   * depth, frozen mid-stride and turned three-quarters to camera.
   *
   * Round 1 strung the roster diagonally down the lane, so units overlapped,
   * each sat at a different depth (and therefore a different apparent size) and
   * half the frame was empty river. A ruler shot has to be a rank.
   */
  const rankUp = (list, slots) => {
    const yaw = game.renderer.cam.yaw;
    list.forEach((e, i) => {
      if (!e || !slots[i]) return;
      e.frozen = true;
      e.moveAmt = 1;
      e.walkPhase = 0.9 + i * 0.55;            // each caught at its own beat
      e.heading = yaw + 0.5;                    // consistent 3/4 presentation
      const { x, z } = slots[i];
      e.groundY = game.world.heightAt(x, z);
      e.pos.set(x, e.groundY + (e.flying ? e.flyHeight : 0), z);
      e.prevPos.copy(e.pos);
    });
  };

  /**
   * Slot positions for a ruler rank, evenly spaced in SCREEN X.
   *
   * Terrain, path and props are all regenerated per capture seed, so nothing
   * can be pinned to coordinates. The generated levels here are tight loops
   * with no long straight run, and open ground is full of trees, so the rank is
   * built by stepping a fixed distance in world X and then dropping each slot
   * onto the nearest point of the ROAD — the one surface guaranteed dry, flat
   * and clear of props. Under an orthographic camera depth does not change
   * apparent size, so following the road's own z costs the ruler nothing while
   * keeping every unit visible, separated and standing on something sensible.
   */
  const pathSlots = (count, step) => {
    const p = game.world.mainPath;
    const N = 420;
    const pts = [];
    for (let i = 0; i <= N; i++) pts.push(p.pointAt((i / N) * p.length));
    const near = (x) => pts.filter((q) => Math.abs(q.x - x) < 1.7);

    // Walk the rank left to right, and at every step pick the point on the road
    // nearest in Z TO THE PREVIOUS SLOT rather than nearest in X overall. These
    // levels are tight loops, so both arms of the loop sit at the same X and a
    // naive nearest-in-X pick ping-pongs between them.
    const chainFrom = (xc, startZ) => {
      const slots = [];
      let prevZ = startZ, jump = 0;
      for (let k = 0; k < count; k++) {
        const x = xc + (k - (count - 1) / 2) * step;
        const cand = near(x);
        if (!cand.length) return null;
        let bz = 0, bd = Infinity;
        for (const q of cand) {
          const e = Math.abs(q.z - prevZ);
          if (e < bd) { bd = e; bz = q.z; }
        }
        if (game.world.heightAt(x, bz) < 0.05) return null;
        if (k > 0 && bd > jump) jump = bd;
        slots.push({ x, z: bz });
        prevZ = bz;
      }
      return { slots, jump };
    };

    let best = null;
    for (let xc = -26; xc <= 26; xc += 0.5) {
      const x0 = xc - (count - 1) * step * 0.5;
      for (const start of near(x0)) {
        const r = chainFrom(xc, start.z);
        if (!r || r.jump > step * 1.25) continue;
        const score = r.jump + Math.abs(xc) * 0.02;
        if (!best || score < best.score) best = { slots: r.slots, cx: xc, score };
      }
    }
    if (best) return best;
    // last resort: straight along +X through the level centre
    const slots = [];
    for (let k = 0; k < count; k++) slots.push({ x: (k - (count - 1) / 2) * step, z: 0 });
    return { slots, cx: 0 };
  };

  /** Bounding box of a slot list, for framing. */
  const slotBounds = (slots) => {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const s2 of slots) {
      if (s2.x < x0) x0 = s2.x; if (s2.x > x1) x1 = s2.x;
      if (s2.z < z0) z0 = s2.z; if (s2.z > z1) z1 = s2.z;
    }
    return { x0, x1, z0, z1, cx: (x0 + x1) / 2, cz: (z0 + z1) / 2 };
  };

  /** The build plot nearest a point — so a ruler shot always has a tower in it. */
  const plotNear = (x, z) => {
    let best = game.world.plots[0], bd = Infinity;
    for (const q of game.world.plots) {
      const d = (q.x - x) ** 2 + (q.z - z) ** 2;
      if (d < bd) { bd = d; best = q; }
    }
    return best;
  };

  /**
   * The scale + silhouette ruler. Every non-boss type in the roster laid out
   * LATERALLY across the frame at even screen spacing, with an archer tower
   * inside the view frustum for the contract §5a 1:2.5 height check. If a
   * family is not nameable from its blob here, it fails bible §4.2.
   */
  S.set('enemies-lineup', async (g, opts = {}) => {
    await resetLevel();
    const types = opts.types ?? ['goblin', 'wolf', 'orc', 'shieldbearer', 'shaman', 'harpy', 'troll'];
    const es = types.map((t) => game.enemies.spawn(t, { distance: 6, lateral: 0 }));
    game.engine.advance(1.2);
    const run = pathSlots(types.length, 3.9);
    rankUp(es, run.slots);
    const bb = slotBounds(run.slots);
    // the archer tower goes on whichever plot is nearest the rank, so the
    // contract §5a 1:2.5 comparison is always available in the same PNG
    const plot = plotNear(bb.cx, bb.cz - 6);
    game.towers.build(plot, 'archer', { free: true });
    game.towers.select(null);
    // frame from the rank's own extent plus the tower, not from whichever unit
    // happens to be in the middle
    const x0 = Math.min(bb.x0, plot.x), x1 = Math.max(bb.x1, plot.x);
    const z0 = Math.min(bb.z0, plot.z), z1 = Math.max(bb.z1, plot.z);
    game.renderer.cam.bounds = null;
    game.renderer.cam.target.set((x0 + x1) / 2, 1.6, (z0 + z1) / 2);
    game.renderer.cam.viewHeight = Math.min(42, Math.max(24, (x1 - x0 + 10) * 9 / 16, (z1 - z0) * 1.3 + 14));
    game.renderer.updateCamera(0, true);
  });

  /**
   * The contract §5a ratio, directly measurable in one PNG: an artillery tower
   * and a goblin standing side by side at the SHIPPING camera (cameraHome,
   * untouched). Crop both, divide, compare against 2.5:1.
   */
  S.set('enemies-scale', async () => {
    await resetLevel();
    const es = [
      game.enemies.spawn('goblin', { distance: 6 }),
      game.enemies.spawn('orc', { distance: 6 }),
      game.enemies.spawn('troll', { distance: 6 }),
      game.enemies.spawn('warlord', { distance: 6 }),
    ];
    game.engine.advance(1.0);
    // WAVE C r3: the round-2 ruler put all three subjects at the same path
    // distance, which stacked them on the bridge and made every one of them
    // unmeasurable. They are now hand-placed on open grass with 5 world units
    // of clear air between them, so a critic can crop each one cleanly.
    const run = { slots: es.map((_, i) => ({ x: -9 + i * 6.0, z: 6 })) };
    rankUp(es, run.slots);
    const bb = slotBounds(run.slots);
    const plot = plotNear(bb.cx - 8, bb.cz);
    // built out to tier 3 (Big Bertha) — the tallest tower in the game, so the
    // ratio this frame reports is the worst case the contract has to survive
    const t = game.towers.build(plot, 'artillery', { free: true });
    if (t) { game.towers.upgrade(t); game.towers.upgrade(t); game.towers.upgrade(t, null); }
    game.towers.select(null);      // upgrading selects: keep the panel off the ruler
    game.ui?.update?.(0, game);
    game.engine.advance(0.3);                        // leave cameraHome alone
  });

  /** One enemy type, close, walking — the model/animation critique frame. */
  S.set('enemy-closeup', async (g, opts = {}) => {
    await resetLevel();
    const type = opts.type ?? 'goblin';
    const e = game.enemies.spawn(type, { distance: 10, lateral: 0 });
    game.engine.advance(opts.at ?? 1.7);
    game.renderer.cam.bounds = null;
    game.renderer.cam.minViewHeight = 4;
    game.renderer.cam.viewHeight = opts.view ?? Math.max(5.5, e.def.height * 1.6);
    // Pin the camera to the LIVE enemy: the harness's `--advance` runs after the
    // scenario returns, and round 1 walked the subject clean out of shot.
    game.enemies.focusOn(e, { y: e.def.height * 0.42, dz: -e.def.height * 0.26 });
    game.renderer.cam.target.set(e.pos.x, e.def.height * 0.42, e.pos.z - e.def.height * 0.26);
    game.renderer.updateCamera(0, true);
  });

  /** Every type, one per frame-width, as close as the model can be read. */
  S.set('enemy-portraits', async (g, opts = {}) => {
    await resetLevel();
    const types = opts.types ?? ['goblin', 'wolf', 'orc', 'shieldbearer', 'shaman', 'harpy'];
    const es = types.map((t) => game.enemies.spawn(t, { distance: 6 }));
    game.engine.advance(1.1);
    const run = pathSlots(types.length, 2.8);
    rankUp(es, run.slots);
    const bb = slotBounds(run.slots);
    game.renderer.cam.bounds = null;
    game.renderer.cam.minViewHeight = 4;
    game.renderer.cam.target.set(bb.cx, 1.3, bb.cz - 0.9);
    game.renderer.cam.viewHeight = Math.max(10.5, (bb.z1 - bb.z0) * 1.3 + 7);
    game.renderer.updateCamera(0, true);
  });

  /** A wave on the march at shipping framing — does the crowd read as an army? */
  S.set('enemies-march', async (g, opts = {}) => {
    await resetLevel();
    const roster = ['goblin', 'goblin', 'wolf', 'orc', 'goblin', 'shieldbearer', 'wolf', 'shaman', 'goblin', 'orc'];
    for (let i = 0; i < 22; i++) {
      game.enemies.spawn(roster[i % roster.length], {
        distance: 2 + i * 1.35, lateral: ((i % 3) - 1) * 0.75,
      });
    }
    game.enemies.spawn('troll', { distance: 12, lateral: 0.3 });
    game.enemies.spawn('harpy', { distance: 9 });
    game.enemies.spawn('harpy', { distance: 14, lateral: 1.4 });
    game.engine.advance(opts.warmup ?? 3.0);
  });

  /** Close on a marching knot — gait, limb swing and contact shadows. */
  S.set('enemies-gait', async (g) => {
    await S.get('enemies-march')(g, { warmup: 4.4 });
    const e = game.enemies.list.items.find((x) => x.type === 'orc') ?? game.enemies.list.items[0];
    game.renderer.cam.target.set(e.pos.x, 1.2, e.pos.z);
    game.renderer.cam.viewHeight = 15;
    game.renderer.updateCamera(0, true);
  });

  /** Staggered deaths: collapse, tumble, crumple, burst and a toppling elite. */
  S.set('enemies-death', async () => {
    await resetLevel();
    const plan = [
      ['goblin', 6.5, 'physical'], ['wolf', 9.0, 'physical'],
      ['orc', 11.5, 'physical'], ['shaman', 14.0, 'physical'],
      ['goblin', 16.0, 'magic'], ['shieldbearer', 18.5, 'physical'],
      ['harpy', 21.0, 'physical'], ['troll', 24.0, 'physical'],
    ];
    const es = plan.map(([t, d]) => game.enemies.spawn(t, { distance: d, lateral: 0 }));
    game.engine.advance(1.0);
    // kill in reverse with a beat between each, so the frame catches every
    // stage of the death at once: fresh topple, mid-fall, settle, sink.
    for (let i = es.length - 1; i >= 0; i--) {
      if (es[i]) game.enemies.damage(es[i], es[i].maxHp * 5, plan[i][2], null);
      game.engine.advance(0.17);
    }
    game.renderer.cam.bounds = null;
    const mid = es[4];
    game.renderer.cam.target.set(mid ? mid.pos.x : 0, 1.2, mid ? mid.pos.z : 0);
    game.renderer.cam.viewHeight = 22;
    game.renderer.updateCamera(0, true);
  });

  /** Damaged enemies: health bars, armour pips, poison and slow tints. */
  S.set('enemies-hp', async () => {
    await resetLevel();
    const types = ['goblin', 'orc', 'shieldbearer', 'shaman', 'troll', 'warlord'];
    const es = types.map((t, i) => game.enemies.spawn(t, { distance: 5 + i * 4.0, lateral: 0 }));
    game.engine.advance(1.2);
    es.forEach((e, i) => {
      if (!e) return;
      game.enemies.damage(e, e.maxHp * (0.15 + i * 0.13), 'true', null);
      if (i % 3 === 1) game.enemies.applyStatus(e, { type: 'slow', t: 20, amount: 0.4, key: 'demo' });
      if (i % 3 === 2) game.enemies.applyStatus(e, { type: 'dot', t: 20, dps: 0, key: 'demo' });
    });
    game.engine.advance(0.9);
    game.renderer.cam.bounds = null;
    const mid = es[2];
    game.renderer.cam.target.set(mid ? mid.pos.x : 0, 2, mid ? mid.pos.z : 0);
    game.renderer.cam.viewHeight = 26;
    game.renderer.updateCamera(0, true);
  });

  /** Flyers over the field. The detached ground shadow is the airborne cue. */
  S.set('enemies-flyers', async () => {
    await resetLevel();
    for (let i = 0; i < 5; i++) game.enemies.spawn('harpy', { distance: 5 + i * 4.5, lateral: (i % 3 - 1) * 1.8 });
    for (let i = 0; i < 6; i++) game.enemies.spawn('goblin', { distance: 6 + i * 2.6, lateral: (i % 2 ? 0.7 : -0.7) });
    game.engine.advance(3.0);
    const h = game.enemies.list.items.find((e) => e.flying);
    game.renderer.cam.bounds = null;
    game.renderer.cam.target.set(h ? h.pos.x : 0, 1.6, h ? h.pos.z : 0);
    game.renderer.cam.viewHeight = 22;
    game.renderer.updateCamera(0, true);
  });

  /** The boss, escorted, at battle framing — scale and weight. */
  S.set('enemies-boss', async () => {
    await resetLevel();
    game.enemies.spawn('warlord', { distance: 14, lateral: 0 });
    ['orc', 'shieldbearer', 'orc', 'goblin', 'goblin', 'troll'].forEach((t, i) =>
      game.enemies.spawn(t, { distance: 6 + i * 2.6, lateral: (i % 2 ? 1 : -1) * 1.0 }));
    game.engine.advance(2.6);
    const boss = game.enemies.list.items.find((e) => e.type === 'warlord');
    game.renderer.cam.target.set(boss.pos.x, 3.0, boss.pos.z);
    game.renderer.cam.viewHeight = 30;
    game.renderer.updateCamera(0, true);
  });

  /**
   * Perf frame: 50 enemies covering every non-boss type at once, plus the live
   * wave and six towers, inside the contract §6 draw budget. (The boss lives in
   * `battle-heavy`, which is the contract's own perf scenario.)
   */
  S.set('enemies-swarm', async (g, opts = {}) => {
    await S.get('battle')(g, { warmup: 3 });
    const roster = ['goblin', 'wolf', 'orc', 'shieldbearer', 'shaman', 'harpy', 'goblin', 'orc'];
    for (let i = 0; i < 48; i++) {
      game.enemies.spawn(roster[i % roster.length], {
        distance: 2 + (i * 0.84) % 30, lateral: ((i * 7) % 5 - 2) * 0.5,
      });
    }
    game.enemies.spawn('troll', { distance: 17 });
    game.enemies.spawn('troll', { distance: 24 });
    game.towers.select(null);      // `battle` leaves a tower selected
    game.ui?.update?.(0, game);
    game.engine.advance(opts.warmup ?? 3.0);
  });

  /**
   * The shipping composition WITH enemies in it, at cameraHome, camera
   * untouched. The shared `battle` scenario is the frame the contract names for
   * scale measurement, but on the current wave script it captures wave 1/5 with
   * ZERO enemies spawned, so there is nothing in it to measure. This is the
   * same board plus a live mixed wave until that is fixed upstream.
   */
  S.set('enemies-battle', async (g, opts = {}) => {
    await S.get('battle')(g, { warmup: 4 });
    const roster = ['goblin', 'wolf', 'goblin', 'orc', 'shieldbearer', 'goblin', 'shaman', 'wolf'];
    for (let i = 0; i < 16; i++) {
      game.enemies.spawn(roster[i % roster.length], {
        distance: 3 + i * 1.9, lateral: ((i % 3) - 1) * 0.8,
      });
    }
    game.enemies.spawn('troll', { distance: 21 });
    game.enemies.spawn('harpy', { distance: 12, lateral: 1.2 });
    game.enemies.spawn('harpy', { distance: 18, lateral: -1.4 });
    game.towers.select(null);      // `battle` leaves a tower selected
    game.ui?.update?.(0, game);
    game.engine.advance(opts.warmup ?? 2.5);
  });

  /**
   * FACES, at the size they actually have to work at.
   *
   * Two rounds of blind critique named "nothing in the game has a face" as the
   * dominant not-Kingdom-Rush tell, so wave C gave all eight types plus the
   * boss a real one. The claim is specifically that they read at 40-55 px, and
   * a 6x hero crop does not test that — this frame therefore ranks the whole
   * roster at the SHIPPING camera distance, close enough to fill the frame but
   * with the units at their true gameplay pixel size, all facing the viewer.
   */
  S.set('enemies-faces', async (g, opts = {}) => {
    await resetLevel();
    const types = opts.types ?? ['goblin', 'orc', 'shieldbearer', 'shaman', 'harpy', 'wolf', 'troll'];
    const es = types.map((t) => game.enemies.spawn(t, { distance: 6 }));
    game.engine.advance(1.3);
    const run = pathSlots(types.length, 3.2);
    rankUp(es, run.slots);
    const bb = slotBounds(run.slots);
    game.renderer.cam.bounds = null;
    game.renderer.cam.minViewHeight = 4;
    game.renderer.cam.target.set(bb.cx, 1.4, bb.cz - 0.6);
    game.renderer.cam.viewHeight = 18;
    game.renderer.updateCamera(0, true);
  });

  /**
   * The CLOT. Wave B: "three enemies together become mud — a shaman renders on
   * top of a troll's head, contact shadows merge into one grey smear wider than
   * any actor". This is that worst case on purpose: eight bodies of six types
   * inside three world units, at battle zoom. Every actor must still be
   * countable, every contact shadow must still have its own dark core, and no
   * short unit may draw in front of a tall one that is standing in front of it.
   */
  S.set('enemies-clot', async () => {
    await resetLevel();
    const pack = [
      ['troll', 0.0, 0.0], ['shaman', 1.5, 0.9], ['goblin', 1.1, -0.9],
      ['orc', 2.6, -0.3], ['shieldbearer', 3.4, 0.8], ['wolf', 2.2, 1.2],
      ['goblin', 4.0, -0.8], ['orc', 4.6, 0.5],
    ];
    const base = 12;
    const es = pack.map(([t, d, l]) => game.enemies.spawn(t, { distance: base + d, lateral: l }));
    game.engine.advance(1.6);
    for (const e of es) if (e) e.frozen = true;
    const mid = es[0];
    game.renderer.cam.bounds = null;
    game.renderer.cam.target.set(mid.pos.x + 1.5, 1.2, mid.pos.z);
    game.renderer.cam.viewHeight = 20;
    game.renderer.updateCamera(0, true);
  });

  // ==========================================================================
  // RENDER LANE — scenarios that grade the renderer itself.
  // ==========================================================================

  /**
   * Everything the ink pass has to get right in one frame: actors of four
   * different families overlapping each other and overlapping terrain, at the
   * shipping zoom. Outlines must appear on towers/enemies/units/props and must
   * be completely absent on grass and path.
   */
  S.set('render-ink', async (g) => {
    await S.get('battle')(g, { warmup: 6 });
    game.renderer.cam.target.set(2, 0, 2);
    game.renderer.cam.viewHeight = 26;
    game.renderer.updateCamera(0, true);
  });

  /** Ink pass debug channels. opts.view: mask | ao | edge | normal | ink */
  S.set('render-debug', async (g, opts = {}) => {
    await S.get('battle')(g, { warmup: 6 });
    game.renderer.cam.target.set(2, 0, 2);
    game.renderer.cam.viewHeight = 26;
    game.renderer.updateCamera(0, true);
    game.post?.setDebug(opts.view ?? 'edge');
  });

  /**
   * Material study: one tower close enough that the terminator break, the
   * warm-to-cool shadow ramp and the brush texture are all legible.
   */
  S.set('render-surface', async () => {
    await resetLevel();
    const t = game.towers.build(game.world.plots[5], 'archer', { free: true });
    game.towers.upgrade(t); game.towers.upgrade(t);
    game.renderer.cam.target.set(t.x, 1.5, t.z);
    game.renderer.cam.viewHeight = 9;
    game.renderer.updateCamera(0, true);
    game.engine.advance(1.0);
  });

  /**
   * Contact-shadow study: props and towers on open ground with nothing else
   * competing. If objects look like stickers, this frame shows it.
   */
  S.set('render-contact', async () => {
    await resetLevel();
    const fams = ['archer', 'barracks', 'mage', 'artillery'];
    fams.forEach((f, i) => {
      const plot = game.world.plots[(i * 3 + 1) % game.world.plots.length];
      const t = game.towers.build(plot, f, { free: true });
      if (t) { game.towers.upgrade(t); game.towers.upgrade(t); }
    });
    game.renderer.cam.viewHeight = 30;
    game.renderer.cam.target.set(-2, 0, 0);
    game.renderer.updateCamera(0, true);
    game.engine.advance(1.2);
  });

  // ==========================================================================
  // UNITS LANE — soldiers, the blocking duel, the hero, spells.
  // ==========================================================================

  /**
   * Barracks on whichever free plot is closest to a point `frac` of the way
   * along the lane, rallied onto the lane there. Picking plots by index puts
   * the tower up on the mesa half a map away from its rally point, and the
   * soldiers spend the whole scenario jogging instead of fighting.
   */
  /**
   * Shut every world-anchored UI panel.
   *
   * `towers.build`/`towers.select` raise the upgrade panel, and nothing in
   * `resetLevel` puts it back down — so a barracks scenario leaves a 260x230 px
   * card sitting over the subject of the NEXT shot in the manifest as well as
   * its own. In wave B that panel occluded four of the twelve frames the blind
   * critics graded. Until the UI lane closes it on teardown (filed as
   * NEEDS-ui), every units scenario ends with this.
   */
  const _closeUI = () => {
    game.ui?.closeUpgradePanel?.();
    game.ui?.closeBuildMenu?.();
    game.towers?.select?.(null);
  };

  /**
   * Pick the point on the lane, within a window around `frac`, where the path
   * runs most ACROSS the screen.
   *
   * This is a composition fix, not a cosmetic one. The camera has no yaw, so a
   * rally line is laid out along the path normal: on a lane running up-down the
   * screen the three soldiers stack into a vertical column, which is exactly the
   * "unreadable stripe" the round-2 critic measured. On a lane running left-right
   * the same three soldiers spread across 100 px of screen width and you can
   * count them instantly — the composition of kr-12. Every duel scenario now
   * aims at the most lateral stretch it can find near where it wanted to be.
   */
  const _lateralFrac = (frac, window = 0.18) => {
    const path = game.world.mainPath;
    let best = frac, bestS = -1e9;
    for (let i = -14; i <= 14; i++) {
      const f = frac + (i / 14) * window;
      if (f < 0.06 || f > 0.94) continue;
      const d = path.length * f;
      const p = path.pointAt(d);
      const t = path.tangentAt(d);
      // |t.x| is how much of the tangent is screen-horizontal. Bias slightly
      // toward the requested frac so the pick stays stable under level edits.
      let s = Math.abs(t.x) - Math.abs(f - frac) * 0.35;
      // ...but reject a CHOKE. The most lateral stretch of greenfields is the
      // bridge, and a bridge is 4 units wide while a three-man line needs 4.1 —
      // so the "spread out" fix produced a line that could not spread and the
      // duel went straight back to being one blob. A crossing gives itself away
      // by the ground falling off sharply either side of the lane.
      const y0 = game.world.heightAt(p.x, p.z);
      const dropL = y0 - game.world.heightAt(p.x - t.z * 3.4, p.z + t.x * 3.4);
      const dropR = y0 - game.world.heightAt(p.x + t.z * 3.4, p.z - t.x * 3.4);
      if (Math.max(dropL, dropR) > 0.75) s -= 10;
      if (s > bestS) { bestS = s; best = f; }
    }
    return best;
  };

  const _barracksNear = (frac, tier = 0, spec = null) => {
    const path = game.world.mainPath;
    const d = path.length * frac;
    const p = path.pointAt(d);
    let best = null, bd = Infinity;
    for (const pl of game.world.plots) {
      if (pl.tower) continue;
      const dd = Math.hypot(pl.x - p.x, pl.z - p.z);
      if (dd < bd) { bd = dd; best = pl; }
    }
    game.state.gold = 99999;
    const t = best && game.towers.build(best, 'barracks', { free: true });
    if (!t) return { t: null, p, d };
    for (let k = 0; k < tier; k++) game.towers.upgrade(t, k === 2 ? spec : undefined);
    game.units.setRally(t, p.x, p.z);
    return { t, p, d };
  };

  /** Spawn a knot of ground enemies just up-lane of a distance marker. */
  const _feedLane = (types, atD, gap = 1.7) => {
    types.forEach((ty, i) => game.enemies.spawn(ty, {
      distance: atD - i * gap, lateral: (i % 2 ? 1 : -1) * 0.55,
    }));
  };

  /**
   * Pose the camera anywhere, at any zoom. The shipping camera is deliberately
   * fenced in (World clamps the target to 35% of the level bounds and floors
   * viewHeight at 12) — those are player-facing rules, and a capture rig that
   * silently obeys them just frames the wrong thing. Debug path only.
   */
  let _lastCam = null;
  const _freeCam = (x, y, z, viewHeight) => {
    const c = game.renderer.cam;
    c.bounds = null;
    c.minViewHeight = 3;
    c.target.set(x, y, z);
    c.viewHeight = viewHeight;
    game.renderer.updateCamera(0, true);
    _lastCam = [x, y, z, viewHeight];
  };
  /**
   * Re-apply the last `_freeCam` pose.
   *
   * `engine.advance()` runs the camera controller, which eases the pose back
   * toward the level's home framing — so ANY scenario that advances time after
   * posing loses its framing and captures the middle of the map. That is what
   * emptied round 2's `units-hero-whirlwind` and `spell-reinforcements-hold`
   * captures. Call this after the last `advance()`, not before it.
   */
  const _reposeCam = () => { if (_lastCam) _freeCam(..._lastCam); };

  /**
   * ARMY LINEUP — every barracks tier, both tier-4 specs, the reinforcement
   * conscript and the hero, all at the shipping camera pitch. This is the frame
   * that grades CONTRACT 5a scale (soldier 1.9-2.3, hero 2.8-3.6) and the
   * "nameable as a 40 px black blob" silhouette test.
   */
  S.set('units-lineup', async () => {
    await resetLevel();
    const order = ['militia', 'footman', 'knight', 'paladin', 'barbarian', 'conscript'];
    const z = -12.4, x0 = 7.5, dx = 2.80;
    order.forEach((a, i) => game.units.spawnShowcase(a, x0 + i * dx, z, 0));
    const hx = x0 + order.length * dx;
    const h = game.units.hero;
    if (h) {
      h.pos.set(hx, game.world.heightAt(hx, z), z);
      h.prevPos.copy(h.pos);
      h.holdX = h.pos.x; h.holdZ = h.pos.z;
      h.heading = 0; h.prevHeading = 0;
      h.state = 'hold'; h.stateT = 0; h.showcase = true;
    }
    // A goblin at the end of the rank: the duel has to look like a fair fight,
    // so the size relationship to trash is part of the grade.
    const gx = x0 - dx * 1.05;
    game.enemies.spawn('goblin', { distance: 3 });
    const g0 = game.enemies.list.items[0];
    if (g0) { g0.pos.set(gx, game.world.heightAt(gx, z), z); g0.prevPos.copy(g0.pos); g0.heading = Math.PI; }
    _freeCam(x0 + (hx - x0) * 0.5 + 0.2, 0.95, z - 0.6, 16);
    game.engine.advance(0.7);
  });

  /**
   * THE BLOCKING DUEL, close. Three knights holding a wave on the path while
   * the rest streams past — the composition of kr-12. If a stranger cannot tell
   * these units are physically stopping the lane, this lane failed.
   */
  S.set('units-duel', async (g, opts = {}) => {
    await resetLevel();
    const { p, d } = _barracksNear(_lateralFrac(opts.frac ?? 0.76), opts.tier ?? 2, opts.spec ?? null);
    game.engine.advance(4.5);   // the line takes station before the wave lands
    // 2.7 units of spacing, not 1.8. A wave that arrives shoulder-to-shoulder
    // hits the line as one mass and the three separate 1:1 duels the mechanic
    // is built on collapse into a single scrum — the read this scenario exists
    // to prove. kr-12's blocking clumps are separated, and so is its wave.
    _feedLane(opts.wave ?? ['orc', 'goblin', 'goblin', 'orc', 'goblin', 'wolf'], d - 5.5, 2.7);
    game.engine.advance(opts.warmup ?? 3.2);
    _freeCam(p.x, 0.9, p.z + 1.2, opts.viewHeight ?? 16);
    _closeUI();
  });

  /** Same duel at the real shipping zoom — the honest readability test. */
  S.set('units-blocking', async (g) => {
    await S.get('units-duel')(g, { tier: 2, warmup: 3.6, viewHeight: 24 });
  });

  /** Tier-4 Holy Order line vs a troll: blockCost 2, so two paladins commit. */
  S.set('units-paladins', async (g) => {
    await S.get('units-duel')(g, {
      tier: 3, spec: 'holyOrder', warmup: 1.2, viewHeight: 17,
      wave: ['troll', 'orc', 'goblin', 'goblin'],
    });
    game.engine.advance(3.4);
    _reposeCam();
  });

  /** Barbarian mead hall — the no-shield, two-handed-axe silhouette. */
  S.set('units-barbarians', async (g) => {
    await S.get('units-duel')(g, { tier: 3, spec: 'barbarian', warmup: 3.8, viewHeight: 17 });
  });

  /**
   * RALLY. Barracks selected: banner planted on the lane, dotted leash back to
   * the tower, soldiers walking out to the new line (style bible §5.6, §8.3).
   */
  S.set('units-rally', async () => {
    await resetLevel();
    const path = game.world.mainPath;
    const { t } = _barracksNear(_lateralFrac(0.34), 1, null);
    game.engine.advance(3.0);
    // The UI is closed BEFORE the rally is re-issued, not after. `_closeUI`
    // deselects the tower, `tower:selected(null)` hides the rally marker, and
    // round 2's capture of the rally feature therefore contained no banner and
    // no leash at all. `setRally` re-plants both on its own 3 s timer without
    // raising a panel, so it has to be the last thing that happens.
    _closeUI();
    // Re-issue the rally down the lane: banner replants, dotted leash redraws,
    // and the squad walks to the new line (style bible 5.6 / 8.3).
    const p = path.pointAt(path.length * 0.42);
    game.units.setRally(t, p.x, p.z);
    game.engine.advance(1.1);
    _freeCam((t.x + p.x) * 0.5, 0.6, (t.z + p.z) * 0.5 + 1.0, 20);
  });

  /** Respawn run-out: soldiers pouring back out of the barracks door. */
  S.set('units-respawn', async () => {
    await resetLevel();
    const { t } = _barracksNear(_lateralFrac(0.40), 2, null);
    game.engine.advance(4.0);
    for (const u of game.units.list.items) if (u.home === t) game.units.kill(u, 'scenario');
    game.engine.advance(1.4);
    for (const u of game.units.list.items) if (u.home === t && u.state === 'dead') u.respawnT = 0.02;
    game.engine.advance(0.9);
    _freeCam(t.x + (t.rally.x - t.x) * 0.35, 0.7, t.z + (t.rally.z - t.z) * 0.35 + 1.6, 15);
    _closeUI();
  });

  /** HERO close-up — cape, crest, greatsword, and the 3.2-unit height. */
  S.set('units-hero', async () => {
    await resetLevel();
    const h = game.units.hero;
    if (h) {
      h.state = 'hold'; h.showcase = true;
      h.heading = 0.35; h.prevHeading = 0.35;
      _freeCam(h.pos.x, 1.1, h.pos.z + 0.9, 8.0);
    }
    game.engine.advance(0.8);
  });

  /**
   * Hero mid-fight, auto-engaging a knot of enemies.
   *
   * The camera is posed AFTER the warm-up, on the midpoint of the hero and
   * whatever it actually ended up fighting. Round 1 framed the pre-fight
   * position, the fight drifted up-lane, and the capture put the hero and its
   * goblin half off the top edge with 85% of the frame empty terrain — the one
   * scenario that exists to grade hero combat showed nothing gradeable.
   */
  S.set('units-hero-fight', async () => {
    await resetLevel();
    const path = game.world.mainPath;
    const d = path.length * 0.58;
    const p = path.pointAt(d);
    const h = game.units.hero;
    if (h) { h.pos.set(p.x, game.world.heightAt(p.x, p.z), p.z); h.prevPos.copy(h.pos); h.holdX = p.x; h.holdZ = p.z; h.state = 'hold'; }
    _feedLane(['orc', 'goblin', 'goblin', 'orc', 'goblin'], d - 2.5, 2.4);
    game.engine.advance(3.2);
    // Five enemies on one hero is a losing fight, and whether he is alive at
    // capture time comes down to the seed — the manifest and a one-off
    // `--scenario` run use different ones, so round 2 produced a hero mid-fight
    // in one and an empty map in the other. Top him up: this scenario exists to
    // grade the model in combat, not to grade the balance.
    if (h) { if (!h.alive) { h.hp = h.maxHp; h.alive = true; h.state = 'return'; h.dieT = 0; } h.hp = h.maxHp * 0.72; }
    let cx = p.x, cz = p.z;
    if (h && h.alive) {
      const t = h.target;
      cx = t ? (h.pos.x + t.pos.x) * 0.5 : h.pos.x;
      cz = t ? (h.pos.z + t.pos.z) * 0.5 : h.pos.z;
    }
    _freeCam(cx, 1.0, cz + 0.8, 13);
    _closeUI();
  });

  /**
   * Whirlwind, caught mid-spin with the stun landing.
   *
   * TWO BUGS FIXED HERE, both of which made round 2's capture a picture of an
   * empty map. (1) `engine.advance` runs the camera controller, which pulls the
   * pose back toward the level home — so any scenario that advances AFTER
   * `_freeCam` loses its framing. The camera is now re-posed last. (2) The hero
   * arrives from `units-hero-fight` at ~10% health and frequently dies inside
   * the 0.42 s window, and a dead hero casts nothing. He is topped up first.
   */
  S.set('units-hero-whirlwind', async (g) => {
    await S.get('units-hero-fight')(g);
    const h = game.units.hero;
    if (!h) return;
    if (!h.alive) { h.alive = true; h.state = 'return'; h.dieT = 0; }
    h.hp = h.maxHp;
    h.abilityCd.whirlwind = 0;
    game.units.castHeroAbility('whirlwind');
    game.engine.advance(0.46);
    _freeCam(h.pos.x, 1.0, h.pos.z + 0.8, 13);
    _closeUI();
  });

  /** Reinforcements dropping onto the lane in front of a wave. */
  S.set('spell-reinforcements', async () => {
    await resetLevel();
    const path = game.world.mainPath;
    const d = path.length * 0.5;
    const p = path.pointAt(d);
    _feedLane(['goblin', 'goblin', 'orc', 'goblin'], d - 4.5, 1.5);
    // `resetLevel` clears `spells.active` but NOT `spells.cooldowns`, so in a
    // manifest run the second scenario that casts the same spell is refused by
    // `beginCast` and silently produces no units at all. That is why round 2's
    // `spell-reinforcements-hold` was a photograph of empty ground: the shot
    // before it had put Reinforcements on an 11 s cooldown.
    game.spells.cooldowns.reinforcements = 0;
    game.spells.beginCast('reinforcements');
    game.spells.castAt(p.x, p.z);
    game.engine.advance(0.30);
    _freeCam(p.x, 0.9, p.z + 1.2, 17);
  });

  /** Reinforcements a moment later, already blocking. */
  S.set('spell-reinforcements-hold', async (g) => {
    await S.get('spell-reinforcements')(g);
    // Two 115 hp conscripts against four ground enemies is a losing fight and
    // they were reliably dead before the capture — the frame that is supposed
    // to grade "reinforcements are holding the line" contained no
    // reinforcements and no line. Give them enough health to survive the
    // window; this scenario exists to show the models blocking, not to grade
    // the spell's balance.
    for (const u of game.units.list.items) {
      if (u.temporary) { u.maxHp = 520; u.hp = 520; }
    }
    game.engine.advance(3.0);
    // Frame the CONSCRIPTS, not the cast point: they chase up to their leash to
    // meet the wave, so by the time they engage they are several units up-lane
    // of where the spell landed.
    let n = 0, cx = 0, cz = 0;
    for (const u of game.units.list.items) {
      if (!u.temporary || !u.alive) continue;
      cx += u.pos.x; cz += u.pos.z; n++;
    }
    if (n) _freeCam(cx / n, 0.9, cz / n + 1.0, 14);
    else _reposeCam();
    _closeUI();
  });

  /**
   * The instant of the summon: gold rune circle at full scale, conscripts
   * still dropping. Style bible §7 lists summoning circles as core vocabulary
   * and §6 wants an overshoot on arrival — this frame grades both.
   */
  S.set('spell-reinforcements-cast', async () => {
    await resetLevel();
    const path = game.world.mainPath;
    const d = path.length * 0.5;
    const p = path.pointAt(d);
    _feedLane(['goblin', 'goblin', 'orc', 'goblin'], d - 5.0, 1.5);
    game.spells.cooldowns.reinforcements = 0;   // see spell-reinforcements
    game.spells.beginCast('reinforcements');
    game.spells.castAt(p.x, p.z);
    game.engine.advance(0.40);
    _freeCam(p.x, 0.8, p.z + 1.0, 12);
  });

  /**
   * THE 40 px BLACK-BLOB TEST (bible §4.2). All seven friendly silhouettes
   * side by side at the shipping camera scale, on the open path with nothing
   * behind them. Threshold this frame to pure black and you must still be able
   * to name every one: round shield / kite + flat top / cone + plume / wings +
   * flared tabard / horns + diagonal axe / spear spike / cape + raised sword.
   */
  S.set('units-silhouettes', async () => {
    await resetLevel();
    const order = ['militia', 'footman', 'knight', 'paladin', 'barbarian', 'conscript'];
    const z = -12.4, x0 = 7.5, dx = 2.55;
    order.forEach((a, i) => game.units.spawnShowcase(a, x0 + i * dx, z, 0));
    const hx = x0 + order.length * dx;
    const h = game.units.hero;
    if (h) {
      h.pos.set(hx, game.world.heightAt(hx, z), z);
      h.prevPos.copy(h.pos);
      h.holdX = h.pos.x; h.holdZ = h.pos.z;
      h.heading = 0; h.prevHeading = 0;
      h.state = 'hold'; h.stateT = 0; h.showcase = true;
    }
    // viewHeight 46 is the shipping battle camera: 23.5 px per world unit.
    _freeCam(x0 + (hx - x0) * 0.5, 0.9, z - 1.0, 46);
    game.engine.advance(0.7);
  });

  /**
   * BACK-TURN CHECK. Six soldiers ordered to face directly away from the
   * camera. With the presentation yaw clamp in UnitSystem every one of them
   * must still show its chest and its face (bible §1.2 forbids ever seeing an
   * actor's back); without it they would all be blank blue slabs.
   */
  S.set('units-facing', async () => {
    await resetLevel();
    const order = ['militia', 'footman', 'knight', 'paladin', 'barbarian', 'hero'];
    const z = -12.4, x0 = 7.5, dx = 2.80;
    order.forEach((a, i) => {
      if (a === 'hero') {
        const h = game.units.hero;
        if (!h) return;
        h.pos.set(x0 + i * dx, game.world.heightAt(x0 + i * dx, z), z);
        h.prevPos.copy(h.pos);
        h.holdX = h.pos.x; h.holdZ = h.pos.z;
        h.heading = Math.PI; h.prevHeading = Math.PI;
        h.state = 'hold'; h.showcase = true;
        return;
      }
      // Heading PI = facing directly away from the camera.
      game.units.spawnShowcase(a, x0 + i * dx, z, Math.PI);
    });
    _freeCam(x0 + 2.5 * dx, 0.95, z - 0.6, 16);
    game.engine.advance(0.7);
  });

  /** Rain of Fire mid-volley: telegraph ring lit, rocks still in the air. */
  S.set('spell-rain-of-fire', async (g, opts = {}) => {
    await resetLevel();
    const path = game.world.mainPath;
    const d = path.length * 0.5;
    const p = path.pointAt(d);
    _feedLane(['goblin', 'orc', 'goblin', 'goblin', 'orc', 'goblin'], d + 1.5, 1.4);
    game.engine.advance(0.4);
    game.spells.cooldowns.rainOfFire = 0;       // see spell-reinforcements
    game.spells.beginCast('rainOfFire');
    game.spells.castAt(p.x, p.z);
    game.engine.advance(opts.at ?? 0.62);
    _freeCam(p.x, 1.1, p.z + 1.5, opts.viewHeight ?? 20);
  });

  /** Rain of Fire at the moment of impact. */
  S.set('spell-rain-of-fire-impact', async (g) => {
    await S.get('spell-rain-of-fire')(g, { at: 0.95 });
  });

  /**
   * THE MONEY SHOT. Full battle at shipping zoom with three barracks lines and
   * the hero in it — graded blind against kr-12.
   */
  S.set('units-battle', async (g, opts = {}) => {
    await resetLevel();
    game.state.gold = 99999;
    // Two barracks rallied onto the lane at the third and two-thirds marks, so
    // the wave has to fight through two knots on its way to the exit.
    _barracksNear(_lateralFrac(0.30), 2, null);
    _barracksNear(_lateralFrac(0.62), 3, 'holyOrder');
    const plan = [['archer', 0, 2], ['mage', 5, 2], ['artillery', 7, 1], ['archer', 9, 3]];
    for (const [fam, plotIdx, tier] of plan) {
      const plot = game.world.plots[plotIdx % game.world.plots.length];
      if (plot.tower) continue;
      const t = game.towers.build(plot, fam, { free: true });
      if (!t) continue;
      for (let k = 0; k < tier; k++) game.towers.upgrade(t, k === 2 ? null : undefined);
    }
    game.engine.advance(4.5);      // both lines take station
    game.state.gold = 700;
    game.waves.callWave();
    // Seed the lane so both knots are engaged at once and the rest of the wave
    // is visibly streaming past them — the composition of kr-12.
    const path2 = game.world.mainPath;
    const seed = [
      [path2.length * 0.24, 'orc'], [path2.length * 0.26, 'goblin'], [path2.length * 0.22, 'goblin'],
      [path2.length * 0.19, 'wolf'], [path2.length * 0.16, 'goblin'], [path2.length * 0.13, 'orc'],
      [path2.length * 0.56, 'orc'], [path2.length * 0.53, 'goblin'], [path2.length * 0.50, 'goblin'],
      [path2.length * 0.47, 'orc'], [path2.length * 0.44, 'goblin'], [path2.length * 0.41, 'wolf'],
      [path2.length * 0.70, 'goblin'], [path2.length * 0.74, 'goblin'],
    ];
    seed.forEach(([d, t], i) => game.enemies.spawn(t, { distance: d, lateral: (i % 2 ? 1 : -1) * 0.6 }));
    game.enemies.spawn('troll', { distance: path2.length * 0.34 });
    game.engine.advance(opts.warmup ?? 3.2);
    _closeUI();
  });

  /**
   * SCALE CHECK. The whole roster standing on open grass at the SHIPPING camera
   * (viewHeight 46), which is the only condition CONTRACT §5a's pixel bands are
   * defined under. Grass is chosen deliberately: it is the one background the
   * army shares no hue with, so a threshold on "not green" gives an honest
   * bounding box for every figure and the numbers can be checked rather than
   * eyeballed. A goblin stands at the head of the rank because the soldier band
   * (45-55 px) and the trash band (40-55 px) are supposed to overlap — the duel
   * has to look like a fair fight.
   */
  S.set('units-scale-check', async (g, opts = {}) => {
    await resetLevel();
    const order = ['militia', 'footman', 'knight', 'paladin', 'barbarian', 'conscript'];
    const z = -12.4, x0 = 6.2, dx = 2.30;
    if (!opts.bg) order.forEach((a, i) => game.units.spawnShowcase(a, x0 + i * dx, z, 0));
    const hx = x0 + order.length * dx;
    const h = opts.bg ? null : game.units.hero;
    if (opts.bg && game.units.hero) game.units.kill(game.units.hero, 'scale-bg');
    if (h) {
      h.pos.set(hx, game.world.heightAt(hx, z), z);
      h.prevPos.copy(h.pos);
      h.holdX = h.pos.x; h.holdZ = h.pos.z;
      h.heading = 0; h.prevHeading = 0;
      h.state = 'hold'; h.stateT = 0; h.showcase = true;
    }
    const gx = x0 - dx * 1.1;
    if (!opts.bg) {
      game.enemies.spawn('goblin', { distance: 3 });
      const g0 = game.enemies.list.items[0];
      if (g0) { g0.pos.set(gx, game.world.heightAt(gx, z), z); g0.prevPos.copy(g0.pos); g0.heading = Math.PI; }
    }
    _freeCam(x0 + (hx - x0) * 0.5, 0.8, z - 0.4, 46);
    game.engine.advance(0.7);
    _closeUI();
  });

  /**
   * The same frame with the rank removed. Diffing the two is the only honest
   * way to get a bounding box for an actor standing on painted terrain — a
   * colour threshold cannot separate warm skin from the path, and CONTRACT §5a
   * is explicit that the pixel measurement, not the world-unit arithmetic, is
   * the spec.
   */
  S.set('units-scale-bg', async (g) => { await S.get('units-scale-check')(g, { bg: true }); });

  /**
   * FACES, at the size a critic can actually judge them.
   *
   * Bible §1.2 — "in every single reference image you see enemies' faces and
   * chests" — is the single line this lane failed hardest on for two rounds
   * running, and neither `units-lineup` (16) nor the battle frame (46) shows a
   * head large enough to grade. Four heads at viewHeight 5.2 does.
   */
  S.set('units-faces', async () => {
    await resetLevel();
    const order = ['militia', 'knight', 'barbarian'];
    const z = -12.4, x0 = 9.4, dx = 1.60;
    order.forEach((a, i) => game.units.spawnShowcase(a, x0 + i * dx, z, 0.10));
    const hx = x0 + order.length * dx;
    const h = game.units.hero;
    if (h) {
      h.pos.set(hx, game.world.heightAt(hx, z), z);
      h.prevPos.copy(h.pos);
      h.holdX = h.pos.x; h.holdZ = h.pos.z;
      h.heading = -0.12; h.prevHeading = -0.12;
      h.state = 'hold'; h.stateT = 0; h.showcase = true;
    }
    game.engine.advance(0.7);
    _freeCam(x0 + (hx - x0) * 0.5, 2.05, z - 0.9, 4.0);
    _closeUI();
  });

  // ==========================================================================
  // VFX LANE — scenarios that grade particles, trails, decals and damage words.
  //
  // Every one of these zeroes `renderer.cam.shake` at the end. `addShake()`
  // drives its offset off `performance.now()`, so a frame captured with shake
  // still live is not reproducible — see NEEDS-CORE in the vfx report.
  // ==========================================================================

  /** Flat, quiet ground with a fixed camera — the stage every VFX shot uses. */
  const vfxStage = async (opts = {}) => {
    await resetLevel();
    // Both of these are sticky debug states owned by the vfx lane; clearing
    // them here means a gallery capture can never leak a grey card or a
    // blacked-out particle batch into the next scenario in a manifest run.
    game.vfx.silhouette = false;
    game.vfx.hideStageCard();
    game.state.setPhase(Phase.PREPARE);
    // `cam.bounds` is the level's playable box and is right for a player and
    // wrong for a capture rig: it silently shoves an off-centre target back
    // toward the middle, which is why round 1's contact sheet lost its bottom
    // row off the frame edge. Posing the camera is a debug path (see
    // CONTRACT 5a on `__GAME__.setCamera`), so the box is opened here.
    game.renderer.cam.bounds = { minX: -1e4, maxX: 1e4, minZ: -1e4, maxZ: 1e4 };
    game.renderer.cam.target.set(opts.tx ?? 0, opts.ty ?? 0, opts.tz ?? 0);
    game.renderer.cam.viewHeight = opts.viewHeight ?? 46;
    game.renderer.updateCamera(0, true);
  };

  /**
   * Fire a set of effects so that, at capture time, each is exactly `age`
   * seconds old — the age at which that effect reads best.
   *
   * Scheduled in TICKS, not seconds: `engine.advance()` rounds to whole 1/60
   * steps, so a plan expressed in seconds silently drops sub-frame gaps and
   * every effect ends up a few frames older than intended. A KR hit spark only
   * lives 8 frames; three frames of drift is the difference between "at peak"
   * and "already gone".
   */
  const timeline = (entries, totalSec) => {
    const total = Math.round(totalSec * 60);
    const plan = entries
      .map((e) => ({ ...e, at: Math.max(0, total - Math.round(e.age * 60)) }))
      .sort((a, b) => a.at - b.at);
    let t = 0;
    for (const e of plan) {
      if (e.at > t) { game.engine.advance((e.at - t) / 60); t = e.at; }
      e.fire();
    }
    if (total > t) game.engine.advance((total - t) / 60);
    game.renderer.cam.shake = 0;
  };

  /**
   * THE VFX GALLERY. Every named effect in the library, fired on a grid, each
   * frozen at its most legible age. This is the contact sheet for the lane.
   *
   * Grid reads left-to-right, top-to-bottom (row 0 nearest the top of frame):
   *   row 0: artillery explosion | meteor impact | magic impact | holy impact
   *   row 1: physical impact | frost impact | muzzle shell | muzzle bolt
   *   row 2: muzzle bullet | muzzle arrow | melee hit | lightning
   *   row 3: dust death | gib burst | soul release | poison cloud
   *   row 4: summon flash | upgrade burst | build puff | gold pop
   *   row 5: rally flag | leak | heal | shaman cast
   */
  S.set('vfx-gallery', async (g, opts = {}) => {
    // Deliberately tighter than the shipping zoom (46). At 46 each effect is
    // the 40-60 px it is supposed to be in play, which is correct but useless
    // as a contact sheet — the critic needs to read silhouettes, not squint.
    //
    // ROUND 2 (§13 finding): the sheet is staged on a flat neutral V45 card and
    // the camera is centred on the grid CENTROID, not on the world origin, so
    // no row falls off the frame and no cell overlaps the bridge. `opts.black`
    // renders every particle as a pure black blob — the §4.2 silhouette test,
    // matching the towers lane's `--black` variant.
    const COLS = 4, DX = 11.0, DZ = 4.6, LIFT = 6.0;
    const x0 = -(COLS - 1) * DX * 0.5;
    const z0 = -11.5;
    const cz0 = z0 + 2.5 * DZ;            // centroid of the 4x6 grid in Z
    // The camera target is aimed at the CARD's plane, not at y=0. Under the
    // 53-degree ortho a 6-unit lift pushes everything cos(53)=0.6 x 6 = 3.6
    // units up the screen, which is what threw round 1's top row off the frame.
    await vfxStage({ viewHeight: opts.viewHeight ?? 28, tx: 0, ty: LIFT + 0.9, tz: cz0 - 0.9 });
    const V = game.vfx;
    V.silhouette = !!opts.black;
    // The card doubles as the ground plane for the shot, so every decal (the
    // scorch, the shock rings, the poison pool, the summoning rune) lands on it
    // rather than on the terrain it is hiding.
    const cardY = V.stageCard(COLS * DX + 22, 6 * DZ + 22, LIFT);
    const P = (cx, cz) => ({ x: cx, y: cardY + 0.9, z: cz });
    // Screen mapping under the 53-degree ortho: one world unit of X is one unit
    // of screen width, but one unit of Z is only sin(53) = 0.8 of screen height.
    // The grid is spaced in world units chosen so the 4x6 sheet fills 1920x1080.
    const cell = (i) => {
      const c = i % COLS, r = (i / COLS) | 0;
      return P(x0 + c * DX, z0 + r * DZ);
    };

    const E = [];
    const at = (i, age, name, opts) => E.push({ age, fire: () => V.emit(name, cell(i), opts) });

    // Ages are each effect's own peak, not a common value: an explosion peaks
    // at ~0.14 s and a hit spark is already half gone by 0.06 s.
    // row 0 — the loud ones
    at(0, 0.13, 'explosion', { radius: 2.6 });
    at(1, 0.17, 'meteorImpact', { radius: 2.2 });
    at(2, 0.06, 'impact:magic', { dir: { x: 0.8, y: -0.5, z: 0.3 } });
    at(3, 0.06, 'impact:holy', {});
    // row 1 — hits and muzzles
    at(4, 0.045, 'impact:physical', { dir: { x: -0.9, y: -0.25, z: 0.35 } });
    at(5, 0.07, 'impact:frost', { dir: { x: 0.6, y: -0.5, z: -0.6 } });
    at(6, 0.045, 'muzzle:shell', { yaw: 1.1 });
    at(7, 0.05, 'muzzle:bolt', { yaw: 0.4 });
    // row 2
    at(8, 0.04, 'muzzle:bullet', { yaw: -0.8 });
    at(9, 0.035, 'muzzle:arrow', { yaw: 0.2 });
    at(10, 0.04, 'meleeHit', { height: 0.9 });
    E.push({ age: 0.05, fire: () => V.emit('lightningBolt', cell(11), { to: { x: cell(11).x + 4.2, y: cell(11).y + 1.4, z: cell(11).z - 1.4 } }) });
    // row 3 — deaths and hazards
    at(12, 0.18, 'dustDeath', { scale: 1.5 });
    at(13, 0.20, 'gibBurst', { scale: 1.6 });
    at(14, 0.45, 'soulRelease', { scale: 1.4 });
    at(15, 1.10, 'poisonCloud', { radius: 2.4, life: 4.5 });
    // row 4 — economy and towers
    at(16, 0.24, 'summonFlash', { radius: 1.8 });
    at(17, 0.26, 'upgradeBurst', {});
    at(18, 0.18, 'buildPuff', {});
    at(19, 0.78, 'goldPop', { amount: 24, height: 0.6 });
    // row 5 — signalling
    at(20, 0.20, 'rallyFlag', {});
    at(21, 0.16, 'leak', {});
    at(22, 0.26, 'heal', {});
    at(23, 0.22, 'shamanCast', { radius: 4.0 });

    timeline(E, 1.8);
  });

  /**
   * The artillery detonation alone, close enough to judge the cauliflower mass,
   * the smoke rolls, the debris and the scorch against kr-04.
   */
  S.set('vfx-explosion', async (g, opts = {}) => {
    await vfxStage({ viewHeight: opts.viewHeight ?? 18 });
    const V = game.vfx;
    const y = game.world.heightAt(0, 0);
    timeline([
      { age: 0.17, fire: () => V.emit('explosion', { x: 0, y: y + 0.5, z: 0 }, { radius: 2.8 }) },
      { age: 0.42, fire: () => V.emit('explosion', { x: -5.5, y: y + 0.5, z: 2.6 }, { radius: 2.1 }) },
      { age: 0.06, fire: () => V.emit('explosion', { x: 5.4, y: y + 0.5, z: -2.2 }, { radius: 2.3 }) },
    ], 1.0);
  });

  /** Rain of Fire mid-barrage: telegraph rings still up, meteors coming in. */
  S.set('vfx-rain-of-fire', async (g, opts = {}) => {
    await vfxStage({ viewHeight: opts.viewHeight ?? 26 });
    game.vfx.emit('rainOfFire', { x: 0, y: game.world.heightAt(0, 0), z: 0 },
      { radius: 5.2, meteors: 6 });
    game.engine.advance(opts.t ?? 1.06);
    game.renderer.cam.shake = 0;
  });

  /**
   * Projectile trails in flight. Live tower fire is too sparse to guarantee a
   * projectile of each kind is airborne on the captured frame, so this fires one
   * of each deliberately and freezes them mid-flight.
   */
  S.set('vfx-trails', async (g) => {
    await S.get('battle')(g, { warmup: 6 });
    for (let i = 0; i < 14; i++) {
      game.enemies.spawn(['goblin', 'orc', 'wolf'][i % 3], {
        distance: 9 + i * 1.6, lateral: (i % 3 - 1) * 0.6, hpScale: 30,
      });
    }
    game.engine.advance(1.0);

    const V = game.THREE;
    const targets = game.enemies.list.items;
    const kinds = ['arrow', 'bolt', 'shell', 'bullet', 'arrow', 'bolt'];
    kinds.forEach((kind, i) => {
      const t = targets[(i * 2) % targets.length];
      if (!t) return;
      const from = new V.Vector3(t.pos.x - 7 + i * 0.9, 3.4, t.pos.z + 7.5);
      game.combat.spawnProjectile({
        kind, from, target: t, damage: 1, damageType: 'physical',
        speed: kind === 'shell' ? 13 : 19, arc: kind === 'shell' ? 1 : 0,
      });
    });
    game.engine.advance(0.26);
    game.renderer.cam.viewHeight = 26;
    game.renderer.cam.target.set(targets[4]?.pos.x ?? 0, 0, targets[4]?.pos.z ?? 0);
    game.renderer.updateCamera(0, true);
    game.renderer.cam.shake = 0;
  });

  /** Continuous status auras on a rank of enemies: burn, poison, slow, stun. */
  S.set('vfx-status', async (g, opts = {}) => {
    await resetLevel();
    const kinds = [
      { type: 'dot', t: 9, dps: 4, damageType: 'physical', key: 'burn' },
      { type: 'dot', t: 9, dps: 4, damageType: 'true', key: 'poison' },
      { type: 'slow', t: 9, amount: 0.5, key: 'chill' },
      { type: 'stun', t: 9, key: 'stun' },
    ];
    const list = [];
    for (let i = 0; i < 4; i++) {
      const e = game.enemies.spawn(i === 3 ? 'orc' : 'goblin', { distance: 6 + i * 3.4, lateral: 0 });
      if (e) { game.enemies.applyStatus(e, kinds[i]); list.push(e); }
    }
    game.engine.advance(1.2);
    const mid = list[1] ?? list[0];
    if (mid) {
      game.renderer.cam.target.set(mid.pos.x, 0.6, mid.pos.z);
      game.renderer.cam.viewHeight = opts.viewHeight ?? 15;
      game.renderer.updateCamera(0, true);
    }
    game.renderer.cam.shake = 0;
  });

  /** Comic damage words over a live fight — §6's signature feedback channel. */
  S.set('vfx-words', async (g) => {
    await S.get('battle')(g, { warmup: 6 });
    for (let i = 0; i < 10; i++) {
      game.enemies.spawn(['goblin', 'orc', 'wolf'][i % 3], {
        distance: 10 + i * 1.8, lateral: (i % 3 - 1) * 0.6, hpScale: 40,
      });
    }
    game.engine.advance(1.4);
    const V = game.vfx;
    const es = game.enemies.list.items.slice(0, 4);
    const kinds = ['splash', 'physical', 'magic', 'true'];
    es.forEach((e, i) => {
      V.word(e.pos, kinds[i % kinds.length], { force: true, size: 1.6, lift: 1.4 });
      V.emit('goldPop', e.pos, { amount: 10 + i * 7, height: 1.0 });
    });
    game.engine.advance(0.22);
    game.renderer.cam.viewHeight = 30;
    game.renderer.cam.target.set(2, 0, 2);
    game.renderer.updateCamera(0, true);
    game.renderer.cam.shake = 0;
  });

  /** VFX at full battle load — the frame the draw-call budget is measured on. */
  S.set('vfx-battle', async (g) => {
    await S.get('battle-heavy')(g, { warmup: 3.0 });
    const V = game.vfx;
    const es = game.enemies.list.items;
    for (let i = 0; i < es.length; i += 3) {
      game.enemies.applyStatus(es[i], { type: 'dot', t: 6, dps: 3, damageType: 'physical', key: 'burn' });
    }
    for (let i = 1; i < es.length; i += 4) {
      game.enemies.applyStatus(es[i], { type: 'slow', t: 6, amount: 0.4, key: 'chill' });
    }
    for (let i = 2; i < es.length; i += 6) {
      game.enemies.applyStatus(es[i], { type: 'dot', t: 6, dps: 3, damageType: 'true', key: 'poison' });
    }
    for (let i = 5; i < es.length; i += 9) {
      game.enemies.applyStatus(es[i], { type: 'stun', t: 6, key: 'stun' });
    }
    const tgt = es[0];
    if (tgt) V.emit('rainOfFire', { x: tgt.pos.x, y: game.world.heightAt(tgt.pos.x, tgt.pos.z), z: tgt.pos.z },
      { radius: 4.6, meteors: 5 });
    game.engine.advance(1.15);
    // CONTRACT 5a fixes the battle camera at viewHeight 46 (1 unit = 23.5 px),
    // and every VFX size in this lane is authored against that number. The
    // shared `battle` scenarios currently load at the level's own framing,
    // which is a whole-map overview — pinning it here keeps this frame gradable
    // for VFX scale regardless of what the world lane's default becomes.
    if (tgt) game.renderer.cam.target.set(tgt.pos.x, 0, tgt.pos.z);
    game.renderer.cam.viewHeight = 46;
    game.renderer.updateCamera(0, true);
    game.renderer.cam.shake = 0;
  });

  // ==========================================================================
  // TOWER LANE — scenarios that grade the twenty authored tower models.
  // ==========================================================================

  /**
   * Point the capture camera at an arbitrary world position. `cam.bounds` is
   * set from the level's playable box (World.loadLevel) and clamps the target,
   * which is right for a player and wrong for a close-up rig — a plot near the
   * map edge would otherwise be shoved to the corner of the frame. Widening
   * the box is a debug pose, exactly like `__GAME__.setCamera()`.
   */
  const poseCamera = (x, y, z, viewHeight) => {
    const c = game.renderer.cam;
    c.bounds = { minX: -1e4, maxX: 1e4, minZ: -1e4, maxZ: 1e4 };
    c.target.set(x, y, z);
    c.viewHeight = viewHeight;
    game.renderer.updateCamera(0, true);
  };

  /**
   * The whole tower catalogue on one plate: 4 families x 5 variants, laid out
   * on a grid on flat ground with the camera squared up. This is the frame the
   * silhouette critic should look at. `opts.spec` = 0 | 1 picks which tier-4
   * specialisation fills the last column; `opts.black` renders it as the 40 px
   * blob test from style bible §4.2.
   */
  const towerGrid = async (opts = {}) => {
    await resetLevel();
    game.state.gold = 999999;
    const fams = ['archer', 'barracks', 'mage', 'artillery'];
    const specIdx = opts.spec ?? 0;
    game.towers.clear();
    // Free-standing rig: we synthesise plots on a clean grid so the models are
    // judged against each other, not against wherever the level put its pads.
    // 7.4, not 6.2: round 2 towers are ~1.35x wider and the rows overlapped.
    const spacing = opts.spacing ?? 7.4;
    const x0 = -spacing * 2, z0 = -spacing * 1.5;
    for (let fi = 0; fi < fams.length; fi++) {
      for (let ti = 0; ti < 5; ti++) {
        const x = x0 + ti * spacing;
        const z = z0 + fi * spacing;
        const plot = {
          id: `rig${fi}_${ti}`, index: fi * 5 + ti, x, z,
          y: game.world.heightAt(x, z), kind: 'ground',
          mesh: { visible: true }, tower: null,
        };
        const t = game.towers.build(plot, fams[fi], { free: true });
        if (!t) continue;
        for (let k = 0; k < Math.min(ti, 3); k++) {
          // Column 4 = tier-4 spec A, column 5 = tier-4 spec B. The two must
          // be nameable apart from silhouette alone.
          game.towers.upgrade(t, k === 2 ? TOWER_SPECS[fams[fi]][ti === 4 ? 1 : 0] : null);
        }
        t.buildT = 1;
        t.turretYaw = 0.35;
      }
    }
    game.towers.select(null);
    game.engine.advance(1.4);
    poseCamera(0, 1.4, 0, opts.viewHeight ?? 34);
    void specIdx;
  };

  const TOWER_SPECS = {
    archer: ['musketeer', 'ranger'],
    barracks: ['holyOrder', 'barbarian'],
    mage: ['arcaneWizard', 'sorcerer'],
    artillery: ['dwaarpTower', 'necromancer'],
  };

  /** All four families, tiers 1-3 plus tier-4 spec A. */
  S.set('towers-catalogue', async (g, opts = {}) => towerGrid({ ...opts, spec: 0 }));
  /** Same grid, tier-4 spec B — the two specs must not read as recolours. */
  S.set('towers-catalogue-b', async (g, opts = {}) => towerGrid({ ...opts, spec: 1 }));

  /** One family, close, so masonry and garrison detail can be judged. */
  S.set('tower-family', async (g, opts = {}) => {
    await resetLevel();
    game.state.gold = 999999;
    game.towers.clear();
    const fam = opts.family ?? 'archer';
    const specs = { archer: ['musketeer', 'ranger'], barracks: ['holyOrder', 'barbarian'],
      mage: ['arcaneWizard', 'sorcerer'], artillery: ['dwaarpTower', 'necromancer'] }[fam];
    const spacing = 7.2;
    for (let ti = 0; ti < 5; ti++) {
      const x = (ti - 2) * spacing, z = 0;
      const plot = {
        id: `fam${ti}`, index: ti, x, z, y: game.world.heightAt(x, z),
        kind: 'ground', mesh: { visible: true }, tower: null,
      };
      const t = game.towers.build(plot, fam, { free: true });
      if (!t) continue;
      for (let k = 0; k < Math.min(ti, 3); k++) {
        game.towers.upgrade(t, k === 2 ? specs[ti === 4 ? 1 : 0] : null);
      }
      t.buildT = 1;
      t.turretYaw = 0.3;
    }
    game.towers.select(null);
    game.engine.advance(1.3);
    poseCamera(0, 2.2, 0, 17);
  });

  /**
   * Scale check against the contract: a tier-3 tower of each family stood next
   * to a goblin and a soldier. A tower must be ~2.5x a trash enemy (CONTRACT
   * §5a) and this frame is where that either is or is not true.
   */
  S.set('tower-scale-check', async () => {
    await resetLevel();
    game.state.gold = 999999;
    game.towers.clear();
    const fams = ['archer', 'barracks', 'mage', 'artillery'];
    fams.forEach((fam, i) => {
      const x = (i - 1.5) * 7.0, z = 0;
      const plot = { id: `sc${i}`, index: i, x, z, y: game.world.heightAt(x, z), kind: 'ground', mesh: { visible: true }, tower: null };
      const t = game.towers.build(plot, fam, { free: true });
      if (!t) return;
      game.towers.upgrade(t); game.towers.upgrade(t);
      t.buildT = 1;
      t.turretYaw = 0;
    });
    for (let i = 0; i < 4; i++) {
      game.enemies.spawn(i % 2 ? 'goblin' : 'orc', { distance: 6 + i * 2.4 });
    }
    game.towers.select(null);
    game.engine.advance(1.2);
    poseCamera(0, 1.6, 2.0, 20);
  });

  /**
   * Firing feel, frozen mid-action: towers of every attacking family with an
   * enemy inside range, captured a few frames after a volley so the recoil,
   * the draw and the crystal charge are all visible at once.
   */
  S.set('tower-firing', async (g, opts = {}) => {
    await resetLevel();
    game.state.gold = 999999;
    // Cluster every attacking family tight against one stretch of lane so a
    // single frame catches an archer mid-draw, a mage crystal mid-charge and
    // an artillery piece mid-recoil.
    const path = game.world.mainPath;
    const anchor = path.pointAt(path.length * 0.42, new (game.world.plots[0].mesh.position.constructor)());
    const plots = game.world.plots
      .map((p, i) => ({ p, i, d: Math.hypot(p.x - anchor.x, p.z - anchor.z) }))
      .sort((a, b) => a.d - b.d)
      .slice(0, 4);
    const fams = ['archer', 'mage', 'artillery', 'archer'];
    plots.forEach((rec, k) => {
      const t = game.towers.build(rec.p, fams[k], { free: true });
      if (!t) return;
      for (let j = 0; j < (k === 3 ? 3 : 2); j++) game.towers.upgrade(t, j === 2 ? null : undefined);
      t.buildT = 1;
    });
    game.waves.callWave();
    game.engine.advance(opts.warmup ?? 14.6);
    game.towers.select(null);
    poseCamera(anchor.x, 1.4, anchor.z, opts.viewHeight ?? 22);
  });

  /** The build moment: a tower caught mid construction-pop with its dust ring. */
  S.set('tower-build-moment', async (g, opts = {}) => {
    await resetLevel();
    game.state.gold = 999999;
    const t = game.towers.build(game.world.plots[5], opts.family ?? 'artillery', { free: true });
    game.engine.advance(opts.t ?? 0.1);
    game.towers.select(null);
    poseCamera(t.x, 1.8, t.z, 14);
  });

  /** The upgrade moment: tier 2 -> 3 caught mid transformation. */
  S.set('tower-upgrade-moment', async (g, opts = {}) => {
    await resetLevel();
    game.state.gold = 999999;
    const t = game.towers.build(game.world.plots[5], opts.family ?? 'mage', { free: true });
    game.towers.upgrade(t);
    t.buildT = 1; t.upgradeT = 0;
    game.engine.advance(0.5);
    game.towers.upgrade(t);
    game.engine.advance(opts.t ?? 0.22);
    game.towers.select(null);
    poseCamera(t.x, 2.2, t.z, 14);
  });

  /**
   * The range indicator over BOTH grass and path (kr-15): a soft filled
   * translucent ellipse with a defined edge, not a wire torus.
   */
  S.set('tower-range-ring', async () => {
    await resetLevel();
    game.state.gold = 999999;
    const t = game.towers.build(game.world.plots[5], 'archer', { free: true });
    game.towers.upgrade(t); game.towers.upgrade(t);
    t.buildT = 1;
    game.towers.select(t);
    game.engine.advance(0.9);
    poseCamera(t.x, 0.6, t.z, 30);
  });

  /** A full sixteen-tower board — the draw-call and composition stress frame. */
  S.set('towers-board', async () => {
    await resetLevel();
    game.state.gold = 999999;
    const fams = ['archer', 'barracks', 'mage', 'artillery'];
    game.world.plots.forEach((plot, i) => {
      const t = game.towers.build(plot, fams[i % 4], { free: true });
      if (!t) return;
      const tier = (i * 7) % 4;
      for (let k = 0; k < tier; k++) {
        game.towers.upgrade(t, k === 2 ? (i % 2 ? null : TOWER_SPECS[fams[i % 4]][1]) : undefined);
      }
      t.buildT = 1;
    });
    game.towers.select(null);
    game.engine.advance(1.6);
  });

  /**
   * VALUE-STRUCTURE RIG (tower lane, round 2).
   *
   * Style bible §2.2 wants gameplay-critical elements to BREAK the terrain's
   * V 30-70 band UPWARD, and §3.2 forbids black shadow. Round 1's towers
   * measured median V 25-50 with a 10th percentile of V 1-10 against kr-11's
   * median 48-56 / p10 22-34, i.e. they were the darkest masses on a green
   * field where Kingdom Rush's are among the lightest.
   *
   * You cannot fix that by re-picking palette entries — you have to measure
   * the shipped pixels. `opts.bare` builds nothing, so differencing the two
   * captures yields an exact tower-pixel mask with no hue heuristics in it.
   * Four tier-2 towers, one per family, on flat ground, squared up.
   */
  S.set('tower-value-check', async (g, opts = {}) => {
    await resetLevel();
    game.state.gold = 999999;
    game.towers.clear();
    if (!opts.bare) {
      ['archer', 'barracks', 'mage', 'artillery'].forEach((fam, i) => {
        const x = (i - 1.5) * 7.2, z = 0;
        const plot = {
          id: `vc${i}`, index: i, x, z, y: game.world.heightAt(x, z),
          kind: 'ground', mesh: { visible: true }, tower: null,
        };
        const t = game.towers.build(plot, fam, { free: true });
        if (!t) return;
        game.towers.upgrade(t); game.towers.upgrade(t);
        t.buildT = 1;
        t.turretYaw = 0;
      });
    }
    game.towers.select(null);
    game.engine.advance(1.2);
    poseCamera(0, 1.9, 0, 23);
  });

  /** Bloom sanity: the mage crystal must glow without becoming a white blob. */
  S.set('render-bloom', async () => {
    await resetLevel();
    const t = game.towers.build(game.world.plots[5], 'mage', { free: true });
    game.towers.upgrade(t); game.towers.upgrade(t);
    game.renderer.cam.target.set(t.x, 1.8, t.z);
    game.renderer.cam.viewHeight = 11;
    game.renderer.updateCamera(0, true);
    game.engine.advance(1.0);
  });

  // =========================================================================
  // COMBAT LANE (wave C) — projectiles, impact timing, damage readouts.
  // Appended block; do not fold into another lane's scenarios.
  // =========================================================================

  /**
   * ORDNANCE PLATE. One of each projectile kind, all four alive and mid-flight
   * in one horizontal row.
   *
   * ROUND-3 REBUILD (finding 8). The previous version put the four kinds in
   * four different CORNERS of a 1920x1080 frame at --advance=0.35, by which
   * time the mortar shell had already detonated — so neither the shell body nor
   * its tracking ground shadow, the one §6 cue that separates "flying over"
   * from "lying on", could be graded at all, and the bullet was a 3 px scratch
   * at the frame edge. A grader who did not read this source concluded the lane
   * shipped two projectile types.
   *
   * Now: targets are placed on one line ACROSS the frame, every launch offset
   * is chosen so all four kinds are at roughly the same fraction of flight at
   * the capture instant (t ~ 0.45), and the camera is tightened onto the row so
   * all four bodies plus the shell's shadow live in the middle third.
   */
  S.set('combat-ordnance', async () => {
    await resetLevel();
    game.towers.clear();
    const V = game.THREE;
    const L = game.world.mainPath.length;

    /**
     * `off` = launch distance, `at` = the fraction of flight to freeze at.
     *
     * The four kinds have deliberately different speeds and flight floors, so
     * a single `--advance` puts them at four different phases — which is how
     * round 2's plate managed to capture a shell that had already detonated.
     * Instead every shot is launched and then its flight parameter is SET, so
     * all four are frozen at a matched phase by construction. The shell freezes
     * at apex (0.50), where its tracking ground shadow is furthest from the
     * body and the lob actually reads.
     */
    const COLS = [
      { kind: 'arrow',  off: 6.6, at: 0.44, type: 'physical', splash: 0,   dmg: 26 },
      { kind: 'bullet', off: 7.4, at: 0.44, type: 'physical', splash: 0,   dmg: 34 },
      { kind: 'bolt',   off: 6.2, at: 0.44, type: 'magic',    splash: 0,   dmg: 52 },
      { kind: 'shell',  off: 7.8, at: 0.50, type: 'true',     splash: 2.4, dmg: 74 },
    ];

    // Four targets strung along the path so the columns spread across screen-X.
    const marks = [];
    COLS.forEach((c, i) => {
      marks.push(game.enemies.spawn('orc', {
        distance: L * (0.275 + i * 0.030), lateral: 0, hpScale: 400,
      }) ?? null);
    });
    game.engine.advance(0.10);

    // Fire from up-and-left, the bible's key-light side, so every body flies
    // the same way across the plate and the four can be compared directly.
    const dir = new V.Vector3(-0.86, 0, 0.52).normalize();
    const live = [];
    COLS.forEach((c, i) => {
      const e = marks[i];
      if (!e) return;
      const from = new V.Vector3(
        e.pos.x + dir.x * c.off, e.pos.y + 2.4, e.pos.z + dir.z * c.off,
      );
      const p = game.combat.spawnProjectile({
        kind: c.kind, from, target: e, damage: c.dmg,
        damageType: c.type, splash: c.splash,
      });
      if (p) { p.t = c.at; live.push(p); }
    });
    // Two fixed steps: enough for the meshes to reach their frozen pose and for
    // the vfx lane to lay a couple of trail segments behind each body. Nothing
    // has landed — every `t` is still well under 1.
    game.engine.advance(0.09);

    // Frame the ORDNANCE, not the targets. Round 2 centred on the enemies and
    // pushed the bodies into the corners.
    let cx = 0, cz = 0;
    for (const p of live) { cx += p.pos.x; cz += p.pos.z; }
    const n = live.length || 1;
    poseCamera(cx / n, 2.2, cz / n, 21);
  });

  /**
   * DAMAGE FEEDBACK. Five real hits at five magnitudes, so the magnitude ramp
   * and the type ramp can be graded in one frame.
   *
   * ROUND-3 REBUILD. This plate used to be the lane's damage-NUMERAL sheet and
   * it captured 88 / 134 / 212 at a 37 px cap height — bigger than a trash
   * enemy's whole head, and against bible §6 and checklist item 9, which
   * reserve numerals for gold and healing. Damage numerals are gone from the
   * game, so the plate now grades the channel that replaced them: the vfx
   * lane's comic banners, sized by hit magnitude by `CombatSystem._shout`.
   * The name is kept so the shot history lines up.
   */
  S.set('combat-numbers', async () => {
    await resetLevel();
    game.towers.clear();
    const V = game.THREE;
    const L = game.world.mainPath.length;
    const marks = [];
    for (let i = 0; i < 5; i++) {
      const e = game.enemies.spawn(i === 4 ? 'troll' : 'orc', {
        distance: L * (0.29 + i * 0.024), lateral: (i % 2 ? 1 : -1) * 0.7, hpScale: 900,
      });
      if (e) marks.push(e);
    }
    game.engine.advance(0.2);

    /**
     * Five real hits at five magnitudes, resolved through the real
     * `_impact` path so the plate shows exactly what a battle frame shows —
     * no forced labels, no synthetic readouts. `chance` in `_shout` is the
     * only stochastic part and it runs on the combat fork, so this is stable
     * run to run.
     */
    const ROWS = [
      { kind: 'arrow',  dmg: 9,   type: 'physical', splash: 0 },
      { kind: 'arrow',  dmg: 27,  type: 'physical', splash: 0 },
      { kind: 'bolt',   dmg: 58,  type: 'magic',    splash: 0 },
      { kind: 'bullet', dmg: 96,  type: 'true',     splash: 0 },
      { kind: 'shell',  dmg: 140, type: 'true',     splash: 2.2 },
    ];
    ROWS.forEach((r, i) => {
      const e = marks[i];
      if (!e) return;
      const from = new V.Vector3(e.pos.x - 0.6, e.pos.y + 1.2, e.pos.z + 0.5);
      const p = game.combat.spawnProjectile({
        kind: r.kind, from, target: e, damage: r.dmg,
        damageType: r.type, splash: r.splash,
      });
      /**
       * Land them 0.17 s apart, not all on one frame. `VFXSystem.word()` holds
       * a 0.16 s global cooldown so a busy frame cannot turn into a wall of
       * banners — five simultaneous impacts therefore produce exactly ONE
       * banner and the plate shows nothing. Spacing them past that cooldown is
       * what lets all five magnitudes be graded side by side, and it is also
       * what a real battle frame looks like.
       */
      if (p) p.t = 0.999 - (i * 0.17) / p.flightTime;
    });
    game.engine.advance(0.72);

    let cx = 0, cz = 0;
    for (const e of marks) { cx += e.pos.x; cz += e.pos.z; }
    poseCamera(cx / (marks.length || 1), 2.2, cz / (marks.length || 1), 21);
  });

  /**
   * THE LANE'S MONEY SHOT. The live battle, zoomed onto the busiest stretch of
   * path so volleys, trails, impacts and readouts are all legible at once —
   * the density check that `battle` proves at full framing.
   */
  S.set('combat-closeup', async (g, opts = {}) => {
    await S.get('battle')(g, { warmup: opts.warmup ?? 5.2 });
    game.towers.select(null);
    let best = null, bestN = -1;
    for (const t of game.towers.list ?? []) {
      if (!t || t.family === 'barracks') continue;
      const n = game.enemies.query(t.x, t.z, t.stats?.range ?? 9).length;
      if (n > bestN) { bestN = n; best = t; }
    }
    const cx = best ? best.x : 0, cz = best ? best.z : 0;
    poseCamera(cx, 1.8, cz, 24);
    game.engine.advance(0.28);
  });

  // ------------------------------------------------------------------ ui
  // OWNER: ui agent. Appended block — do not fold into other lanes' shots.

  /** Every plate glyph, on the real plate at the real size (bible 5.5/5.7). */
  S.set('ui-icon-sheet', async () => {
    await resetLevel();
    game.ui.showIconSheet();
  });

  /** Build radial over a plot the player cannot yet afford — the dimmed read. */
  S.set('ui-build-menu-poor', async () => {
    await resetLevel();
    game.state.gold = 85;
    game.ui.openBuildMenu(game.world.plots[5]);
    game.ui.update(0, game);
    game.engine.advance(0.5);
  });

  /** Barracks ring: one upgrade plus the rally and sell plates. */
  S.set('ui-upgrade-barracks', async () => {
    await resetLevel();
    game.state.gold = 9999;
    const t = game.towers.build(game.world.plots[5], 'barracks', { free: true });
    game.towers.upgrade(t);
    game.towers.select(t);
    game.ui.update(0, game);
    game.engine.advance(0.6);
  });

  /** The defeat card, so both result states get graded. */
  S.set('ui-defeat', async () => {
    await resetLevel();
    game.state.kills = 41; game.state.leaked = 12; game.state.goldEarned = 610;
    game.state.score = 730; game.state.lives = 0;
    game.state.setPhase(Phase.DEFEAT);
  });

  // ---------------------------------------------------------------- world
  /**
   * The level's composition with nothing standing on it: the framing pass on
   * its own. Shipping camera exactly (viewHeight 46), no towers, no wave — so
   * the crop, the border occluders, the terrain value structure and the road
   * silhouette can be graded without actors in the way.
   */
  S.set('world-framing', async () => {
    await resetLevel();
    game.engine.advance(0.5);
  });

  /**
   * The two pieces of architecture that say where the wave enters and leaves.
   * Both are yawed toward the camera and use raked faces; this shot exists so a
   * regression in either (they were invisible for two waves) is caught.
   */
  S.set('world-gateways', async () => {
    await resetLevel();
    game.towers.build(game.world.plots[9], 'archer', { free: true });
    game.towers.build(game.world.plots[0], 'barracks', { free: true });
    game.engine.advance(0.8);
  });

  // ==========================================================================
  // ENEMIES LANE — measurement rigs (wave C round 3)
  // ==========================================================================

  /**
   * The shipping `battle` frame with the enemy groups hidden.
   *
   * CONTRACT §5a's value/saturation ordering is a MEASURED claim ("enemy median
   * V >= terrain V + 12"), and you cannot measure it without knowing which
   * pixels are the enemies. Eyeballing a hue range picks up the violet mage
   * tower and the crimson banners and misses every bone-white surface. This
   * scenario is byte-identical to `battle` except that `enemies.root` and its
   * overlay are invisible, so an exact pixel diff against `battle` is the enemy
   * mask, including the contact shadows and the ink the actors generate.
   */
  S.set('enemies-off', async (g, opts = {}) => {
    await S.get('battle')(g, opts);
    game.towers.select(null);
    game.ui?.update?.(0, game);
    game.enemies.root.visible = false;
    game.enemies.overlay.visible = false;
  });

  /** `battle` with the tower panel closed — the paired frame for `enemies-off`. */
  S.set('enemies-on', async (g, opts = {}) => {
    await S.get('battle')(g, opts);
    game.towers.select(null);
    game.ui?.update?.(0, game);
    game.enemies.root.visible = true;
    // opts.bodies hides the contact-shadow and health-bar overlay only, so a
    // diff against `enemies-off` yields the BODY pixels alone. Measuring the
    // COLOUR LAW over a mask that includes 30 contact shadows reports the
    // shadows' value, not the actors'.
    game.enemies.overlay.visible = !opts.bodies;
  });

  /**
   * The 40 px BLACK BLOB test (bible §4.2), as a frame rather than as a promise.
   * Every type is ranked laterally on open grass at the SHIPPING camera height,
   * so each one is at its true gameplay pixel size and can be cropped, keyed and
   * thresholded independently. Nothing overlaps anything.
   */
  S.set('enemies-blob', async (g, opts = {}) => {
    await resetLevel();
    const types = opts.types ?? ['goblin', 'wolf', 'orc', 'shieldbearer', 'shaman', 'harpy', 'troll'];
    const es = types.map((t) => game.enemies.spawn(t, { distance: 6 }));
    game.engine.advance(1.4);
    // hand-placed on a clear stretch of grass, 4.2 units apart laterally
    es.forEach((e, i) => {
      if (!e) return;
      e.frozen = true;
      e.pos.set(-16 + i * 5.6, 0, 4);
      e.groundY = game.world.heightAt(e.pos.x, e.pos.z);
      e.pos.y = e.groundY;
      e.prevPos.copy(e.pos);
      e.heading = 0;
      if (e.flying) e.pos.y = e.groundY + e.flyHeight;
    });
    game.renderer.cam.bounds = null;
    game.renderer.cam.target.set(0, 1.4, 4);
    game.renderer.updateCamera(0, true);   // cameraHome viewHeight, untouched
    // opts.hide gives the paired empty plate, so each subject can be keyed out
    // of the terrain exactly rather than cropped by eye.
    if (opts.hide) { game.enemies.root.visible = false; game.enemies.overlay.visible = false; }
  });
}
