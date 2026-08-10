import * as THREE from 'three';
import { DEG, damp, clamp } from './MathUtils.js';

/**
 * Owns the WebGL context, scene graph root, and the battle camera.
 *
 * Camera model: ORTHOGRAPHIC at ~53 degrees. This is not a stylistic preference
 * — it is measured. docs/STYLE_BIBLE.md 1.1/1.2: in the reference screenshots
 * identical towers at the top and bottom of frame render at identical pixel
 * size, and parallel path edges never converge. A perspective camera makes the
 * scene read as "generic Unity TD" instead of Kingdom Rush.
 *
 * Zoom is `viewHeight` (world units visible vertically), NOT distance. The
 * standoff only has to clear the geometry and the near plane.
 *
 * Post-processing lives in src/render/PostStack.js and is attached via
 * `setPostStack()`; this class stays renderer-agnostic about effects.
 */

export const CAMERA = {
  pitch: 53 * DEG,      // measured off the range-indicator ellipse in kr-15
  yaw: 0,
  viewHeight: 46,       // world units visible vertically
  distance: 150,        // standoff; irrelevant to framing under ortho
  target: new THREE.Vector3(0, 0, 0),
  minViewHeight: 12,
  maxViewHeight: 74,
};

export class Renderer {
  constructor({ container = document.getElementById('app'), pixelRatioCap = 2 } = {}) {
    this.name = 'renderer';
    this.container = container;
    this.pixelRatioCap = pixelRatioCap;

    this.renderer = new THREE.WebGLRenderer({
      antialias: false,          // handled by the post stack (SMAA/TAA) at higher quality
      alpha: false,
      powerPreference: 'high-performance',
      stencil: false,
      depth: true,
      preserveDrawingBuffer: true, // required for the screenshot harness
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, pixelRatioCap));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.info.autoReset = false;
    container.appendChild(this.renderer.domElement);
    this.canvas = this.renderer.domElement;

    this.scene = new THREE.Scene();
    this.scene.name = 'root';

    // Layer 0: world. Layer 1: unlit overlay (health bars, rings, damage text).
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 420);
    this.camera.layers.enable(1);

    this.cam = {
      pitch: CAMERA.pitch,
      yaw: CAMERA.yaw,
      viewHeight: CAMERA.viewHeight,
      distance: CAMERA.distance,
      target: CAMERA.target.clone(),
      minViewHeight: CAMERA.minViewHeight,
      maxViewHeight: CAMERA.maxViewHeight,
      // Smoothed values the render pass actually uses.
      _pitch: CAMERA.pitch,
      _yaw: CAMERA.yaw,
      _viewHeight: CAMERA.viewHeight,
      _target: CAMERA.target.clone(),
      shake: 0,
      shakeDecay: 3.2,
      bounds: null,   // {minX,maxX,minZ,maxZ} set by the world when a level loads
    };
    this._shakeOffset = new THREE.Vector3();

