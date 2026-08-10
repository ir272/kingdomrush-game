import * as THREE from 'three';
import { Engine } from './core/Engine.js';
import { Renderer } from './core/Renderer.js';
import { GameState, Phase } from './game/GameState.js';
import { installDebugAPI } from './core/Debug.js';

import { PostStack } from './render/PostStack.js';
import { LightingRig } from './render/LightingRig.js';
import { MaterialLibrary } from './render/MaterialLibrary.js';
import { World } from './world/World.js';
import { TowerSystem } from './game/towers/TowerSystem.js';
import { EnemySystem } from './game/enemies/EnemySystem.js';
import { CombatSystem } from './game/combat/CombatSystem.js';
import { UnitSystem } from './game/units/UnitSystem.js';
import { SpellSystem } from './game/spells/SpellSystem.js';
import { WaveDirector } from './game/waves/WaveDirector.js';
import { VFXSystem } from './vfx/VFXSystem.js';
import { AudioSystem } from './audio/AudioSystem.js';
import { InputSystem } from './game/InputSystem.js';
import { UISystem } from './ui/UISystem.js';
import { registerScenarios } from './game/scenarios.js';

/**
 * Boot order matters: renderer → materials → lighting → world → gameplay → vfx
 * → ui. Later systems may read earlier ones during init(), never the reverse.
 */
async function boot() {
  const engine = new Engine({ seed: 0x5eed1234 });
  const renderer = new Renderer({ container: document.getElementById('app') });

  /** @type {any} The service locator every subsystem receives. */
  const game = {
    engine,
    renderer,
    scene: renderer.scene,
    camera: renderer.camera,
    events: engine.events,
    rng: engine.rng,
    THREE,

    state: null,
    scenarios: new Map(),
    errorLog: [],
    assetsReady: false,
    frozenTime: null,
    _assetWaiters: [],
    _pendingAssets: 0,

    /**
     * Canonical clock for anything time-varying (shader uniforms, idle sway).
     * Reading `engine.elapsed` directly breaks deterministic capture — always
     * call this instead so `freezeTime()` can pin it.
     */
    time() { return this.frozenTime !== null ? this.frozenTime : this.engine.elapsed; },

    /** Register async work the capture harness must wait on. */
    trackAsset(promise) {
      this._pendingAssets++;
      this.assetsReady = false;
      return Promise.resolve(promise).finally(() => {
        if (--this._pendingAssets <= 0) {
          this._pendingAssets = 0;
          this.assetsReady = true;
          const w = this._assetWaiters.splice(0);
          for (const r of w) r();
        }
      });
    },

    waitForAssets() {
      if (this._pendingAssets <= 0) { this.assetsReady = true; return Promise.resolve(); }
      return new Promise((res) => this._assetWaiters.push(res));
    },

    countEntities() {
      return {
        enemies: game.enemies?.count ?? 0,
        towers: game.towers?.count ?? 0,
        projectiles: game.combat?.projectileCount ?? 0,
        units: game.units?.count ?? 0,
        particles: game.vfx?.particleCount ?? 0,
      };
    },
  };

  game.state = new GameState(game.events);
  engine.game = game;

  // Surface anything that throws so the harness can refuse to grade the frame.
  const record = (msg) => { game.errorLog.push(String(msg)); };
  window.addEventListener('error', (e) => record(e.message));
  window.addEventListener('unhandledrejection', (e) => record(e.reason?.message ?? e.reason));

  // --- system registration (order = init + update order) ----------------
  game.materials = engine.add(new MaterialLibrary());
  game.lighting  = engine.add(new LightingRig());
  game.world     = engine.add(new World());
  game.vfx       = engine.add(new VFXSystem());
  game.combat    = engine.add(new CombatSystem());
  game.enemies   = engine.add(new EnemySystem());
  game.towers    = engine.add(new TowerSystem());
  game.units     = engine.add(new UnitSystem());
  game.spells    = engine.add(new SpellSystem());
  game.waves     = engine.add(new WaveDirector());
  game.input     = engine.add(new InputSystem());
  game.ui        = engine.add(new UISystem());
  game.audio     = engine.add(new AudioSystem());

  // The renderer draws last so every system's per-frame writes land first.
  engine.add(renderer);

  let resolveReady;
  game.readyPromise = new Promise((r) => { resolveReady = r; });

  await engine.initAll(game);

  // Post stack needs the fully-populated scene to build its render targets.
  const post = new PostStack(game);
  renderer.setPostStack(post);
  game.post = post;

  registerScenarios(game);
  installDebugAPI(game);

  await game.world.loadLevel(game.world.defaultLevelId);
  await game.waitForAssets();

  game.state.setPhase(Phase.PREPARE);
  engine.start();

  document.getElementById('boot')?.classList.add('hidden');
  resolveReady(game);

  // Handy for poking at things in devtools.
  window.game = game;
  window.THREE = THREE;

  return game;
}

boot().catch((err) => {
  console.error('[boot] fatal', err);
  const b = document.getElementById('boot');
  if (b) { b.textContent = 'Boot failed — see console'; b.style.color = '#d8412e'; }
});
