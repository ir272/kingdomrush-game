import * as THREE from 'three';
import { col } from '../../core/Palette.js';

/**
 * Tiny CPU-side model kit for friendly units.
 *
 * OWNER: units agent.
 *
 * WHY THIS EXISTS. A Kingdom Rush soldier is ~48 px tall on screen but has to
 * read as "blue shield + helm + sword" at that size, which needs ~20 primitives.
 * Twenty `THREE.Mesh` per soldier times nine soldiers is 180 draw calls — more
 * than half the entire frame budget (CONTRACT §6) on the barracks alone.
 *
 * So: every primitive is baked into a **vertex-coloured** geometry at author
 * time and merged down to ONE geometry per animation node. A soldier is five
 * draw calls — legL / legR / torso / shieldArm / weaponArm — and every soldier
 * of the same archetype shares those five geometries and one material.
 *
 * Colour therefore lives in the vertex stream rather than in the material,
 * which is also why the whole army runs on a single shared `stylized()`
 * program. Colours still come from Palette; nothing here invents a hex.
 */

const TAU = Math.PI * 2;
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();

/** Unit-sized primitives. Cloned by `part()`; never rendered directly. */
export const PRIM = {
  box:    new THREE.BoxGeometry(1, 1, 1),
  sphere: new THREE.SphereGeometry(0.5, 12, 8),
  dome:   new THREE.SphereGeometry(0.5, 14, 7, 0, TAU, 0, Math.PI * 0.56),
  cone:   new THREE.ConeGeometry(0.5, 1, 10),
  cone4:  new THREE.ConeGeometry(0.5, 1, 4),
  ico:    new THREE.IcosahedronGeometry(0.5, 0),
  plane:  new THREE.PlaneGeometry(1, 1),
  torus:  new THREE.TorusGeometry(0.4, 0.1, 6, 14),
};

const _tubes = new Map();
/**
 * A cylinder of unit height whose top/bottom **diameters** are `dTop`/`dBot`,
 * so `sx`/`sz` in `part()` scale straight to world width.
 */
export function tube(dTop, dBot, seg = 10) {
  const k = `${dTop}|${dBot}|${seg}`;
  let g = _tubes.get(k);
  if (!g) { g = new THREE.CylinderGeometry(dTop * 0.5, dBot * 0.5, 1, seg); _tubes.set(k, g); }
  return g;
}

const _plates = new Map();
/**
 * A thin bevelled slab from a 2D outline in the XY plane, centred on its own
 * bounds. Shields, tabards, banners and axe heads are all this.
 * @param {string} key cache key
 * @param {number[][]} pts outline, counter-clockwise, roughly within [-0.5,0.5]
 */
export function plate(key, pts, thickness = 0.1, bevel = 0.022) {
  let g = _plates.get(key);
  if (g) return g;
  const shape = new THREE.Shape(pts.map((p) => new THREE.Vector2(p[0], p[1])));
  g = new THREE.ExtrudeGeometry(shape, {
    depth: thickness, bevelEnabled: bevel > 0, bevelSize: bevel,
    bevelThickness: bevel, bevelSegments: 1, steps: 1, curveSegments: 4,
  });
  g.center();
  g.deleteAttribute('uv');
  _plates.set(key, g);
  return g;
}

/**
 * Bake one primitive: clone, transform, flood-fill a vertex colour.
 * @param {THREE.BufferGeometry} geo
 * @param {number} hex sRGB from Palette
 * @param {object} t { x,y,z, rx,ry,rz, s, sx,sy,sz }
 */
export function part(geo, hex, t = {}) {
  const g = geo.clone();
  if (g.hasAttribute('uv')) g.deleteAttribute('uv');
  if (g.hasAttribute('uv1')) g.deleteAttribute('uv1');
  _q.setFromEuler(_e.set(t.rx || 0, t.ry || 0, t.rz || 0, 'YXZ'));
  _p.set(t.x || 0, t.y || 0, t.z || 0);
  const u = t.s ?? 1;
  _s.set(t.sx ?? u, t.sy ?? u, t.sz ?? u);
  g.applyMatrix4(_m.compose(_p, _q, _s));
  const c = col(hex);
  const n = g.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}

/**
 * Concatenate baked parts into one geometry, re-origined on `pivot` so the
 * resulting node can be rotated about a joint.
 * @param {THREE.BufferGeometry[]} parts
 * @param {number[]} [pivot] [x,y,z] joint position in unit space
 */
