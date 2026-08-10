import * as THREE from 'three';
import { Path } from './Path.js';
import { RNG } from '../core/RNG.js';
import { Terrain, WATER_Y } from './Terrain.js';
import { paintGround, paintWater, paintWaveSheet } from './TerrainPainter.js';
import { buildSpecies, scatterProps, buildInstances } from './Props.js';
import { buildBridge, buildWall, STRUCTURE_BUILDERS } from './Structures.js';
import { Plots } from './Plots.js';
import { Water } from './Water.js';
import greenfields from './levels/greenfields.js';

const LEVELS = { greenfields };

/**
 * Terrain, lanes, water, buildable plots and set dressing.
 *
 * OWNER: world agent — everything under src/world/. Other systems read
 * `world.paths`, `world.plots` and `world.heightAt()` but never mutate them.
 *
 * A level "bake" (height grid, painted textures, merged prop geometry,
 * instanced scatter) is deterministic and expensive, so it is built once and
 * cached by level id. Scenario reloads — which the screenshot harness does for
 * every single shot — just re-attach the cached group and reset plot state.
 */
export class World {
  constructor() {
    this.name = 'world';
    this.defaultLevelId = 'greenfields';
    this.level = null;
    this.paths = [];
    this.plots = [];
    this.root = null;
    this.terrain = null;
    this.water = null;
    this._bakes = new Map();
    this._attached = null;
  }

  init(game) {
    this.game = game;
    this.root = new THREE.Group();
    this.root.name = 'world';
    game.scene.add(this.root);
    this.rng = new RNG(0xbeef01);
  }

  async loadLevel(id) {
    const def = LEVELS[id];
    if (!def) throw new Error(`Unknown level "${id}"`);
    this.unload();
    this.level = def;

    this.game.lighting?.applyTheme(def.theme || {});
    this.game.renderer.cam.bounds = {
      minX: def.bounds.minX * 0.35, maxX: def.bounds.maxX * 0.35,
      minZ: def.bounds.minZ * 0.35, maxZ: def.bounds.maxZ * 0.35,
    };
    const home = def.cameraHome;
    if (home) {
      const c = this.game.renderer.cam;
      c.target.set(...home.target);
      c.viewHeight = home.viewHeight ?? home.distance;
      c.pitch = home.pitch; c.yaw = home.yaw;
      this.game.renderer.updateCamera(0, true);
    }

    let bake = this._bakes.get(id);
    if (!bake) {
      bake = await this.game.trackAsset(
        Promise.resolve().then(() => this._bake(def)),
      );
      this._bakes.set(id, bake);
    }

    this.paths = bake.lanes;
    this.mainPath = this.paths[0];
    this.terrain = bake.terrain;
    this.water = bake.water;
    this._plots = bake.plots;
    this._plots.reset();
    this.plots = this._plots.plots;

    this.root.add(bake.group);
    this._attached = bake;

    this.game.state.reset({
      startGold: def.startGold, startLives: def.startLives, totalWaves: def.waves.length,
    });
    this.game.events.emit('level:loaded', { level: def });
    return def;
  }

  unload() {
    if (this._attached) {
      this.root.remove(this._attached.group);
      this._attached = null;
    }
    this.paths = [];
    this.plots = [];
    this.terrain = null;
    this.water = null;
  }

