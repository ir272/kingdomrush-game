import * as THREE from 'three';
import { clamp } from '../core/MathUtils.js';

/**
 * Pointer + keyboard input, hit-testing and camera navigation.
 *
 * OWNER: shared — the UI agent owns what a click *means*; this class only
 * resolves where the pointer is in the world and routes intent as events.
 */
export class InputSystem {
  constructor() {
    this.name = 'input';
    this.ndc = new THREE.Vector2();
    this.ground = new THREE.Vector3();
    this.hasGround = false;
    this.hoverPlot = null;
    this.dragging = false;
    this._dragStart = { x: 0, y: 0 };
    this._camStart = new THREE.Vector3();
    this._downAt = 0;
    this._moved = 0;
  }

  init(game) {
    this.game = game;
    const el = game.renderer.canvas;
    this.el = el;

    el.addEventListener('pointermove', this._onMove = (e) => this._move(e));
    el.addEventListener('pointerdown', this._onDown = (e) => this._down(e));
    window.addEventListener('pointerup', this._onUp = (e) => this._up(e));
    el.addEventListener('wheel', this._onWheel = (e) => this._wheel(e), { passive: false });
    el.addEventListener('contextmenu', this._onCtx = (e) => { e.preventDefault(); this._rightClick(); });
    window.addEventListener('keydown', this._onKey = (e) => this._key(e));
  }

  _updateNDC(e) {
    const r = this.el.getBoundingClientRect();
    this.ndc.x = ((e.clientX - r.left) / r.width) * 2 - 1;
    this.ndc.y = -((e.clientY - r.top) / r.height) * 2 + 1;
  }

  _move(e) {
    this._updateNDC(e);
    const hit = this.game.renderer.screenToGround(this.ndc.x, this.ndc.y, this.ground);
    this.hasGround = !!hit;

    if (this.dragging) {
      const dx = e.clientX - this._dragStart.x;
      const dy = e.clientY - this._dragStart.y;
      this._moved = Math.max(this._moved, Math.hypot(dx, dy));
      const cam = this.game.renderer.cam;
      const k = cam.viewHeight * 0.0023;
      cam.target.x = this._camStart.x - dx * k;
      cam.target.z = this._camStart.z - dy * k / Math.max(0.35, Math.sin(cam.pitch));
      return;
    }

    if (hit) {
      const plot = this.game.world.plotAt(this.ground.x, this.ground.z, 1.9);
      if (plot !== this.hoverPlot) {
        if (this.hoverPlot) this.hoverPlot.hovered = false;
        this.hoverPlot = plot;
        if (plot) plot.hovered = true;
        this.game.events.emit('input:hoverPlot', { plot });
      }
      if (this.game.spells.pending) this.game.spells.updateReticle(this.ground.x, this.ground.z);
    }
  }

  _down(e) {
    if (e.button !== 0) return;
    this._updateNDC(e);
    this.dragging = true;
    this._moved = 0;
    this._downAt = performance.now();
    this._dragStart = { x: e.clientX, y: e.clientY };
    this._camStart.copy(this.game.renderer.cam.target);
  }

  _up(e) {
    if (!this.dragging) return;
    this.dragging = false;
    // A click is a press that barely moved — otherwise it was a camera pan.
    if (this._moved > 6 || performance.now() - this._downAt > 600) return;
    this._updateNDC(e);
    const hit = this.game.renderer.screenToGround(this.ndc.x, this.ndc.y, this.ground);
    if (!hit) return;
    this._click(this.ground.x, this.ground.z);
  }

  _click(x, z) {
    const game = this.game;

    if (game.spells.pending) { game.spells.castAt(x, z); return; }

    // Rally-point re-assignment for a selected barracks.
    const sel = game.state.selectedEntity;
    if (sel?.family === 'barracks' && game.ui?.rallyMode) {
      game.units.setRally(sel, x, z);
      game.ui.rallyMode = false;
      return;
    }

    const plot = game.world.plotAt(x, z, 2.0);
    if (plot) {
      if (plot.tower) game.towers.select(plot.tower);
      else game.events.emit('input:plotClicked', { plot });
      return;
    }
    game.towers.select(null);
    game.events.emit('input:worldClicked', { x, z });
  }

  _rightClick() {
    if (this.game.spells.pending) { this.game.spells.cancelCast(); return; }
    const sel = this.game.state.selectedEntity;
    if (sel?.family === 'barracks' && this.hasGround) {
      this.game.units.setRally(sel, this.ground.x, this.ground.z);
      return;
    }
    this.game.towers.select(null);
  }

  /**
   * Style bible 1.3: "There is no zoom control and no camera rotation. Ever."
   * A fixed camera is why a player can read a 40-enemy wave at a glance — their
   * spatial model of the level never changes. The wheel scrolls wide maps
   * horizontally instead; `__GAME__.setCamera()` can still pose the camera for
   * capture, which is a debug path, not a player one.
   */
  _wheel(e) {
    e.preventDefault();
    const cam = this.game.renderer.cam;
    const b = cam.bounds;
    if (!b) return;
    cam.target.x = clamp(cam.target.x + Math.sign(e.deltaY) * 2.4, b.minX, b.maxX);
  }

  _key(e) {
    const g = this.game;
    switch (e.key.toLowerCase()) {
      case ' ': e.preventDefault(); g.engine.paused = !g.engine.paused; g.events.emit('ui:pauseToggled', { paused: g.engine.paused }); break;
      case 'f': g.engine.timeScale = g.engine.timeScale === 1 ? 2 : 1; g.events.emit('ui:speedChanged', { speed: g.engine.timeScale }); break;
      case 'escape': g.spells.cancelCast(); g.towers.select(null); break;
      case 'n': g.waves.callWave(); break;
      case 'q': g.spells.beginCast('rainOfFire'); break;
      case 'w': g.spells.beginCast('reinforcements'); break;
      default: break;
    }
  }

  dispose() {
    this.el.removeEventListener('pointermove', this._onMove);
    this.el.removeEventListener('pointerdown', this._onDown);
    window.removeEventListener('pointerup', this._onUp);
    this.el.removeEventListener('wheel', this._onWheel);
    this.el.removeEventListener('contextmenu', this._onCtx);
    window.removeEventListener('keydown', this._onKey);
  }
}
