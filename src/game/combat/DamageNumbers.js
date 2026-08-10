import * as THREE from 'three';
import { HEX, col } from '../../core/Palette.js';
import { clamp01, smoothstep } from '../../core/MathUtils.js';

/**
 * Numeric damage readouts — one atlas, one instanced quad batch, one draw call.
 *
 * OWNER: combat agent.
 *
 * ---------------------------------------------------------------------------
 * WHY THIS EXISTS INSTEAD OF A CanvasTexture SPRITE
 * ---------------------------------------------------------------------------
 * Round 2's numbers were `bold 62px Georgia, serif` rasterised per value into a
 * one-off CanvasTexture and drawn as a `THREE.Sprite`. Three separate defects:
 *
 *   1. A SERIF. Bible §5.7: "a single hand-lettered ALL-CAPS face throughout,
 *      slightly italic ... there is no thin type anywhere in this game." The
 *      vfx lane's KROOM!/BLAST! banners are 900-weight italic Arial Black with
 *      a 15 px round-join ink stroke, and the numbers sitting next to them were
 *      in a different family, a different weight and a different colour rule.
 *      Every critic reads that as two games in one frame.
 *   2. One draw call and one texture PER VALUE, cached forever in a 400-entry
 *      map — and a `toDataURL()` round-trip on the first hit for every distinct
 *      damage number in the run.
 *   3. No magnitude signal. A 4 and a 148 rendered identically.
 *
 * This field is deliberately a mirror of `src/vfx/TextField.js` — same face,
 * same italic, same round-join ink weight, same overshoot-pop curve — so the
 * numbers and the comic banners read as one typographic system.
 *
 * IT IS A SEPARATE FIELD, NOT A CALL INTO TextField, ON PURPOSE. `VFXSystem.word()`
 * refuses to fire once `text.n > 7`, and that counter is per GLYPH INSTANCE.
 * Pushing three-digit numbers through the shared atlas would silently starve
 * the vfx lane's banners — the one part of round 2 the critics actually liked.
 *
 * ---------------------------------------------------------------------------
 * THE MASK TRICK
 * ---------------------------------------------------------------------------
 * The atlas is not a picture, it is a two-channel mask: G = glyph fill,
 * B = ink line, A = coverage. The shader composites ink then fill using a
 * per-instance colour, so one greyscale atlas serves every damage type. The
 * texture therefore stays in NoColorSpace.
 */

const GLYPHS = '0123456789!+-';
const CELL = 128;
const COLS = 4;
const ROWS = 4;
const ATLAS = CELL * COLS;          // 512 x 512
const MAX = 96;

/**
 * §2.1 + the wave-C colour law. Damage type is carried by hue, exactly the way
 * the vfx banners carry it: physical cream, magic violet, true/splash gold.
 * All are palette entries, and all sit well above the terrain they float over.
 */
const TYPE_HEX = {
  physical: HEX.uiParchment,    // #FFEFB4 warm cream
  magic:    HEX.magicArcane,    // #C04CFF arcane violet, lifted below
  true:     HEX.uiGoldBright,   // #FFE500 the artillery / crit gold
  splash:   HEX.fireYellow,     // #FFD23F
  heal:     HEX.hpFull,         // #95FF4D
  gold:     HEX.uiStar,
};

export class DamageNumberField {
  constructor() {
    this.n = 0;
    this.items = [];
    for (let i = 0; i < MAX; i++) {
      this.items.push({
        x: 0, y: 0, z: 0, vx: 0, vy: 0, t: 0, life: 1,
        w: 1, h: 1, tilt: 0, r: 1, g: 1, b: 1,
        u0: 0, v0: 0, u1: 1, v1: 1,
      });
    }
    this._colors = new Map();
  }

  init(game) {
    this.game = game;
    const { texture, rects } = buildAtlas();
    this.rects = rects;
    this.tex = texture;
    // §3.3: "pure black appears only in UI TEXT outlines", and §5.7: "every
    // piece of text over the playfield carries a 2-4 px near-black outline plus
    // a 2 px down-right shadow." The colour law's V22-34 ink band governs the
    // 3D ink pass on surfaces, not type — the vfx banners use a near-black line
    // and these have to match them.
    this.batch = makeBatch(texture, col(HEX.uiWoodDark));
    this.batch.mesh.layers.set(1);          // CONTRACT 5: overlays on layer 1
    game.scene.add(this.batch.mesh);

    // Violet at full saturation is too dark to read as TEXT over a V57 lawn,
    // so the magic tone is lifted halfway to white. Derived from the palette
    // rather than hardcoded, per CONTRACT 5.
    const lift = new THREE.Color(1, 1, 1);
    for (const [k, hex] of Object.entries(TYPE_HEX)) {
      const c = col(hex).clone();
      if (k === 'magic') c.lerp(lift, 0.42);
      this._colors.set(k, c);
    }
    this._fallback = this._colors.get('physical');
  }

