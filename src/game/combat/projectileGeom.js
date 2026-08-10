import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { HEX } from '../../core/Palette.js';

/**
 * Projectile bodies — geometry and the tiny palette strip that lets a
 * multi-tone shot cost exactly one draw call.
 *
 * OWNER: combat agent.
 *
 * ---------------------------------------------------------------------------
 * WHY A PALETTE TEXTURE
 * ---------------------------------------------------------------------------
 * §5.5 of the bible describes the archer icon as "three arrows, WHITE HEADS,
 * GOLD SHAFTS", and §4.2 makes team colour mandatory on friendly ordnance. A
 * three-tone arrow normally means three materials, which means three draw
 * calls per arrow, which at the volley density this lane needs is 40+ draws of
 * pure arrow.
 *
 * So every projectile part is merged into ONE geometry and its tone is carried
 * in the UV: each part's uv is pinned to the centre of one texel of an 8x1
 * nearest-filtered strip. One material, one draw call, three tones.
 *
 * ---------------------------------------------------------------------------
 * WHY THESE SIZES
 * ---------------------------------------------------------------------------
 * CONTRACT 5a: under the shipping ortho camera a world unit projects to
 * 23.5 px along screen-X, 18.8 px along ground depth and 14.1 px along world
 * height. The round-2 arrow was a 0.62-long, 0.07-thick cylinder — a 12 x 1 px
 * sliver, which is why twelve manifest captures found ONE projectile between
 * them. Bible §7 wants "tiny 12-20 px sprites" for arrows; these bodies are
 * built to land in that band MEASURED, not in world units:
 *
 *   arrow  0.86 long, 0.120 head radius   -> ~20 x 5 px
 *   bullet 0.45 long                      -> ~10 x 5 px  (the smoke is the read)
 *   shell  0.325 radius + brass band      -> ~16 px
 *   bolt   0.185 core inside a 0.30 glow  -> ~9 px core, ~24 px glow
 *          (§7: "~8 px cores with a ~24 px glow")
 */

/** Texel index into the palette strip. */
export const SLOT = {
  shaft: 0, head: 1, fletch: 2, iron: 3, brass: 4, gold: 5, goldDark: 6, cream: 7,
};

const SLOT_HEX = [
  // ROUND-3 FIX (finding 4). This was uiGold #C99B4D, and composited against
  // the vfx ribbon it made the arrow the highest-value object in the frame —
  // brighter than any actor, which inverts §2.2's hierarchy. kr-05 and kr-12
  // draw arrows as a DARK dart with a small bright head; the streak does the
  // brightness. So the shaft is now stained wood.
  HEX.uiWoodMid,     // 0 arrow shaft   — kr-16 stained wood, V38
  HEX.uiSteel,       // 1 arrow head    — pewter, the brightest part of the dart
  HEX.allyBlue,      // 2 fletching     — §4.2 team colour on every friendly shot
  HEX.rockDark,      // 3 shell iron  — cool cave stone, the darkest legal body
  HEX.uiGoldLight,   // 4 brass band    — the one bright accent on a dark ball
  HEX.uiGoldLight,   // 5 musket ball
  HEX.uiGoldDark,    // 6 tracer tail
  HEX.allyCream,     // 7 spare / white
];

const SLOTS = SLOT_HEX.length;

