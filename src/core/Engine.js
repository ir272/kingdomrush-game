import { EventBus } from './EventBus.js';
import { RNG } from './RNG.js';

export const SIM_HZ = 60;
export const SIM_DT = 1 / SIM_HZ;
const MAX_STEPS_PER_FRAME = 5; // Spiral-of-death guard.

/**
 * Fixed-timestep simulation with interpolated rendering.
 *
 * Why fixed-step: gameplay must be deterministic given a seed so the visual
 * critics can reproduce a frame byte-for-byte, and so wave pacing doesn't drift
 * with framerate. Rendering stays uncapped and interpolates between the last
 * two sim states via `game.alpha`.
 *
 * Subsystems are plain objects implementing any of:
 *   init(game), fixedUpdate(dt, game), update(dtReal, game), render(alpha, game), dispose()
 * `fixedUpdate` is the only place gameplay state may change.
 */
export class Engine {
  constructor({ seed = 0x5eed1234 } = {}) {
    this.events = new EventBus();
    this.rng = new RNG(seed);
    this.systems = [];
    this._byName = new Map();

    this.running = false;
    this.paused = false;
    this.timeScale = 1;      // 1x / 2x speed control
    this.alpha = 0;          // render interpolation factor
    this.elapsed = 0;        // total simulated seconds
    this.frame = 0;
    this.tick = 0;           // total fixed steps executed

    this._accum = 0;
    this._lastTime = 0;
    this._rafId = 0;
    this._boundLoop = this._loop.bind(this);

    this.stats = { fps: 0, frameMs: 0, simMs: 0, renderMs: 0, steps: 0, drawCalls: 0, triangles: 0 };
    this._fpsAccum = 0; this._fpsFrames = 0;
  }

  add(system) {
    this.systems.push(system);
    if (system.name) this._byName.set(system.name, system);
    return system;
  }

  get(name) { return this._byName.get(name); }

  async initAll(game) {
    for (const s of this.systems) {
      if (s.init) await s.init(game);
    }
  }

  start() {
    if (this.running) return;
    this.running = true;
    this._lastTime = performance.now();
    this._accum = 0;
    this._rafId = requestAnimationFrame(this._boundLoop);
  }

  stop() {
    this.running = false;
    if (this._rafId) cancelAnimationFrame(this._rafId);
    this._rafId = 0;
  }

  _loop(now) {
    if (!this.running) return;
    this._rafId = requestAnimationFrame(this._boundLoop);

    const frameStart = now;
    // Clamp so a background-tab stall doesn't fast-forward the whole battle.
    let dtReal = Math.min((now - this._lastTime) / 1000, 0.25);
    this._lastTime = now;

    this.stats.frameMs = dtReal * 1000;
    this._fpsAccum += dtReal; this._fpsFrames++;
    if (this._fpsAccum >= 0.5) {
      this.stats.fps = this._fpsFrames / this._fpsAccum;
      this._fpsAccum = 0; this._fpsFrames = 0;
    }

    if (!this.paused) {
      this._accum += dtReal * this.timeScale;
      const simStart = performance.now();
      let steps = 0;
      while (this._accum >= SIM_DT && steps < MAX_STEPS_PER_FRAME) {
        this.step();
        this._accum -= SIM_DT;
        steps++;
      }
      if (steps === MAX_STEPS_PER_FRAME) this._accum = 0; // shed the backlog
      this.stats.steps = steps;
      this.stats.simMs = performance.now() - simStart;
      this.alpha = this._accum / SIM_DT;
    }

    // Real-time (unsimulated) updates: input, UI tweens, camera smoothing.
    for (const s of this.systems) if (s.update) s.update(dtReal, this.game);

    const renderStart = performance.now();
    for (const s of this.systems) if (s.render) s.render(this.alpha, this.game);
    this.stats.renderMs = performance.now() - renderStart;

    this.frame++;
    void frameStart;
  }

  /** Advance the simulation exactly one fixed step. */
  step() {
    for (const s of this.systems) if (s.fixedUpdate) s.fixedUpdate(SIM_DT, this.game);
    this.elapsed += SIM_DT;
    this.tick++;
  }

  /**
   * Deterministically fast-forward `seconds` of simulation with no rendering.
   * The screenshot harness uses this to reach a precise game state.
   */
  advance(seconds) {
    const steps = Math.round(seconds * SIM_HZ);
    for (let i = 0; i < steps; i++) this.step();
    this.alpha = 0;
    return steps;
  }

  /** Force a single render pass outside the RAF loop. */
  renderOnce() {
    for (const s of this.systems) if (s.render) s.render(this.alpha, this.game);
  }

  dispose() {
    this.stop();
    for (const s of this.systems) if (s.dispose) s.dispose();
    this.systems.length = 0;
    this._byName.clear();
    this.events.clear();
  }
}