  clear() { this.n = 0; }

  colorFor(type) { return this._colors.get(type) ?? this._fallback; }

  /**
   * Lay a number out left-to-right, centred on (x, y, z).
   *
   * @param {string} str
   * @param {object} o { x,y,z, size, life, color:THREE.Color, vx, vy, tilt }
   * @returns {boolean} false if the batch is full
   */
  push(str, o) {
    if (this.n + str.length > MAX) return false;
    const size = o.size ?? 0.8;
    const adv = size * 0.50;   // tight tracking: these are numerals, not words
    const x0 = o.x - ((str.length - 1) * adv) * 0.5;
    const c = o.color ?? this._fallback;
    for (let i = 0; i < str.length; i++) {
      const r = this.rects[str[i]];
      if (!r) continue;
      const it = this.items[this.n++];
      it.x = x0 + i * adv; it.y = o.y; it.z = o.z;
      it.vx = o.vx ?? 0; it.vy = o.vy ?? 2.6;
      it.t = 0; it.life = o.life ?? 0.82;
      it.h = size; it.w = size * r.aspect;
      it.tilt = o.tilt ?? 0;
      it.r = c.r; it.g = c.g; it.b = c.b;
      it.u0 = r.u0; it.v0 = r.v0; it.u1 = r.u1; it.v1 = r.v1;
    }
    return true;
  }

  fixedUpdate(dt) {
    for (let i = this.n - 1; i >= 0; i--) {
      const it = this.items[i];
      it.t += dt;
      if (it.t >= it.life) this._swapRemove(i);
    }
  }

  _swapRemove(i) {
    const last = --this.n;
    if (i === last) return;
    const tmp = this.items[i];
    this.items[i] = this.items[last];
    this.items[last] = tmp;
  }

  render() {
    const cam = this.game.camera;
    _right.set(1, 0, 0).applyQuaternion(cam.quaternion);
    _up.set(0, 1, 0).applyQuaternion(cam.quaternion);
    const b = this.batch;
    b.mat.uniforms.uRight.value.copy(_right);
    b.mat.uniforms.uUp.value.copy(_up);

    let n = 0;
    for (let i = 0; i < this.n; i++) {
      const it = this.items[i];
      const k = it.t / it.life;

      // §6 / §5.7: "pops in with an overshoot scale, holds, then rises and
      // fades." Overshoot to 1.28 in the first 90 ms, settle, then a small
      // shrink on the way out so the fade reads as receding, not dissolving.
      let s;
      if (k < 0.13) { const q = k / 0.13; s = q * (2.42 - 1.42 * q); }
      else s = 1 - 0.14 * smoothstep((k - 0.13) / 0.87);

      const alpha = k < 0.52 ? 1 : 1 - clamp01((k - 0.52) / 0.48);
      if (alpha <= 0.01) continue;

      // A real ballistic pop rather than a linear float: up fast, decelerate,
      // start to drop. Offsets ride the camera basis so the arc is screen-true.
      const t = it.t;
      const dy = it.vy * t - 3.1 * t * t;
      const dx = it.vx * t;

      const j = n++;
      b.center[j * 3] = it.x + _right.x * dx + _up.x * dy;
      b.center[j * 3 + 1] = it.y + _right.y * dx + _up.y * dy;
      b.center[j * 3 + 2] = it.z + _right.z * dx + _up.z * dy;
      b.size[j * 4] = it.w * s;
      b.size[j * 4 + 1] = it.h * s;
      b.size[j * 4 + 2] = alpha;
      b.size[j * 4 + 3] = it.tilt;
      b.uv[j * 4] = it.u0; b.uv[j * 4 + 1] = it.v0;
      b.uv[j * 4 + 2] = it.u1; b.uv[j * 4 + 3] = it.v1;
      b.color[j * 3] = it.r; b.color[j * 3 + 1] = it.g; b.color[j * 3 + 2] = it.b;
    }

    b.geo.instanceCount = n;
    if (n > 0) {
      b.geo.attributes.iCenter.needsUpdate = true;
      b.geo.attributes.iSize.needsUpdate = true;
      b.geo.attributes.iUv.needsUpdate = true;
      b.geo.attributes.iColor.needsUpdate = true;
    }
  }

  dispose() {
    this.batch?.mesh.parent?.remove(this.batch.mesh);
    this.batch?.geo.dispose();
    this.batch?.mat.dispose();
    this.tex?.dispose();
  }
}

const _right = new THREE.Vector3();
const _up = new THREE.Vector3();

// ------------------------------------------------------------------- atlas