/** 8x1 nearest-filtered sRGB strip. Sampled by uv, never interpolated. */
export function buildPaletteTexture() {
  const data = new Uint8Array(SLOTS * 4);
  for (let i = 0; i < SLOTS; i++) {
    const h = SLOT_HEX[i];
    data[i * 4] = (h >> 16) & 255;
    data[i * 4 + 1] = (h >> 8) & 255;
    data[i * 4 + 2] = h & 255;
    data[i * 4 + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, SLOTS, 1, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Pin every vertex of `geo` to one palette texel.
 *
 * Also de-indexes. `mergeGeometries` silently returns null when the inputs
 * disagree about indexing, and three's primitives do not agree: Cylinder, Cone,
 * Box and Torus are indexed while Icosahedron is not. De-indexing everything up
 * front is the cheap way to make the merge total. These are 40-tri parts; the
 * duplication costs nothing.
 */
function paint(geo, slot) {
  let g = geo;
  if (g.index) { const flat = g.toNonIndexed(); g.dispose(); g = flat; }
  const n = g.attributes.position.count;
  const u = (slot + 0.5) / SLOTS;
  const uv = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) { uv[i * 2] = u; uv[i * 2 + 1] = 0.5; }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  // The merge needs a uniform attribute set; drop anything the primitives
  // added that we do not shade with.
  g.deleteAttribute('uv1');
  return g;
}

function merge(parts) {
  const g = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!g) throw new Error('projectileGeom: geometry merge failed');
  g.computeBoundingSphere();
  return g;
}

/**
 * ARROW. Local +Z is the direction of flight, so orienting it is one
 * `setFromUnitVectors(+Z, velocity)`.
 *
 * Silhouette (bible §4.2, the 40 px black-blob test): a long dark dart with a
 * small bright head and a small blue tail flash.
 *
 * ROUND-3 FIX (finding 4). The vanes were 0.175 x 0.24 boxes — under the 53°
 * pitch they projected LARGER and far more saturated than the 0.115 head, so a
 * volley read at 1x as three blue confetti squares dragging white smears and
 * the critic had to magnify to 12x to confirm they were arrows or which way
 * they pointed. They are now 0.10 x 0.15 and sit entirely behind the shaft's
 * tail, so they read as a tail flash rather than a pennant. Ratio of vane
 * half-height to head radius went 1.52 -> 0.42; the head is now the widest
 * saturated thing on the dart, which is what makes the direction read.
 */
export function arrowGeometry() {
  const parts = [];

  const shaft = new THREE.CylinderGeometry(0.050, 0.040, 0.70, 6, 1);
  shaft.rotateX(Math.PI / 2);
  shaft.translate(0, 0, 0.02);
  parts.push(paint(shaft, SLOT.shaft));

  const head = new THREE.ConeGeometry(0.120, 0.32, 6);
  head.rotateX(Math.PI / 2);
  head.translate(0, 0, 0.52);
  parts.push(paint(head, SLOT.head));

  // Three vanes at the very tail (shaft ends at z = -0.33).
  for (let i = 0; i < 3; i++) {
    const vane = new THREE.BoxGeometry(0.014, 0.100, 0.150);
    vane.translate(0, 0.062, -0.275);
    vane.rotateZ((i * Math.PI * 2) / 3);
    parts.push(paint(vane, SLOT.fletch));
  }

  const g = merge(parts);
  g.scale(0.86, 0.86, 0.86);   // -> 0.86 long, ~20 px on screen
  return g;
}

/**
 * MUSKET BALL. §8.2's Musketeer Garrison. Small, hot and gold with a tapered
 * tracer tail; the readable part is the smoke plume the vfx lane hangs off it,
 * so the body only has to be a bright point with a direction.
 */
export function bulletGeometry() {
  const parts = [];
  const ball = new THREE.SphereGeometry(0.105, 8, 6);
  ball.translate(0, 0, 0.10);
  parts.push(paint(ball, SLOT.gold));

  const tail = new THREE.ConeGeometry(0.072, 0.36, 6);
  tail.rotateX(-Math.PI / 2);         // apex toward -Z, base at the ball
  tail.translate(0, 0, -0.10);
  parts.push(paint(tail, SLOT.goldDark));

  return merge(parts);
}

/**
 * MORTAR SHELL. A faceted iron ball with a brass band and a stub fuse. It
 * tumbles, so the band sweeps across the silhouette during the lob and gives
 * the eye something rotating to track — §6: artillery travels on "a high
 * parabolic lob".
 */
export function shellGeometry() {
  const parts = [];

  // 0.325 -> 0.40. At 0.325 the ball measured ~14 px and, seen at the apex of
  // its own lob over a V96 path, read as an outline with nothing inside it.
  const body = new THREE.IcosahedronGeometry(0.40, 1);
  parts.push(paint(body, SLOT.iron));

  const band = new THREE.TorusGeometry(0.385, 0.075, 4, 14);
  band.rotateX(Math.PI / 2);
  parts.push(paint(band, SLOT.brass));

  const fuse = new THREE.CylinderGeometry(0.040, 0.054, 0.22, 5);
  fuse.translate(0, 0.45, 0);
  parts.push(paint(fuse, SLOT.goldDark));

  return merge(parts);
}

/**
 * MAGIC-BOLT CORE. Own unlit material, so no palette uv needed.
 *
 * ROUND-3 FIX (finding 3). This was a 0.235 icosahedron whose facets were
 * visible at 11 px — it read as a polygon, not as energy — and it sat INSIDE a
 * brighter additive shell, which inverts §7's universal ramp. It is now a
 * smooth sphere carrying an unlit near-white cream, so the centre is the
 * brightest pixel in the effect: white-hot core -> saturated mid -> transparent.
 */
export function boltCoreGeometry() {
  return new THREE.SphereGeometry(0.185, 14, 10);
}

/**
 * Magic-bolt glow shell — additive, overlay layer, never inked.
 *
 * ROUND-3 FIX (finding 3): 0.46 -> 0.30. At 0.46 the halo measured ~40 px
 * against §7's "~24 px glow" and the combined body washed a 120 x 60 px magenta
 * field across the bridge planks, which §3.5 excludes (bloom is for VFX cores,
 * never terrain). At 0.30 with the opacity halved the halo lands at ~24 px and
 * the whole bolt is ~15 px against a 44-55 px enemy instead of ~28.
 */
export function boltGlowGeometry() {
  return new THREE.SphereGeometry(0.30, 12, 9);
}

/**
 * Flat ground disc for the shell's tracking shadow.
 *
 * §6 names this explicitly and it is the single cue that separates "a rock is
 * flying over the field" from "a rock is lying on the path". It lives on the
 * ground plane, so the camera's own 0.80 squash turns the circle into the
 * ellipse §3.2 asks for — no authored squash needed.
 */
export function shadowGeometry() {
  const g = new THREE.CircleGeometry(1, 20);
  g.rotateX(-Math.PI / 2);
  return g;
}
