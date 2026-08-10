import * as THREE from 'three';
import { HEX, col, css } from '../core/Palette.js';

/**
 * Comic onomatopoeia and numeric pops — one atlas, one draw call.
 *
 * §6 is unambiguous and it is item 9 on the implementation checklist:
 * "KBOOM!, KAPOW!, ZAP!, SHUNT!, POW!, PUFF!, KROOM!, SLASH!, BLAST!, OOF!,
 * MISS!, CRIT! — comic onomatopoeia in a heavy italic caps face inside a
 * coloured burst/banner, which pops in with an overshoot scale, holds ~0.4 s,
 * then rises ~20 px and fades. USE THESE INSTEAD OF FLOATING DAMAGE NUMBERS FOR
 * NORMAL HITS." kr-04 alone has four of them on screen at once.
 * "Numeric popups are reserved for gold and healing."
 *
 * THE RECOLOURING TRICK. A word needs to appear in three palettes (orange-red
 * physical, violet magic, gold true) and the atlas has no room for 3x the
 * cells. So the atlas is not a picture — it is a MASK, with each layer of the
 * drawing written into its own channel:
 *
 *      R = banner fill        G = glyph fill        B = ink line        A = coverage
 *
 * The fragment shader then composites banner -> ink -> glyph using per-instance
 * colours, so one cell serves every palette and every future one. The texture
 * must therefore stay in NoColorSpace: these are masks, not colours.
 */

const CELL_W = 512, CELL_H = 128;
const COLS = 2, ROWS = 8;
const ATLAS = CELL_W * COLS;             // 1024 x 1024
const MAX_INSTANCES = 72;

/** Words, in atlas order. Index 14 is the glyph strip, 15 the spare. */
const WORDS = [
  'KBOOM!', 'KAPOW!', 'KROOM!', 'ZAP!', 'POW!', 'SLASH!', 'SHUNT!',
  'CRIT!', 'MISS!', 'BLAST!', 'OOF!', 'PUFF!', 'WHAM!', 'ZAM!',
];
const GLYPHS = '0123456789+-';

/** Which words fit which damage flavour — picked deterministically per hit. */
export const WORD_SETS = {
  physical: ['POW!', 'WHAM!', 'SHUNT!', 'SLASH!', 'OOF!'],
  splash: ['KBOOM!', 'KROOM!', 'BLAST!'],
  magic: ['ZAP!', 'ZAM!', 'KAPOW!'],
  true: ['CRIT!', 'BLAST!', 'KBOOM!'],
  miss: ['MISS!'],
  puff: ['PUFF!'],
};

export class TextField {
  constructor() {
    this.n = 0;
    this.items = [];
    for (let i = 0; i < MAX_INSTANCES; i++) {
      this.items.push({
        x: 0, y: 0, z: 0, t: 0, life: 1, w: 1, h: 1, rise: 0.9, tilt: 0,
        u0: 0, v0: 0, u1: 1, v1: 1,
        br: 1, bg: 1, bb: 1, tr: 1, tg: 1, tb: 1, dim: 1,
      });
    }
  }

  init(game) {
    this.game = game;
    const { texture, rects } = buildAtlas();
    this.rects = rects;
    this.tex = texture;
    this.batch = makeTextBatch(texture);
    this.batch.mesh.layers.set(1);
    game.scene.add(this.batch.mesh);
    this._ink = col(0x1B0F08);
  }

  clear() { this.n = 0; }

  /**
   * @param {object} o { x,y,z, word?, digits?, banner, text, size, life, rise, tilt }
   */
  push(o) {
    if (this.n >= MAX_INSTANCES) return;
    const r = this.rects[o.word];
    if (!r) return;
    const it = this.items[this.n++];
    it.x = o.x; it.y = o.y; it.z = o.z;
    it.t = 0; it.life = o.life ?? 0.95;
    const h = o.size ?? 1.25;
    it.h = h; it.w = h * r.aspect;
    it.rise = o.rise ?? 1.0;
    it.tilt = o.tilt ?? 0;
    it.u0 = r.u0; it.v0 = r.v0; it.u1 = r.u1; it.v1 = r.v1;
    const b = col(o.banner ?? HEX.uiOrange), t = col(o.text ?? 0xFFF2D8);
    it.br = b.r; it.bg = b.g; it.bb = b.b;
    it.tr = t.r; it.tg = t.g; it.tb = t.b;
    it.dim = o.gain ?? 1;
  }

