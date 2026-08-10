import * as THREE from 'three';
import { col } from '../../core/Palette.js';
import { clamp01, smoothstep, TAU } from '../../core/MathUtils.js';

/**
 * Geometry kit for authored tower models.
 *
 * OWNER: tower agent.
 *
 * WHY THIS EXISTS
 * ---------------
 * Kingdom Rush towers are not "a cylinder with a hat" — but they are not a
 * pile of greebles either. Round 1 read that brief as "more detail" and gave
 * every tower forty-plus sub-forms of 3-5 px each, which aliased into noise at
 * game size and bought a full-weight ink outline for every one of them. Count
 * the reference again: the Origins archer tower in `reference/kr-11` resolves
 * into about SIX large shapes — two shoulder rolls, a keep, two archers, a
 * V-banner, two pots. Round 2 targets that density: 5-7 large merlons instead
 * of 8-14 small ones, 3 sunk boulders instead of a gravel ring, no rivet
 * bands, no rope ladders, no plank lines inside doorways.
 *
 * Even at that density a tower is a dozen-odd transformed primitives and there
 * are twenty variants, so composing from `new THREE.Mesh` per form would still
 * be both unauthorable and a draw-call catastrophe.
 *
 * So: every tower variant is COMPOSED at build time from transformed
 * primitives into a handful of merged, vertex-coloured buffers (one per
 * animated part), then drawn with ONE shared stylised material. A sixteen
 * tower board costs ~2-4 draw calls per tower instead of ~30.
 *
 * Two things the Builder does that a plain merge does not:
 *
 *  1. A TRANSFORM STACK. `push()/pop()` lets a helper author a little archer
 *     in its own local space and be dropped onto a parapet at any angle. Every
 *     tower's garrison, banner and buttress ring is written that way.
 *
 *  2. BAKED VERTICAL GRADIENT. Each primitive carries a `{base, top, y0, y1}`
 *     colour band evaluated at the *final* model-space Y. This is the painted
 *     top-light of style bible §3.1 and the contact-darkening of §3.2 baked
 *     into vertex colour, which is free: it survives instancing, costs no
 *     texture and no extra shader work, and it is what stops a low-poly stack
 *     of grey solids from reading as untextured CG.
 */

// ---------------------------------------------------------------- primitives
const P = {};

/** Shared unit primitives. Never mutate these; the Builder only reads them. */
export function prims() {
  if (P.box) return P;
  P.box = new THREE.BoxGeometry(1, 1, 1);
  P.cyl3 = new THREE.CylinderGeometry(1, 1, 1, 3, 1);
  P.cyl4 = new THREE.CylinderGeometry(1, 1, 1, 4, 1);
  P.cyl5 = new THREE.CylinderGeometry(1, 1, 1, 5, 1);
  P.cyl6 = new THREE.CylinderGeometry(1, 1, 1, 6, 1);
  P.cyl8 = new THREE.CylinderGeometry(1, 1, 1, 8, 1);
  P.cyl10 = new THREE.CylinderGeometry(1, 1, 1, 10, 1);
  P.cyl12 = new THREE.CylinderGeometry(1, 1, 1, 12, 1);
  P.cyl16 = new THREE.CylinderGeometry(1, 1, 1, 16, 1);
  P.tube8 = new THREE.CylinderGeometry(1, 1, 1, 8, 1, true);
  P.tube12 = new THREE.CylinderGeometry(1, 1, 1, 12, 1, true);
  P.cone3 = new THREE.ConeGeometry(1, 1, 3, 1);
  P.cone4 = new THREE.ConeGeometry(1, 1, 4, 1);
  P.cone6 = new THREE.ConeGeometry(1, 1, 6, 1);
  P.cone8 = new THREE.ConeGeometry(1, 1, 8, 1);
  P.cone12 = new THREE.ConeGeometry(1, 1, 12, 1);
  P.sphere = new THREE.SphereGeometry(1, 10, 7);
  P.sphereLo = new THREE.SphereGeometry(1, 8, 5);
  P.dome = new THREE.SphereGeometry(1, 14, 7, 0, TAU, 0, Math.PI * 0.5);
  P.ico0 = new THREE.IcosahedronGeometry(1, 0);
  P.ico1 = new THREE.IcosahedronGeometry(1, 1);
  P.octa = new THREE.OctahedronGeometry(1, 0);
  P.dode = new THREE.DodecahedronGeometry(1, 0);
  P.tetra = new THREE.TetrahedronGeometry(1, 0);
  P.capsule = new THREE.CapsuleGeometry(1, 1, 3, 8);
  return P;
}

const _torusCache = new Map();
/** Cached torus of unit major radius. */
export function torus(tube = 0.1, radial = 6, tubular = 20, arc = TAU) {
  const k = `${tube.toFixed(4)}|${radial}|${tubular}|${arc.toFixed(3)}`;
  let g = _torusCache.get(k);
  if (!g) { g = new THREE.TorusGeometry(1, tube, radial, tubular, arc); _torusCache.set(k, g); }
  return g;
}

const _frustumCache = new Map();
/**
 * Cached tapered cylinder: bottom radius 1, top radius `ratio`, height 1.
 * Battered masonry is the single most repeated form in this file and a real
 * frustum reads far better than two stacked cylinders faking a taper.
 */
