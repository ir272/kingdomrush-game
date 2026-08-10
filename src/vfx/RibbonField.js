import * as THREE from 'three';
import { clamp01 } from '../core/MathUtils.js';
import { ADDITIVE_EXPOSURE } from './ramps.js';

/**
 * Tapered trail ribbons — arrow streaks, magic-bolt tails, meteor descents.
 *
 * §6: "arrows travel flat and fast ... with a visible motion streak. Magic bolts
 * are homing and leave a THICK TAPERED RIBBON trail." §7: the arcane beams in
 * kr-01 are "~8 px cores with a ~24 px glow and a visible sine wobble".
 *
 * A ribbon is a history ring-buffer of world points. Every live ribbon writes
 * into ONE shared vertex buffer, so the whole trail system is two draw calls
 * (additive + normal) no matter how many projectiles are in flight.
 *
 * WIDTH DIRECTION. The ribbon must face the camera, but our camera never
 * rotates, so `cross(segmentDir, cameraForward)` is stable and cheap — no
 * per-vertex billboarding, no view-dependent popping between frames.
 *
 * Each ribbon draws TWO layers: a wide soft glow and a narrow hot core. That
 * doubles the vertex count and is worth it — a single-layer ribbon reads as a
 * flat streak, a core-plus-glow reads as light.
 */

const SEG = 22;           // history points per ribbon
const MAX_RIBBONS = 56;
const LAYERS = 2;         // 0 = glow (wide, dim), 1 = core (narrow, hot)

/** @type {Record<string, object>} */
export const TRAIL_STYLES = {
  arrow: {
    ramp: 'steel', gainCore: 2.2, gainGlow: 1.1,
    width: 0.10, glowMul: 2.8, fade: 0.15, additive: true,
    rt0: 0.18, rt1: 0.95, alpha: 0.9,
  },
  bullet: {
    ramp: 'fireHot', gainCore: 2.6, gainGlow: 1.2,
    width: 0.08, glowMul: 3.0, fade: 0.12, additive: true,
    rt0: 0.15, rt1: 1.0, alpha: 0.95,
  },
  /**
   * §7 verbatim: magic bolts are "a bright core + a THICK TAPERED RIBBON trail
   * with a soft outer glow ... a visible sine wobble". Round 1 ran this at
   * width 0.19 with fade 0.34 and it was invisible at gameplay scale; the
   * ribbon is now ~0.35 units across at the head (8 px) with a 0.7-unit glow,
   * and it lives long enough that ~10 segments are on screen at once.
   */
  bolt: {
    ramp: 'arcane', gainCore: 2.4, gainGlow: 1.6,
    width: 0.175, glowMul: 2.1, fade: 0.46, additive: true,
    rt0: 0.10, rt1: 1.0, alpha: 1.0, wobble: 0.17,
  },
  shell: {
    ramp: 'smokeDark', gainCore: 1.0, gainGlow: 1.0,
    width: 0.22, glowMul: 1.8, fade: 0.60, additive: false,
    rt0: 0.15, rt1: 1.0, alpha: 0.85,
  },
  // Deliberately dimmed from round 1: the ROCK is the meteor now (see
  // VFXSystem._updateMeteors), and a fat additive streak on top of it is what
  // made the barrage read as lens flare.
  meteor: {
    ramp: 'flame', gainCore: 1.5, gainGlow: 0.85,
    width: 0.15, glowMul: 1.9, fade: 0.26, additive: true,
    rt0: 0.20, rt1: 1.0, alpha: 0.9,
  },
  soul: {
    ramp: 'soul', gainCore: 2.3, gainGlow: 1.1,
    width: 0.10, glowMul: 3.0, fade: 0.55, additive: true,
    rt0: 0.0, rt1: 1.0, alpha: 0.9,
  },
  holy: {
    ramp: 'holy', gainCore: 2.6, gainGlow: 1.3,
    width: 0.13, glowMul: 3.2, fade: 0.30, additive: true,
    rt0: 0.0, rt1: 1.0, alpha: 1.0,
  },
};

export class RibbonField {
  constructor(ramps) {
    this.ramps = ramps;
    const N = MAX_RIBBONS * SEG;
    this.rx = new Float32Array(N); this.ry = new Float32Array(N); this.rz = new Float32Array(N);
    this.rage = new Float32Array(N);
    this.head = new Int32Array(MAX_RIBBONS);
    this.len = new Int32Array(MAX_RIBBONS);
    this.alive = new Uint8Array(MAX_RIBBONS);
    this.detached = new Uint8Array(MAX_RIBBONS);
    this.styleId = new Array(MAX_RIBBONS).fill('arrow');
    this.stamp = new Int32Array(MAX_RIBBONS);
    this.phase = new Float32Array(MAX_RIBBONS);
    this._free = [];
    for (let i = MAX_RIBBONS - 1; i >= 0; i--) this._free.push(i);
    this._rgb = new Float32Array(3);
    this._fwd = new THREE.Vector3();
  }