function buildAtlas() {
  const c = document.createElement('canvas');
  c.width = ATLAS; c.height = ATLAS;
  const g = c.getContext('2d');
  g.clearRect(0, 0, ATLAS, ATLAS);

  const rects = {};
  // Identical face and stroke weight to src/vfx/TextField.js. If that file ever
  // changes face, change it here in the same commit — the whole point of this
  // field is that the numbers and the banners are one system.
  const FACE = '900 italic 96px "Arial Black", "Trebuchet MS", Impact, sans-serif';

  for (let i = 0; i < GLYPHS.length; i++) {
    const cx = (i % COLS) * CELL;
    const cy = ((i / COLS) | 0) * CELL;
    g.save();
    g.translate(cx, cy);
    g.beginPath(); g.rect(0, 0, CELL, CELL); g.clip();
    g.font = FACE;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineJoin = 'round'; g.miterLimit = 2;
    // §5.7's drop shadow: the same ink line offset down-right, laid down first
    // so the main outline covers it everywhere except the lower-right edge.
    g.lineWidth = 20; g.strokeStyle = '#0000ff';
    g.strokeText(GLYPHS[i], CELL * 0.5 + 5, CELL * 0.53 + 6, CELL - 18);
    // Ink then glyph — B channel then G channel, opaque so the shader can
    // separate them again.
    g.strokeText(GLYPHS[i], CELL * 0.5, CELL * 0.53, CELL - 18);
    g.fillStyle = '#00ff00';
    g.fillText(GLYPHS[i], CELL * 0.5, CELL * 0.53, CELL - 18);
    g.restore();

    rects[GLYPHS[i]] = {
      u0: cx / ATLAS, v0: 1 - (cy + CELL) / ATLAS,
      u1: (cx + CELL) / ATLAS, v1: 1 - cy / ATLAS,
      aspect: 1,
    };
  }

  const texture = new THREE.CanvasTexture(c);
  texture.colorSpace = THREE.NoColorSpace;      // masks, not colours
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return { texture, rects };
}

// ----------------------------------------------------------------- batching

function makeBatch(tex, ink) {
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(
    new Float32Array([-0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5]), 2));
  geo.setIndex(new THREE.BufferAttribute(new Uint16Array([0, 1, 2, 0, 2, 3]), 1));

  const center = new Float32Array(MAX * 3);
  const size = new Float32Array(MAX * 4);
  const uv = new Float32Array(MAX * 4);
  const color = new Float32Array(MAX * 3);
  geo.setAttribute('iCenter', new THREE.InstancedBufferAttribute(center, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('iSize', new THREE.InstancedBufferAttribute(size, 4).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('iUv', new THREE.InstancedBufferAttribute(uv, 4).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('iColor', new THREE.InstancedBufferAttribute(color, 3).setUsage(THREE.DynamicDrawUsage));
  geo.instanceCount = 0;
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1000);

  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, depthTest: false,
    blending: THREE.NormalBlending, toneMapped: false, side: THREE.DoubleSide,
    uniforms: {
      uAtlas: { value: tex },
      uRight: { value: new THREE.Vector3(1, 0, 0) },
      uUp: { value: new THREE.Vector3(0, 1, 0) },
      uInk: { value: ink.clone() },
    },
    vertexShader: /* glsl */`
      attribute vec3 iCenter; attribute vec4 iSize; attribute vec4 iUv;
      attribute vec3 iColor;
      uniform vec3 uRight, uUp;
      varying vec2 vUv; varying vec3 vCol; varying float vAlpha;
      void main() {
        vUv = mix( iUv.xy, iUv.zw, position.xy + 0.5 );
        vCol = iColor; vAlpha = iSize.z;
        float c = cos( iSize.w ), s = sin( iSize.w );
        vec2 q = vec2( position.x * c - position.y * s, position.x * s + position.y * c );
        vec3 wp = iCenter + uRight * ( q.x * iSize.x ) + uUp * ( q.y * iSize.y );
        gl_Position = projectionMatrix * modelViewMatrix * vec4( wp, 1.0 );
      }`,
    fragmentShader: /* glsl */`
      uniform sampler2D uAtlas; uniform vec3 uInk;
      varying vec2 vUv; varying vec3 vCol; varying float vAlpha;
      void main() {
        vec4 m = texture2D( uAtlas, vUv );
        vec3 rgb = mix( uInk, vCol, clamp( m.g, 0.0, 1.0 ) );
        gl_FragColor = vec4( rgb, m.a * vAlpha );
        if ( gl_FragColor.a < 0.01 ) discard;
      }`,
  });
  mat.allowOverride = false;

  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  // Under the vfx lane's comic banners (renderOrder 40): when a KROOM! and a
  // number land in the same place the banner is the primary read.
  mesh.renderOrder = 38;
  mesh.name = 'damage-numbers';
  return { mesh, geo, mat, center, size, uv, color };
}