export function frustum(ratio = 1, sides = 8) {
  const k = `${ratio.toFixed(4)}|${sides}`;
  let g = _frustumCache.get(k);
  if (!g) { g = new THREE.CylinderGeometry(ratio, 1, 1, sides, 1); _frustumCache.set(k, g); }
  return g;
}

/** Dispose every cached primitive. Called from TowerSystem.dispose(). */
export function disposePrims() {
  for (const g of Object.values(P)) g.dispose?.();
  for (const k of Object.keys(P)) delete P[k];
  for (const g of _torusCache.values()) g.dispose();
  _torusCache.clear();
  for (const g of _frustumCache.values()) g.dispose();
  _frustumCache.clear();
}

// ------------------------------------------------------------------ builder
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _v = new THREE.Vector3();
const _s = new THREE.Vector3();
const _n3 = new THREE.Matrix3();
const _c0 = new THREE.Color();
const _c1 = new THREE.Color();

function compose(t, out) {
  const s = t.scale ?? 1;
  const sx = Array.isArray(s) ? s[0] : s;
  const sy = Array.isArray(s) ? s[1] : s;
  const sz = Array.isArray(s) ? s[2] : s;
  const r = t.rot ?? 0;
  if (Array.isArray(r)) _e.set(r[0], r[1], r[2], t.order ?? 'XYZ');
  else _e.set(0, r, 0);
  _q.setFromEuler(_e);
  const p = t.pos ?? ZERO3;
  return out.compose(_v.set(p[0], p[1], p[2]), _q, _s.set(sx, sy, sz));
}
const ZERO3 = [0, 0, 0];

/**
 * PAINTED FRONT LIGHT — the single most important number in this file.
 *
 * The scene key is warm from the upper LEFT and slightly BEHIND
 * (`uKeyDirW = (-0.42, 0.79, -0.44)`), which is correct for terrain and for
 * low, chunky props: their lit surfaces are the ones you can see. A tower is
 * the opposite case. Under the fixed 53-degree camera a tower's largest
 * visible surface is its +Z wall — and +Z is exactly the face the key never
 * reaches, so a physically-lit tower renders as a dark slab with a bright hat.
 * Look at any tower in `reference/kr-11` and the front wall is the *brightest*
 * part of the building; the painter simply lit the side facing the viewer.
 *
 * Rather than fight the shared lighting rig (which is the render lane's, and
 * correct for everything else), we bake the painter's cheat into vertex
 * colour: lift camera-facing faces, add a touch on the key side, and let the
 * back and underside fall away so the form still turns. It costs nothing at
 * runtime, it survives the toon banding, and it is exactly the trick the
 * source art uses.
 */
// ROUND 2 RETUNE. Measured on `tower-value-check`: with front=1.28 the
// camera-facing wall landed at median V 31 against kr-11's V 48-56, because
// the shared key direction (-0.42, 0.79, -0.44) puts N.L = -0.44 on a +Z wall
// — fully unlit — so that wall's only light is the ambient term, which the
// stylised shader hue-rotates toward blue-violet. The albedo has to do all the
// work. `front` is therefore pushed until the *measured* median lands in band
// and the cap is opened to 1.0; `back`/`down` are pulled in so the falloff
// still turns the form without producing the near-black p10 the critic found.
const FACE_SHADE = { front: 2.15, key: 0.3, back: 0.15, down: 0.19, ceiling: 1.0 };

/**
 * Accumulates transformed, vertex-coloured primitives into one indexed mesh.
 * Build-time only — never call this from `fixedUpdate`/`render`.
 */
export class Builder {
  constructor() {
    this.pos = [];
    this.nor = [];
    this.colr = [];
    this.idx = [];
    this._stack = [new THREE.Matrix4()];
  }

  get top() { return this._stack[this._stack.length - 1]; }
  get empty() { return this.idx.length === 0; }

  /** Enter a local frame. Every subsequent `add` composes through it. */
  push(t) {
    this._stack.push(this.top.clone().multiply(compose(t, new THREE.Matrix4())));
    return this;
  }

  pop() { if (this._stack.length > 1) this._stack.pop(); return this; }