  /** Multi-glyph number, laid out left-to-right and centred on x. */
  pushNumber(str, o) {
    const gw = (o.size ?? 1.0) * 0.56;
    const total = (str.length - 1) * gw;
    for (let i = 0; i < str.length; i++) {
      this.push({
        ...o,
        word: str[i],
        x: o.x - total * 0.5 + i * gw,
      });
    }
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
      const t = it.t / it.life;
      // §6: "pops in with an overshoot scale, holds ~0.4 s, then rises and fades."
      let s;
      if (t < 0.14) { const k = t / 0.14; s = k * (2.55 - 1.55 * k); }
      else s = 1;
      const alpha = t < 0.62 ? 1 : 1 - (t - 0.62) / 0.38;
      if (alpha <= 0.01) continue;
      const rise = it.rise * (t < 0.30 ? t / 0.30 * 0.22 : 0.22 + (t - 0.30) / 0.70 * 0.78);

      const j = n++;
      b.center[j * 3] = it.x;
      b.center[j * 3 + 1] = it.y + rise;
      b.center[j * 3 + 2] = it.z;
      b.size[j * 4] = it.w * s;
      b.size[j * 4 + 1] = it.h * s;
      b.size[j * 4 + 2] = alpha;
      b.size[j * 4 + 3] = it.tilt;
      b.uv[j * 4] = it.u0; b.uv[j * 4 + 1] = it.v0;
      b.uv[j * 4 + 2] = it.u1; b.uv[j * 4 + 3] = it.v1;
      b.banner[j * 3] = it.br * it.dim; b.banner[j * 3 + 1] = it.bg * it.dim; b.banner[j * 3 + 2] = it.bb * it.dim;
      b.text[j * 3] = it.tr * it.dim; b.text[j * 3 + 1] = it.tg * it.dim; b.text[j * 3 + 2] = it.tb * it.dim;
    }
    b.geo.instanceCount = n;
    if (n > 0) {
      b.geo.attributes.iCenter.needsUpdate = true;
      b.geo.attributes.iSize.needsUpdate = true;
      b.geo.attributes.iUv.needsUpdate = true;
      b.geo.attributes.iBanner.needsUpdate = true;
      b.geo.attributes.iText.needsUpdate = true;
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

// ------------------------------------------------------------------ atlas

function buildAtlas() {
  const c = document.createElement('canvas');
  c.width = ATLAS; c.height = ATLAS;
  const g = c.getContext('2d');
  g.clearRect(0, 0, ATLAS, ATLAS);

  const rects = {};

  // §5.7: "a single hand-lettered all-caps face throughout, slightly italic,
  // irregular baseline, generous letter-spacing. There is no thin type anywhere
  // in this game." Closest thing available without shipping a font file.
  const FACE = '900 italic 78px "Arial Black", "Trebuchet MS", Impact, sans-serif';

  for (let i = 0; i < WORDS.length; i++) {
    const cx = (i % COLS) * CELL_W, cy = ((i / COLS) | 0) * CELL_H;
    drawWordCell(g, WORDS[i], cx, cy, FACE);
    rects[WORDS[i]] = {
      u0: cx / ATLAS, v0: 1 - (cy + CELL_H) / ATLAS,
      u1: (cx + CELL_W) / ATLAS, v1: 1 - cy / ATLAS,
      aspect: CELL_W / CELL_H,
    };
  }

  // Glyph strip: the whole last row (1024 px) split into 12 sub-cells, so the
  // digits get enough room that mip bleed between neighbours stays invisible.
  const gy = (ROWS - 1) * CELL_H;
  const sw = ATLAS / GLYPHS.length;
  for (let i = 0; i < GLYPHS.length; i++) {
    drawGlyph(g, GLYPHS[i], i * sw, gy, sw, CELL_H);
    rects[GLYPHS[i]] = {
      u0: (i * sw) / ATLAS, v0: 1 - (gy + CELL_H) / ATLAS,
      u1: ((i + 1) * sw) / ATLAS, v1: 1 - gy / ATLAS,
      aspect: sw / CELL_H,
    };
  }

  const texture = new THREE.CanvasTexture(c);
  texture.colorSpace = THREE.NoColorSpace;   // masks, not colours
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return { texture, rects };
}

/**
 * One word cell. Layers are written with OPAQUE channel-exclusive colours so
 * the shader can separate them again: banner -> R, ink -> B, glyph -> G.
 */
function drawWordCell(g, word, cx, cy, face) {
  g.save();
  g.translate(cx, cy);
  g.beginPath(); g.rect(0, 0, CELL_W, CELL_H); g.clip();

  g.font = face;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const mw = Math.min(g.measureText(word).width, CELL_W - 56);
  const midX = CELL_W * 0.5, midY = CELL_H * 0.52;

  // --- burst banner: a jagged star-ish plate, §6 "inside a coloured burst" ---
  const spikes = 13;
  const rx = mw * 0.60 + 34, ry = 40;
  g.beginPath();
  for (let i = 0; i <= spikes * 2; i++) {
    const a = (i / (spikes * 2)) * Math.PI * 2 - Math.PI / 2;
    const k = i % 2 === 0 ? 1.0 : 0.80;
    const px = midX + Math.cos(a) * rx * k;
    const py = midY + Math.sin(a) * ry * k;
    if (i === 0) g.moveTo(px, py); else g.lineTo(px, py);
  }
  g.closePath();
  g.lineJoin = 'round';
  g.lineWidth = 14; g.strokeStyle = '#0000ff'; g.stroke();   // ink -> B
  g.fillStyle = '#ff0000'; g.fill();                          // banner -> R

  // --- the word: heavy ink stroke then the glyph fill ---------------------
  g.lineJoin = 'round'; g.miterLimit = 2;
  g.lineWidth = 15; g.strokeStyle = '#0000ff';
  g.strokeText(word, midX, midY, CELL_W - 56);
  g.fillStyle = '#00ff00';
  g.fillText(word, midX, midY, CELL_W - 56);

  g.restore();
}

function drawGlyph(g, ch, x, y, w, h) {
  g.save();
  g.translate(x, y);
  g.beginPath(); g.rect(0, 0, w, h); g.clip();
  g.font = '900 italic 92px "Arial Black", "Trebuchet MS", Impact, sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.lineJoin = 'round'; g.miterLimit = 2;
  g.lineWidth = 18; g.strokeStyle = '#0000ff';
  g.strokeText(ch, w * 0.5, h * 0.52, w - 22);
  g.fillStyle = '#00ff00';
  g.fillText(ch, w * 0.5, h * 0.52, w - 22);
  g.restore();
}

// ---------------------------------------------------------------- batching

function makeTextBatch(tex) {
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(
    new Float32Array([-0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5]), 2));
  geo.setIndex(new THREE.BufferAttribute(new Uint16Array([0, 1, 2, 0, 2, 3]), 1));
  const center = new Float32Array(MAX_INSTANCES * 3);
  const size = new Float32Array(MAX_INSTANCES * 4);
  const uv = new Float32Array(MAX_INSTANCES * 4);
  const banner = new Float32Array(MAX_INSTANCES * 3);
  const text = new Float32Array(MAX_INSTANCES * 3);
  geo.setAttribute('iCenter', new THREE.InstancedBufferAttribute(center, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('iSize', new THREE.InstancedBufferAttribute(size, 4).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('iUv', new THREE.InstancedBufferAttribute(uv, 4).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('iBanner', new THREE.InstancedBufferAttribute(banner, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('iText', new THREE.InstancedBufferAttribute(text, 3).setUsage(THREE.DynamicDrawUsage));
  geo.instanceCount = 0;
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1000);

  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, depthTest: false,
    blending: THREE.NormalBlending, toneMapped: false, side: THREE.DoubleSide,
    uniforms: {
      uAtlas: { value: tex },
      uRight: { value: new THREE.Vector3(1, 0, 0) },
      uUp: { value: new THREE.Vector3(0, 1, 0) },
      uInk: { value: col(0x1B0F08).clone() },
    },
    vertexShader: /* glsl */`
      attribute vec3 iCenter; attribute vec4 iSize; attribute vec4 iUv;
      attribute vec3 iBanner; attribute vec3 iText;
      uniform vec3 uRight, uUp;
      varying vec2 vUv; varying vec3 vBanner, vText; varying float vAlpha;
      void main() {
        vUv = mix( iUv.xy, iUv.zw, position.xy + 0.5 );
        vBanner = iBanner; vText = iText; vAlpha = iSize.z;
        float c = cos( iSize.w ), s = sin( iSize.w );
        vec2 q = vec2( position.x * c - position.y * s, position.x * s + position.y * c );
        vec3 wp = iCenter + uRight * ( q.x * iSize.x ) + uUp * ( q.y * iSize.y );
        gl_Position = projectionMatrix * modelViewMatrix * vec4( wp, 1.0 );
      }`,
    fragmentShader: /* glsl */`
      uniform sampler2D uAtlas; uniform vec3 uInk;
      varying vec2 vUv; varying vec3 vBanner, vText; varying float vAlpha;
      void main() {
        vec4 m = texture2D( uAtlas, vUv );
        // Channel-exclusive mask: R banner, B ink line, G glyph fill, A coverage.
        vec3 rgb = vBanner;
        rgb = mix( rgb, uInk,  clamp( m.b, 0.0, 1.0 ) );
        rgb = mix( rgb, vText, clamp( m.g, 0.0, 1.0 ) );
        gl_FragColor = vec4( rgb, m.a * vAlpha );
        if ( gl_FragColor.a < 0.01 ) discard;
      }`,
  });
  mat.allowOverride = false;

  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 40;
  mesh.name = 'vfx-text';
  return { mesh, geo, mat, center, size, uv, banner, text };
}

void css;
