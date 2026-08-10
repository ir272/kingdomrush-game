import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { clamp01, smoothstep } from '../core/MathUtils.js';
import { col } from '../core/Palette.js';
import { fbm } from './Noise.js';
import { WATER_Y, frameEdges } from './Terrain.js';

/**
 * Set dressing: authored low-poly species, merged to one geometry each and
 * drawn as InstancedMeshes.
 *
 * OWNER: world agent.
 *
 * A Kingdom Rush frame carries dozens of props — count the bushes, rocks,
 * lanterns, haystacks and fences in kr-06 or kr-11. Procedural mush does not
 * get you there; distinct silhouettes do. So each species is hand-composed from
 * a handful of primitives with baked vertex colour (top-lit gradient + fake AO
 * at the base), and the scatter is a deterministic jittered grid that respects
 * lanes, plots, water, slope and a clumping field so forests read as forests.
 *
 * One InstancedMesh per species = one draw call per species (CONTRACT §5).
 */

// ------------------------------------------------------------- primitives
/**
 * Smooth-shaded icosphere — the foliage lobe primitive.
 *
 * WHY THIS EXISTS (wave-C round-2 blocker fix)
 * --------------------------------------------
 * Every canopy and bush used to be a cluster of `IcosahedronGeometry(1, 0)`:
 * a 20-face polyhedron with FLAT normals. The ink pass detects edges from three
 * signals, one of which is normal discontinuity (see InkPass.js), so it drew a
 * dark crease line on **every interior facet boundary**. At 1:1 you could read
 * the wireframe of an individual bush, and foliage is 74% of the frame — the
 * blind A/B critics landed on it before anything else and called the panel a
 * low-poly asset pack. STYLE_BIBLE §3.3 is explicit: terrain and background
 * carry no outline; the outline is a readability device for actors.
 *
 * Two changes, both here:
 *  1. `detail: 1` → 80 faces, so a 2.35-unit lobe (~50 px on screen) has a
 *     genuinely round silhouette rather than a visible polygon.
 *  2. Normals are replaced with `normalize(position)` — the exact analytic
 *     normal of the sphere the icosphere approximates. Adjacent faces then
 *     agree at every shared vertex, the normal-discontinuity term goes to zero
 *     across the interior, and only the outer silhouette (the mask-edge term)
 *     survives. That is the line a painter would actually draw.
 *
 * `mergeVertices` first, so the 240 loose verts of a detail-1 icosahedron
 * collapse to 42 shared ones — otherwise "smooth" normals would still be
 * per-face-corner and nothing would change.
 *
 * Rocks, cliffs and built things keep FLAT primitives: faceting is correct
 * there and the crease ink reads as chiselled stone.
 */
function smoothIcosphere(detail) {
  const g = mergeVertices(new THREE.IcosahedronGeometry(1, detail), 1e-4);
  const p = g.attributes.position;
  const n = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const l = Math.hypot(x, y, z) || 1;
    n[i * 3] = x / l; n[i * 3 + 1] = y / l; n[i * 3 + 2] = z / l;
  }
  g.setAttribute('normal', new THREE.BufferAttribute(n, 3));
  return g;
}

