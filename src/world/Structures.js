import * as THREE from 'three';
import { Builder, prim } from './Props.js';

/**
 * Built environment: bridges, retaining walls, the spawn portal and the exit
 * gate.
 *
 * OWNER: world agent.
 *
 * These are the pieces that turn terrain into a *place*. Kingdom Rush levels
 * always tell you where enemies come from and where they are going with a piece
 * of architecture, not a floating marker — a cave mouth at one end, a castle
 * gate at the other (kr-06, kr-14). Each structure merges to a single geometry
 * so it costs one draw call.
 */

/**
 * How far back a "face" is raked so the fixed 53-degree camera sees it nearly
 * head-on rather than edge-on. See buildPortal for the derivation.
 */
const TILT = 0.62;

/**
 * Arched plank bridge over a river crossing. Built in local space with the span
 * along +X and returned together with the placement transform.
 */
export function buildBridge(B, P) {
  const G = prim();
  const b = new Builder();
  const L = B.length, W = B.width, rise = B.rise;
  const archY = (t) => rise * (1 - t * t);

  // stone abutments
  for (const s of [-1, 1]) {
    b.add(G.box, {
      pos: [s * (L * 0.5 + 0.28), -0.32, 0], scale: [1.0, 0.95, W + 0.5],
    }, { base: P.stoneDark, top: P.stoneLight, y0: -0.8, y1: 0.16 });
  }

  // stringers under the deck
  const N = Math.max(9, Math.round(L * 2.1));
  for (const s of [-1, 1]) {
    for (let i = 0; i < N; i++) {
      const t = (i / (N - 1)) * 2 - 1;
      const x = t * L * 0.5;
      b.add(G.box, {
        pos: [x, archY(t) - 0.19, s * W * 0.36], scale: [L / N * 1.15, 0.16, 0.2],
        rot: [0, 0, -Math.atan2(2 * rise * t / (L * 0.5), 1) * 0.6],
      }, { base: P.woodDark, top: P.woodMid, y0: -0.3, y1: 0.1 });
    }
  }

  // deck planks
  for (let i = 0; i < N; i++) {
    const t = (i / (N - 1)) * 2 - 1;
    const x = t * L * 0.5;
    const slope = -Math.atan2(2 * rise * t / (L * 0.5), 1) * 0.6;
    const shade = i % 2 === 0 ? P.woodMid : P.woodDark;
    b.add(G.box, {
      pos: [x, archY(t) - 0.03, 0], rot: [0, 0, slope],
      scale: [L / N * 0.86, 0.1, W],
    }, { base: shade, top: P.woodLight, y0: -0.1, y1: 0.08 });
  }

  // rails: posts + top beam
  const posts = Math.max(4, Math.round(L / 1.5));
  for (const s of [-1, 1]) {
    for (let i = 0; i <= posts; i++) {
      const t = (i / posts) * 2 - 1;
      const x = t * L * 0.5;
      b.add(G.box, {
        pos: [x, archY(t) + 0.28, s * W * 0.46], scale: [0.14, 0.62, 0.14],
      }, { base: P.woodDark, top: P.woodMid, y0: 0, y1: 0.6 });
    }
    for (let i = 0; i < posts; i++) {
      const t0 = (i / posts) * 2 - 1, t1 = ((i + 1) / posts) * 2 - 1;
      const xm = (t0 + t1) * 0.5 * L * 0.5;
      const y0 = archY(t0) + 0.52, y1 = archY(t1) + 0.52;
      const dx = (t1 - t0) * L * 0.5;
      b.add(G.box, {
        pos: [xm, (y0 + y1) * 0.5, s * W * 0.46],
        rot: [0, 0, Math.atan2(y1 - y0, dx)],
        scale: [Math.hypot(dx, y1 - y0) * 1.02, 0.11, 0.12],
      }, { base: P.woodMid, top: P.woodLight, y0: 0.4, y1: 0.6 });
    }
  }

  const geo = b.build('bridge');
  const mesh = new THREE.Mesh(geo, null);
  mesh.position.set(B.x, B.deckY, B.z);
  mesh.rotation.y = B.angle + Math.PI / 2;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/** A course-laid stone retaining wall of `length` along +X. */
export function buildWall(W, P) {
  const G = prim();
  const b = new Builder();
  const courses = W.courses ?? 3;
  const ch = (W.height ?? 1.1) / courses;
  const blockW = 0.78;
  const n = Math.max(2, Math.round(W.length / blockW));
  for (let c = 0; c < courses; c++) {
    const off = (c % 2) * blockW * 0.5;
    for (let i = 0; i < n; i++) {
      const x = -W.length * 0.5 + off + (i + 0.5) * (W.length / n);
      if (x > W.length * 0.5) continue;
      const jitter = ((i * 7 + c * 13) % 5) / 5;
      b.add(G.box, {
        pos: [x, ch * (c + 0.5) - 0.25, jitter * 0.03],
        scale: [(W.length / n) * 0.94, ch * 0.9, (W.depth ?? 0.62) * (0.94 + jitter * 0.12)],
        rot: [0, (jitter - 0.5) * 0.05, (jitter - 0.5) * 0.02],
      }, { base: P.stoneDark, top: P.stoneLight, y0: ch * c - 0.3, y1: ch * (c + 1) - 0.15 });
    }
  }
  // coping
  b.add(G.box, {
    pos: [0, ch * courses - 0.2, 0], scale: [W.length, ch * 0.38, (W.depth ?? 0.62) * 1.2],
  }, { base: P.stoneMid, top: P.stoneLight, y0: ch * courses - 0.35, y1: ch * courses - 0.05 });

  const geo = b.build('wall');
  const mesh = new THREE.Mesh(geo, null);
  mesh.position.set(W.x, W.y ?? 0, W.z);
  mesh.rotation.y = W.angle ?? 0;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * Rocky cave mouth the wave walks out of. Faces +Z in local space.
 *
 * Wave C rebuild. The previous version topped out at 3.6 units, and under a
 * 53-degree orthographic camera a 3.6-unit landform is 51 px of screen height —
 * it read as a boulder with a smudge on it, not as "the enemies come from
 * there". This one is a 7-unit bluff: the mouth is a real arch with a recessed
 * black interior, the jambs are stacked so the silhouette has shoulders, and
 * the whole thing is wide enough to sit at the frame edge and be clipped by it.
 */
export function buildPortal(S, P) {
  const G = prim();
  const b = new Builder();

  // The bluff the cave is cut into — one mass, read first. Set well back so it
  // never overhangs the mouth.
  b.add(G.dode, { pos: [0, 2.7, -3.6], rot: [0.08, 0.5, 0.04], scale: [4.8, 3.6, 3.0] },
    { base: P.rockLow, top: P.rockHi, y0: 0, y1: 6.6 });

  // THE MOUTH. A vertical opening is invisible here: at pitch 53 the camera
  // looks down into the scene, so anything recessed under a lintel shows you
  // the lintel and nothing else — which is exactly what the wave-B portal did.
  // The fix is bible 1.2's tilted-billboard trick applied to architecture: the
  // dark face is raked back 35 degrees, which puts its normal within 17 degrees
  // of the view axis. It reads as a hole because it is nearly face-on.
  // Two coaxial discs: a lit stone rim with the dark opening set just proud of
  // it, both normal to (0, 0.581, 0.814). A disc rather than a rectangle
  // because a rectangle raked at 35 degrees reads as a flat card lying on the
  // ground; an arch needs a curved top.
  //
  // Wave-C round 2: the opening is 40% wider (the dark disc now spans 4.7
  // units ≈ 110 px, against a 40 px floor) and carries a WARM INTERIOR. A
  // uniformly dark hole reads as a painted shadow on a rock; kr-06's cave
  // mouths all have a lit throat behind them, and that is what says "the
  // enemies came from in there" rather than "there is a smudge on this
  // boulder". Draw order runs deep-to-shallow along the raked normal:
  // stone rim → dark mouth → warm throat → ember specks.
  const FACE = Math.PI / 2 - TILT;   // rotate the disc's +Y axis onto the face normal
  // Pale cut-stone surround. Round 1 used rockMid/rockHi here and it was the
  // same value as the boulders around it, so there was no arch — just a purple
  // notch in a rock pile. A LIT ring against a DARK hole is the whole read.
  b.add(G.cyl8, { pos: [0, 1.62, -0.86], rot: [FACE, 0.39, 0], scale: [3.25, 0.4, 3.05] },
    { base: P.stoneMid, top: P.stoneLight, y0: 0.0, y1: 3.6 });
  b.add(G.cyl8, { pos: [0, 1.78, -0.56], rot: [FACE, 0, 0], scale: [2.55, 0.42, 2.4] },
    { base: P.caveDark, top: P.caveDark });
  // warm throat, set just proud of the dark disc so it shows through the mouth
  b.add(G.cyl8, { pos: [0, 1.62, -0.44], rot: [FACE, 0.15, 0], scale: [1.72, 0.4, 1.6] },
    { base: P.caveEmber, top: P.caveGlow, y0: 0.4, y1: 2.6 });
  b.add(G.cyl8, { pos: [0, 1.44, -0.36], rot: [FACE, 0.3, 0], scale: [0.95, 0.4, 0.88] },
    { base: P.caveGlow, top: P.strawMid, y0: 0.7, y1: 2.2 });
  b.add(G.cyl8, { pos: [0, 1.30, -0.30], rot: [FACE, 0.5, 0], scale: [0.42, 0.4, 0.38] },
    { base: P.strawMid, top: P.strawLight, y0: 0.9, y1: 1.8 });
  // keystone and two jamb blocks, so the ring reads as built and not as a boulder
  b.add(G.box, { pos: [0, 3.35, -1.05], rot: [-TILT, 0.39, 0], scale: [0.9, 0.8, 0.5] },
    { base: P.stoneLight, top: P.stoneLight, y0: 3.0, y1: 3.9 });
  for (const s2 of [-1, 1]) {
    b.add(G.box, { pos: [s2 * 2.85, 1.15, -0.05], rot: [0, 0.39, 0], scale: [0.85, 2.4, 0.9] },
      { base: P.stoneDark, top: P.stoneLight, y0: 0.0, y1: 2.5 });
  }
  // throat: a second, smaller disc set deeper, so the hole has depth
  b.add(G.cyl8, { pos: [0, 1.45, -1.7], rot: [FACE, 0.2, 0], scale: [1.85, 0.4, 1.7] },
    { base: P.caveDark, top: P.caveDark });

  // Jambs stand outside the opening, brow sits above and behind it.
  for (const s of [-1, 1]) {
    b.add(G.dode, { pos: [s * 3.05, 1.6, -0.15], rot: [0.12, s * 0.6, s * 0.1], scale: [1.55, 2.1, 1.5] },
      { base: P.rockMid, top: P.rockHi, y0: 0, y1: 3.7 });
    b.add(G.dode, { pos: [s * 5.1, 0.55, -0.4], rot: [0.4, s * 1.2, 0.18], scale: [1.15, 0.85, 1.05] },
      { base: P.rockLow, top: P.rockMid, y0: 0, y1: 1.6 });
  }
  b.add(G.dode, { pos: [0, 4.05, -1.5], rot: [0.06, 0.35, 0.04], scale: [3.4, 1.25, 1.6] },
    { base: P.rockMid, top: P.rockHi, y0: 3.0, y1: 5.4 });

  // Crown: a standing stone and scrub, so the top edge is not a dome.
  b.add(G.box, { pos: [-1.7, 5.6, -2.4], rot: [0.05, 0.4, 0.09], scale: [0.8, 2.6, 0.75] },
    { base: P.rockMid, top: P.rockHi, y0: 4.3, y1: 7.0 });
  b.add(G.ico, { pos: [1.5, 5.3, -2.0], scale: [1.6, 0.9, 1.3] }, { base: P.leafDark, top: P.leafMid, y0: 4.5, y1: 6.4 });
  b.add(G.ico, { pos: [-3.2, 4.2, -1.4], scale: [1.1, 0.65, 0.95] }, { base: P.leafDark, top: P.leafMid, y0: 3.6, y1: 5.0 });
  b.add(G.ico, { pos: [3.4, 4.4, -1.6], scale: [1.2, 0.7, 1.0] }, { base: P.leafDark, top: P.leafMid, y0: 3.8, y1: 5.2 });

  const geo = b.build('portal');
  const mesh = new THREE.Mesh(geo, null);
  mesh.position.set(S.x, S.y, S.z);
  mesh.rotation.y = S.angle ?? 0;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * The keep gate the leak counter belongs to — a road gate, so the span runs
 * along local Z and the two towers stand off local +/-X.
 *
 * Also a wave-C rebuild, for the same reason as the portal: the old one was
 * 3.8 units tall with a flat top, which at this camera pitch showed you its
 * roof and nothing else. Now 8.6 units with conical caps and hanging banners,
 * so the silhouette survives being seen from any yaw — which matters because
 * a road gate has to be rotated across whatever direction the lane leaves in.
 */
export function buildGate(S, P) {
  const G = prim();
  const b = new Builder();

  // Tower centres sit at +/-3.4 so the passage between them is wider than the
  // 4.6-unit lane; anything narrower and the outside file of a wave walks
  // through solid masonry.
  for (const s of [-1, 1]) {
    b.add(G.cyl8, { pos: [s * 3.4, 2.25, 0], scale: [1.4, 4.5, 1.4] },
      { base: P.stoneDark, top: P.stoneLight, y0: 0, y1: 5.0 });
    b.add(G.cyl8, { pos: [s * 3.4, 4.6, 0], scale: [1.68, 0.44, 1.68] },
      { base: P.stoneMid, top: P.stoneLight, y0: 4.3, y1: 4.9 });
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + 0.2;
      b.add(G.box, {
        pos: [s * 3.4 + Math.cos(a) * 1.46, 5.08, Math.sin(a) * 1.46],
        rot: [0, -a, 0], scale: [0.48, 0.56, 0.4],
      }, { base: P.stoneDark, top: P.stoneLight, y0: 4.8, y1: 5.4 });
    }
    // conical cap + finial: the bit that makes it legible as a keep at 40 px
    b.add(G.cone8, { pos: [s * 3.4, 6.0, 0], scale: [1.3, 1.6, 1.3] },
      { base: P.bannerBlue, top: P.bannerBlueLight, y0: 5.3, y1: 7.0 });
    b.add(G.cyl5, { pos: [s * 3.4, 7.25, 0], scale: [0.08, 0.62, 0.08] }, { base: P.ironDark, top: P.ironDark });
    b.add(G.box, { pos: [s * 3.4 + 0.32, 7.36, 0], scale: [0.58, 0.34, 0.04] },
      { base: P.bannerBlueLight, top: P.bannerBlueLight });
  }

  // curtain wall spanning the two towers, with the arch cut through it
  b.add(G.box, { pos: [0, 1.85, 0], scale: [5.4, 3.7, 2.2] },
    { base: P.stoneDark, top: P.stoneLight, y0: 0, y1: 4.0 });
  b.add(G.box, { pos: [0, 3.92, 0], scale: [6.1, 0.56, 2.6] },
    { base: P.stoneMid, top: P.stoneLight, y0: 3.6, y1: 4.2 });
  // Merlons on the FRONT AND BACK edges of the walk only. Full-depth blocks
  // spanning the whole 2.4-unit parapet read as a flight of stairs at this
  // camera pitch, which is exactly what the round-1 critic saw.
  for (let i = -3; i <= 3; i++) {
    for (const f of [-1, 1]) {
      b.add(G.box, { pos: [i * 0.86, 4.4, f * 0.92], scale: [0.48, 0.5, 0.46] },
        { base: P.stoneDark, top: P.stoneLight, y0: 4.1, y1: 4.7 });
    }
  }
  /**
   * THE PASSAGE. This is the leak point and the player has to understand it in
   * one glance, so wave-C round 2 rebuilt it as a real gateway rather than a
   * dark rectangle on a wall:
   *
   *  - a through-tunnel of `caveDark`, 4.9 units (≈115 px) wide;
   *  - a ROUND arch head, so the opening is an arch and not a doorway;
   *  - a WARM INTERIOR slab visible through it (kr-06) — the same trick as the
   *    cave mouth, and the reason the eye reads "hole" instead of "shadow";
   *  - a PORTCULLIS grille half-raised across it, which is the single most
   *    legible "this is a gate" glyph in the whole genre;
   *  - all of it raked back 35 degrees (§1.2's tilted-billboard rule applied to
   *    architecture), because a vertical arch under a 53-degree camera shows
   *    you the lintel and nothing else.
   */
  // Opening: a 3.6-unit (85 px) square-headed passage with a semicircular arch
  // head of radius 1.8 springing at y=1.5, crown at 3.3 — inside the 3.7-unit
  // wall, which is the constraint the first cut missed. A radius-2.45 head on a
  // 3.7 wall put a huge dark cylinder through the parapet and the camera read
  // the whole gate as a dark roof.
  const OW = 3.6, OR = OW * 0.5, SPRING = 1.5;
  b.add(G.box, { pos: [0, SPRING * 0.5, 0], scale: [OW, SPRING, 2.6] }, { base: P.caveDark, top: P.caveDark });
  b.add(G.cyl8, { pos: [0, SPRING, 0], rot: [Math.PI / 2, 0, 0], scale: [OR, 2.6, OR] },
    { base: P.caveDark, top: P.caveDark });
  // warm throat, raked so it faces the camera through the opening
  b.add(G.box, { pos: [0, 1.22, 0.34], rot: [-TILT, 0, 0], scale: [3.0, 2.5, 0.16] },
    { base: P.caveEmber, top: P.caveGlow, y0: 0.1, y1: 2.4 });
  b.add(G.box, { pos: [0, 1.02, 0.48], rot: [-TILT, 0, 0], scale: [1.9, 1.7, 0.13] },
    { base: P.caveGlow, top: P.strawMid, y0: 0.3, y1: 1.9 });
  b.add(G.box, { pos: [0, 0.86, 0.58], rot: [-TILT, 0, 0], scale: [0.95, 0.9, 0.11] },
    { base: P.strawMid, top: P.strawLight, y0: 0.4, y1: 1.5 });
  // portcullis: four bars down, two across, hanging in the opening
  for (let i = -1.5; i <= 1.5; i++) {
    b.add(G.box, { pos: [i * 0.86, 1.36, 0.78], rot: [-TILT, 0, 0], scale: [0.17, 2.4, 0.15] },
      { base: P.ironDark, top: P.stoneMid, y0: 0.7, y1: 2.6 });
  }
  for (const yy of [0.80, 1.92]) {
    b.add(G.box, { pos: [0, yy, 0.78 + (yy - 1.36) * -0.42], rot: [-TILT, 0, 0], scale: [3.3, 0.18, 0.14] },
      { base: P.ironDark, top: P.stoneMid, y0: yy - 0.2, y1: yy + 0.2 });
  }
  // voussoirs: cut stones following the arch head, so it reads as built. Deep
  // enough (0.55) that the 53-degree camera sees their top faces and the arc
  // catches the key light instead of vanishing edge-on.
  for (let i = 0; i <= 7; i++) {
    const a = Math.PI * (i / 7);
    b.add(G.box, {
      pos: [-Math.cos(a) * (OR + 0.34), SPRING + Math.sin(a) * (OR + 0.34), 0.98],
      rot: [0, 0, a - Math.PI / 2], scale: [0.62, 0.42, 0.55],
    }, { base: P.stoneMid, top: P.stoneLight, y0: 1.2, y1: 3.7 });
  }
  // lit jambs either side of the opening, so the dark reads as a hole in a wall
  for (const s of [-1, 1]) {
    b.add(G.box, { pos: [s * 2.35, 1.2, 1.14], scale: [1.1, 2.6, 0.34] },
      { base: P.stoneMid, top: P.stoneLight, y0: 0.1, y1: 2.8 });
  }
  for (const s of [-1, 1]) {
    b.add(G.box, { pos: [0, 2.72, s * 1.11], scale: [5.3, 0.46, 0.28] },
      { base: P.stoneMid, top: P.stoneLight, y0: 2.5, y1: 2.95 });
  }
  // banners either side of the passage, on both faces
  for (const s of [-1, 1]) {
    for (const f of [-1, 1]) {
      b.add(G.box, { pos: [s * 2.72, 2.0, f * 1.15], scale: [0.62, 1.8, 0.07] },
        { base: P.bannerBlue, top: P.bannerBlueLight, y0: 1.1, y1: 3.0 });
    }
  }

  const geo = b.build('gate');
  const mesh = new THREE.Mesh(geo, null);
  mesh.position.set(S.x, S.y, S.z);
  mesh.rotation.y = S.angle ?? 0;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * THE HERO LANDMARK — a cliff and waterfall feeding the head of the river.
 *
 * Wave-C round 2, finding 8. Every one of the sixteen reference plates has one
 * dominant non-playable feature that anchors the eye: kr-01's giant face-tree
 * plus its bottom-left waterfall, kr-11's waterfall pool, kr-13's temple. Ours
 * was a uniform 74%-green field with no focal hierarchy at all, and the river
 * on top of that began in a rounded cul-de-sac — water from nowhere. One object
 * fixes both.
 *
 * Sited top-centre so the top frame edge crops it (§1.3: arena maps are framed
 * by decorative non-playable border), and anchored on the river channel rather
 * than on its own footprint so the plunge pool lands on the water plane.
 *
 * Faces +Z (downstream, toward the camera) in local space. The falling sheets
 * are raked back 35 degrees for the same reason the cave mouth is: a truly
 * vertical plane is nearly invisible at a 53-degree pitch.
 */
export function buildFalls(S, P) {
  const G = prim();
  const b = new Builder();
  const H = S.height ?? 9.4;   // lip height above the pool surface

  // --- the cliff. Broken masses, never a box: the first cut used a 9x9 slab
  // for the back wall and it read as a tan crate with a white rectangle glued
  // to it. Shoulders overlap the water on both sides so the sheet is seen
  // THROUGH a notch rather than laid on a face.
  for (const s of [-1, 1]) {
    b.add(G.dode, { pos: [s * 5.0, H * 0.5, -2.4], rot: [0.07, s * 0.7, s * 0.05], scale: [4.2, H * 0.6, 3.4] },
      { base: P.rockLow, top: P.rockHi, y0: 0, y1: H * 1.15 });
    b.add(G.dode, { pos: [s * 3.35, H * 0.44, -0.3], rot: [0.16, s * 1.5, s * 0.1], scale: [2.0, H * 0.5, 1.7] },
      { base: P.rockLow, top: P.rockMid, y0: 0, y1: H });
    b.add(G.dode, { pos: [s * 5.9, H * 0.14, 2.0], rot: [0.4, s * 2.1, s * 0.2], scale: [1.7, 1.4, 1.5] },
      { base: P.rockLow, top: P.rockMid, y0: 0, y1: 2.8 });
    b.add(G.dode, { pos: [s * 7.2, H * 0.36, -1.0], rot: [0.2, s * 0.4, s * 0.18], scale: [2.4, H * 0.42, 2.2] },
      { base: P.rockLow, top: P.rockMid, y0: 0, y1: H * 0.9 });
  }
  b.add(G.dode, { pos: [0, H * 0.44, -3.9], rot: [0.05, 0.35, 0.03], scale: [5.6, H * 0.62, 3.2] },
    { base: P.rockLow, top: P.rockMid, y0: 0, y1: H });
  // the lip the water pours over — lit, so the top edge of the cliff reads
  b.add(G.box, { pos: [0, H - 0.3, -1.3], rot: [0, 0.05, 0], scale: [4.6, 0.6, 2.0] },
    { base: P.rockMid, top: P.rockHi, y0: H - 0.75, y1: H + 0.15 });
  for (const s of [-1, 1]) {
    b.add(G.dode, { pos: [s * 2.85, H - 0.15, -1.5], rot: [0.1, s * 0.9, 0.06], scale: [1.3, 1.0, 1.1] },
      { base: P.rockMid, top: P.rockHi, y0: H - 1.0, y1: H + 1.2 });
  }

  /**
   * The falling water. §7: cartoon water is a small number of large readable
   * blobs with squash, not a sim and NOT a rectangle. The cascade is a stack of
   * overlapping rounded tongues down the rake, widest at the lip and pinching
   * as it falls, with foam at both ends — the same construction as kr-11's
   * waterfall and kr-01's bottom-left falls.
   *
   * Everything is raked by -TILT so its face normal lands at (0, 0.581, 0.814),
   * within 17 degrees of the view axis (§1.2's tilted-billboard rule). A truly
   * vertical sheet is invisible at a 53-degree pitch.
   */
  const TOP = H - 0.35, BOT = 1.5;
  /**
   * The cascade is a flat SHEET whose left and right edges are tucked under the
   * rock shoulders, plus horizontal foam bars across it. Two earlier cuts got
   * this wrong in opposite directions: a bare raked box read as a white
   * rectangle glued to the cliff, and a stack of rounded tongues read as a
   * column of separate pills, because the ink pass gives every convex lobe its
   * own silhouette. A sheet whose only exposed silhouette edges are the crest
   * and the spray has no outline to give away, and the foam bars — kr-11 and
   * kr-01 both draw them — supply the internal detail instead.
   */
  const zAt = (y) => 0.15 + (TOP - y) * 0.62;
  const midY = (TOP + BOT) * 0.5;
  b.add(G.box, {
    pos: [0, midY, zAt(midY)], rot: [-TILT, 0, 0], scale: [3.3, (TOP - BOT) * 1.24, 0.3],
  }, { base: P.riverMid, top: P.riverShallow, y0: BOT - 0.4, y1: TOP });
  b.add(G.box, {
    pos: [0, midY + 0.2, zAt(midY) + 0.16], rot: [-TILT, 0, 0], scale: [1.5, (TOP - BOT) * 1.1, 0.24],
  }, { base: P.riverShallow, top: P.riverSparkle, y0: BOT, y1: TOP });
  // foam bars: short horizontal streaks across the sheet, the painted cue that
  // the surface is moving
  for (let i = 0; i < 7; i++) {
    const t = 0.10 + i * 0.135;
    const y = TOP + (BOT - TOP) * t;
    const w = 1.15 - Math.abs(t - 0.5) * 0.9 + (i % 2) * 0.25;
    b.add(G.box, {
      pos: [(i % 3 - 1) * 0.42, y, zAt(y) + 0.30], rot: [-TILT, 0, 0], scale: [w, 0.22, 0.16],
    }, { base: P.riverSparkle, top: P.waterFoam, y0: y - 0.2, y1: y + 0.2 });
  }
  // crest: sitting ON the lip, not floating above it
  b.add(G.blob, { pos: [0, H - 0.55, -0.3], scale: [2.1, 0.45, 0.95] },
    { base: P.riverShallow, top: P.waterFoam, y0: H - 1.0, y1: H - 0.15 });

  // --- plunge pool: foam ring, spray blobs, wet boulders ----------------
  b.add(G.cyl8, { pos: [0, 1.42, 3.3], scale: [3.4, 0.2, 2.1] },
    { base: P.riverMid, top: P.riverShallow, y0: 1.25, y1: 1.65 });
  for (let i = 0; i < 9; i++) {
    const a = 0.35 + i * 0.71;
    const rr = 1.5 + (i % 3) * 0.7;
    b.add(G.blob, {
      pos: [Math.cos(a) * rr, 1.55 + (i % 4) * 0.30, 2.9 + Math.sin(a) * rr * 0.55],
      scale: [0.78 - (i % 3) * 0.16, 0.36, 0.52],
    }, { base: P.riverSparkle, top: P.waterFoam, y0: 1.3, y1: 2.6 });
  }
  for (const s of [-1, 1]) {
    b.add(G.dode, { pos: [s * 3.2, 1.4, 3.7], rot: [0.3, s * 1.1, 0.2], scale: [1.2, 1.0, 1.0] },
      { base: P.rockLow, top: P.rockMid, y0: 0.8, y1: 2.6 });
  }

  // --- crown: scrub on the clifftop so the skyline is not a flat table ---
  for (const [x, z, sc] of [[-4.6, -2.0, 1.5], [4.2, -1.6, 1.3], [-1.4, -3.4, 1.1], [6.6, -3.0, 1.2]]) {
    b.add(G.blob, { pos: [x, H + 0.5, z], scale: [sc, sc * 0.6, sc * 0.85] },
      { base: P.leafDark, top: P.leafMid, y0: H, y1: H + 1.6 });
  }

  const geo = b.build('falls');
  const mesh = new THREE.Mesh(geo, null);
  mesh.position.set(S.x, S.y, S.z);
  mesh.rotation.y = S.angle ?? 0;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

export const STRUCTURE_BUILDERS = { portal: buildPortal, gate: buildGate, falls: buildFalls };
