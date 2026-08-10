/**
 * The deterministic capture API.
 *
 * `tools/shot.mjs` drives the game exclusively through `window.__GAME__`. Every
 * visual-critic agent depends on this contract, so treat the method signatures
 * as frozen — add methods, don't change existing ones.
 *
 * Guarantee: for a fixed (seed, scenario, advance-seconds, viewport), the
 * rendered pixels must be identical across runs. Anything that breaks that —
 * a stray Math.random(), a performance.now() in a shader uniform, an unawaited
 * texture load — is a bug the harness will surface as flaky diffs.
 */
export function installDebugAPI(game) {
  const api = {
    version: 2,
    game,

    /** Resolves once every system has initialised and assets are decoded. */
    ready: game.readyPromise,

    /** True only when the frame is fully settled and safe to capture. */
    get settled() {
      return game.assetsReady === true && game.engine.frame > 0;
    },

    // ---- time control -------------------------------------------------
    pause() { game.engine.paused = true; },
    resume() { game.engine.paused = false; },
    setTimeScale(s) { game.engine.timeScale = s; },

    /**
     * Deterministically simulate `seconds` with rendering suppressed, then draw
     * exactly one frame. Always pause() first for a stable capture.
     */
    advance(seconds) {
      const steps = game.engine.advance(seconds);
      game.engine.renderOnce();
      return { steps, elapsed: game.engine.elapsed, tick: game.engine.tick };
    },

    /** Draw one frame without advancing the sim. */
    renderFrame() { game.engine.renderOnce(); },

    // ---- determinism --------------------------------------------------
    setSeed(seed) {
      game.engine.rng.reset(seed >>> 0);
      game.events.emit('debug:reseed', { seed });
    },

    /**
     * Freeze all time-varying shader uniforms and animation clocks to `t`.
     * Without this, shimmer/flicker effects make every capture differ.
     */
    freezeTime(t = 0) {
      game.frozenTime = t;
      game.events.emit('debug:freeze', { t });
    },
    unfreezeTime() { game.frozenTime = null; game.events.emit('debug:unfreeze', {}); },

    // ---- viewport -----------------------------------------------------
    setViewport(w, h, pixelRatio = 1) {
      game.renderer.forceSize(w, h, pixelRatio);
      game.events.emit('debug:viewport', { w, h, pixelRatio });
    },

    // ---- camera -------------------------------------------------------
    /** @param {{pitch?:number,yaw?:number,distance?:number,target?:[number,number,number]}} p */
    setCamera(p = {}) {
      const c = game.renderer.cam;
      if (p.pitch !== undefined) c.pitch = p.pitch;
      if (p.yaw !== undefined) c.yaw = p.yaw;
      if (p.viewHeight !== undefined) c.viewHeight = p.viewHeight;
      if (p.distance !== undefined) c.viewHeight = p.distance; // legacy alias
      if (p.target) c.target.set(p.target[0], p.target[1], p.target[2]);
      c.shake = 0;
      game.renderer.updateCamera(0, true);
    },
    getCamera() {
      const c = game.renderer.cam;
      return { pitch: c.pitch, yaw: c.yaw, viewHeight: c.viewHeight, target: c.target.toArray() };
    },

    // ---- scenarios ----------------------------------------------------
    /**
     * Put the game into a named, reproducible state for capture.
     * Scenarios are registered by subsystems via `registerScenario()`; run
     * `__GAME__.listScenarios()` in the console to see what exists.
     */
    async loadScenario(name, opts = {}) {
      const fn = game.scenarios.get(name);
      if (!fn) throw new Error(`Unknown scenario "${name}". Available: ${[...game.scenarios.keys()].join(', ')}`);
      game.engine.paused = true;
      api.setSeed(opts.seed ?? 0x5eed1234);
      await fn(game, opts);
      await game.waitForAssets();
      game.engine.renderOnce();
      return name;
    },
    listScenarios() { return [...game.scenarios.keys()]; },

    // ---- introspection for critics ------------------------------------
    stats() {
      const e = game.engine;
      return {
        fps: +e.stats.fps.toFixed(1),
        frameMs: +e.stats.frameMs.toFixed(2),
        simMs: +e.stats.simMs.toFixed(2),
        renderMs: +e.stats.renderMs.toFixed(2),
        drawCalls: e.stats.drawCalls,
        triangles: e.stats.triangles,
        tick: e.tick,
        elapsed: +e.elapsed.toFixed(3),
        entities: game.countEntities?.() ?? null,
        memoryMB: performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) : null,
      };
    },

    /** Rolling perf sample — used by the performance critic. */
    async profile(seconds = 3) {
      const e = game.engine;
      const wasPaused = e.paused;
      e.paused = false;
      const samples = [];
      const t0 = performance.now();
      await new Promise((resolve) => {
        const tick = () => {
          samples.push(e.stats.frameMs);
          if (performance.now() - t0 >= seconds * 1000) resolve();
          else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      e.paused = wasPaused;
      const sorted = samples.slice().sort((a, b) => a - b);
      const pct = (p) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? 0;
      return {
        frames: samples.length,
        avgMs: +(samples.reduce((a, b) => a + b, 0) / samples.length).toFixed(2),
        p50: +pct(0.5).toFixed(2),
        p95: +pct(0.95).toFixed(2),
        p99: +pct(0.99).toFixed(2),
        worstMs: +Math.max(...samples).toFixed(2),
        drawCalls: e.stats.drawCalls,
        triangles: e.stats.triangles,
      };
    },

    /** Errors collected since boot — the harness fails a capture if non-empty. */
    errors() { return game.errorLog.slice(); },
    clearErrors() { game.errorLog.length = 0; },
  };

  window.__GAME__ = api;
  return api;
}