const PRIM = {};
export function prim() {
  if (PRIM.ico) return PRIM;
  PRIM.ico = new THREE.IcosahedronGeometry(1, 0);
  /** Foliage lobe. 80 faces, indexed to 42 verts, analytic smooth normals. */
  PRIM.blob = smoothIcosphere(1);
  /** Cheap smooth lobe for sub-40 px clutter where 80 faces is waste. */
  PRIM.blobLo = smoothIcosphere(0);
  PRIM.dode = new THREE.DodecahedronGeometry(1, 0);
  PRIM.tetra = new THREE.TetrahedronGeometry(1, 0);
  PRIM.box = new THREE.BoxGeometry(1, 1, 1);
  PRIM.cyl5 = new THREE.CylinderGeometry(1, 1, 1, 5, 1);
  PRIM.cyl6 = new THREE.CylinderGeometry(1, 1, 1, 6, 1);
  // Open-ended trunk stock. A capped 6-gon cylinder is 24 triangles and half of
  // them are the two end caps, which on a tree are buried in the ground and
  // inside the crown. At a few thousand instances that is 40k triangles of
  // nothing. Only use where both ends are genuinely hidden.
  PRIM.trunk6 = new THREE.CylinderGeometry(1, 1, 1, 6, 1, true);
  PRIM.cyl8 = new THREE.CylinderGeometry(1, 1, 1, 8, 1);
  PRIM.cone3 = new THREE.ConeGeometry(1, 1, 3, 1);
  PRIM.cone6 = new THREE.ConeGeometry(1, 1, 6, 1);
  PRIM.cone8 = new THREE.ConeGeometry(1, 1, 8, 1);
  PRIM.sphere = new THREE.SphereGeometry(1, 7, 5);
  return PRIM;
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _v = new THREE.Vector3();
const _n3 = new THREE.Matrix3();
const _c = new THREE.Color();
const _c2 = new THREE.Color();

/** Accumulates transformed primitives into one indexed, vertex-coloured mesh. */
export class Builder {
  constructor() { this.pos = []; this.nor = []; this.colr = []; this.idx = []; }

  /**
   * @param {THREE.BufferGeometry} geo
   * @param {object} t   { pos:[x,y,z], scale:[x,y,z]|number, rot:[x,y,z] }
   * @param {object} c   { base, top, y0, y1 } sRGB hex + vertical gradient band
   */
  add(geo, t, c) {
    const s = t.scale ?? 1;
    const sx = Array.isArray(s) ? s[0] : s;
    const sy = Array.isArray(s) ? s[1] : s;
    const sz = Array.isArray(s) ? s[2] : s;
    const r = t.rot ?? [0, 0, 0];
    const p = t.pos ?? [0, 0, 0];
    _e.set(r[0], r[1], r[2]);
    _q.setFromEuler(_e);
    _m.compose(_v.set(p[0], p[1], p[2]), _q, new THREE.Vector3(sx, sy, sz));
    _n3.getNormalMatrix(_m);

    const P = geo.attributes.position, N = geo.attributes.normal;
    const base = this.pos.length / 3;
    _c.copy(col(c.base));
    _c2.copy(col(c.top ?? c.base));
    const y0 = c.y0 ?? 0, y1 = c.y1 ?? 1;

    for (let i = 0; i < P.count; i++) {
      _v.fromBufferAttribute(P, i).applyMatrix4(_m);
      this.pos.push(_v.x, _v.y, _v.z);
      const wy = _v.y;
      _v.fromBufferAttribute(N, i).applyMatrix3(_n3).normalize();
      this.nor.push(_v.x, _v.y, _v.z);
      const g = clamp01((wy - y0) / Math.max(1e-4, y1 - y0));
      const gg = c.hard ? (g > 0.5 ? 1 : 0) : smoothstep(g);
      this.colr.push(
        _c.r + (_c2.r - _c.r) * gg,
        _c.g + (_c2.g - _c.g) * gg,
        _c.b + (_c2.b - _c.b) * gg,
      );
    }
    if (geo.index) {
      const ix = geo.index.array;
      for (let i = 0; i < ix.length; i++) this.idx.push(base + ix[i]);
    } else {
      for (let i = 0; i < P.count; i++) this.idx.push(base + i);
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

// ---------------------------------------------------------------- species
/**
 * Each species returns { geo, shadow, sink, scale:[min,max], flat }.
 * `sink` pushes the model into the ground so nothing floats on a slope.
 */
export function buildSpecies(P) {
  const G = prim();
  const S = {};

  // --- broadleaf tree ---------------------------------------------------
  // Silhouette gesture (§4.2): a CLEAR VERTICAL TRUNK carrying an OFFSET,
  // ASYMMETRIC crown. Previously this was three concentric icosahedra on a stub
  // — the same blob as a bush, only bigger — and at 40 px the two families were
  // indistinguishable, which is why the frame read as one prop repeated 200x.
  // The trunk is now 1.9 units of clean bark before any leaf starts, and the
  // crown's mass is pushed off-axis so the blob is lopsided from any yaw.
  {
    const b = new Builder();
    b.add(G.trunk6, { pos: [0, 0.95, 0], scale: [0.19, 1.9, 0.19] }, { base: P.barkDark, top: P.barkMid, y0: 0, y1: 1.9 });
    b.add(G.trunk6, { pos: [0.30, 1.85, -0.06], rot: [0, 0.3, -0.55], scale: [0.11, 0.85, 0.11] }, { base: P.barkDark, top: P.barkMid, y0: 1.4, y1: 2.3 });
    b.add(G.blob, { pos: [0.24, 2.52, -0.10], scale: [1.24, 0.92, 1.12] }, { base: P.leafDark, top: P.leafLight, y0: 1.6, y1: 3.4 });
    b.add(G.blobLo, { pos: [-0.72, 2.16, 0.34], scale: [0.78, 0.66, 0.74] }, { base: P.leafDark, top: P.leafMid, y0: 1.5, y1: 2.8 });
    b.add(G.blobLo, { pos: [0.58, 3.05, 0.22], scale: [0.62, 0.52, 0.58] }, { base: P.leafMid, top: P.leafHi, y0: 2.6, y1: 3.6 });
    S.treeBroad = { geo: b.build('treeBroad'), shadow: true, sink: 0.14, scale: [0.62, 1.75] };
  }

  // --- canopy tree: the frame's proscenium arch ------------------------
  // Every reference plate frames the screen edge with something big and close:
  // the jungle trunk in kr-01's top-left, the bamboo cut off along kr-05's top
  // edge, kr-12's hedges running out of the bottom of frame. Without it the
  // playfield reads as a model of a place seen from outside. This species is
  // authored *only* for the border band: ~6 units tall with a 3-unit crown, so
  // at 53° it eats the outer 8–12% of the frame and nothing of the playfield.
  {
    const b = new Builder();
    b.add(G.trunk6, { pos: [0, 1.15, 0], scale: [0.42, 2.3, 0.42] }, { base: P.barkDark, top: P.barkMid, y0: 0, y1: 2.6 });
    b.add(G.trunk6, { pos: [-0.62, 2.2, 0.2], rot: [0, 0.4, 0.62], scale: [0.17, 1.5, 0.17] }, { base: P.barkDark, top: P.barkMid, y0: 1.4, y1: 3.0 });
    b.add(G.trunk6, { pos: [0.66, 2.45, -0.18], rot: [0.1, -0.5, -0.58], scale: [0.15, 1.35, 0.15] }, { base: P.barkDark, top: P.barkMid, y0: 1.6, y1: 3.2 });
    // crown: one dominant mass plus four lobes, silhouette first
    b.add(G.blob, { pos: [0, 4.15, 0], scale: [2.35, 1.85, 2.2] }, { base: P.leafDark, top: P.leafMid, y0: 2.4, y1: 5.8 });
    // The three side lobes sit BEHIND the dominant mass from every yaw the fixed
    // camera can see, so they contribute interior volume rather than silhouette
    // and the cheap 20-face smooth prim is indistinguishable. At 246 instances
    // that is 44k triangles, which is 13% of the entire world budget.
    b.add(G.blobLo, { pos: [-1.72, 3.45, 0.62], scale: [1.32, 1.12, 1.25] }, { base: P.leafDark, top: P.leafMid, y0: 2.2, y1: 4.6 });
    b.add(G.blobLo, { pos: [1.66, 3.6, -0.5], scale: [1.25, 1.08, 1.2] }, { base: P.leafDark, top: P.leafMid, y0: 2.3, y1: 4.7 });
    b.add(G.blobLo, { pos: [0.35, 3.3, 1.62], scale: [1.18, 1.0, 1.1] }, { base: P.leafDark, top: P.leafMid, y0: 2.1, y1: 4.4 });
    b.add(G.blob, { pos: [-0.45, 5.25, -0.4], scale: [1.24, 0.95, 1.15] }, { base: P.leafMid, top: P.leafLight, y0: 4.5, y1: 6.3 });
    S.treeCanopy = { geo: b.build('treeCanopy'), shadow: true, sink: 0.2, scale: [0.85, 1.35] };
  }

  // --- outcrop: a rock shoulder for the side and top borders -----------
  {
    const b = new Builder();
    b.add(G.dode, { pos: [0, 1.05, 0], rot: [0.12, 0.6, 0.08], scale: [1.9, 1.35, 1.6] },
      { base: P.rockLow, top: P.rockHi, y0: 0, y1: 2.5 });
    b.add(G.dode, { pos: [1.35, 0.75, 0.5], rot: [0.4, 1.4, 0.22], scale: [1.05, 0.85, 0.95] },
      { base: P.rockLow, top: P.rockMid, y0: 0, y1: 1.7 });
    b.add(G.dode, { pos: [-0.55, 2.15, -0.35], rot: [0.28, 2.2, 0.14], scale: [1.15, 0.9, 1.0] },
      { base: P.rockMid, top: P.rockHi, y0: 1.3, y1: 3.2 });
    b.add(G.blobLo, { pos: [0.15, 3.0, 0.15], scale: [0.95, 0.5, 0.85] }, { base: P.leafDark, top: P.leafMid, y0: 2.7, y1: 3.6 });
    S.outcrop = { geo: b.build('outcrop'), shadow: true, sink: 0.3, scale: [0.8, 1.5] };
  }

  // --- pine: tall narrow cone stack, reads at 40 px --------------------
  {
    const b = new Builder();
    b.add(G.cyl5, { pos: [0, 0.4, 0], scale: [0.16, 0.8, 0.16] }, { base: P.barkDark, top: P.barkMid, y0: 0, y1: 0.8 });
    const tiers = [[0.85, 1.05, 0.95], [1.55, 0.86, 0.82], [2.18, 0.66, 0.72], [2.72, 0.44, 0.6]];
    for (const [y, r, hh] of tiers) {
      b.add(G.cone8, { pos: [0, y + hh * 0.5, 0], scale: [r, hh, r] },
        { base: P.pineDark, top: P.pineLight, y0: y - 0.1, y1: y + hh });
    }
    S.treePine = { geo: b.build('treePine'), shadow: true, sink: 0.12, scale: [0.8, 1.45] };
  }

  // --- topiary: two stacked balls with a VISIBLE WAIST ------------------
  // kr-11's hedge garden is full of these and the pinch between the two balls
  // is the whole read — it is the one foliage silhouette in the frame with a
  // concavity in it, so it survives the 40 px black-blob test next to the
  // convex blobs of everything else.
  {
    const b = new Builder();
    b.add(G.trunk6, { pos: [0, 0.26, 0], scale: [0.15, 0.52, 0.15] }, { base: P.barkDark, top: P.barkMid, y0: 0, y1: 0.55 });
    b.add(G.blob, { pos: [0, 0.92, 0], scale: [0.98, 0.74, 0.95] }, { base: P.leafDark, top: P.leafMid, y0: 0.3, y1: 1.6 });
    b.add(G.trunk6, { pos: [0, 1.5, 0], scale: [0.13, 0.34, 0.13] }, { base: P.barkMid, top: P.barkMid });
    b.add(G.blob, { pos: [0, 1.95, 0], scale: [0.70, 0.58, 0.68] }, { base: P.leafMid, top: P.leafHi, y0: 1.5, y1: 2.5 });
    S.treeRound = { geo: b.build('treeRound'), shadow: true, sink: 0.12, scale: [0.7, 1.55] };
  }

  // --- palm/fern: radiating fronds, no blob at all ----------------------
  // The fourth silhouette class. Nothing else in the biome has straight lines
  // fanning out of a point, so at thumbnail size it reads instantly as "not
  // another green ball".
  {
    const b = new Builder();
    b.add(G.trunk6, { pos: [0, 0.85, 0], rot: [0.06, 0, 0.09], scale: [0.13, 1.7, 0.13] },
      { base: P.barkDark, top: P.barkGrey, y0: 0, y1: 1.75 });
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2 + 0.35;
      const droop = 0.72 + (i % 3) * 0.12;
      b.add(G.cone3, {
        pos: [Math.cos(a) * 0.52, 1.82 - (i % 3) * 0.07, Math.sin(a) * 0.48],
        rot: [Math.sin(a) * droop, a, -Math.cos(a) * droop],
        scale: [0.17, 1.28, 0.17],
      }, { base: P.leafMid, top: P.leafHi, y0: 1.4, y1: 2.3 });
    }
    b.add(G.blobLo, { pos: [0, 1.78, 0], scale: [0.24, 0.2, 0.24] }, { base: P.leafDark, top: P.leafMid });
    S.palm = { geo: b.build('palm'), shadow: true, sink: 0.1, scale: [0.65, 1.5] };
  }

  // --- dead / bare tree, a silhouette accent ---------------------------
  {
    const b = new Builder();
    b.add(G.cyl5, { pos: [0, 1.0, 0], scale: [0.17, 2.0, 0.17] }, { base: P.barkDark, top: P.barkGrey, y0: 0, y1: 2.0 });
    b.add(G.cyl5, { pos: [-0.42, 1.7, 0.1], rot: [0, 0.4, 0.75], scale: [0.08, 0.95, 0.08] }, { base: P.barkGrey, top: P.barkGrey });
    b.add(G.cyl5, { pos: [0.4, 1.95, -0.12], rot: [0.2, -0.4, -0.72], scale: [0.07, 0.85, 0.07] }, { base: P.barkGrey, top: P.barkGrey });
    b.add(G.cyl5, { pos: [0.12, 2.35, 0.32], rot: [-0.7, 0, -0.3], scale: [0.06, 0.7, 0.06] }, { base: P.barkGrey, top: P.barkGrey });
    S.treeDead = { geo: b.build('treeDead'), shadow: true, sink: 0.12, scale: [0.8, 1.25] };
  }

  // --- bushes: LOW WIDE MOUNDS, flat-topped, no trunk -------------------
  // Deliberately the opposite proportion to a tree: wider than tall, sitting
  // straight on the ground. A bush and a broadleaf must not be the same blob at
  // two sizes (§4.2).
  {
    const b = new Builder();
    b.add(G.blob, { pos: [0, 0.30, 0], scale: [0.86, 0.34, 0.78] }, { base: P.leafDark, top: P.leafMid, y0: 0.0, y1: 0.62 });
    b.add(G.blobLo, { pos: [-0.44, 0.24, 0.20], scale: [0.44, 0.26, 0.42] }, { base: P.leafDark, top: P.leafMid, y0: 0.0, y1: 0.5 });
    b.add(G.blobLo, { pos: [0.40, 0.26, -0.22], scale: [0.42, 0.27, 0.40] }, { base: P.leafDark, top: P.leafHi, y0: 0.0, y1: 0.52 });
    S.bushA = { geo: b.build('bushA'), shadow: true, sink: 0.14, scale: [0.55, 1.8] };
  }
  {
    // Berry bush: same low mound language, broken by a few upright sprigs and
    // hue-foreign berries so the meadow is not uniformly one green.
    const b = new Builder();
    b.add(G.blob, { pos: [0, 0.28, 0], scale: [0.74, 0.30, 0.66] }, { base: P.leafDark, top: P.leafMid, y0: 0, y1: 0.56 });
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 + 0.3;
      b.add(G.cone3, {
        pos: [Math.cos(a) * 0.30, 0.50, Math.sin(a) * 0.27],
        rot: [Math.sin(a) * 0.42, a, -Math.cos(a) * 0.42], scale: [0.13, 0.42, 0.13],
      }, { base: P.leafMid, top: P.leafHi, y0: 0.35, y1: 0.85 });
      if (i % 2 === 0) {
        b.add(G.blobLo, { pos: [Math.cos(a) * 0.40, 0.42, Math.sin(a) * 0.36], scale: 0.085 },
          { base: P.mushCap, top: P.mushCapLight });
      }
    }
    S.bushB = { geo: b.build('bushB'), shadow: true, sink: 0.12, scale: [0.6, 1.5] };
  }

  // --- rocks -----------------------------------------------------------
  {
    const b = new Builder();
    b.add(G.dode, { pos: [0, 0.42, 0], rot: [0.2, 0.5, 0.12], scale: [0.82, 0.62, 0.72] },
      { base: P.rockLow, top: P.rockHi, y0: 0, y1: 1.0 });
    b.add(G.dode, { pos: [0.55, 0.2, 0.32], rot: [0.6, 1.2, 0.3], scale: 0.34 },
      { base: P.rockLow, top: P.rockMid, y0: 0, y1: 0.5 });
    S.rockBig = { geo: b.build('rockBig'), shadow: true, sink: 0.2, scale: [0.7, 1.9] };
  }
  {
    const b = new Builder();
    b.add(G.dode, { pos: [0, 0.14, 0], rot: [0.3, 0.9, 0.2], scale: [0.3, 0.22, 0.26] }, { base: P.rockLow, top: P.rockHi, y0: 0, y1: 0.35 });
    b.add(G.dode, { pos: [0.3, 0.1, -0.18], rot: [0.9, 0.2, 0.5], scale: 0.18 }, { base: P.rockLow, top: P.rockMid, y0: 0, y1: 0.25 });
    b.add(G.tetra, { pos: [-0.24, 0.08, 0.22], rot: [0.4, 1.9, 0.1], scale: 0.2 }, { base: P.rockLow, top: P.rockMid, y0: 0, y1: 0.2 });
    S.rockSmall = { geo: b.build('rockSmall'), shadow: false, sink: 0.06, scale: [0.7, 1.7] };
  }
  {
    const b = new Builder();
    b.add(G.box, { pos: [0, 0.13, 0], rot: [0.06, 0.4, -0.05], scale: [1.0, 0.26, 0.72] }, { base: P.rockMid, top: P.rockHi, y0: 0, y1: 0.3 });
    b.add(G.tetra, { pos: [0.42, 0.3, 0.14], rot: [0.4, 0.9, 0.2], scale: 0.3 }, { base: P.rockLow, top: P.rockMid, y0: 0.1, y1: 0.55 });
    S.rockSlab = { geo: b.build('rockSlab'), shadow: true, sink: 0.12, scale: [0.75, 1.7] };
  }

  // --- grass tuft: the highest-count species, kept to 4 blades ---------
  {
    const b = new Builder();
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + 0.4;
      b.add(G.cone3, {
        pos: [Math.cos(a) * 0.09, 0.2, Math.sin(a) * 0.09],
        rot: [Math.sin(a) * 0.5, a, -Math.cos(a) * 0.5],
        scale: [0.075, 0.44, 0.075],
      }, { base: P.tuftDark, top: P.tuftLight, y0: 0.02, y1: 0.45 });
    }
    S.grassTuft = { geo: b.build('grassTuft'), shadow: false, sink: 0.04, scale: [0.7, 1.8] };
  }

  // --- flower patch ----------------------------------------------------
  {
    const b = new Builder();
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      b.add(G.cone3, {
        pos: [Math.cos(a) * 0.1, 0.16, Math.sin(a) * 0.1],
        rot: [Math.sin(a) * 0.4, a, -Math.cos(a) * 0.4], scale: [0.06, 0.34, 0.06],
      }, { base: P.tuftDark, top: P.tuftLight, y0: 0, y1: 0.35 });
    }
    const cols = [P.flowerA, P.flowerB, P.flowerC];
    for (let i = 0; i < 4; i++) {
      const a = i * 1.7;
      // 0.075 units is under 2 px on screen; a tetrahedron is the whole read.
      b.add(G.tetra, {
        pos: [Math.cos(a) * 0.16, 0.33 + (i % 2) * 0.07, Math.sin(a) * 0.15],
        rot: [0.4, a, 0.2], scale: 0.1,
      }, { base: cols[i % 3], top: cols[i % 3] });
    }
    S.flowers = { geo: b.build('flowers'), shadow: false, sink: 0.03, scale: [0.8, 1.6] };
  }

  // --- stump + fallen log ---------------------------------------------
  {
    const b = new Builder();
    b.add(G.cyl6, { pos: [0, 0.24, 0], scale: [0.34, 0.48, 0.34] }, { base: P.barkDark, top: P.barkMid, y0: 0, y1: 0.5 });
    b.add(G.cyl6, { pos: [0, 0.49, 0], scale: [0.3, 0.06, 0.3] }, { base: P.woodCut, top: P.woodCut });
    b.add(G.cone3, { pos: [0.3, 0.1, 0.12], rot: [0, 0.4, 1.4], scale: [0.11, 0.34, 0.11] }, { base: P.barkDark, top: P.barkMid });
    S.stump = { geo: b.build('stump'), shadow: true, sink: 0.08, scale: [0.8, 1.5] };
  }
  {
    const b = new Builder();
    b.add(G.cyl6, { pos: [0, 0.24, 0], rot: [0, 0, Math.PI / 2], scale: [0.24, 1.9, 0.24] }, { base: P.barkDark, top: P.barkMid, y0: 0.05, y1: 0.45 });
    b.add(G.cyl6, { pos: [0.95, 0.24, 0], rot: [0, 0, Math.PI / 2], scale: [0.2, 0.06, 0.2] }, { base: P.woodCut, top: P.woodCut });
    S.log = { geo: b.build('log'), shadow: true, sink: 0.08, scale: [0.75, 1.35] };
  }

  // --- fence run -------------------------------------------------------
  {
    const b = new Builder();
    b.add(G.box, { pos: [0, 0.45, 0], scale: [0.13, 0.9, 0.13] }, { base: P.woodDark, top: P.woodMid, y0: 0, y1: 0.9 });
    b.add(G.box, { pos: [0.85, 0.62, 0], rot: [0, 0, 0.03], scale: [1.75, 0.09, 0.07] }, { base: P.woodMid, top: P.woodLight, y0: 0.55, y1: 0.7 });
    b.add(G.box, { pos: [0.85, 0.33, 0], rot: [0, 0, -0.02], scale: [1.75, 0.08, 0.07] }, { base: P.woodDark, top: P.woodMid, y0: 0.28, y1: 0.4 });
    S.fence = { geo: b.build('fence'), shadow: true, sink: 0.06, scale: [0.85, 1.15] };
  }

  // --- crate / barrel / haystack: farmland vocabulary from kr-06 --------
  {
    const b = new Builder();
    b.add(G.box, { pos: [0, 0.28, 0], scale: [0.56, 0.56, 0.56] }, { base: P.woodDark, top: P.woodLight, y0: 0, y1: 0.6 });
    b.add(G.box, { pos: [0, 0.28, 0.29], scale: [0.6, 0.09, 0.02] }, { base: P.woodLight, top: P.woodLight });
    S.crate = { geo: b.build('crate'), shadow: true, sink: 0.05, scale: [0.8, 1.2] };
  }
  {
    const b = new Builder();
    b.add(G.cyl8, { pos: [0, 0.34, 0], scale: [0.3, 0.68, 0.3] }, { base: P.woodDark, top: P.woodMid, y0: 0, y1: 0.7 });
    b.add(G.cyl8, { pos: [0, 0.2, 0], scale: [0.32, 0.06, 0.32] }, { base: P.ironDark, top: P.ironDark });
    b.add(G.cyl8, { pos: [0, 0.52, 0], scale: [0.32, 0.06, 0.32] }, { base: P.ironDark, top: P.ironDark });
    S.barrel = { geo: b.build('barrel'), shadow: true, sink: 0.05, scale: [0.8, 1.15] };
  }
  {
    const b = new Builder();
    b.add(G.cone8, { pos: [0, 0.55, 0], scale: [0.86, 1.1, 0.86] }, { base: P.strawDark, top: P.strawLight, y0: 0, y1: 1.2 });
    b.add(G.cone8, { pos: [0, 1.12, 0], scale: [0.4, 0.4, 0.4] }, { base: P.strawMid, top: P.strawLight, y0: 1.0, y1: 1.5 });
    S.haystack = { geo: b.build('haystack'), shadow: true, sink: 0.1, scale: [0.85, 1.3] };
  }

  // --- reeds at the waterline ------------------------------------------
  {
    const b = new Builder();
    for (let i = 0; i < 6; i++) {
      const a = i * 1.05;
      const hgt = 0.55 + (i % 3) * 0.22;
      b.add(G.cone3, {
        pos: [Math.cos(a) * 0.13, hgt * 0.5, Math.sin(a) * 0.12],
        rot: [Math.sin(a) * 0.22, a, -Math.cos(a) * 0.22], scale: [0.045, hgt, 0.045],
      }, { base: P.reedDark, top: P.reedLight, y0: 0, y1: hgt });
      if (i % 2 === 0) {
        b.add(G.cyl5, {
          pos: [Math.cos(a) * 0.16, hgt * 0.95, Math.sin(a) * 0.15], scale: [0.038, 0.16, 0.038],
        }, { base: P.cattail, top: P.cattail });
      }
    }
    S.reeds = { geo: b.build('reeds'), shadow: false, sink: 0.05, scale: [0.8, 1.5] };
  }

  // --- mushroom cluster -------------------------------------------------
  {
    const b = new Builder();
    for (let i = 0; i < 3; i++) {
      const a = i * 2.1, r = 0.12 + i * 0.05, s = 0.7 + i * 0.18;
      b.add(G.tetra, { pos: [Math.cos(a) * r, 0.1 * s, Math.sin(a) * r], rot: [0, a, 0], scale: [0.07 * s, 0.22 * s, 0.07 * s] },
        { base: P.mushStem, top: P.mushStem });
      b.add(G.blobLo, {
        pos: [Math.cos(a) * r, 0.21 * s, Math.sin(a) * r], scale: [0.16 * s, 0.11 * s, 0.16 * s],
      }, { base: P.mushCap, top: P.mushCapLight, y0: 0.15 * s, y1: 0.32 * s });
    }
    S.mushrooms = { geo: b.build('mushrooms'), shadow: false, sink: 0.02, scale: [0.8, 1.6] };
  }

  // ================================================== hue-foreign furniture
  // §2.2 and §3.4: the frame needs objects that are NOT the biome hue, sited in
  // the open lawn pockets. Ours were three large empty greens carrying nothing
  // but clones of two bush meshes. Everything below is red, bone, wood or
  // slate — deliberately outside the H62-178 green band the terrain occupies.

  // --- red-capped toadstool ring: the classic KR meadow accent ----------
  {
    const b = new Builder();
    for (let i = 0; i < 5; i++) {
      const a = i * 1.31, r = 0.22 + (i % 3) * 0.12, s = 0.85 + (i % 4) * 0.22;
      b.add(G.cyl6, { pos: [Math.cos(a) * r, 0.24 * s, Math.sin(a) * r], scale: [0.10 * s, 0.48 * s, 0.10 * s] },
        { base: P.mushStem, top: P.mushStem });
      b.add(G.blobLo, {
        pos: [Math.cos(a) * r, 0.50 * s, Math.sin(a) * r], scale: [0.32 * s, 0.24 * s, 0.32 * s],
      }, { base: P.mushCap, top: P.mushCapLight, y0: 0.38 * s, y1: 0.72 * s });
    }
    S.toadstools = { geo: b.build('toadstools'), shadow: true, sink: 0.03, scale: [0.75, 1.5] };
  }

  // --- wayside shrine: a small authored piece of civilisation -----------
  {
    const b = new Builder();
    b.add(G.cyl6, { pos: [0, 0.16, 0], scale: [0.82, 0.32, 0.82] }, { base: P.stoneDark, top: P.stoneLight, y0: 0, y1: 0.34 });
    b.add(G.box, { pos: [0, 0.78, 0], rot: [0, 0.32, 0], scale: [0.52, 1.0, 0.46] },
      { base: P.stoneDark, top: P.stoneLight, y0: 0.3, y1: 1.3 });
    b.add(G.box, { pos: [0, 1.36, 0.02], rot: [0, 0.32, 0], scale: [0.72, 0.16, 0.66] },
      { base: P.stoneMid, top: P.stoneLight });
    b.add(G.cone6, { pos: [0, 1.66, 0], rot: [0, 0.32, 0], scale: [0.52, 0.48, 0.48] },
      { base: P.stoneDark, top: P.stoneLight, y0: 1.4, y1: 2.0 });
    // lantern: the one warm point of light in a green pocket
    b.add(G.box, { pos: [0, 1.14, 0.26], rot: [0, 0.32, 0], scale: [0.24, 0.28, 0.06] },
      { base: P.strawLight, top: P.strawLight });
    b.add(G.blobLo, { pos: [0.34, 0.34, 0.3], scale: [0.3, 0.2, 0.28] }, { base: P.leafDark, top: P.leafMid });
    S.shrine = { geo: b.build('shrine'), shadow: true, sink: 0.1, scale: [0.85, 1.25] };
  }

  // --- broken cart: near-edge silhouette for the proscenium band --------
  {
    const b = new Builder();
    b.add(G.box, { pos: [0, 0.52, 0], rot: [0, 0, -0.24], scale: [1.55, 0.16, 0.86] },
      { base: P.woodMid, top: P.woodLight, y0: 0.4, y1: 0.66 });
    for (const s of [-1, 1]) {
      b.add(G.box, { pos: [0, 0.68, s * 0.42], rot: [0, 0, -0.24], scale: [1.5, 0.34, 0.08] },
        { base: P.woodDark, top: P.woodMid, y0: 0.5, y1: 0.9 });
    }
    b.add(G.cyl8, { pos: [-0.52, 0.42, 0.5], rot: [Math.PI / 2, 0, 0], scale: [0.46, 0.1, 0.46] },
      { base: P.woodDark, top: P.woodMid, y0: 0, y1: 0.9 });
    b.add(G.cyl8, { pos: [-0.34, 0.16, -0.62], rot: [Math.PI / 2, 0, 0.9], scale: [0.44, 0.1, 0.44] },
      { base: P.woodDark, top: P.woodMid, y0: 0, y1: 0.5 });
    b.add(G.box, { pos: [1.05, 0.86, 0], rot: [0, 0, -0.5], scale: [1.0, 0.1, 0.1] },
      { base: P.woodMid, top: P.woodLight });
    b.add(G.box, { pos: [0.35, 0.78, 0.1], rot: [0.2, 0.4, 0.1], scale: [0.5, 0.34, 0.42] },
      { base: P.strawDark, top: P.strawLight, y0: 0.6, y1: 1.0 });
    S.cart = { geo: b.build('cart'), shadow: true, sink: 0.08, scale: [0.85, 1.3] };
  }

  // --- fallen mossy log: long horizontal, the anti-vertical ------------
  {
    const b = new Builder();
    b.add(G.cyl6, { pos: [0, 0.34, 0], rot: [0, 0.12, Math.PI / 2], scale: [0.36, 3.0, 0.36] },
      { base: P.barkDark, top: P.barkMid, y0: 0.05, y1: 0.66 });
    b.add(G.cyl6, { pos: [1.5, 0.34, 0.18], rot: [0, 0.12, Math.PI / 2], scale: [0.31, 0.08, 0.31] },
      { base: P.woodCut, top: P.woodCut });
    b.add(G.blobLo, { pos: [-0.35, 0.60, -0.02], scale: [0.55, 0.20, 0.34] }, { base: P.moss, top: P.leafMid, y0: 0.5, y1: 0.8 });
    b.add(G.blobLo, { pos: [0.75, 0.58, 0.06], scale: [0.32, 0.15, 0.26] }, { base: P.moss, top: P.leafMid, y0: 0.5, y1: 0.75 });
    b.add(G.cone3, { pos: [-1.2, 0.62, 0.1], rot: [0.2, 0.5, 0.3], scale: [0.14, 0.42, 0.14] }, { base: P.leafMid, top: P.leafHi });
    S.logMossy = { geo: b.build('logMossy'), shadow: true, sink: 0.1, scale: [0.8, 1.35] };
  }

  // --- fenced vegetable patch: man-made rectilinearity in the lawn ------
  {
    const b = new Builder();
    for (let r = -1; r <= 1; r++) {
      b.add(G.box, { pos: [0, 0.09, r * 0.62], scale: [2.3, 0.18, 0.42] },
        { base: P.barkDark, top: P.woodCut, y0: 0, y1: 0.2 });
      for (let i = -2; i <= 2; i++) {
        b.add(G.blobLo, { pos: [i * 0.52, 0.26, r * 0.62], scale: [0.19, 0.17, 0.19] },
          { base: P.leafMid, top: P.leafHi, y0: 0.15, y1: 0.45 });
      }
    }
    for (const s of [-1, 1]) {
      b.add(G.box, { pos: [s * 1.42, 0.3, 0], scale: [0.08, 0.6, 2.1] }, { base: P.woodDark, top: P.woodMid, y0: 0, y1: 0.6 });
      b.add(G.box, { pos: [0, 0.3, s * 1.15], scale: [2.9, 0.6, 0.07] }, { base: P.woodDark, top: P.woodMid, y0: 0, y1: 0.6 });
    }
    S.vegPatch = { geo: b.build('vegPatch'), shadow: true, sink: 0.06, scale: [0.85, 1.15] };
  }

  return S;
}