  /**
   * @param {THREE.BufferGeometry} geo unit primitive
   * @param {object} t  { pos:[x,y,z], rot:number|[x,y,z], scale:number|[x,y,z] }
   * @param {object} c  { base, top, y0, y1, hard } sRGB hex + model-space band
   */
  add(geo, t, c) {
    const m = this.top.clone().multiply(compose(t, _m.identity()));
    _n3.getNormalMatrix(m);

    const A = geo.attributes.position, N = geo.attributes.normal;
    const base = this.pos.length / 3;
    _c0.copy(col(c.base));
    _c1.copy(col(c.top ?? c.base));
    const y0 = c.y0 ?? 0;
    const y1 = c.y1 ?? (y0 + 1);
    const span = Math.max(1e-4, y1 - y0);
    const grad = c.top !== undefined && c.top !== c.base;

    const lit = c.lit ?? 1;
    const liftMul = c.lift ?? 1;
    for (let i = 0; i < A.count; i++) {
      _v.fromBufferAttribute(A, i).applyMatrix4(m);
      this.pos.push(_v.x, _v.y, _v.z);
      const wy = _v.y;
      _v.fromBufferAttribute(N, i).applyMatrix3(_n3).normalize();
      const nx = _v.x, ny = _v.y, nz = _v.z;
      this.nor.push(nx, ny, nz);

      let r, g, bl;
      if (grad) {
        const t01 = clamp01((wy - y0) / span);
        const gg = c.hard ? (t01 > 0.5 ? 1 : 0) : smoothstep(t01);
        r = _c0.r + (_c1.r - _c0.r) * gg;
        g = _c0.g + (_c1.g - _c0.g) * gg;
        bl = _c0.b + (_c1.b - _c0.b) * gg;
      } else {
        r = _c0.r; g = _c0.g; bl = _c0.b;
      }

      // PAINTED FRONT LIGHT. See the note on FACE_SHADE above.
      //  - gated by how far the face is from pointing UP, because an up-facing
      //    surface is already in the key and lifting it again blows roofs and
      //    awnings to white;
      //  - scaled DOWN as the surface gets brighter, so a cream banner does not
      //    saturate while a mid-grey wall still gets the lift it needs;
      //  - and hard-capped below 1.0 so nothing on a tower ever becomes pure
      //    white. §2.2: "nothing is pure white except specular sparkles and VFX
      //    cores." A blown-out tower wall is the loudest thing in the frame.
      const upness = Math.max(0, ny);
      // `lift` lets a surface opt out: black iron is *supposed* to stay black,
      // and the luminance-scaled boost would otherwise turn a cannon barrel
      // into pewter.
      const boost = liftMul * (FACE_SHADE.front * Math.max(0, nz) * (1 - upness)
        + FACE_SHADE.key * Math.max(0, -nx) * (1 - upness * 0.6));
      // The luminance rolloff used to be 0.8, which zeroed the lift on exactly
      // the light warm masonry the value fix depends on. 0.42 keeps a cream
      // banner from clipping while still letting a V-75 wall reach the cap.
      const lum = Math.min(1, r * 0.2126 + g * 0.7152 + bl * 0.0722);
      const k = lit
        * (1 + boost * (1 - lum * 0.42))
        * (1 - FACE_SHADE.back * Math.max(0, -nz) - FACE_SHADE.down * Math.max(0, -ny));
      const cap = FACE_SHADE.ceiling;
      this.colr.push(Math.min(cap, r * k), Math.min(cap, g * k), Math.min(cap, bl * k));
    }
    if (geo.index) {
      const ix = geo.index.array;
      for (let i = 0; i < ix.length; i++) this.idx.push(base + ix[i]);
    } else {
      for (let i = 0; i < A.count; i++) this.idx.push(base + i);
    }
    return this;
  }

  /** Place `n` copies evenly around the Y axis at `radius`. */
  ring(n, radius, y, fn, phase = 0) {
    for (let i = 0; i < n; i++) {
      const a = phase + (i / n) * TAU;
      this.push({ pos: [Math.sin(a) * radius, y, Math.cos(a) * radius], rot: a });
      fn(i, a, this);
      this.pop();
    }
    return this;
  }

  build(name) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.colr, 3));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    g.name = name;
    return g;
  }
}

// ------------------------------------------------------------- form helpers
//
// Everything below is authored vocabulary — the shapes that recur across the
// twenty tower variants. Keeping them here (rather than inline) is what makes
// the tier ladder legible in `towerModels.js`: a tier-2 tower is literally the
// tier-1 call list plus three more lines.

/**
 * A battered stone drum: tapered barrel + optional vertical block courses.
 * The block courses are what stop a cylinder from reading as a cylinder.
 */
export function drum(b, o) {
  const {
    y0 = 0, h = 1, r0 = 1, r1 = 1, sides = 8, base, top, courses = 0,
    courseInset = 0.03, rot = 0,
  } = o;
  b.add(frustum(r1 / r0, sides), { pos: [0, y0 + h * 0.5, 0], rot, scale: [r0, h, r0] },
    { base, top, y0, y1: y0 + h });
  for (let i = 0; i < courses; i++) {
    const t0 = i / courses, t1 = (i + 1) / courses;
    const cr0 = r0 + (r1 - r0) * t0 + courseInset;
    const cr1 = r0 + (r1 - r0) * t1 + courseInset;
    const ch = (h / courses) * 0.6;
    b.add(frustum(cr1 / cr0, sides), {
      pos: [0, y0 + h * t0 + ch * 0.5, 0], rot: rot + (i % 2) * (Math.PI / sides),
      scale: [cr0, ch, cr0],
    }, { base, top, y0, y1: y0 + h });
  }
  return b;
}

/** Crenellated parapet: `n` merlons stood on a ring of radius `r`. */
export function merlons(b, o) {
  const G = prims();
  const { n = 8, r = 1.2, y = 0, w = 0.44, h = 0.5, d = 0.32, base, top, cap } = o;
  b.ring(n, r, y, () => {
    b.add(G.box, { pos: [0, h * 0.5, 0], scale: [w, h, d] }, { base, top, y0: y, y1: y + h });
    if (cap !== undefined) {
      b.add(G.box, { pos: [0, h + 0.035, 0], scale: [w * 1.14, 0.07, d * 1.14] }, { base: cap });
    }
  });
  return b;
}

/** Corbelled machicolation — the flared stone lip under a parapet. */
export function corbel(b, o) {
  const G = prims();
  const { y = 0, h = 0.26, r0 = 1.0, r1 = 1.35, sides = 8, base, top, brackets = 0 } = o;
  // Inverted frustum: narrow at the wall, flaring out to the walkway lip.
  b.add(frustum(r1 / r0, sides), { pos: [0, y + h * 0.5, 0], scale: [r0, h, r0] },
    { base, top, y0: y, y1: y + h });
  if (brackets) {
    b.ring(brackets, (r0 + r1) * 0.5, y, () => {
      b.add(G.box, { pos: [0, h * 0.5, r1 * 0.16], rot: [0.34, 0, 0], scale: [0.16, h * 1.5, 0.3] },
        { base, top, y0: y, y1: y + h });
    });
  }
  return b;
}