export function mergeParts(parts, pivot = null) {
  const flat = [];
  let total = 0;
  for (const g0 of parts) {
    const g = g0.index ? g0.toNonIndexed() : g0;
    if (!g.attributes.normal) g.computeVertexNormals();
    flat.push(g);
    total += g.attributes.position.count;
  }
  const pos = new Float32Array(total * 3);
  const nor = new Float32Array(total * 3);
  const clr = new Float32Array(total * 3);
  let o = 0;
  for (const g of flat) {
    const n = g.attributes.position.count;
    pos.set(g.attributes.position.array.subarray(0, n * 3), o * 3);
    nor.set(g.attributes.normal.array.subarray(0, n * 3), o * 3);
    clr.set(g.attributes.color.array.subarray(0, n * 3), o * 3);
    o += n;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.BufferAttribute(clr, 3));
  if (pivot) out.translate(-pivot[0], -pivot[1], -pivot[2]);
  out.computeBoundingSphere();
  return out;
}

/**
 * Contact-shadow disc (style bible §3.2 + checklist item 4).
 *
 * TWO ZONES, not one. The bible asks for a *hard* contact ellipse at 70-90% of
 * the foot width, and *separately* a soft AO halo that fades over 15-25 px. A
 * single linear falloff gives you neither: it is too soft to read as contact
 * and too tight to read as ambient occlusion. So: a solid core at `inner`,
 * a near-solid shoulder at `mid`, then the long fade to nothing at the rim.
 *
 * The colour lives in the vertex stream too (not just the alpha), so the batch
 * can run on an unlit `overlay()` material with `vertexColors` and still obey
 * the "shadows are never black" rule.
 *
 * Geometry radius is 0.5, i.e. the disc is one unit across before scaling.
 */
export function contactDiscGeometry(hexColor, coreAlpha = 0.62, seg = 22, inner = 0.21, mid = 0.32) {
  const verts = [];
  const cols = [];
  const c = col(hexColor);
  const push = (x, z, a) => { verts.push(x, 0, z); cols.push(c.r, c.g, c.b, a); };
  const A = coreAlpha;
  const B = coreAlpha * 0.72;
  const ring = (r0, r1, a0v, a1v) => {
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * TAU, a1 = ((i + 1) / seg) * TAU;
      const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
      push(c0 * r0, s0 * r0, a0v); push(c0 * r1, s0 * r1, a1v); push(c1 * r1, s1 * r1, a1v);
      push(c0 * r0, s0 * r0, a0v); push(c1 * r1, s1 * r1, a1v); push(c1 * r0, s1 * r0, a0v);
    }
  };
  // Solid core fan.
  for (let i = 0; i < seg; i++) {
    const a0 = (i / seg) * TAU, a1 = ((i + 1) / seg) * TAU;
    push(0, 0, A);
    push(Math.cos(a0) * inner, Math.sin(a0) * inner, A);
    push(Math.cos(a1) * inner, Math.sin(a1) * inner, A);
  }
  ring(inner, mid, A, B);   // hard contact shoulder
  ring(mid, 0.5, B, 0);     // long AO fade
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(verts), 3));
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(cols), 4));
  g.computeVertexNormals();
  return g;
}

/**
 * A tapered blade-arc crescent in the XZ plane, swept from `a0` to `a1` about
 * the origin at radius `r`. Bright leading edge, dark trailing edge, alpha
 * tapering to nothing at the tail — the "whoosh" of a swing (style bible §7:
 * large, readable, hard-edged blobs on a 2-4 step ramp).
 */
export function bladeArcGeometry(rIn, rOut, sweep = 2.4, seg = 24, hexCore = 0xffffff, hexTail = 0x808080) {
  const verts = [];
  const cols = [];
  const cc = col(hexCore), ct = col(hexTail);
  const push = (x, z, t, a) => {
    verts.push(x, 0, z);
    cols.push(cc.r + (ct.r - cc.r) * t, cc.g + (ct.g - cc.g) * t, cc.b + (ct.b - cc.b) * t, a);
  };
  for (let i = 0; i < seg; i++) {
    const t0 = i / seg, t1 = (i + 1) / seg;
    const a0 = -t0 * sweep, a1 = -t1 * sweep;
    // Alpha and thickness both taper along the tail; the head is a hard edge.
    const w0 = 1 - t0 * 0.82, w1 = 1 - t1 * 0.82;
    const al0 = (1 - t0) * (1 - t0), al1 = (1 - t1) * (1 - t1);
    const i0 = rOut - (rOut - rIn) * w0, i1 = rOut - (rOut - rIn) * w1;
    const x0o = Math.cos(a0) * rOut, z0o = Math.sin(a0) * rOut;
    const x1o = Math.cos(a1) * rOut, z1o = Math.sin(a1) * rOut;
    const x0i = Math.cos(a0) * i0, z0i = Math.sin(a0) * i0;
    const x1i = Math.cos(a1) * i1, z1i = Math.sin(a1) * i1;
    push(x0i, z0i, t0, al0); push(x0o, z0o, t0, al0); push(x1o, z1o, t1, al1);
    push(x0i, z0i, t0, al0); push(x1o, z1o, t1, al1); push(x1i, z1i, t1, al1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(verts), 3));
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(cols), 4));
  g.computeVertexNormals();
  return g;
}

export { TAU };