// ---------------------------------------------------------------- scatter
/**
 * Deterministic placement. Returns { species: [{x,z,y,rot,scale,tint}] }.
 */
export function scatterProps(terrain, def, rng) {
  const out = {};
  const push = (name, rec) => { (out[name] ||= []).push(rec); };

  const lanes = terrain.lanes;
  const laneHalf = lanes[0] ? lanes[0].width * 0.5 : 2;
  const plots = def.plots;

  const laneDist = (x, z) => terrain.sampleGrid(terrain.gLane, x, z);
  const riverDist = (x, z) => terrain.sampleGrid(terrain.gRiver, x, z);

  function plotDist(x, z) {
    let m = 1e9;
    for (const p of plots) {
      const d = Math.hypot(p.x - x, p.z - z) - (p.radius ?? 2.5);
      if (d < m) m = d;
    }
    for (const b of terrain.bridges) {
      const d = Math.hypot(b.x - x, b.z - z) - b.length * 0.5;
      if (d < m) m = d;
    }
    for (const s of def.structures || []) {
      const d = Math.hypot(s.x - x, s.z - z) - (s.clear ?? 3);
      if (d < m) m = d;
    }
    return m;
  }

  // Scatter bounds. The mesh region deliberately overhangs the widest camera
  // so no terrain edge is ever on screen, but populating that overhang costs
  // triangles for props nobody can see. Clamp to the camera frame plus a
  // margin big enough for `level-overview`'s wider pose and for a 6-unit crown
  // leaning in from outside.
  const region = def.region;
  const F = def.frame ?? region;
  const M = def.scatterMargin ?? 6;
  const bx0 = Math.max(region.minX + 1, F.minX - M);
  const bx1 = Math.min(region.maxX - 1, F.maxX + M);
  const bz0 = Math.max(region.minZ + 1, F.minZ - M);
  const bz1 = Math.min(region.maxZ - 1, F.maxZ + M);

  /** @param {number} cell grid spacing @param {(ctx:object)=>void} place */
  function pass(cell, jitter, place) {
    for (let z = bz0; z < bz1; z += cell) {
      for (let x = bx0; x < bx1; x += cell) {
        const px = x + rng.range(-jitter, jitter) * cell;
        const pz = z + rng.range(-jitter, jitter) * cell;
        const h = terrain.groundAt(px, pz);
        const slope = terrain.sampleGrid(terrain.gSlope, px, pz);
        const coast = terrain.sampleGrid(terrain.gCoast, px, pz);
        const ld = laneDist(px, pz);
        const rd = riverDist(px, pz);
        const pd = plotDist(px, pz);
        place({ x: px, z: pz, h, slope, coast, ld, rd, pd });
      }
    }
  }

  // Clumping fields: where the forest is, where the meadow is.
  const forestAt = (x, z) => fbm(x * 0.055 + 3.1, z * 0.055 - 8.7, 3);
  const rockAt = (x, z) => fbm(x * 0.085 - 22.4, z * 0.085 + 14.9, 3);

  /**
   * The framing vignette, keyed to the camera frame rather than the coastline.
   *
   * Directional, per bible §3.5.4: the far edge recedes (lifted, desaturated,
   * pushed toward the cool ambient) and the near edge and wings are the
   * foreground proscenium and go down ~35% in value. Applied as instance colour
   * so it costs nothing.
   */
  function tintFor(x, z, rngLocal) {
    const E = frameEdges(def, x, z);
    // Wave-C r2: was 0.50/0.30. The near band bottomed the proscenium canopy out
    // at V45 — an undifferentiated dark mush rather than a designed frame, and
    // it dragged the measured corner value to 44.7 against the 50-58 target and
    // kr-11's 49. Foreground separation now comes from silhouette variety
    // (landmarks) rather than from crushing everything at the edge.
    const dim = Math.max(E.near * 0.30, E.side * 0.20);
    const j = rngLocal.range(-0.07, 0.09);
    let r = 1 - dim, g = 1 - dim, b = 1 - dim * 0.82;
    if (E.far > 0) {
      const f = E.far * E.far * 0.45;
      r += (1.16 - r) * f; g += (1.12 - g) * f; b += (1.32 - b) * f;
    }
    return [clamp01(r + j + 0.02), clamp01(g + j), clamp01(b + j)];
  }

  const add = (name, c, scaleMul = 1, extraRot = true) => {
    push(name, {
      x: c.x, z: c.z, y: c.h,
      rot: extraRot ? rng.range(0, Math.PI * 2) : 0,
      scale: scaleMul,
      tilt: rng.range(-0.05, 0.05),
      tint: tintFor(c.x, c.z, rng),
    });
  };

  // ---- pass 1: canopy and boulders ------------------------------------
  // The density gradient is the composition. Kingdom Rush keeps the middle of
  // the frame *open* — broad flat lawn you can read a 30-enemy wave across —
  // and crowds the border. Wave B had a uniform scatter over the whole island,
  // which is why the panel read as a model rather than a place.
  pass(1.55, 0.42, (c) => {
    if (c.h < WATER_Y + 0.45) return;
    if (c.pd < 1.2) return;
    const E = frameEdges(def, c.x, c.z);
    const border = Math.max(E.far, Math.max(E.near * 0.9, E.side));
    const forest = forestAt(c.x, c.z);
    const rocky = rockAt(c.x, c.z);

    // Cliffs and steep faces: rocks only, and only sometimes.
    if (c.slope > 1.05) {
      if (rng.next() < 0.16) add(rng.bool(0.55) ? 'rockBig' : 'rockSlab', c, rng.range(0.7, 1.5));
      return;
    }
    if (c.ld < laneHalf + 2.0) return;

    // Waterside band.
    if (c.rd < terrain.riverHalf + 2.4 || c.h < WATER_Y + 1.3) {
      if (rng.next() < 0.5) add('reeds', c, rng.range(0.8, 1.5));
      else if (rng.next() < 0.3) add('rockSmall', c, rng.range(0.8, 1.6));
      return;
    }

    let p = 0.036 + forest * 0.29 + border * border * 0.50;
    if (c.ld < laneHalf + 4) p *= 0.45;
    if (rng.next() > p) return;

    // Only the border band gets canopy trees, and only where there is room for
    // a 6-unit crown to fall outside the playfield.
    if (border > 0.62 && rng.next() < 0.14 + border * 0.18) {
      add('treeCanopy', c, rng.range(0.85, 1.3) * (0.9 + border * 0.35));
      return;
    }

    // Scale jitter is deliberately wide. The old ranges all sat inside one size
    // class (0.85-1.45), so a forest read as one mesh stamped repeatedly; a
    // painted KR forest has saplings and veterans in the same clump.
    const r = rng.next();
    if (rocky > 0.62 && r < 0.3) {
      add(rng.bool(0.6) ? 'rockBig' : 'rockSlab', c, rng.range(0.6, 1.9));
    } else if (r < 0.30) {
      add('treeBroad', c, rng.range(0.62, 1.75) * (1 + border * 0.25));
    } else if (r < 0.46) {
      add('treePine', c, rng.range(0.7, 1.6) * (1 + border * 0.25));
    } else if (r < 0.58) {
      add('treeRound', c, rng.range(0.7, 1.5) * (1 + border * 0.2));
    } else if (r < 0.66) {
      add('palm', c, rng.range(0.65, 1.45) * (1 + border * 0.18));
    } else if (r < 0.69) {
      add('treeDead', c, rng.range(0.8, 1.35));
    } else if (r < 0.86) {
      add('bushA', c, rng.range(0.55, 1.8));
    } else {
      add('bushB', c, rng.range(0.6, 1.5));
    }
  });

  // ---- pass 2: ground clutter -----------------------------------------
  pass(0.95, 0.45, (c) => {
    if (c.h < WATER_Y + 0.3) return;
    if (c.pd < 0.4) return;
    if (c.ld < laneHalf + 0.75) return;
    if (c.slope > 1.1) return;
    const forest = forestAt(c.x, c.z);
    const near = clamp01(1 - (c.ld - laneHalf) / 5);
    // Thinner than wave B. Bible §3.4: grass is broad flat colour with a
    // *handful* of marks. Wall-to-wall tufts stop the actors popping.
    let p = 0.175 - forest * 0.06 + near * 0.11;
    if (rng.next() > p) return;
    const r = rng.next();
    if (r < 0.52) add('grassTuft', c, rng.range(0.7, 1.9));
    else if (r < 0.72) add('flowers', c, rng.range(0.8, 1.7));
    else if (r < 0.86) add('rockSmall', c, rng.range(0.6, 1.5));
    else if (r < 0.93) add('mushrooms', c, rng.range(0.8, 1.6));
    else if (forest < 0.45) add('toadstools', c, rng.range(0.7, 1.4));
    else add('grassTuft', c, rng.range(0.7, 1.4));
  });

  // ---- pass 3: human touches near the lane ----------------------------
  // Widened and thickened in wave C. With the biome greens clamped to S<=82
  // and the whole frame now land, the open field was reading as one flat hue;
  // straw, crates and barrels are the only warm objects out there and kr-06 is
  // full of them.
  pass(3.0, 0.42, (c) => {
    if (c.h < WATER_Y + 0.6) return;
    if (c.slope > 0.5) return;
    if (c.pd < 2.2) return;
    const band = c.ld - laneHalf;
    if (band < 1.4 || band > 8.0) return;
    const r = rng.next();
    // `crate` and `log` are retired from the scatter: each species costs ~4 draw
    // calls across the shadow, two G-buffer and beauty passes, and both were
    // reading as duplicates of `barrel` and `logMossy` respectively.
    if (r < 0.27) add('barrel', c, rng.range(0.8, 1.15));
    else if (r < 0.38) add('stump', c, rng.range(0.8, 1.4));
    else if (r < 0.47) add('logMossy', c, rng.range(0.7, 1.1));
    else if (r < 0.66) add('haystack', c, rng.range(0.85, 1.35));
    else if (r < 0.78) add('rockBig', c, rng.range(0.55, 1.0));
  });

  // ---- pass 3b: the open lawn pockets ---------------------------------
  // Everything above is keyed to the lane or the frame border, which left the
  // wide bays between lane bends carrying nothing but scattered clones of the
  // same two bushes. Every reference plate puts something authored out there —
  // kr-11's deer and tree-shrines, kr-06's farm clutter. Low density on
  // purpose: these are accents in an open field, not another forest.
  pass(5.6, 0.40, (c) => {
    if (c.h < WATER_Y + 0.9) return;
    if (c.slope > 0.42) return;
    if (c.pd < 3.4) return;
    if (c.rd < terrain.riverHalf + 3.0) return;
    const band = c.ld - laneHalf;
    if (band < 7.0) return;                     // pass 3 owns the roadside
    const E = frameEdges(def, c.x, c.z);
    if (E.any > 0.45) return;                   // and the border owns the edge
    const r = rng.next();
    if (r < 0.15) add('shrine', c, rng.range(0.9, 1.2));
    else if (r < 0.30) add('vegPatch', c, rng.range(0.85, 1.15));
    else if (r < 0.44) add('logMossy', c, rng.range(0.85, 1.3));
    else if (r < 0.60) add('toadstools', c, rng.range(1.0, 1.6));
    else if (r < 0.72) add('cart', c, rng.range(0.85, 1.15));
    else if (r < 0.84) add('palm', c, rng.range(0.8, 1.3));
  });

  // ---- pass 4: fence runs following the lane --------------------------
  for (const lane of lanes) {
    const step = 1.55;
    for (let d = 4; d < lane.length - 4; d += step) {
      if (rng.next() > 0.24) continue;
      const runLen = rng.int(3, 7);
      const side = rng.sign();
      const off = laneHalf + rng.range(2.2, 3.6);
      for (let k = 0; k < runLen && d < lane.length - 4; k++, d += step) {
        const p = lane.pointAt(d, _v.clone());
        const t = lane.tangentAt(d, new THREE.Vector3());
        const x = p.x - t.z * off * side;
        const z = p.z + t.x * off * side;
        const h = terrain.groundAt(x, z);
        if (h < WATER_Y + 0.6) continue;
        if (terrain.sampleGrid(terrain.gSlope, x, z) > 0.55) continue;
        if (plotDist(x, z) < 1.6) continue;
        if (riverDist(x, z) < terrain.riverHalf + 1.5) continue;
        push('fence', {
          x, z, y: h, rot: Math.atan2(t.x, t.z) + Math.PI / 2,
          scale: 1, tilt: rng.range(-0.04, 0.04),
          tint: tintFor(x, z, rng),
        });
      }
      d += step;
    }
  }

  // ---- pass 5: authored landmarks -------------------------------------
  // Hand-placed occluders. The scatter can make a border band dense, but it
  // cannot guarantee that the specific corners of the 1920x1080 crop are
  // occupied, and "the corners are occupied" is the whole framing effect.
  for (const L of def.landmarks || []) {
    const h = terrain.groundAt(L.x, L.z);
    push(L.type, {
      x: L.x, z: L.z, y: h,
      rot: L.rot ?? rng.range(0, Math.PI * 2),
      scale: L.scale ?? 1,
      tilt: rng.range(-0.03, 0.03),
      tint: tintFor(L.x, L.z, rng),
    });
  }

  return out;
}