/** Conical or pyramidal roof with an optional finial ball. */
export function roof(b, o) {
  const G = prims();
  const {
    y = 0, h = 1, r = 1.2, sides = 8, base, top, rot = 0,
    eave = 0, eaveColor, finial = 0, finialColor, ribs = 0, ribColor,
  } = o;
  const cone = sides <= 4 ? G.cone4 : sides <= 6 ? G.cone6 : sides <= 8 ? G.cone8 : G.cone12;
  if (eave > 0) {
    const cyl = sides <= 4 ? G.cyl4 : sides <= 6 ? G.cyl6 : sides <= 8 ? G.cyl8 : G.cyl12;
    b.add(cyl, { pos: [0, y - eave * 0.5, 0], rot, scale: [r * 1.1, eave, r * 1.1] },
      { base: eaveColor ?? base, top: eaveColor ?? base });
  }
  b.add(cone, { pos: [0, y + h * 0.5, 0], rot, scale: [r, h, r] }, { base, top, y0: y, y1: y + h });
  if (ribs) {
    b.ring(ribs, r * 0.55, y, (i, a) => {
      b.add(G.box, { pos: [0, h * 0.42, 0], rot: [0, 0, 0], scale: [0.055, h * 0.94, 0.055] },
        { base: ribColor ?? top ?? base });
      void i; void a;
    });
  }
  if (finial > 0) {
    b.add(G.sphereLo, { pos: [0, y + h + finial * 0.5, 0], scale: finial },
      { base: finialColor ?? base });
    b.add(G.cone6, { pos: [0, y + h + finial * 1.6, 0], scale: [finial * 0.42, finial * 1.5, finial * 0.42] },
      { base: finialColor ?? base });
  }
  return b;
}

/**
 * A hanging banner: cloth panel with a wind fold, a top bar and optional trim.
 * `fold` bends the lower half so it never reads as a flat card.
 */
export function banner(b, o) {
  const G = prims();
  const {
    w = 0.7, h = 0.9, thick = 0.05, cloth, clothDark, trim, crest, crestColor,
    fold = 0.09, tail = true, bar, barColor, tilt = BANNER_TILT,
  } = o;
  // TILTED BILLBOARD (bible §1.2). A truly vertical cloth panel is nearly
  // edge-on to a 53-degree camera: the first pass rendered every flag as a
  // stack of horizontal slats because all you could see were the top faces of
  // its segments. Leaning the panel back so its face turns up toward the
  // viewer is exactly the trick the source art uses for characters, and it is
  // what makes a flag read as a flag.
  b.push({ rot: [tilt, 0, 0] });
  // FOUR OVERLAPPING SEGMENTS. Round 1 used three at exactly 1/3 h each with a
  // 0.16 fold offset, so the fold opened visible gaps and the flag read as a
  // stack of horizontal slats rather than one piece of cloth. Each panel is
  // now 1.5x its nominal share of the height, which guarantees overlap at any
  // fold, and the width tapers so the free edge is not a perfect rectangle.
  const seg = 4;
  for (let i = 0; i < seg; i++) {
    const t0 = i / seg, t1 = (i + 1) / seg;
    const yy = -h * (t0 + t1) * 0.5;
    const bend = Math.sin(t0 * 1.9) * fold;
    b.add(G.box, {
      pos: [0, yy, bend], rot: [Math.sin(t0 * 1.7) * fold * 0.55, 0, 0],
      scale: [w * (1 - t0 * 0.09), (h / seg) * 1.5, thick],
    }, { base: clothDark ?? cloth, top: cloth, y0: -h, y1: 0.05 });
  }
  if (tail) {
    b.add(G.cone3, { pos: [0, -h - 0.1, Math.sin(1.9) * fold], rot: [Math.PI, 0, 0], scale: [w * 0.47, 0.24, thick] },
      { base: clothDark ?? cloth });
  }
  if (trim !== undefined) {
    b.add(G.box, { pos: [0, -h * 0.5, thick * 0.9 + fold * 0.4], scale: [w * 0.1, h * 0.94, thick * 0.6] }, { base: trim });
    b.add(G.box, { pos: [0, -h * 0.96, thick * 0.9 + fold * 0.6], scale: [w * 0.98, h * 0.07, thick * 0.6] }, { base: trim });
  }
  if (crest !== undefined) {
    b.add(G.cyl6, { pos: [0, -h * 0.4, thick * 1.0], rot: [Math.PI / 2, 0, 0], scale: [w * 0.26, thick * 0.8, w * 0.26] }, { base: crestColor ?? crest });
    b.add(G.box, { pos: [0, -h * 0.4, thick * 1.4], scale: [w * 0.1, h * 0.28, thick * 0.6] }, { base: crest });
    b.add(G.box, { pos: [0, -h * 0.32, thick * 1.4], scale: [w * 0.28, h * 0.1, thick * 0.6] }, { base: crest });
  }
  b.pop();
  if (bar) {
    b.add(G.cyl6, { pos: [0, 0.07, 0], rot: [0, 0, Math.PI / 2], scale: [0.045, w * 1.16, 0.045] }, { base: barColor ?? trim ?? cloth });
  }
  return b;
}