    this.postStack = null;
    this._resizeObserver = new ResizeObserver(() => this.resize());
    this._resizeObserver.observe(container);
    this.resize();
    this.updateCamera(0, true);
  }

  setPostStack(stack) {
    this.postStack = stack;
    if (stack?.setSize) stack.setSize(this.width, this.height, this.renderer.getPixelRatio());
  }

  resize() {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.width = w; this.height = h;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, this.pixelRatioCap));
    this.renderer.setSize(w, h, false);
    this._applyFrustum();
    if (this.postStack?.setSize) this.postStack.setSize(w, h, this.renderer.getPixelRatio());
  }

  /** Ortho frustum from viewHeight + aspect. Call after any size/zoom change. */
  _applyFrustum() {
    const halfH = this.cam._viewHeight * 0.5;
    const halfW = halfH * (this.width / this.height);
    const c = this.camera;
    c.left = -halfW; c.right = halfW; c.top = halfH; c.bottom = -halfH;
    c.updateProjectionMatrix();
  }

  /** Force an exact backbuffer size — used by the deterministic screenshot harness. */
  forceSize(w, h, pixelRatio = 1) {
    this.width = w; this.height = h;
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(w, h, false);
    this.canvas.style.width = w + 'px';
    this.canvas.style.height = h + 'px';
    this._applyFrustum();
    if (this.postStack?.setSize) this.postStack.setSize(w, h, pixelRatio);
  }

  addShake(amount) { this.cam.shake = Math.min(this.cam.shake + amount, 1.6); }

  /** @param {boolean} snap  Skip smoothing (level load, harness poses). */
  updateCamera(dt, snap = false) {
    const c = this.cam;
    if (c.bounds) {
      c.target.x = clamp(c.target.x, c.bounds.minX, c.bounds.maxX);
      c.target.z = clamp(c.target.z, c.bounds.minZ, c.bounds.maxZ);
    }
    c.viewHeight = clamp(c.viewHeight, c.minViewHeight, c.maxViewHeight);
    if (snap || dt <= 0) {
      c._pitch = c.pitch; c._yaw = c.yaw; c._viewHeight = c.viewHeight; c._target.copy(c.target);
    } else {
      c._pitch = damp(c._pitch, c.pitch, 0.001, dt);
      c._yaw = damp(c._yaw, c.yaw, 0.001, dt);
      c._viewHeight = damp(c._viewHeight, c.viewHeight, 0.0015, dt);
      c._target.x = damp(c._target.x, c.target.x, 0.0008, dt);
      c._target.y = damp(c._target.y, c.target.y, 0.0008, dt);
      c._target.z = damp(c._target.z, c.target.z, 0.0008, dt);
    }
    this._applyFrustum();

    const cp = Math.cos(c._pitch), sp = Math.sin(c._pitch);
    const cy = Math.cos(c._yaw), sy = Math.sin(c._yaw);
    this.camera.position.set(
      c._target.x + c.distance * cp * sy,
      c._target.y + c.distance * sp,
      c._target.z + c.distance * cp * cy,
    );
    this.camera.lookAt(c._target);

    if (c.shake > 0.0001) {
      // Decaying high-frequency trauma curve; squared so small hits stay subtle.
      const t = performance.now() * 0.001;
      const mag = c.shake * c.shake * 0.55;
      this._shakeOffset.set(
        Math.sin(t * 47.3) * mag,
        Math.sin(t * 39.1 + 1.7) * mag * 0.7,
        Math.sin(t * 53.7 + 3.1) * mag,
      );
      this.camera.position.add(this._shakeOffset);
      if (!snap) c.shake = Math.max(0, c.shake - c.shakeDecay * dt);
    }

    this.camera.updateMatrixWorld();
  }

  /** Ground-plane (y=0) hit point for a normalized device coordinate. */
  screenToGround(ndcX, ndcY, out = new THREE.Vector3()) {
    _ray.setFromCamera(_ndc.set(ndcX, ndcY), this.camera);
    const hit = _ray.ray.intersectPlane(_groundPlane, out);
    return hit ? out : null;
  }

  worldToScreen(v3, out = { x: 0, y: 0, visible: true }) {
    _p.copy(v3).project(this.camera);
    out.x = (_p.x * 0.5 + 0.5) * this.width;
    out.y = (-_p.y * 0.5 + 0.5) * this.height;
    out.visible = _p.z < 1;
    return out;
  }

  render(alpha, game) {
    const dt = game?.engine ? Math.min(game.engine.stats.frameMs / 1000, 0.1) : 0.016;
    this.updateCamera(dt);
    this.renderer.info.reset();
    if (this.postStack?.render) this.postStack.render(this.scene, this.camera, alpha);
    else this.renderer.render(this.scene, this.camera);
    const info = this.renderer.info;
    if (game?.engine) {
      game.engine.stats.drawCalls = info.render.calls;
      game.engine.stats.triangles = info.render.triangles;
    }
  }

  dispose() {
    this._resizeObserver.disconnect();
    this.postStack?.dispose?.();
    this.renderer.dispose();
    this.canvas.remove();
  }
}

const _ray = new THREE.Raycaster();
const _ndc = new THREE.Vector2();
const _groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const _p = new THREE.Vector3();