/** Turn scatter records into InstancedMeshes, one draw call per species. */
export function buildInstances(species, records, material) {
  const meshes = [];
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const v = new THREE.Vector3();
  const sv = new THREE.Vector3();
  const c = new THREE.Color();

  for (const name of Object.keys(records)) {
    const spec = species[name];
    const list = records[name];
    if (!spec || !list.length) continue;
    const im = new THREE.InstancedMesh(spec.geo, material, list.length);
    im.name = `props:${name}`;
    im.castShadow = spec.shadow;
    im.receiveShadow = false;
    im.frustumCulled = true;
    for (let i = 0; i < list.length; i++) {
      const r = list[i];
      e.set(r.tilt ?? 0, r.rot, (r.tilt ?? 0) * 0.6);
      q.setFromEuler(e);
      v.set(r.x, r.y - spec.sink * r.scale, r.z);
      sv.set(r.scale * (r.sx ?? 1), r.scale * (r.sy ?? 1), r.scale * (r.sz ?? 1));
      m.compose(v, q, sv);
      im.setMatrixAt(i, m);
      if (r.tint) { c.setRGB(r.tint[0], r.tint[1], r.tint[2]); im.setColorAt(i, c); }
    }
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    im.computeBoundingSphere();
    meshes.push(im);
  }
  return meshes;
}