/** Lean-back applied to every cloth panel so it faces a 53-degree camera. */
const BANNER_TILT = -0.46;

/** A flagpole with a banner and a finial. Returns the pole top Y. */
export function flagpole(b, o) {
  const G = prims();
  const {
    y = 0, h = 2.0, r = 0.05, poleColor, cloth, clothDark, trim, crest, crestColor,
    bw = 0.72, bh = 0.62, bannerDrop = 0.34, pennant = false,
  } = o;
  b.add(G.cyl6, { pos: [0, y + h * 0.5, 0], scale: [r, h, r] }, { base: poleColor, top: poleColor });
  b.add(G.sphereLo, { pos: [0, y + h + r * 1.6, 0], scale: r * 2.1 }, { base: trim ?? poleColor });
  if (pennant) {
    // Swallow-tail streamer: two tapering panels, tilted like the banners.
    b.push({ pos: [0, y + h - bannerDrop, 0], rot: [BANNER_TILT, 0, 0] });
    b.add(G.box, { pos: [bw * 0.45, 0, 0.01], scale: [bw * 0.9, bh, 0.045] },
      { base: clothDark ?? cloth, top: cloth, y0: -bh * 0.5, y1: bh * 0.5 });
    b.add(G.cone3, { pos: [bw * 1.0, -bh * 0.02, 0.01], rot: [0, 0, -Math.PI / 2], scale: [bh * 0.48, bw * 0.5, 0.045] },
      { base: clothDark ?? cloth, top: cloth, y0: -bh * 0.5, y1: bh * 0.5 });
    if (trim !== undefined) {
      b.add(G.box, { pos: [bw * 0.45, bh * 0.44, 0.03], scale: [bw * 0.9, bh * 0.12, 0.04] }, { base: trim });
    }
    b.pop();
  } else {
    b.push({ pos: [bw * 0.52, y + h - bannerDrop, 0] });
    banner(b, { w: bw, h: bh, cloth, clothDark, trim, crest, crestColor, fold: 0.07, tail: false, bar: true, barColor: trim });
    b.pop();
  }
  return y + h + r * 3;
}

/**
 * A garrison figure — the thing that makes a tower feel inhabited rather than
 * architectural (style bible: every KR tower has visible little occupants).
 * ~0.9 world units tall, i.e. well under half a trash enemy. Authored in a
 * FIRING pose where relevant so a transform-only animation reads as a shot.
 */