  init(game) {
    this.game = game;
    this.batchAdd = makeRibbonBatch(THREE.AdditiveBlending, 21);
    this.batchNorm = makeRibbonBatch(THREE.NormalBlending, 19);
    for (const b of [this.batchAdd, this.batchNorm]) {
      b.mesh.layers.set(1);
      game.scene.add(b.mesh);
    }
  }

  /** @returns {number} ribbon handle, or -1 when saturated. */
  acquire(style) {
    const i = this._free.pop();
    if (i === undefined) return -1;
    this.alive[i] = 1;
    this.detached[i] = 0;
    this.head[i] = -1;
    this.len[i] = 0;
    this.styleId[i] = TRAIL_STYLES[style] ? style : 'arrow';
    this.phase[i] = (i * 1.618) % 6.2831853;
    return i;
  }

  /** Let the trail finish fading in place rather than snapping out of existence. */
  detach(i) { if (i >= 0 && this.alive[i]) this.detached[i] = 1; }

  release(i) {
    if (i < 0 || !this.alive[i]) return;
    this.alive[i] = 0;
    this.len[i] = 0;
    this._free.push(i);
  }

  /** Append a world-space sample to the head of ribbon `i`. */
  push(i, x, y, z) {
    if (i < 0 || !this.alive[i] || this.detached[i]) return;
    const base = i * SEG;
    const h = (this.head[i] + 1) % SEG;
    this.head[i] = h;
    this.rx[base + h] = x; this.ry[base + h] = y; this.rz[base + h] = z;
    this.rage[base + h] = 0;
    if (this.len[i] < SEG) this.len[i]++;
  }

  fixedUpdate(dt) {
    for (let i = 0; i < MAX_RIBBONS; i++) {
      if (!this.alive[i]) continue;
      const st = TRAIL_STYLES[this.styleId[i]];
      const base = i * SEG;
      let visible = 0;
      for (let k = 0; k < this.len[i]; k++) {
        const idx = base + k;
        this.rage[idx] += dt;
        if (this.rage[idx] < st.fade) visible++;
      }
      if (visible === 0 && this.detached[i]) this.release(i);
    }
  }

  clear() {
    for (let i = 0; i < MAX_RIBBONS; i++) if (this.alive[i]) this.release(i);
  }