  // ------------------------------------------------------------------ bake
  _bake(def) {
    const game = this.game;
    const rng = this.rng;
    rng.reset(0xbeef01);

    const lanes = def.paths.map((p) => new Path(p.waypoints, { id: p.id, width: p.width }));
    const river = def.river
      ? new Path(def.river.waypoints, { id: 'river', width: def.river.width })
      : null;

    const terrain = new Terrain(def, lanes, river).bake();

    // --- painted surfaces -------------------------------------------------
    const ground = paintGround(terrain, def, rng.fork(11));
    const water = paintWater(terrain, def, rng.fork(23));
    const waveSheet = paintWaveSheet(def, rng.fork(37));

    const group = new THREE.Group();
    group.name = 'levelBake';

    // --- materials --------------------------------------------------------
    const terrainMat = game.materials.stylized({
      color: 0xffffff, roughness: 0.97, metalness: 0,
      bands: 3, rim: 0.07, shadowTint: 0.5, tag: 'terrain',
    });
    terrainMat.map = ground.texture;
    terrainMat.needsUpdate = true;

    const propMat = game.materials.stylized({
      color: 0xffffff, roughness: 0.9, metalness: 0,
      bands: 3, flat: true, rim: 0.3, shadowTint: 0.42, tag: 'props',
    });
    propMat.vertexColors = true;
    propMat.needsUpdate = true;

    const plotMat = game.materials.stylized({
      color: 0xffffff, roughness: 0.85, metalness: 0,
      bands: 3, rim: 0.22, shadowTint: 0.35, tag: 'plots',
    });
    plotMat.vertexColors = true;
    plotMat.needsUpdate = true;

    const glowMat = game.materials.overlay({
      transparent: true, opacity: 1, depthTest: true,
      additive: true, side: THREE.DoubleSide, tag: 'plotGlow',
    });

    // --- terrain ----------------------------------------------------------
    const terrainMesh = terrain.buildMesh(terrainMat);
    group.add(terrainMesh);

    // --- water ------------------------------------------------------------
    const waterRig = new Water(game, def, water.texture, waveSheet);
    group.add(waterRig.group);

    // --- structures -------------------------------------------------------
    for (const S of def.structures || []) {
      const fn = STRUCTURE_BUILDERS[S.type];
      if (!fn) continue;
      // `anchor` lets a structure take its base height from somewhere other
      // than its own centre. The waterfall needs it: its mass stands on the
      // ridge but its plunge pool has to land on the river surface, so it is
      // levelled off the carved channel a few units downstream instead.
      const a = S.anchor;
      const gy = a ? terrain.groundAt(a[0], a[1]) : terrain.groundAt(S.x, S.z);
      const mesh = fn({ ...S, y: gy - 0.15 }, def.paint);
      mesh.material = propMat;
      group.add(mesh);
    }
    for (const W of def.walls || []) {
      const mesh = buildWall({ ...W, y: terrain.groundAt(W.x, W.z) }, def.paint);
      mesh.material = propMat;
      group.add(mesh);
    }
    for (const B of terrain.bridges) {
      const mesh = buildBridge(B, def.paint);
      mesh.material = propMat;
      group.add(mesh);
    }

    // --- set dressing -----------------------------------------------------
    const species = buildSpecies(def.paint);
    const records = scatterProps(terrain, def, rng.fork(101));
    const instanced = buildInstances(species, records, propMat);
    for (const m of instanced) group.add(m);

    // --- build plots ------------------------------------------------------
    const plots = new Plots(game, terrain, def, plotMat, glowMat);
    plots.addTo(group);

    let propCount = 0;
    for (const k of Object.keys(records)) propCount += records[k].length;
    this.stats = { props: propCount, species: instanced.length, bridges: terrain.bridges.length };

    return { terrain, lanes, river, group, plots, water: waterRig, ground, species };
  }

  // -------------------------------------------------------------- queries
  heightAt(x, z) { return this.terrain ? this.terrain.heightAt(x, z) : 0; }
  /** Terrain surface ignoring bridge decks — used by set dressing. */
  groundAt(x, z) { return this.terrain ? this.terrain.groundAt(x, z) : 0; }
  /** True where the given point is open water. */
  isWater(x, z) { return this.terrain ? this.terrain.groundAt(x, z) < WATER_Y : false; }

  plotAt(x, z, radius = 1.8) {
    let best = null, bestD2 = radius * radius;
    for (const p of this.plots) {
      const dx = p.x - x, dz = p.z - z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestD2) { bestD2 = d2; best = p; }
    }
    return best;
  }

  // ------------------------------------------------------------ per-frame
  /**
   * Presentation only. Lives in render() rather than update() because the
   * capture harness draws frames without ever running the real-time loop.
   */
  render(alpha, game) {
    const t = game.time();
    this.water?.update(t);
    this._plots?.update(game);
  }

  dispose() {
    this.unload();
    for (const bake of this._bakes.values()) {
      bake.group.traverse((o) => { if (o !== bake.group) o.geometry?.dispose?.(); });
      bake.plots.dispose();
      bake.water.dispose();
      bake.ground.texture.dispose();
    }
    this._bakes.clear();
    this.root?.parent?.remove(this.root);
  }
}