export function figure(b, o) {
  const G = prims();
  const {
    skin, cloth, clothDark, metal, metalDark, accent,
    weapon = 'none', helm = 'none', scale = 1, lean = 0, twist = 0,
  } = o;

  b.push({ scale, rot: [lean, twist, 0] });

  // legs — two stubby tapered blocks, slightly apart, braced
  b.add(G.cyl5, { pos: [-0.105, 0.14, 0.01], rot: [0.06, 0, 0.05], scale: [0.075, 0.3, 0.075] }, { base: clothDark, top: cloth, y0: 0, y1: 0.32 });
  b.add(G.cyl5, { pos: [0.105, 0.14, -0.04], rot: [-0.1, 0, -0.05], scale: [0.075, 0.3, 0.075] }, { base: clothDark, top: cloth, y0: 0, y1: 0.32 });
  b.add(G.box, { pos: [-0.11, 0.025, 0.05], scale: [0.13, 0.06, 0.19] }, { base: metalDark ?? clothDark });
  b.add(G.box, { pos: [0.11, 0.025, 0.0], scale: [0.13, 0.06, 0.19] }, { base: metalDark ?? clothDark });

  // torso — chunky trapezoid, wide shoulders: the KR proportion
  b.add(G.cyl6, { pos: [0, 0.44, 0], scale: [0.2, 0.34, 0.15] }, { base: clothDark, top: cloth, y0: 0.26, y1: 0.62 });
  b.add(G.box, { pos: [0, 0.585, 0.005], scale: [0.36, 0.13, 0.21] }, { base: metal ?? cloth, top: accent ?? metal ?? cloth, y0: 0.5, y1: 0.66 });
  // belt
  b.add(G.cyl6, { pos: [0, 0.31, 0], scale: [0.185, 0.05, 0.14] }, { base: metalDark ?? clothDark });

  // head + helm
  b.add(G.cyl6, { pos: [0, 0.68, 0.01], scale: [0.06, 0.06, 0.06] }, { base: skin });
  b.add(G.sphereLo, { pos: [0, 0.775, 0.01], scale: [0.115, 0.125, 0.112] }, { base: skin, top: skin });
  if (helm === 'kettle') {
    b.add(G.cyl8, { pos: [0, 0.845, 0.01], scale: [0.145, 0.055, 0.145] }, { base: metal, top: accent ?? metal, y0: 0.8, y1: 0.9 });
    b.add(G.sphereLo, { pos: [0, 0.855, 0.01], scale: [0.115, 0.09, 0.112] }, { base: metal, top: accent ?? metal, y0: 0.82, y1: 0.95 });
  } else if (helm === 'conical') {
    b.add(G.cone6, { pos: [0, 0.905, 0.01], scale: [0.125, 0.19, 0.125] }, { base: metal, top: accent ?? metal, y0: 0.82, y1: 1.02 });
  } else if (helm === 'hood') {
    b.add(G.cone6, { pos: [0, 0.855, -0.01], rot: [-0.16, 0, 0], scale: [0.15, 0.24, 0.16] }, { base: clothDark, top: cloth, y0: 0.76, y1: 1.02 });
  } else if (helm === 'horned') {
    b.add(G.cyl8, { pos: [0, 0.845, 0.01], scale: [0.135, 0.09, 0.135] }, { base: metal, top: accent ?? metal, y0: 0.8, y1: 0.94 });
    for (const sx of [-1, 1]) {
      b.add(G.cone6, { pos: [sx * 0.14, 0.9, 0.0], rot: [0, 0, sx * -0.9], scale: [0.05, 0.2, 0.05] }, { base: accent ?? metal });
    }
  } else if (helm === 'mitre') {
    b.add(G.cone6, { pos: [0, 0.93, 0.01], scale: [0.12, 0.25, 0.1] }, { base: accent ?? cloth, top: accent ?? cloth });
  } else if (helm === 'wizard') {
    b.add(G.cone8, { pos: [0, 1.0, -0.02], rot: [-0.12, 0, 0.08], scale: [0.185, 0.42, 0.185] }, { base: clothDark, top: cloth, y0: 0.8, y1: 1.24 });
    b.add(G.cyl8, { pos: [0, 0.815, 0.0], scale: [0.185, 0.045, 0.185] }, { base: cloth });
  }

  // arms + weapon: authored mid-action so a transform read as a shot
  if (weapon === 'bow') {
    b.add(G.cyl5, { pos: [-0.2, 0.52, 0.16], rot: [-1.15, 0, 0.25], scale: [0.055, 0.34, 0.055] }, { base: cloth, top: cloth });
    b.add(G.cyl5, { pos: [0.19, 0.5, -0.05], rot: [0.5, 0, -0.35], scale: [0.055, 0.3, 0.055] }, { base: cloth, top: cloth });
    // bow limb: two curved staves + a string
    b.push({ pos: [-0.24, 0.6, 0.3], rot: [0, 0.16, 0.1] });
    b.add(torus(0.028, 5, 12, Math.PI * 1.05), { pos: [0, 0, 0], rot: [0, Math.PI / 2, Math.PI * 0.47], scale: 0.33 }, { base: accent ?? metalDark });
    b.add(G.box, { pos: [0, 0, -0.02], scale: [0.012, 0.62, 0.012] }, { base: metalDark ?? clothDark });
    b.pop();
    // nocked arrow
    b.add(G.cyl3, { pos: [-0.1, 0.6, 0.24], rot: [Math.PI / 2, 0, 0], scale: [0.016, 0.56, 0.016] }, { base: metalDark ?? clothDark });
    b.add(G.cone3, { pos: [-0.1, 0.6, 0.53], rot: [-Math.PI / 2, 0, 0], scale: [0.04, 0.11, 0.04] }, { base: metal ?? accent });
  } else if (weapon === 'crossbow') {
    b.add(G.cyl5, { pos: [-0.19, 0.5, 0.14], rot: [-0.9, 0, 0.2], scale: [0.06, 0.3, 0.06] }, { base: cloth });
    b.add(G.cyl5, { pos: [0.19, 0.5, 0.1], rot: [-0.8, 0, -0.2], scale: [0.06, 0.3, 0.06] }, { base: cloth });
    b.add(G.box, { pos: [0, 0.58, 0.3], scale: [0.07, 0.07, 0.46] }, { base: metalDark, top: accent ?? metal, y0: 0.54, y1: 0.63 });
    b.add(G.box, { pos: [0, 0.58, 0.44], scale: [0.52, 0.045, 0.06] }, { base: metal, top: accent ?? metal, y0: 0.55, y1: 0.61 });
  } else if (weapon === 'musket') {
    b.add(G.cyl5, { pos: [-0.2, 0.52, 0.12], rot: [-0.95, 0, 0.2], scale: [0.06, 0.3, 0.06] }, { base: cloth });
    b.add(G.cyl5, { pos: [0.2, 0.5, 0.02], rot: [-0.5, 0, -0.2], scale: [0.06, 0.3, 0.06] }, { base: cloth });
    b.add(G.box, { pos: [0.04, 0.6, 0.16], rot: [-0.12, 0, 0], scale: [0.075, 0.1, 0.42] }, { base: clothDark, top: cloth, y0: 0.55, y1: 0.66 });
    b.add(G.cyl8, { pos: [0.02, 0.635, 0.62], rot: [Math.PI / 2 - 0.12, 0, 0], scale: [0.032, 0.78, 0.032] }, { base: metalDark, top: metal, y0: 0.6, y1: 0.68 });
    b.add(G.cyl8, { pos: [0.02, 0.645, 1.0], rot: [Math.PI / 2 - 0.12, 0, 0], scale: [0.046, 0.1, 0.046] }, { base: metal });
  } else if (weapon === 'staff') {
    b.add(G.cyl5, { pos: [-0.2, 0.5, 0.06], rot: [-0.35, 0, 0.25], scale: [0.06, 0.3, 0.06] }, { base: cloth });
    b.add(G.cyl5, { pos: [0.22, 0.58, 0.12], rot: [-1.5, 0, -0.3], scale: [0.06, 0.3, 0.06] }, { base: cloth });
    b.add(G.cyl6, { pos: [0.3, 0.66, 0.06], rot: [0.1, 0, -0.14], scale: [0.035, 1.02, 0.035] }, { base: metalDark ?? clothDark, top: accent, y0: 0.2, y1: 1.16 });
    b.add(G.octa, { pos: [0.38, 1.18, 0.02], scale: [0.09, 0.15, 0.09] }, { base: accent });
  } else if (weapon === 'spear') {
    b.add(G.cyl5, { pos: [-0.2, 0.5, 0.02], rot: [-0.2, 0, 0.2], scale: [0.06, 0.3, 0.06] }, { base: cloth });
    b.add(G.cyl5, { pos: [0.21, 0.52, 0.04], rot: [-0.3, 0, -0.24], scale: [0.06, 0.3, 0.06] }, { base: cloth });
    b.add(G.cyl6, { pos: [0.26, 0.6, 0.0], rot: [0.06, 0, -0.06], scale: [0.03, 1.15, 0.03] }, { base: metalDark ?? clothDark });
    b.add(G.cone4, { pos: [0.3, 1.24, -0.03], scale: [0.055, 0.22, 0.055] }, { base: metal });
  } else if (weapon === 'sword') {
    b.add(G.cyl5, { pos: [-0.2, 0.5, 0.02], rot: [-0.2, 0, 0.2], scale: [0.06, 0.3, 0.06] }, { base: cloth });
    b.add(G.cyl5, { pos: [0.21, 0.54, 0.06], rot: [-0.9, 0, -0.3], scale: [0.06, 0.3, 0.06] }, { base: cloth });
    b.add(G.box, { pos: [0.28, 0.86, 0.02], rot: [0.05, 0, -0.1], scale: [0.055, 0.5, 0.02] }, { base: metal, top: accent ?? metal, y0: 0.6, y1: 1.1 });
    b.add(G.box, { pos: [0.27, 0.62, 0.02], scale: [0.19, 0.045, 0.05] }, { base: metalDark ?? accent });
    // shield on the off hand
    b.add(G.cyl6, { pos: [-0.27, 0.52, 0.14], rot: [Math.PI / 2, 0, 0.2], scale: [0.19, 0.04, 0.23] }, { base: accent ?? metal, top: metal, y0: 0.4, y1: 0.68 });
  } else if (weapon === 'axe') {
    b.add(G.cyl5, { pos: [-0.22, 0.54, 0.04], rot: [-0.7, 0, 0.3], scale: [0.065, 0.31, 0.065] }, { base: skin });
    b.add(G.cyl5, { pos: [0.22, 0.54, 0.04], rot: [-0.7, 0, -0.3], scale: [0.065, 0.31, 0.065] }, { base: skin });
    b.add(G.cyl6, { pos: [0.1, 0.86, -0.1], rot: [-0.5, 0, -0.2], scale: [0.035, 0.62, 0.035] }, { base: clothDark });
    b.add(G.box, { pos: [0.18, 1.1, -0.24], rot: [-0.5, 0, -0.2], scale: [0.06, 0.24, 0.3] }, { base: metal, top: accent ?? metal, y0: 0.95, y1: 1.25 });
  } else if (weapon === 'ramrod') {
    b.add(G.cyl5, { pos: [-0.21, 0.55, 0.12], rot: [-1.1, 0, 0.24], scale: [0.065, 0.3, 0.065] }, { base: skin });
    b.add(G.cyl5, { pos: [0.21, 0.5, 0.08], rot: [-0.7, 0, -0.24], scale: [0.065, 0.3, 0.065] }, { base: skin });
    b.add(G.cyl5, { pos: [0.0, 0.74, 0.3], rot: [-0.85, 0.2, 0], scale: [0.028, 0.9, 0.028] }, { base: clothDark, top: cloth, y0: 0.5, y1: 1.0 });
  } else if (weapon === 'lantern') {
    b.add(G.cyl5, { pos: [-0.2, 0.5, 0.02], rot: [-0.2, 0, 0.2], scale: [0.06, 0.3, 0.06] }, { base: cloth });
    b.add(G.cyl5, { pos: [0.2, 0.5, 0.1], rot: [-0.7, 0, -0.2], scale: [0.06, 0.3, 0.06] }, { base: cloth });
    b.add(G.box, { pos: [0.26, 0.36, 0.16], scale: [0.12, 0.16, 0.12] }, { base: accent ?? metal });
  } else {
    b.add(G.cyl5, { pos: [-0.2, 0.5, 0.02], rot: [-0.2, 0, 0.2], scale: [0.06, 0.3, 0.06] }, { base: cloth });
    b.add(G.cyl5, { pos: [0.2, 0.5, 0.02], rot: [-0.2, 0, -0.2], scale: [0.06, 0.3, 0.06] }, { base: cloth });
  }

  b.pop();
  return b;
}