  render() {
    const cam = this.game.camera;
    // Under a fixed ortho camera the view direction is constant across the
    // frame, so one vector serves every ribbon vertex.
    this._fwd.set(0, 0, -1).applyQuaternion(cam.quaternion).normalize();
    const fx = this._fwd.x, fy = this._fwd.y, fz = this._fwd.z;

    const A = this.batchAdd, B = this.batchNorm;
    A.v = 0; B.v = 0;
    const rgb = this._rgb;

    for (let i = 0; i < MAX_RIBBONS; i++) {
      if (!this.alive[i] || this.len[i] < 2) continue;
      const st = TRAIL_STYLES[this.styleId[i]];
      const b = st.additive ? A : B;
      const rampId = this.ramps.id(st.ramp);
      const base = i * SEG;
      const n = this.len[i];
      const h = this.head[i];

      for (let layer = 0; layer < LAYERS; layer++) {
        if (b.v + n * 2 > b.maxVerts) break;
        const isCore = layer === 1;
        const wMul = isCore ? 1 : st.glowMul;
        const gain = (isCore ? st.gainCore : st.gainGlow) * (st.additive ? ADDITIVE_EXPOSURE : 1);
        const aMul = (isCore ? 1 : 0.42) * (st.alpha ?? 1);
        const start = b.v;
        let wrote = 0;

        for (let k = 0; k < n; k++) {
          // k = 0 is the newest sample (the head end of the trail).
          const idx = base + ((h - k + SEG * 2) % SEG);
          const age = clamp01(this.rage[idx] / st.fade);
          const px = this.rx[idx], py = this.ry[idx], pz = this.rz[idx];

          // Tangent from the neighbouring samples.
          const idxN = base + ((h - Math.max(0, k - 1) + SEG * 2) % SEG);
          const idxP = base + ((h - Math.min(n - 1, k + 1) + SEG * 2) % SEG);
          let tx = this.rx[idxN] - this.rx[idxP];
          let ty = this.ry[idxN] - this.ry[idxP];
          let tz = this.rz[idxN] - this.rz[idxP];
          let tl = Math.hypot(tx, ty, tz);
          if (tl < 1e-5) { tx = 1; ty = 0; tz = 0; tl = 1; }
          tx /= tl; ty /= tl; tz /= tl;

          // side = normalize(tangent x cameraForward)
          let sx = ty * fz - tz * fy;
          let sy = tz * fx - tx * fz;
          let sz = tx * fy - ty * fx;
          const sl = Math.hypot(sx, sy, sz) || 1;
          sx /= sl; sy /= sl; sz /= sl;

          // Taper: fat at the head, needle at the tail (bible: "thick tapered").
          const u = k / (n - 1);
          let w = st.width * wMul * (1 - u * 0.82) * (1 - age * 0.55);
          if (k === 0) w *= 0.55;                 // rounded nose rather than a chisel
          let ox = 0, oy = 0, oz = 0;
          if (st.wobble) {                        // §7 "a visible sine wobble"
            const s = Math.sin(u * 11.0 + this.phase[i]) * st.wobble * (1 - u * 0.5);
            ox = sx * s; oy = sy * s; oz = sz * s;
          }

          this.ramps.evalTo(rampId, st.rt0 + (st.rt1 - st.rt0) * Math.max(u, age), gain, rgb);
          const a = (1 - age) * (1 - u * u * 0.7) * aMul;

          const o = b.v * 3, o2 = b.v * 3 + 3;
          b.pos[o] = px + ox + sx * w; b.pos[o + 1] = py + oy + sy * w; b.pos[o + 2] = pz + oz + sz * w;
          b.pos[o2] = px + ox - sx * w; b.pos[o2 + 1] = py + oy - sy * w; b.pos[o2 + 2] = pz + oz - sz * w;
          b.col[o] = rgb[0]; b.col[o + 1] = rgb[1]; b.col[o + 2] = rgb[2];
          b.col[o2] = rgb[0]; b.col[o2 + 1] = rgb[1]; b.col[o2 + 2] = rgb[2];
          b.alpha[b.v] = a; b.alpha[b.v + 1] = a;
          b.v += 2;
          wrote++;
        }

        for (let k = 0; k < wrote - 1; k++) {
          const v0 = start + k * 2;
          b.idx[b.i++] = v0; b.idx[b.i++] = v0 + 1; b.idx[b.i++] = v0 + 2;
          b.idx[b.i++] = v0 + 1; b.idx[b.i++] = v0 + 3; b.idx[b.i++] = v0 + 2;
        }
      }
    }

    finishRibbon(A);
    finishRibbon(B);
  }

  dispose() {
    for (const b of [this.batchAdd, this.batchNorm]) {
      b.mesh.parent?.remove(b.mesh);
      b.geo.dispose(); b.mat.dispose();
    }
  }
}

function makeRibbonBatch(blending, renderOrder) {
  const maxVerts = MAX_RIBBONS * SEG * 2 * LAYERS;
  const maxIdx = MAX_RIBBONS * (SEG - 1) * 6 * LAYERS;
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(maxVerts * 3);
  const colr = new Float32Array(maxVerts * 3);
  const alpha = new Float32Array(maxVerts);
  const idx = new Uint16Array(maxIdx);
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aColor', new THREE.BufferAttribute(colr, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aAlpha', new THREE.BufferAttribute(alpha, 1).setUsage(THREE.DynamicDrawUsage));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.setDrawRange(0, 0);
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1000);

  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, depthTest: true,
    blending, side: THREE.DoubleSide, toneMapped: false,
    uniforms: {},
    vertexShader: /* glsl */`
      attribute vec3 aColor; attribute float aAlpha;
      varying vec3 vCol; varying float vAlpha;
      void main() {
        vCol = aColor; vAlpha = aAlpha;
        gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
      }`,
    fragmentShader: /* glsl */`
      varying vec3 vCol; varying float vAlpha;
      void main() {
        gl_FragColor = vec4( vCol, vAlpha );
        if ( gl_FragColor.a < 0.004 ) discard;
      }`,
  });
  mat.allowOverride = false;

  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = renderOrder;
  mesh.name = 'vfx-ribbons';
  return { mesh, geo, mat, pos, col: colr, alpha, idx, v: 0, i: 0, maxVerts, maxIdx };
}

function finishRibbon(b) {
  b.geo.setDrawRange(0, b.i);
  if (b.i > 0) {
    b.geo.attributes.position.needsUpdate = true;
    b.geo.attributes.aColor.needsUpdate = true;
    b.geo.attributes.aAlpha.needsUpdate = true;
    b.geo.index.needsUpdate = true;
  }
  b.i = 0; b.v = 0;
}