/** A stack of loose rubble at a wall foot — kills the "sits on the grass" read. */
export function rubbleSkirt(b, o) {
  const G = prims();
  const { n = 7, r = 1.6, y = 0, s = 0.3, base, top, phase = 0.4 } = o;
  for (let i = 0; i < n; i++) {
    const a = phase + (i / n) * TAU + (i % 3) * 0.17;
    const rr = r * (0.9 + (i % 4) * 0.05);
    const ss = s * (0.7 + (i % 5) * 0.16);
    b.add(G.dode, {
      pos: [Math.sin(a) * rr, y + ss * 0.34, Math.cos(a) * rr],
      rot: [i * 0.7, a, i * 0.4], scale: [ss, ss * 0.72, ss],
    }, { base, top, y0: y, y1: y + ss });
  }
  return b;
}

/** Arched doorway recess: dark jamb + round head + optional plank door. */
export function doorway(b, o) {
  const G = prims();
  const {
    x = 0, y = 0, z = 1, w = 0.72, h = 1.05, depth = 0.34, rot = 0,
    stone, stoneLit, door, doorLit, arch = true,
  } = o;
  b.push({ pos: [x, y, z], rot });
  // surround
  b.add(G.box, { pos: [0, h * 0.5, -depth * 0.25], scale: [w + 0.3, h + 0.1, depth] }, { base: stone, top: stoneLit, y0: y, y1: y + h });
  if (arch) {
    b.add(G.cyl10, { pos: [0, h, -depth * 0.25], rot: [Math.PI / 2, 0, 0], scale: [(w + 0.3) * 0.5, depth, (w + 0.3) * 0.5] }, { base: stone, top: stoneLit, y0: y + h * 0.6, y1: y + h + w * 0.5 });
  }
  // recess
  b.add(G.box, { pos: [0, h * 0.46, depth * 0.12], scale: [w, h * 0.92, depth * 0.5] }, { base: door, top: doorLit ?? door, y0: y, y1: y + h });
  if (arch) {
    b.add(G.cyl10, { pos: [0, h * 0.92, depth * 0.12], rot: [Math.PI / 2, 0, 0], scale: [w * 0.5, depth * 0.5, w * 0.5] }, { base: door, top: doorLit ?? door, y0: y + h * 0.5, y1: y + h * 0.92 + w * 0.5 });
  }
  // Plank lines are OFF by default now. Three 0.035-wide slivers are ~1 px on
  // screen at the battle camera, but the ink pass outlines each of them, so
  // they cost six dark lines to deliver a detail nobody can resolve. That
  // inversion — sub-pixel forms buying full-weight outlines — is most of why
  // the round 1 towers measured a near-black 10th percentile.
  if (o.planks) {
    for (let i = -1; i <= 1; i++) {
      b.add(G.box, { pos: [i * w * 0.28, h * 0.46, depth * 0.28], scale: [0.035, h * 0.86, 0.03] }, { base: doorLit ?? door });
    }
  }
  b.pop();
  return b;
}

/** Buttress: a battered stone pier leaning into a wall. */
export function buttress(b, o) {
  const G = prims();
  const { y = 0, h = 1.4, w = 0.42, d = 0.5, base, top, capColor } = o;
  b.add(G.box, { pos: [0, h * 0.5, d * 0.16], rot: [0.055, 0, 0], scale: [w, h, d] }, { base, top, y0: y, y1: y + h });
  b.add(G.cone4, { pos: [0, h + 0.16, d * 0.3], rot: [0.06, Math.PI / 4, 0], scale: [w * 0.82, 0.34, d * 0.82] }, { base: capColor ?? top ?? base });
  return b;
}

/** A plank deck: overlapping boards, so a platform never reads as a disc. */
export function planks(b, o) {
  const G = prims();
  const { y = 0, r = 1.6, n = 7, thick = 0.11, base, top, rot = 0 } = o;
  const w = (r * 2) / n;
  for (let i = 0; i < n; i++) {
    const x = -r + w * (i + 0.5);
    const half = Math.sqrt(Math.max(0, r * r - Math.min(Math.abs(x) + w * 0.5, r) ** 2));
    if (half < 0.05) continue;
    b.add(G.box, { pos: [x * Math.cos(rot), y + thick * 0.5, -x * Math.sin(rot)], rot, scale: [w * 0.94, thick, half * 2 + 0.05] },
      { base: i % 2 ? base : (top ?? base), top: top ?? base, y0: y, y1: y + thick });
  }
  return b;
}

/** A wheel — spoked, for gun carriages. */
export function wheel(b, o) {
  const G = prims();
  const { r = 0.6, tread = 0.14, spokes = 8, wood, woodLit, iron } = o;
  b.add(torus(tread / r, 5, 14), { rot: [0, Math.PI / 2, 0], scale: r }, { base: iron, top: woodLit ?? wood, y0: -r, y1: r });
  b.add(G.cyl8, { rot: [0, 0, Math.PI / 2], scale: [r * 0.2, tread * 1.2, r * 0.2] }, { base: iron });
  for (let i = 0; i < spokes; i++) {
    const a = (i / spokes) * Math.PI;
    b.add(G.box, { rot: [a, Math.PI / 2, 0], scale: [tread * 0.55, r * 1.85, tread * 0.55] }, { base: wood, top: woodLit ?? wood, y0: -r, y1: r });
  }
  return b;
}

/** A riveted iron band — the artillery family's signature surface tell. */
export function rivetBand(b, o) {
  const G = prims();
  const { y = 0, r = 1, h = 0.14, sides = 12, base, top, rivets = 10, rivetColor, rivetR = 0.045 } = o;
  const cyl = sides <= 8 ? G.cyl8 : sides <= 12 ? G.cyl12 : G.cyl16;
  b.add(cyl, { pos: [0, y, 0], scale: [r, h, r] }, { base, top: top ?? base, y0: y - h * 0.5, y1: y + h * 0.5 });
  b.ring(rivets, r * 1.0, y, () => {
    b.add(G.sphereLo, { pos: [0, 0, 0.01], scale: rivetR }, { base: rivetColor ?? top ?? base });
  });
  return b;
}

export { smoothstep, clamp01, TAU };
