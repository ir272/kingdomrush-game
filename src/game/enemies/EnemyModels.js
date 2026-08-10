import * as THREE from 'three';
import { box, sph, cyl, cone, taper, weld, node, mix } from './EnemyGeometry.js';
import { HEX, inkOf } from '../../core/Palette.js';
import { enemyDef } from './enemyDefs.js';

/**
 * Authored enemy models + rigs.
 *
 * OWNER: enemy agent.
 *
 * Each builder returns a naked Object3D tree (no meshes) plus a map of
 * `partKey -> BufferGeometry`. A node tagged `userData.part` contributes one
 * instance of that geometry to the matching InstancedMesh every frame; several
 * nodes may share one key (both legs, both arms, both wings, both eye-glows),
 * which is why a fully animated humanoid costs only five instanced draws no
 * matter how many of them are on screen.
 *
 * PRESENTATION TILT — bible §1.2, the single most important thing here.
 * The ground is drawn at a 53 deg pitch but Kingdom Rush draws its *characters*
 * near-elevation: "in every single reference image you see enemies' faces and
 * chests, never the tops of their heads". Every actor is therefore tilted back
 * away from the camera by `def.tilt`, and on top of that every HEAD carries its
 * own extra `headTilt` so the face plane ends up almost square to the viewer
 * instead of pointing at the dirt.
 *
 * SILHOUETTE — bible §4.2, one exaggerated feature per type, resolvable as a
 * 40 px black blob, and never two types in one wave sharing a silhouette class:
 *
 *   goblin        ears 2.6x the head half-width, swept back past the outline
 *   orc           pauldrons wider than the hips + a cleaver over the shoulder
 *   shieldbearer  a tower shield presented FLAT: the blob is a rectangle
 *   wolf          spine at half standing height, muzzle past the front paws
 *   shaman        flared scalloped hem, hunched cowl, crook staff off-body
 *   harpy         a V of chord-tapered wings, root wide, tip narrow
 *   troll         A-stance with a real knee, one oversized arm
 *   warlord       a hunched, horned, roaring orc — see buildWarlord
 *
 * AUTO-FIT. Every model measures its own rest-pose bounding box (props flagged
 * `nofit` excluded) and is rescaled so its body height is exactly `def.height`.
 * Scale is therefore enforced by construction, not by counting decimals.
 */

// ===========================================================================
// THE FACE KIT — wave C, and the highest-value thing in this file
// ===========================================================================
/**
 * Two rounds of blind critique named the same defect, unchanged: "nothing in
 * the game has a FACE ... the dominant not-Kingdom-Rush tell at every zoom
 * level". Open kr-01 or kr-06 at 6x and the grammar is completely explicit:
 *
 *   - the head is ENORMOUS — roughly a third of the body — and the face fills
 *     it edge to edge. A correctly-proportioned head is a mannequin's head.
 *   - the eye is a flat, hard-edged BRIGHT shape (yellow on the kr-06 orcs, red
 *     on the kr-01 brute, white on the pigs) carrying a dark slit pupil, and it
 *     sits inside a DARK SOCKET BAND that spans the whole eye line. The band is
 *     what makes a 3 px eye survive; the eye alone does not.
 *   - a heavy dark BROW BAR raked down toward the nose. This, not the eye, is
 *     what carries the expression at thumbnail size.
 *   - a wide dark MOUTH gash with cream teeth or tusks breaking its edge, and
 *     on every orcish type a pair of tusks that break the head OUTLINE — that
 *     is what makes a silhouette read as a face rather than as a ball.
 *
 * All of it is painted FLAT in the reference, so it is built here out of thin
 * CARDS square to the face plane rather than out of spheres. A card's front
 * face takes the key evenly and holds one clean colour at 3 px; a faceted
 * sphere at the same size splits into four muddy values and disappears. The
 * layering in +z (socket -> eye -> pupil, brow proud of all three) also gives
 * the ink pass real depth steps to trace, so the features get outlined.
 *
 * Colours come from Palette.inkOf(), i.e. bible §3.3's rule — a line is a very
 * dark, MORE saturated version of the local colour, never black and never grey.
 */
const CARD = 0.075;                    // card thickness, head-local units

/** Bible §3.3 ink: dark + saturated, hue taken from the surface it sits on. */
const ink = (hex, v = 0.30) => inkOf(hex, v, 1.7);

/** A flat feature card facing +z. Hard-edged: brows, gashes, teeth lines. */
function card(w, h, p, c, rz = 0, rx = 0) {
  return { g: box(), s: [w, h, CARD], p, r: [rx, 0, rz], c };
}
/**
 * A flat rounded feature DISC facing +z — eyes and eye sockets.
 * A rectangle works for a brow (which really is a straight brush stroke in the
 * reference) but not for an eye: two bright rectangles behind a dark rim read
 * as spectacles, which is exactly what the first wave-C pass produced on every
 * type. An icosphere squashed to CARD thickness gives a rounded polygon whose
 * front facets all share a normal, so it still holds one flat colour, and
 * whose rim facets pick up a slight darker roll that reads as a lid.
 */
function disc(w, h, p, c, rz = 0) {
  return { g: sph(1), s: [w, h, CARD * 1.3], p, r: [0, 0, rz], c };
}
/** A flat feature card facing +/-x — for animals shown in profile. */
function sideCard(w, h, p, c, rx = 0) {
  return { g: box(), s: [CARD, h, w], p, r: [rx, 0, 0], c };
}

/**
 * A whole face as one entry list. Every distance is a multiple of the eye
 * radius `r`, so scaling `r` scales the face as a unit.
 *
 * @param {object} P    def.palette
 * @param {object} o    x/y/z eye centre, r eye radius, plus the switches below
 */
function face(P, o = {}) {
  const {
    x = 0.20, y = 0.16, z = 0.36, r = 0.17,
    slant = 0.26,                       // rake on the eye card: > 0 = angry
    eyeCol = P.eye,
    eyeW = 2.05, eyeH = 1.55,
    pupilCol = null,
    sock = 1, sockW = 1.26, sockH = 1.28, sockCol = null,
    brow = 1, browCol = null, browY = 1.42, browW = 2.25, browH = 0.42, browAng = 0.42,
    nose = 0, noseCol = null,
    gaze = 0.30,                        // pupil offset toward the travel side
    mouth = null,
  } = o;

  const base = P.skinDark ?? P.clothDark ?? P.cloth;
  const sc = sockCol ?? ink(base, 0.30);
  const pc = pupilCol ?? ink(base, 0.13);
  const bc = browCol ?? ink(base, 0.19);
  const out = [];

  // WAVE C r3 — the socket is a RING, not a patch.
  //
  // Round 2 drew the socket as a filled disc 2.55x the eye radius, i.e. an area
  // six times the eye's, and stacked a brow bar on top of it. On a 46 px goblin
  // that is 30% of the visible head painted in an ink tone, which is most of
  // why the whole roster measured dark. kr-01's grammar is the opposite: the
  // eye is a LARGE bright shape carrying a small dark pupil, and the dark part
  // is a contour a pixel or two wide around it. So the socket is now barely
  // larger than the eye — it reads as the eye's own outline (the dark-light-
  // dark sandwich the critique asked for) and costs almost no area.
  if (sock) out.push(
    disc(r * eyeW * sockW, r * eyeH * sockH, [-x, y - r * 0.03, z - CARD * 0.55], sc, -slant),
    disc(r * eyeW * sockW, r * eyeH * sockH, [x, y - r * 0.03, z - CARD * 0.55], sc, slant),
  );

  // the bright eye, raked so its inner top corner drops
  out.push(
    disc(r * eyeW, r * eyeH, [-x, y, z + CARD * 0.55], eyeCol, -slant),
    disc(r * eyeW, r * eyeH, [x, y, z + CARD * 0.55], eyeCol, slant),
    // ROUND pupils, offset off-centre so the pair has a direction of gaze.
    // Round 2 used a rectangular BAR here and the critique's verdict was that
    // even at closeup there was no gaze — a bar is a slit, and a slit reads as
    // a closed eye at 3 px. A disc at 0.46 of the eye height is the reference's
    // proportion (kr-01's pigs, kr-06's orcs).
    disc(r * eyeH * 0.52, r * eyeH * 0.52, [-x + r * gaze, y - r * 0.06, z + CARD * 1.30], pc),
    disc(r * eyeH * 0.52, r * eyeH * 0.52, [x + r * gaze, y - r * 0.06, z + CARD * 1.30], pc),
  );

  // THE BROW. Everything above is anatomy; this is the expression. Thinner
  // than round 2's and pushed clear of the eye so the two do not merge into one
  // dark bar at 3 px.
  if (brow) out.push(
    card(r * browW, r * browH, [-x * 1.04, y + r * browY, z + CARD * 1.05], bc, -browAng),
    card(r * browW, r * browH, [x * 1.04, y + r * browY, z + CARD * 1.05], bc, browAng),
  );

  if (nose) out.push(
    card(r * 0.55, r * nose, [0, y - r * (nose * 0.5 + 0.15), z + CARD * 0.9], noseCol ?? sc),
  );

  if (mouth) out.push(...maw(P, { z, ...mouth }));
  return out;
}

/**
 * A mouth. Separate from face() because half the roster wears a helmet over
 * the eyes and still needs a jaw, and because the boss's roar is a mouth with
 * no eye work at all.
 */
function maw(P, o = {}) {
  const {
    y = -0.26, z = 0.36, w = 0.50, h = 0.15,
    drop = 0.34,                       // how far the corners fall: a scowl
    col = null, teeth = 0, fangs = 0, toothCol = null, tongue = 0,
    tusks = 0, tuskLean = 0.22, tuskCol = null, tuskY = 0.34, tuskX = 0.50,
  } = o;
  const base = P.skinDark ?? P.clothDark ?? P.cloth;
  const dc = col ?? ink(base, 0.15);
  const tc = toothCol ?? P.bone ?? HEX.boneCream;
  const out = [
    card(w, h, [0, y, z + CARD * 0.45], dc),
    card(w * 0.34, h, [-w * 0.46, y - h * drop, z + CARD * 0.45], dc, drop * 1.5),
    card(w * 0.34, h, [w * 0.46, y - h * drop, z + CARD * 0.45], dc, -drop * 1.5),
  ];
  if (tongue) {
    out.push(card(w * 0.46, h * 0.78, [0, y - h * 0.30, z + CARD * 0.85],
      mix(HEX.enemyRed, HEX.enemyRedDark, 0.45)));
  }
  // lower teeth — the orcish underbite
  for (let i = 0; i < teeth; i++) {
    const u = teeth === 1 ? 0.5 : i / (teeth - 1);
    out.push({
      g: cone(4), s: [w * 0.135, h * 1.20, CARD * 1.5],
      p: [(u - 0.5) * w * 0.78, y - h * 0.06, z + CARD * 1.25], c: tc,
    });
  }
  // upper fangs, hanging down into the gash
  for (let i = 0; i < fangs; i++) {
    const u = fangs === 1 ? 0.5 : i / (fangs - 1);
    out.push({
      g: cone(4), s: [w * 0.15, h * 1.05, CARD * 1.5], r: [0, 0, Math.PI],
      p: [(u - 0.5) * w * 0.70, y + h * 0.20, z + CARD * 1.25], c: tc,
    });
  }
  // TUSKS: real cones, not cards — they have to break the head outline from
  // three-quarters as well as from the front (bible §4.2).
  if (tusks) out.push(
    { g: cone(4), s: [tusks * 0.40, tusks, tusks * 0.40], r: [-0.22, 0, tuskLean], p: [-w * tuskX, y + tusks * tuskY, z - CARD], c: tuskCol ?? tc },
    { g: cone(4), s: [tusks * 0.40, tusks, tusks * 0.40], r: [-0.22, 0, -tuskLean], p: [w * tuskX, y + tusks * tuskY, z - CARD], c: tuskCol ?? tc },
  );
  return out;
}

// ---------------------------------------------------------------------------
// shared scaffolds
// ---------------------------------------------------------------------------

/**
 * Standard biped rig. Legs/arms share one geometry each — two instances of it.
 *
 * `stance` splays the legs at the hip so the feet sit UNDER the body and the
 * black blob is an A, not a pair of goalposts.
 */
function humanoid(root, o) {
  const hip = node(root, 'hip', { y: o.hipY });
  const st = o.stance ?? 0;
  const legL = node(hip, 'legL', { x: -o.legX, z: o.legZ ?? 0, rz: st, part: o.leg });
  const legR = node(hip, 'legR', { x: o.legX, z: -(o.legZ ?? 0), rz: -st, part: o.leg });
  const torso = node(hip, 'torso', { rx: o.lean, part: o.torso });
  const head = node(torso, 'head', {
    y: o.headY, z: o.headZ ?? 0,
    // -headTilt lifts the face toward the camera (see the tilt note above)
    rx: -o.lean * (o.headLevel ?? 1) - (o.headTilt ?? 0.34),
    s: o.headScale ?? 1, part: o.head,
  });
  const armL = node(torso, 'armL', { x: -o.armX, y: o.armY, z: o.armZ ?? 0, part: o.arm });
  const armR = node(torso, 'armR', { x: o.armX, y: o.armY, z: o.armZ ?? 0, part: o.arm });
  return { hip, legL, legR, torso, head, armL, armR };
}

// ---------------------------------------------------------------------------
// GOBLIN — pink hunched imp. THE EARS are the silhouette; the FACE is a snout,
// two white saucer eyes and a jag-toothed grin.
// ---------------------------------------------------------------------------
function buildGoblin(def, K) {
  const P = def.palette;
  const earIn = P.ear ?? mix(P.skin, P.cloth, 0.45);
  const g = {};
  // LEG. One continuous tapering mass: the thigh, knee, shin and foot now
  // overlap in BOTH width and height, because the round-2 version broke into
  // "six disconnected specks" in the 40 px blob test — the knee and ankle boxes
  // were narrower than the segments they joined and the downsample opened a gap.
  g[K.leg] = weld([
    { g: taper(0.80, 0.66, 4), s: [0.30, 0.50, 0.31], p: [0, -0.22, 0.03], c: P.skin },
    { g: sph(1), s: [0.28, 0.24, 0.29], p: [0, -0.44, 0.04], c: P.skin },
    { g: taper(0.72, 0.70, 4), s: [0.25, 0.40, 0.25], p: [0, -0.62, -0.01], c: P.skin },
    { g: sph(1), s: [0.28, 0.20, 0.30], p: [0, -0.79, 0.02], c: P.skinDark },
    { g: box(), s: [0.30, 0.16, 0.46], p: [0, -0.84, 0.14], c: P.skinDark },
    { g: cone(4), s: [0.08, 0.13, 0.08], r: [Math.PI / 2 + 0.3, 0, 0], p: [-0.08, -0.87, 0.34], c: P.bone },
    { g: cone(4), s: [0.08, 0.13, 0.08], r: [Math.PI / 2 + 0.3, 0, 0], p: [0.08, -0.87, 0.34], c: P.bone },
  ]);
  // TORSO. Round 2 hung a dark chest strap, a dark belt and a dark loincloth on
  // this and the type measured V50 on a V96 path. Everything but a single hip
  // wrap is now bare hide; the belly is the lighter tone so the body has an
  // internal value break without an ink one.
  g[K.torso] = weld([
    { g: sph(1), s: [0.80, 0.72, 0.68], p: [0, 0.12, 0.03], c: P.skin },      // gut
    { g: sph(1), s: [0.68, 0.50, 0.52], p: [0, 0.06, 0.26], c: P.belly },
    { g: sph(1), s: [0.76, 0.66, 0.62], p: [0, 0.54, -0.02], c: P.skin },     // chest
    { g: sph(1), s: [0.56, 0.36, 0.44], p: [0, 0.48, 0.26], c: P.belly },
    // the ONE piece of clothing: a hip wrap, hot orange, a third of the torso
    { g: taper(1.0, 1.12, 6), s: [0.72, 0.26, 0.62], p: [0, -0.10, 0], c: P.cloth },
    { g: cone(4), s: [0.20, 0.26, 0.16], r: [Math.PI, 0, 0], p: [0.10, -0.28, 0.30], c: P.clothDark },
    // shoulders, so the arms grow out of a mass rather than off a plane
    { g: sph(1), s: [0.40, 0.36, 0.38], p: [-0.34, 0.66, 0.00], c: P.skin },
    { g: sph(1), s: [0.40, 0.36, 0.38], p: [0.34, 0.66, 0.00], c: P.skin },
    { g: cyl(6), s: [0.28, 0.24, 0.28], p: [0, 0.82, 0.02], c: P.skin },
  ]);
  // HEAD. Bible §4.1 by way of kr-01: the head is 35-45% of the sprite and the
  // eye is 4-6 px with a visible pupil. Round 2's head was ~25% and the eyes
  // came out at 2-3 px, so the wave-C face work was invisible in the frame it
  // was built for. The skull is up another 22% here and the whole rig below it
  // is shortened to match, so the type keeps its 46 px total.
  g[K.head] = weld([
    { g: sph(1), s: [1.16, 1.06, 1.06], p: [0, 0.20, 0], c: P.skin },
    // cheeks: a flatter frontal plane for the face cards to sit on
    { g: taper(0.86, 1.00, 6), s: [1.02, 0.70, 0.48], p: [0, 0.08, 0.40], c: P.skin },
    // pig snout, thrust forward past the outline
    { g: taper(0.60, 1.0, 6), s: [0.52, 0.38, 0.50], r: [Math.PI / 2, 0, 0], p: [0, -0.18, 0.58], c: P.ear ?? P.skin },
    { g: sph(0), s: [0.38, 0.30, 0.16], p: [0, -0.18, 0.79], c: earIn },
    card(0.085, 0.12, [-0.105, -0.17, 0.86], ink(P.skinDark, 0.24)),
    card(0.085, 0.12, [0.105, -0.17, 0.86], ink(P.skinDark, 0.24)),
    // THE EARS. Thickened ~2x over round 2 (0.19 -> 0.38 across the plate) so
    // the blob test keeps them attached to the skull instead of shedding two
    // free-floating specks, and swept so the tip clears the head half-width.
    { g: cone(4), s: [0.38, 1.16, 0.52], r: [0.30, 0, 1.20], p: [-0.52, 0.34, -0.06], c: P.skin },
    { g: cone(4), s: [0.38, 1.16, 0.52], r: [0.30, 0, -1.20], p: [0.52, 0.34, -0.06], c: P.skin },
    { g: cone(4), s: [0.22, 0.80, 0.30], r: [0.30, 0, 1.20], p: [-0.58, 0.35, 0.05], c: earIn },
    { g: cone(4), s: [0.22, 0.80, 0.30], r: [0.30, 0, -1.20], p: [0.58, 0.35, 0.05], c: earIn },
    // a topknot instead of the round-2 dark headband, which ate the whole
    // forehead in the value measurement
    { g: cone(4), s: [0.20, 0.34, 0.20], r: [-0.30, 0, 0.10], p: [-0.06, 0.80, -0.12], c: P.cloth },
    // the face. Wide cream saucers + a jagged grin: an imp, not a soldier.
    ...face(P, {
      x: 0.255, y: 0.24, z: 0.60, r: 0.185, slant: 0.18, gaze: 0.34,
      eyeCol: P.eye, eyeW: 2.00, eyeH: 1.72,
      sockW: 1.24, sockH: 1.24, browY: 1.36, browW: 2.10, browH: 0.40, browAng: 0.26,
      mouth: { y: -0.36, z: 0.56, w: 0.62, h: 0.115, drop: 0.42, teeth: 4, tusks: 0.17, tuskLean: 0.30, tuskX: 0.52, tuskY: 0.30 },
    }),
  ]);
  // ARM. Round 2's was 0.18 across and tucked behind the torso: "there are no
  // arms at all on the goblin". This one is 45% thicker, carried clear of the
  // body, and the far one holds the cleaver out where it breaks the outline.
  g[K.arm] = weld([
    { g: sph(1), s: [0.28, 0.26, 0.28], p: [0, 0.02, 0], c: P.skin },
    { g: taper(0.9, 0.72, 4), s: [0.26, 0.42, 0.26], p: [0, -0.20, 0], c: P.skin },
    { g: sph(1), s: [0.24, 0.22, 0.24], p: [0, -0.42, 0.01], c: P.skin },
    { g: taper(0.82, 0.74, 4), s: [0.23, 0.38, 0.23], p: [0, -0.62, 0.02], c: P.skin },
    { g: sph(0), s: 0.28, p: [0, -0.82, 0.03], c: P.skinDark },
  ]);
  g[K.weapon] = weld([
    { g: cyl(6), s: [0.10, 0.50, 0.10], p: [0, 0.14, 0], c: P.clothDark },
    { g: box(), s: [0.20, 0.09, 0.20], p: [0, 0.38, 0], c: P.metalDark },
    { g: taper(1.0, 0.42, 4), s: [0.54, 0.64, 0.09], p: [0.10, 0.72, 0], r: [0, 0, -0.10], c: P.metal },
    { g: box(), s: [0.15, 0.13, 0.11], p: [0.29, 0.85, 0], r: [0, 0, 0.7], c: P.clothDark },
  ]);

  const root = new THREE.Object3D();
  const n = humanoid(root, {
    hipY: 0.80, legX: 0.22, stance: 0.10, lean: 0.36,
    torso: K.torso, leg: K.leg, arm: K.arm,
    head: K.head, headY: 0.98, headZ: 0.10, headTilt: 0.44,
    armX: 0.40, armY: 0.66,
  });
  n.armR.rotation.set(-0.55, 0, -0.44);
  n.armL.rotation.set(0.22, 0, 0.34);
  n.weapon = node(n.armR, 'weapon', { y: -0.76, rx: -0.55, rz: 0.55, part: K.weapon, nofit: true });
  return { root, geos: g, nodes: n };
}

// ---------------------------------------------------------------------------
// ORC — pauldrons wider than the hips + a cleaver over the shoulder.
// Rust skin under VIOLET plate: bible §2.2's "purple-armoured orcs".
// ---------------------------------------------------------------------------
function buildOrc(def, K) {
  const P = def.palette;
  const plate = P.plate ?? P.metal;
  const plateD = P.plateDark ?? P.metalDark;
  const g = {};
  g[K.leg] = weld([
    // thigh 1.6x the calf, a real knee break in Z, foot forward under the hip
    { g: taper(0.86, 0.60, 4), s: [0.42, 0.60, 0.44], p: [0, -0.30, 0.05], c: P.skin },
    { g: box(), s: [0.34, 0.15, 0.36], p: [0, -0.62, 0.07], c: P.clothDark },
    { g: taper(0.70, 0.66, 4), s: [0.26, 0.48, 0.28], p: [0, -0.88, -0.01], c: P.skin },
    { g: box(), s: [0.34, 0.18, 0.54], p: [0, -1.14, 0.13], c: P.skinDark },
  ]);
  g[K.torso] = weld([
    // the gut closes the hip/torso gap so the blob is one continuous shape
    { g: box(), s: [0.88, 0.42, 0.68], p: [0, 0.10, 0], c: P.cloth },
    { g: sph(1), s: [0.94, 0.62, 0.74], p: [0, 0.26, 0.06], c: P.belly },
    { g: box(), s: [0.98, 0.17, 0.72], p: [0, 0.36, 0], c: P.clothDark },
    { g: taper(1.34, 0.90, 6), s: [1.10, 0.82, 0.80], p: [0, 0.76, 0], c: P.skin },
    { g: sph(1), s: [0.60, 0.52, 0.56], p: [-0.68, 1.10, 0], c: P.skin },
    { g: sph(1), s: [0.60, 0.52, 0.56], p: [0.68, 1.10, 0], c: P.skin },
    // PAULDRONS: outer edge 1.18 against a 0.55 hip half-width. Domes, not
    // truncated cones — the cone version read as a pair of lampshades.
    { g: sph(1), s: [1.00, 0.72, 0.94], p: [-0.74, 1.16, 0], c: plate },
    { g: sph(1), s: [1.00, 0.72, 0.94], p: [0.74, 1.16, 0], c: plate },
    { g: sph(1), s: [0.66, 0.46, 0.62], p: [-0.80, 1.30, 0.10], c: plateD },
    { g: sph(1), s: [0.66, 0.46, 0.62], p: [0.80, 1.30, 0.10], c: plateD },
    { g: cone(4), s: [0.18, 0.34, 0.18], r: [0, 0, 0.5], p: [-1.02, 1.40, 0], c: P.bone },
    { g: cone(4), s: [0.18, 0.34, 0.18], r: [0, 0, -0.5], p: [1.02, 1.40, 0], c: P.bone },
    { g: box(), s: [0.26, 0.92, 0.76], p: [0.18, 0.76, 0], r: [0, 0, 0.30], c: plateD },
    { g: cyl(6), s: [0.36, 0.22, 0.36], p: [0, 1.18, 0.02], c: P.skinDark },
  ]);
  // HEAD. A brute's head: heavy square jaw carried forward of the cranium, an
  // overhanging brow shelf, and tusks that clear the outline.
  g[K.head] = weld([
    { g: sph(1), s: [0.86, 0.78, 0.82], p: [0, 0.18, 0], c: P.skin },
    // brow shelf — a real geometric overhang, so the painted brow bar below it
    // sits in its own shadow. It is SKIN, not skinDark: with a dark shelf the
    // shelf and the painted brow merged into one visor across the whole face.
    { g: box(), s: [0.84, 0.16, 0.32], p: [0, 0.41, 0.20], r: [0.22, 0, 0], c: P.skin },
    // the jaw is the mass: wider at the bottom than the skull, thrust forward
    { g: taper(0.78, 1.0, 4), s: [0.84, 0.56, 0.62], p: [0, -0.22, 0.22], c: P.skin },
    { g: box(), s: [0.66, 0.14, 0.46], p: [0, -0.48, 0.24], c: P.skinDark },
    // back-swept pointed ears
    { g: cone(4), s: [0.12, 0.40, 0.28], r: [0.3, 0, 1.05], p: [-0.44, 0.24, -0.08], c: P.skin },
    { g: cone(4), s: [0.12, 0.40, 0.28], r: [0.3, 0, -1.05], p: [0.44, 0.24, -0.08], c: P.skin },
    // skullcap, pushed BACK off the forehead so there is bare hide between the
    // brow bar and the metal — otherwise the top third of the face is one slab
    { g: taper(0.70, 1.02, 6), s: [0.80, 0.30, 0.76], p: [0, 0.56, -0.14], c: plate },
    { g: box(), s: [0.14, 0.26, 0.60], p: [0, 0.72, -0.16], c: plateD },
    ...face(P, {
      x: 0.215, y: 0.19, z: 0.50, r: 0.150, slant: 0.34,
      eyeCol: P.eye, eyeW: 1.9, eyeH: 1.20,
      sockW: 2.55, sockH: 2.05, browY: 1.34, browW: 2.35, browH: 0.66, browAng: 0.50,
      mouth: { y: -0.26, z: 0.52, w: 0.56, h: 0.155, drop: 0.30, teeth: 3, tusks: 0.40, tuskLean: 0.22, tuskX: 0.56, tuskY: 0.42 },
    }),
  ]);
  g[K.arm] = weld([
    { g: taper(0.9, 0.66, 4), s: [0.32, 0.52, 0.33], p: [0, -0.26, 0], c: P.skin },
    { g: box(), s: [0.34, 0.15, 0.34], p: [0, -0.52, 0], c: plateD },
    { g: taper(0.72, 0.66, 4), s: [0.26, 0.46, 0.27], p: [0, -0.80, 0.02], c: P.skin },
    { g: sph(0), s: 0.31, p: [0, -1.04, 0.03], c: P.skinDark },
  ]);
  g[K.weapon] = weld([
    { g: cyl(6), s: [0.12, 1.16, 0.12], p: [0, 0.40, 0], c: P.cloth },
    { g: box(), s: [0.24, 0.11, 0.24], p: [0, 0.94, 0], c: P.metalDark },
    // one very large blade — it is what breaks the outline above the shoulder
    { g: taper(1.0, 0.24, 4), s: [1.06, 1.16, 0.11], p: [0.26, 1.58, 0], r: [0, 0, -0.08], c: P.metal },
    { g: taper(1.0, 0.30, 4), s: [0.66, 0.76, 0.12], p: [0.16, 1.46, 0.03], r: [0, 0, -0.08], c: mix(P.metal, P.metalDark, 0.55) },
    { g: taper(1.0, 0.30, 4), s: [0.42, 0.38, 0.12], p: [-0.22, 1.18, 0], r: [0, 0, 0.5], c: P.metal },
    { g: box(), s: [0.20, 0.18, 0.13], p: [0.60, 1.96, 0], r: [0, 0, 0.8], c: plateD },
  ]);

  const root = new THREE.Object3D();
  const n = humanoid(root, {
    hipY: 1.24, legX: 0.34, stance: 0.13, lean: 0.16,
    torso: K.torso, leg: K.leg, arm: K.arm,
    head: K.head, headY: 1.36, headZ: 0.08, headTilt: 0.42, headScale: 1.14,
    armX: 0.72, armY: 1.06,
  });
  // the cleaver is canted outward and up so the blade clears the pauldron and
  // breaks the blob outline above the right shoulder — the orc's one feature
  n.armR.rotation.set(-0.20, 0, -0.30);
  n.armL.rotation.set(0.28, 0, 0.32);
  n.weapon = node(n.armR, 'weapon', { y: -0.96, rx: 0.22, rz: -0.62, part: K.weapon, nofit: true });
  return { root, geos: g, nodes: n };
}

// ---------------------------------------------------------------------------
// SHIELDBEARER — a WALL. The blob is a rectangle, not a humanoid.
// ---------------------------------------------------------------------------
function buildShieldbearer(def, K) {
  const P = def.palette;
  const g = {};
  g[K.leg] = weld([
    { g: taper(0.84, 0.62, 4), s: [0.38, 0.56, 0.40], p: [0, -0.28, 0.04], c: P.cloth },
    { g: box(), s: [0.32, 0.13, 0.34], p: [0, -0.58, 0.05], c: P.metalDark },
    { g: taper(0.70, 0.66, 4), s: [0.25, 0.46, 0.26], p: [0, -0.82, -0.01], c: P.metal },
    { g: box(), s: [0.33, 0.17, 0.52], p: [0, -1.06, 0.12], c: P.metalDark },
  ]);
  g[K.torso] = weld([
    { g: box(), s: [0.82, 0.42, 0.62], p: [0, 0.10, 0], c: P.cloth },
    { g: box(), s: [0.98, 0.16, 0.74], p: [0, 0.34, 0], c: P.clothDark },
    { g: taper(1.06, 0.90, 4), s: [0.98, 0.86, 0.72], p: [0, 0.72, 0], c: P.metal },
    { g: box(), s: [0.22, 0.80, 0.78], p: [0, 0.74, 0], c: P.clothDark },
    { g: taper(0.4, 1.0, 6), s: [0.62, 0.36, 0.62], p: [-0.60, 1.10, 0], c: P.metal },
    { g: taper(0.4, 1.0, 6), s: [0.62, 0.36, 0.62], p: [0.60, 1.10, 0], c: P.metal },
    { g: cyl(6), s: [0.32, 0.20, 0.32], p: [0, 1.20, 0], c: P.skinDark },
  ]);
  // HELM. Round 1 shipped a bare visor slit with two pips and no jaw, which is
  // why this type scored as a bollard. Now: a dark eye slot with two hot eyes
  // inside it, an open cheek so you can see it IS an orc, and an exposed
  // underbitten jaw with tusks hanging below the helm rim.
  g[K.head] = weld([
    { g: taper(0.84, 1.02, 6), s: [0.78, 0.62, 0.76], p: [0, 0.22, 0], c: P.metal },
    { g: cyl(6), s: [0.82, 0.13, 0.82], p: [0, 0.50, 0], c: P.metalDark },
    // the brow of the helm juts over the slot: a permanent glower
    { g: box(), s: [0.80, 0.20, 0.42], p: [0, 0.34, 0.26], r: [0.26, 0, 0], c: P.metalDark },
    // exposed skin jaw below the helm — this is what makes it a creature
    { g: taper(0.72, 0.98, 4), s: [0.70, 0.44, 0.56], p: [0, -0.22, 0.20], c: P.skin },
    // nasal bar splits the visor into two eyes
    { g: box(), s: [0.11, 0.40, 0.30], p: [0, 0.06, 0.36], c: P.metal },
    ...face(P, {
      x: 0.195, y: 0.10, z: 0.40, r: 0.125, slant: 0.20,
      eyeCol: P.eye, eyeW: 2.0, eyeH: 1.05,
      sockW: 2.90, sockH: 2.00, sockCol: ink(P.clothDark, 0.16),
      brow: 0,
      mouth: { y: -0.32, z: 0.46, w: 0.48, h: 0.13, drop: 0.28, teeth: 3, tusks: 0.34, tuskLean: 0.24, tuskX: 0.58, tuskY: 0.40 },
    }),
    // crest: DEEP RED. Bible §4.2 — cream/white is reserved for player units.
    { g: box(), s: [0.13, 0.40, 0.72], p: [0, 0.70, -0.04], c: P.cloth },
    { g: box(), s: [0.13, 0.20, 0.30], p: [0, 0.84, -0.38], c: P.clothDark },
  ]);
  g[K.arm] = weld([
    { g: taper(0.86, 0.66, 4), s: [0.27, 0.48, 0.28], p: [0, -0.24, 0], c: P.metal },
    { g: box(), s: [0.31, 0.13, 0.31], p: [0, -0.49, 0], c: P.metalDark },
    { g: taper(0.72, 0.66, 4), s: [0.24, 0.44, 0.25], p: [0, -0.73, 0.02], c: P.cloth },
    { g: sph(0), s: 0.27, p: [0, -0.96, 0.03], c: P.metalDark },
  ]);
  // THE SHIELD IS THE SILHOUETTE. A full-height tower shield presented flat to
  // camera: straight shoulders, straight sides, a chopped point at the foot, so
  // the 40 px blob is a rectangle and cannot be confused with a humanoid.
  //
  // THE DEVICE IS NOT A CROSS ANY MORE.
  //
  // Round 2 painted a large cream cross on a crimson tower shield, which is the
  // single most recognisable FRIENDLY/holy-order emblem in the genre and is
  // structurally the same motif as the player's own gold-cross-on-blue soldier
  // shield. It was the only enemy that read cleanly in the blob test and what
  // it read as was a knight templar. It is replaced by THREE CLAW SLASHES raked
  // across the field in bone-cream — same value contrast, same "one big graphic
  // on a flat wall" composition, unambiguously not heraldic.
  const slash = (i) => {
    const y = 0.86 - i * 0.66;
    return [
      { g: taper(0.35, 1.0, 4), s: [0.20, 1.46, 0.26], r: [0, 0, 0.62 + i * 0.05], p: [-0.36 + i * 0.06, y - 0.28, 0.08], c: P.plate },
    ];
  };
  g[K.shield] = weld([
    { g: box(), s: [1.58, 1.86, 0.18], p: [0, 0.26, 0], c: P.clothDark },
    { g: taper(1.0, 0.30, 4), s: [1.58, 0.84, 0.18], p: [0, -1.09, 0], c: P.clothDark },
    // a saturated CRIMSON field, bone rim, bone claw-marks
    { g: box(), s: [1.36, 1.72, 0.24], p: [0, 0.26, 0.05], c: P.cloth },
    { g: taper(1.0, 0.30, 4), s: [1.36, 0.74, 0.24], p: [0, -1.04, 0.05], c: P.cloth },
    { g: box(), s: [1.46, 0.18, 0.28], p: [0, 1.10, 0.06], c: P.metal },
    { g: box(), s: [0.16, 2.60, 0.26], p: [-0.70, 0.02, 0.06], c: P.metal },
    { g: box(), s: [0.16, 2.60, 0.26], p: [0.70, 0.02, 0.06], c: P.metal },
    ...slash(0), ...slash(1), ...slash(2),
    { g: sph(0), s: [0.44, 0.44, 0.28], p: [0, 0.34, 0.22], c: P.metalDark },
    { g: cone(4), s: [0.22, 0.38, 0.22], r: [Math.PI / 2, 0, 0], p: [0, 0.34, 0.42], c: P.metal },
    { g: cone(4), s: [0.14, 0.22, 0.14], r: [Math.PI / 2, 0, 0], p: [-0.62, 1.02, 0.18], c: P.metal },
    { g: cone(4), s: [0.14, 0.22, 0.14], r: [Math.PI / 2, 0, 0], p: [0.62, 1.02, 0.18], c: P.metal },
    { g: cone(4), s: [0.14, 0.22, 0.14], r: [Math.PI / 2, 0, 0], p: [-0.62, -0.94, 0.18], c: P.metal },
    { g: cone(4), s: [0.14, 0.22, 0.14], r: [Math.PI / 2, 0, 0], p: [0.62, -0.94, 0.18], c: P.metal },
  ]);
  g[K.weapon] = weld([
    { g: cyl(6), s: [0.10, 0.62, 0.10], p: [0, 0.16, 0], c: P.cloth },
    { g: box(), s: [0.21, 0.09, 0.21], p: [0, 0.48, 0], c: P.metalDark },
    { g: taper(0.28, 0.9, 4), s: [0.26, 0.60, 0.11], p: [0, 0.82, 0], c: P.metal },
  ]);

  const root = new THREE.Object3D();
  const n = humanoid(root, {
    hipY: 1.20, legX: 0.32, stance: 0.11, lean: 0.16,
    torso: K.torso, leg: K.leg, arm: K.arm,
    head: K.head, headY: 1.44, headZ: 0.06, headTilt: 0.38, headScale: 1.16,
    armX: 0.64, armY: 1.02,
  });
  n.armL.rotation.set(-0.80, 0, 0.60);
  n.armR.rotation.set(-0.55, 0, -0.28);
  // parented to the hip, not the torso, so the wall does not bob with the
  // chest, and set low enough that the crested helm always clears its top edge
  // The wave-C face work is worthless on this type if the shield eats it, and
  // at the wave-B placement the helm's eye slot sat BEHIND the shield's top
  // rail in screen space. The wall is planted lower and scaled down, the head
  // is raised, and the two now clear each other by ~8 px at battle zoom.
  n.shield = node(n.hip, 'shield', { x: -0.20, y: 0.02, z: 0.94, s: 0.88, rx: 0.05, ry: 0.12, part: K.shield, nofit: true });
  n.weapon = node(n.armR, 'weapon', { y: -0.88, rx: 0.28, rz: 0.34, part: K.weapon, nofit: true });
  return { root, geos: g, nodes: n };
}

// ---------------------------------------------------------------------------
// WOLF — LOW and HORIZONTAL. The only quadruped; reads by axis alone.
// Its face is built SIDEWAYS: `profileYaw` clamps this type to a 64-103 deg
// profile, so a face on the +z plane would be edge-on and invisible.
// ---------------------------------------------------------------------------
function buildWolf(def, K) {
  const P = def.palette;
  const g = {};
  // LEG. Longer and thicker than round 2's, and painted in the DARK pelt tone
  // throughout: the critique's "cut deep notches between the four legs and the
  // belly so the black blob shows daylight under the animal" only works if the
  // legs are their own value against a much lighter body, and if they hang far
  // enough below the belly to leave a gap at all. The body has been lifted and
  // shortened (see below) to open that gap.
  g[K.leg] = weld([
    { g: taper(0.95, 0.62, 4), s: [0.32, 0.62, 0.42], p: [0, -0.29, 0.05], c: P.skinDark },
    { g: sph(1), s: [0.24, 0.26, 0.28], p: [0, -0.60, 0.02], c: P.skinDark },
    { g: taper(0.68, 0.66, 4), s: [0.20, 0.56, 0.22], p: [0, -0.90, -0.03], c: P.skinDark },
    { g: sph(1), s: [0.24, 0.18, 0.30], p: [0, -1.18, 0.04], c: P.cloth },
  ]);
  // TORSO. WAVE C r3 — the animal was "79 px wide and 37 px tall, a smooth
  // torpedo with a small head bolted to one end", 3.57:1 against a tower. Two
  // structural changes, both about the LENGTH:Z axis:
  //   - the barrel is compressed ~25% along Z (chest 0.34 -> 0.24, haunch
  //     -0.52 -> -0.40, tail pulled in) and the whole body is narrowed,
  //   - the shoulder mass is raised and the chest deepened, so the standing
  //     figure gains height where a wolf actually has it.
  // With def.height 2.50 -> 3.05 that lands the standing animal at 42-46 px
  // beside the goblin and takes the ratio to ~2.9:1.
  g[K.torso] = weld([
    { g: sph(1), s: [0.86, 1.02, 0.72], p: [0, 0.16, 0.24], c: P.skin },      // chest
    { g: sph(1), s: [0.60, 0.58, 0.46], p: [0, 0.00, -0.06], c: P.skin },     // waist
    { g: sph(1), s: [0.90, 0.98, 0.70], p: [0, 0.14, -0.40], c: P.skin },     // haunch
    // the belly is the LIGHTEST tone and is pulled up clear of the leg tops, so
    // the gap between the four legs shows as daylight in the 40 px blob
    { g: sph(1), s: [0.52, 0.30, 0.86], p: [0, -0.26, -0.02], c: P.belly },
    // the saddle: the mid value over the dorsal surface, no longer the whole
    // animal. A pale wolf with a grey back reads as a wolf; a grey wolf with a
    // pale belly reads as a rock.
    { g: sph(1), s: [0.78, 0.52, 1.24], p: [0, 0.42, -0.06], c: P.skinDark },
    { g: sph(1), s: [0.62, 0.46, 0.56], p: [0, 0.44, 0.38], c: P.skinDark },
    // MANE: a raked HACKLE over the neck and shoulders only.
    { g: cone(4), s: [0.32, 0.40, 0.44], r: [0.50, 0, 0], p: [0, 0.62, 0.46], c: P.skinDark },
    { g: cone(4), s: [0.32, 0.46, 0.46], r: [0.34, 0, 0], p: [0, 0.66, 0.20], c: P.skinDark },
    { g: cone(4), s: [0.28, 0.36, 0.40], r: [0.20, 0, 0], p: [0, 0.62, -0.04], c: P.skinDark },
    // ruff and a neck reaching FORWARD and LOW
    { g: taper(0.58, 1.0, 6), s: [0.62, 0.62, 0.62], r: [1.30, 0, 0], p: [0, 0.16, 0.72], c: P.skin },
    { g: taper(1.0, 0.36, 8), s: [0.94, 0.30, 0.88], r: [1.44, 0, 0], p: [0, 0.24, 0.50], c: P.skinDark },
    // WAR HARNESS: a rust collar with four studs plus a girth strap. Two hard
    // interruptions in an otherwise smooth outline, and the only warm notes on
    // a bone-pale animal.
    { g: cyl(8), s: [0.88, 0.22, 0.84], r: [1.36, 0, 0], p: [0, 0.22, 0.52], c: P.cloth },
    ...[0.55, 0.15, -0.35, -0.75].map((a) => ({
      g: cone(4), s: [0.15, 0.28, 0.15], r: [a, 0, 0],
      p: [0, 0.22 + Math.cos(a) * 0.42, 0.52 + Math.sin(a) * 0.42], c: P.metal,
    })),
    { g: cyl(8), s: [0.84, 0.14, 0.78], r: [1.55, 0, 0], p: [0, 0.06, 0.10], c: P.cloth },
    { g: sph(0), s: [0.24, 0.18, 0.15], p: [0, 0.48, 0.10], c: P.metal },
    // TAIL: swept up and back, brush-tipped — pulled in with the body
    { g: taper(0.62, 0.95, 6), s: [0.32, 0.54, 0.32], r: [-0.70, 0, 0], p: [0, 0.34, -0.76], c: P.skinDark },
    { g: taper(0.56, 0.92, 6), s: [0.30, 0.50, 0.30], r: [-1.30, 0, 0], p: [0, 0.66, -0.98], c: P.skinDark },
    { g: cone(6), s: [0.40, 0.48, 0.40], r: [-2.15, 0, 0], p: [0, 0.80, -1.20], c: P.skin },
  ]);
  const wInk = ink(P.skinDark, 0.24);
  const wPup = ink(P.skinDark, 0.14);
  // HEAD. Scaled up ~45% over wave B and re-massed around the muzzle. A KR
  // wolf is mostly head; wave B's was a 0.5-unit ball on a 2.5-unit body and
  // at 45 px you could not tell which end bit you.
  g[K.head] = weld([
    { g: sph(1), s: [0.82, 0.80, 0.84], p: [0, 0.06, 0], c: P.skin },
    { g: sph(1), s: [0.70, 0.54, 0.56], p: [0, -0.14, 0.22], c: P.skin },
    // MUZZLE. Thickened 2.5x in the vertical (0.44 -> 0.62 deep) per the
    // critique: at 40 px the round-2 muzzle was a two-pixel spike that vanished
    // in the downsample and took the "which end bites you" read with it.
    { g: taper(0.62, 1.0, 4), s: [0.58, 0.86, 0.62], r: [Math.PI / 2, 0, 0], p: [0, -0.12, 0.62], c: P.skin },
    { g: taper(0.70, 1.0, 4), s: [0.42, 0.50, 0.40], r: [Math.PI / 2, 0, 0], p: [0, -0.30, 0.68], c: P.belly },
    { g: sph(0), s: [0.30, 0.24, 0.22], p: [0, 0.04, 1.02], c: wPup },
    // ---- THE SNARL, drawn on BOTH flanks so it reads in either profile ------
    // a dark lip line running the length of the muzzle with fangs hanging off
    // it: at 45 px that jagged edge is the whole "this thing bites you" read.
    ...[-1, 1].flatMap((sd) => [
      sideCard(0.74, 0.09, [sd * 0.215, -0.17, 0.62], wInk),
      { g: cone(4), s: [0.06, 0.15, 0.06], r: [0, 0, Math.PI], p: [sd * 0.20, -0.15, 0.86], c: P.bone },
      { g: cone(4), s: [0.07, 0.18, 0.07], r: [0, 0, Math.PI], p: [sd * 0.20, -0.14, 0.60], c: P.bone },
      { g: cone(4), s: [0.06, 0.14, 0.06], p: [sd * 0.20, -0.22, 0.73], c: P.bone },
      // eye: a hot slit in a dark socket, raked back toward the ear
      { g: sph(1), s: [0.10, 0.30, 0.40], p: [sd * 0.30, 0.11, 0.16], r: [-0.30 * sd, 0, 0], c: wInk },
      { g: sph(1), s: [0.10, 0.17, 0.30], p: [sd * 0.335, 0.11, 0.15], r: [-0.34 * sd, 0, 0], c: P.eye },
      sideCard(0.085, 0.135, [sd * 0.35, 0.105, 0.11], wPup, -0.34 * sd),
      // brow: a heavy wedge over the eye, the profile equivalent of a brow bar
      sideCard(0.40, 0.10, [sd * 0.31, 0.30, 0.15], wInk, -0.45 * sd),
    ]),
    // ears, and a frontal pair of eyes for the rare near-frontal frame
    { g: cone(4), s: [0.19, 0.60, 0.32], r: [-0.55, 0, 0.40], p: [-0.32, 0.44, -0.12], c: P.skinDark },
    { g: cone(4), s: [0.19, 0.60, 0.32], r: [-0.55, 0, -0.40], p: [0.32, 0.44, -0.12], c: P.skinDark },
    { g: cone(4), s: [0.11, 0.38, 0.19], r: [-0.55, 0, 0.40], p: [-0.32, 0.44, -0.03], c: P.cloth },
    { g: cone(4), s: [0.11, 0.38, 0.19], r: [-0.55, 0, -0.40], p: [0.32, 0.44, -0.03], c: P.cloth },
    ...face(P, {
      x: 0.215, y: 0.10, z: 0.40, r: 0.14, slant: 0.36, gaze: 0.30,
      eyeCol: P.eye, eyeW: 1.7, eyeH: 1.15, sockW: 1.30, sockH: 1.30,
      browY: 1.34, browW: 2.10, browH: 0.42, browAng: 0.50, mouth: null,
    }),
  ]);

  const root = new THREE.Object3D();
  // Spine RAISED (1.12 -> 1.34 in a shorter body) so the legs hang clear and
  // the animal stands rather than swims — the round-2 wolf's belly sat on its
  // own paws and the four legs merged into the torso mass at 40 px.
  const spine = node(root, 'spine', { y: 1.34, part: K.torso });
  const head = node(spine, 'head', { y: 0.36, z: 0.96, rx: -0.30, s: 1.62, part: K.head });
  const n = { spine, head, hip: spine, torso: spine };
  n.legFL = node(spine, 'legFL', { x: -0.30, z: 0.44, part: K.leg });
  n.legFR = node(spine, 'legFR', { x: 0.30, z: 0.44, part: K.leg });
  n.legBL = node(spine, 'legBL', { x: -0.30, z: -0.46, part: K.leg });
  n.legBR = node(spine, 'legBR', { x: 0.30, z: -0.46, part: K.leg });
  return { root, geos: g, nodes: n };
}

// ---------------------------------------------------------------------------
// SHAMAN — a robe, not a cone. Hunched cowl, flared scalloped hem, crook staff.
// The face is a black hood-void with two burning eyes and a fanged grin in it —
// the highest-contrast face in the roster, which is the point of a caster.
// ---------------------------------------------------------------------------
function buildShaman(def, K) {
  const P = def.palette;
  const hemD = mix(P.clothDark, P.cloth, 0.20);
  const g = {};
  g[K.torso] = weld([
    { g: taper(0.46, 1.0, 8), s: [1.20, 1.28, 1.10], p: [0, 0.64, 0], c: P.cloth },
    // the hem FLARES back out instead of closing to a straight cone edge
    { g: taper(1.10, 1.52, 8), s: [1.02, 0.34, 0.96], p: [0, 0.16, 0], c: P.clothDark },
    { g: cone(4), s: [0.34, 0.34, 0.30], r: [Math.PI, 0, 0], p: [-0.52, 0.02, 0.34], c: hemD },
    { g: cone(4), s: [0.34, 0.34, 0.30], r: [Math.PI, 0, 0], p: [0.10, 0.00, 0.56], c: hemD },
    { g: cone(4), s: [0.34, 0.34, 0.30], r: [Math.PI, 0, 0], p: [0.58, 0.02, 0.22], c: hemD },
    { g: cone(4), s: [0.30, 0.30, 0.26], r: [Math.PI, 0, 0], p: [-0.30, 0.02, -0.48], c: hemD },
    { g: cone(4), s: [0.30, 0.30, 0.26], r: [Math.PI, 0, 0], p: [0.36, 0.02, -0.44], c: hemD },
    // HUNCHED SHOULDERS, wider than the hem — this is what breaks the cone
    { g: taper(0.70, 0.50, 6), s: [0.86, 0.62, 0.72], p: [0, 1.56, -0.04], c: P.cloth },
    { g: sph(1), s: [0.76, 0.62, 0.70], p: [-0.60, 1.52, -0.06], c: P.clothDark },
    { g: sph(1), s: [0.76, 0.62, 0.70], p: [0.60, 1.52, -0.06], c: P.clothDark },
    { g: taper(1.0, 0.40, 8), s: [1.62, 0.40, 1.06], p: [0, 1.40, -0.02], c: P.clothDark },
    { g: box(), s: [0.22, 1.26, 0.20], p: [0, 0.92, 0.46], c: P.metalDark },
    { g: sph(0), s: 0.22, p: [0, 1.40, 0.44], c: P.metal },
    { g: sph(0), s: 0.16, p: [-0.19, 1.31, 0.44], c: P.bone },
    { g: sph(0), s: 0.16, p: [0.19, 1.31, 0.44], c: P.bone },
  ]);
  const hood = ink(P.clothDark, 0.17);
  g[K.head] = weld([
    { g: cone(6), s: [0.94, 1.06, 0.92], p: [0, 0.26, -0.06], r: [-0.14, 0, 0], c: P.cloth },
    { g: taper(1.0, 0.55, 6), s: [0.80, 0.34, 0.78], p: [0, -0.10, 0.02], c: P.clothDark },
    // the void inside the cowl: a deliberately large flat dark plate, because
    // whatever is painted on it is the only thing you will see at 50 px
    { g: box(), s: [0.62, 0.50, 0.20], p: [0, 0.02, 0.30], c: hood },
    { g: taper(0.62, 1.0, 6), s: [0.66, 0.30, 0.30], p: [0, -0.20, 0.30], c: P.skin },
    ...face(P, {
      x: 0.155, y: 0.10, z: 0.40, r: 0.135, slant: 0.30,
      eyeCol: P.eye, eyeW: 1.9, eyeH: 1.35,
      sock: 1, sockW: 2.70, sockH: 2.25, sockCol: hood,
      brow: 1, browCol: hood, browY: 1.36, browW: 2.20, browH: 0.56, browAng: 0.46,
      mouth: { y: -0.22, z: 0.40, w: 0.40, h: 0.10, drop: 0.30, col: hood, teeth: 4, toothCol: P.bone },
    }),
    // horned fetish on the hood brim
    { g: cone(4), s: [0.13, 0.42, 0.13], r: [-0.4, 0, 0.7], p: [-0.34, 0.42, 0.20], c: P.bone },
    { g: cone(4), s: [0.13, 0.42, 0.13], r: [-0.4, 0, -0.7], p: [0.34, 0.42, 0.20], c: P.bone },
  ]);
  g[K.arm] = weld([
    { g: taper(0.8, 0.62, 4), s: [0.22, 0.44, 0.23], p: [0, -0.21, 0], c: P.cloth },
    { g: taper(0.7, 0.6, 4), s: [0.16, 0.38, 0.17], p: [0, -0.58, 0.02], c: P.skin },
    { g: sph(0), s: 0.20, p: [0, -0.79, 0.03], c: P.skin },
    // splayed casting fingers — reads as a hand, not a stump, at 40 px
    { g: cone(4), s: [0.07, 0.22, 0.07], r: [0.5, 0, 0.35], p: [-0.10, -0.93, 0.08], c: P.skin },
    { g: cone(4), s: [0.07, 0.24, 0.07], r: [0.5, 0, 0], p: [0.00, -0.95, 0.10], c: P.skin },
    { g: cone(4), s: [0.07, 0.22, 0.07], r: [0.5, 0, -0.35], p: [0.10, -0.93, 0.08], c: P.skin },
  ]);
  g[K.weapon] = weld([
    { g: cyl(6), s: [0.10, 2.40, 0.10], p: [0, 0.72, 0], c: P.cloth },
    { g: cyl(6), s: [0.14, 0.09, 0.14], p: [0, 1.34, 0], c: P.metal },
    // a CROOK, thrown clear of the body so it reads as its own shape at 40 px
    { g: taper(0.9, 0.7, 4), s: [0.14, 0.56, 0.14], r: [0, 0, -0.85], p: [0.20, 2.02, 0], c: P.bone },
    { g: taper(0.8, 0.7, 4), s: [0.13, 0.52, 0.13], r: [0, 0, -2.10], p: [0.56, 2.22, 0], c: P.bone },
    { g: sph(1), s: 0.30, p: [0.52, 1.84, 0], c: P.bone },
    { g: box(), s: [0.06, 0.34, 0.06], p: [-0.18, 1.52, 0], c: P.boneDark },
    { g: sph(0), s: 0.15, p: [-0.18, 1.32, 0], c: P.bone },
  ]);
  g[K.glow] = weld([
    { g: sph(1), s: 0.34, c: P.glow },
    { g: cone(4), s: [0.12, 0.24, 0.12], p: [0, 0.24, 0], c: P.glow },
    { g: cone(4), s: [0.12, 0.24, 0.12], r: [Math.PI, 0, 0], p: [0, -0.24, 0], c: P.glow },
  ]);

  const root = new THREE.Object3D();
  const hip = node(root, 'hip', {});
  const torso = node(hip, 'torso', { rx: 0.05, part: K.torso });
  const head = node(torso, 'head', { y: 1.88, z: 0.06, rx: -0.34, part: K.head });
  // left arm raised: one visible casting hand at chest height
  const armL = node(torso, 'armL', { x: -0.52, y: 1.42, z: 0.10, rx: -1.15, rz: 0.55, part: K.arm });
  const armR = node(torso, 'armR', { x: 0.52, y: 1.42, part: K.arm });
  const weapon = node(armR, 'weapon', { y: -0.80, rz: -0.12, part: K.weapon, nofit: true });
  const staffGlow = node(weapon, 'staffGlow', { x: 0.52, y: 1.84, part: K.glow, nofit: true });
  const handGlow = node(armL, 'handGlow', { y: -0.98, s: 0.55, part: K.glow, nofit: true });
  const charm = node(root, 'charm', { x: 0.9, y: 2.1, s: 0.6, part: K.glow, nofit: true });
  return { root, geos: g, nodes: { hip, torso, head, armL, armR, weapon, staffGlow, handGlow, charm } };
}

// ---------------------------------------------------------------------------
// HARPY — the flyer. A V of chord-tapered wings + a detached ground shadow.
// ---------------------------------------------------------------------------
function buildHarpy(def, K) {
  const P = def.palette;
  // three values across the wing: a light coverts band at the root, the mid
  // membrane, then near-black primaries.
  const covert = mix(P.skin, P.bone, 0.34);
  const primary = mix(P.clothDark, P.cloth, 0.30);
  const g = {};
  g[K.torso] = weld([
    { g: sph(1), s: [0.64, 0.82, 0.70], p: [0, 0.00, 0], c: P.skin },
    { g: sph(1), s: [0.52, 0.50, 0.46], p: [0, -0.18, 0.20], c: P.belly },
    { g: taper(0.9, 0.4, 6), s: [0.60, 0.44, 0.54], p: [0, 0.38, -0.02], c: P.skinDark },
    // tail fan
    { g: taper(0.9, 0.18, 4), s: [0.22, 0.92, 0.09], r: [1.15, 0, 0], p: [0, -0.24, -0.56], c: P.cloth },
    { g: taper(0.9, 0.18, 4), s: [0.17, 0.78, 0.08], r: [1.25, 0, 0.30], p: [-0.24, -0.26, -0.50], c: P.clothDark },
    { g: taper(0.9, 0.18, 4), s: [0.17, 0.78, 0.08], r: [1.25, 0, -0.30], p: [0.24, -0.26, -0.50], c: P.clothDark },
  ]);
  g[K.head] = weld([
    { g: sph(1), s: [0.62, 0.60, 0.60], p: [0, 0.06, 0], c: P.skin },
    // a flatter face-mask plate so the eyes are not lost round the curve
    { g: taper(0.88, 1.0, 6), s: [0.58, 0.44, 0.32], p: [0, 0.02, 0.24], c: P.skin },
    // hooked gold beak — the harpy's one exaggerated feature after the wings
    { g: cone(4), s: [0.26, 0.46, 0.32], r: [Math.PI / 2 + 0.30, 0, 0], p: [0, -0.14, 0.34], c: P.metal },
    { g: cone(4), s: [0.16, 0.24, 0.18], r: [Math.PI - 0.5, 0, 0], p: [0, -0.28, 0.42], c: P.metalDark },
    { g: box(), s: [0.20, 0.075, 0.24], p: [0, -0.20, 0.40], c: ink(P.skinDark, 0.16) },
    { g: cone(4), s: [0.12, 0.54, 0.20], r: [-0.9, 0, 0], p: [0, 0.32, -0.18], c: P.cloth },
    { g: cone(4), s: [0.11, 0.42, 0.17], r: [-1.0, 0, 0.4], p: [-0.19, 0.30, -0.18], c: P.clothDark },
    { g: cone(4), s: [0.11, 0.42, 0.17], r: [-1.0, 0, -0.4], p: [0.19, 0.30, -0.18], c: P.clothDark },
    ...face(P, {
      x: 0.185, y: 0.14, z: 0.34, r: 0.145, slant: 0.40,
      eyeCol: P.eye, eyeW: 1.85, eyeH: 1.30,
      sockW: 2.60, sockH: 2.10, browY: 1.36, browW: 2.25, browH: 0.62, browAng: 0.56,
    }),
  ]);
  // WING — WAVE C r3: ONE CONTINUOUS MEMBRANE, not three stacked triangles.
  //
  // The round-2 wing was three detached chord panels with visible air between
  // them and between them and the shoulder, and the critique read them as
  // "pennants on a pole". A wing is one surface: a thick leading-edge SPAR
  // running out from the shoulder, and a single tapered membrane hung off its
  // whole length. The spar overlaps the torso at the root so there is no gap to
  // find, and the membrane's trailing edge is a smooth chord taper rather than
  // a stack of points. Feather notches are cut in the outer third only, which
  // is where the reference draws them.
  const membrane = (len, chordRoot, chordTip, y, col1) => ([
    // leading-edge spar: solid, and the only thing that touches the body
    { g: taper(1.0, 0.42, 4), s: [len, 0.20, 0.20], r: [0, 0, Math.PI / 2], p: [len * 0.5, y, 0.20], c: P.skinDark },
    // the membrane: one taper laid flat, root chord wide and tip chord narrow
    { g: taper(1.0, chordTip / chordRoot, 4), s: [len * 0.98, 0.10, chordRoot], r: [0, 0, Math.PI / 2], p: [len * 0.49, y - 0.02, 0.20 - chordRoot * 0.42], c: col1 },
  ]);
  g[K.wing] = weld([
    ...membrane(0.92, 1.05, 0.86, 0.04, P.cloth),
    { g: taper(1.0, 0.60, 4), s: [0.86, 0.11, 0.52], r: [0, 0, Math.PI / 2], p: [0.44, 0.05, 0.06], c: covert },
    { g: sph(1), s: [0.34, 0.30, 0.34], p: [0.06, 0.05, 0.14], c: P.skin },
  ]);
  g[K.wingTip] = weld([
    ...membrane(0.86, 0.86, 0.34, 0.00, P.cloth),
    // three primaries notched out of the trailing edge of the OUTER third only
    { g: cone(4), s: [0.30, 0.44, 0.09], r: [Math.PI / 2, 0, 0.34], p: [0.40, -0.02, -0.52], c: primary },
    { g: cone(4), s: [0.26, 0.40, 0.085], r: [Math.PI / 2, 0, 0.24], p: [0.66, -0.03, -0.48], c: primary },
    { g: cone(4), s: [0.22, 0.34, 0.08], r: [Math.PI / 2, 0, 0.14], p: [0.86, -0.04, -0.40], c: primary },
    // the alula claw at the tip — one hard point that breaks the outline
    { g: cone(4), s: [0.12, 0.30, 0.10], r: [0, 0, -1.85], p: [0.94, -0.02, 0.16], c: P.metal },
  ]);
  g[K.leg] = weld([
    { g: taper(0.8, 0.6, 4), s: [0.16, 0.36, 0.17], p: [0, -0.18, 0], c: P.skinDark },
    { g: taper(0.6, 0.5, 4), s: [0.13, 0.32, 0.13], r: [0.6, 0, 0], p: [0, -0.46, -0.08], c: P.metal },
    { g: cone(4), s: [0.11, 0.26, 0.11], r: [2.2, 0, 0], p: [0, -0.62, -0.24], c: P.metalDark },
    { g: cone(4), s: [0.10, 0.24, 0.10], r: [2.5, 0, 0.4], p: [-0.09, -0.62, -0.22], c: P.metalDark },
    { g: cone(4), s: [0.10, 0.24, 0.10], r: [2.5, 0, -0.4], p: [0.09, -0.62, -0.22], c: P.metalDark },
  ]);

  const root = new THREE.Object3D();
  const torso = node(root, 'torso', { y: 1.10, rx: 0.20, part: K.torso });
  const head = node(torso, 'head', { y: 0.58, z: 0.18, rx: -0.46, part: K.head });
  const wingL = node(torso, 'wingL', { x: -0.32, y: 0.26, z: -0.08, ry: Math.PI, part: K.wing, nofit: true });
  const wingR = node(torso, 'wingR', { x: 0.32, y: 0.26, z: -0.08, part: K.wing, nofit: true });
  const tipL = node(wingL, 'tipL', { x: 0.86, part: K.wingTip, nofit: true });
  const tipR = node(wingR, 'tipR', { x: 0.86, part: K.wingTip, nofit: true });
  const legL = node(torso, 'legL', { x: -0.25, y: -0.42, part: K.leg });
  const legR = node(torso, 'legR', { x: 0.25, y: -0.42, part: K.leg });
  return { root, geos: g, nodes: { hip: torso, torso, head, wingL, wingR, tipL, tipR, legL, legR } };
}

// ---------------------------------------------------------------------------
// TROLL — violet elite. A-stance with a real knee, one oversized arm, and a
// head carried FORWARD of the chest so the face is the leading edge.
// ---------------------------------------------------------------------------
function buildTroll(def, K) {
  const P = def.palette;
  const g = {};
  g[K.leg] = weld([
    // thigh 1.6x the calf, knee break at ~0.45 body height, foot forward
    { g: taper(0.92, 0.66, 6), s: [0.82, 0.78, 0.84], p: [0, -0.38, 0.06], c: P.skin },
    { g: sph(1), s: [0.64, 0.52, 0.66], p: [0, -0.82, 0.12], c: P.skinDark },
    { g: taper(0.70, 0.74, 6), s: [0.51, 0.66, 0.53], p: [0, -1.22, 0.00], c: P.skin },
    { g: box(), s: [0.64, 0.26, 0.98], p: [0, -1.62, 0.22], c: P.skinDark },
    { g: cone(4), s: [0.15, 0.20, 0.15], r: [Math.PI / 2 + 0.3, 0, 0], p: [-0.19, -1.68, 0.66], c: P.bone },
    { g: cone(4), s: [0.15, 0.20, 0.15], r: [Math.PI / 2 + 0.3, 0, 0], p: [0.19, -1.68, 0.66], c: P.bone },
  ]);
  g[K.torso] = weld([
    // a heavy gut mass bridges the hip and the chest: one continuous blob
    { g: sph(1), s: [1.64, 1.10, 1.34], p: [0, -0.06, 0.08], c: P.skin },
    { g: box(), s: [1.58, 0.30, 1.24], p: [0, 0.22, 0], c: P.cloth },
    { g: sph(1), s: [1.70, 1.50, 1.44], p: [0, 0.70, 0.14], c: P.skin },
    { g: sph(1), s: [1.30, 1.04, 0.96], p: [0, 0.52, 0.66], c: P.belly },
    { g: taper(1.0, 0.72, 6), s: [1.86, 1.14, 1.38], p: [0, 1.44, -0.10], c: P.skin },
    // the hump is the gesture, but it sits BEHIND and BELOW the head. Wave B
    // had it topping out above the skull, which turned the elite into a
    // mushroom with a face tucked underneath the cap.
    { g: sph(1), s: [1.18, 0.70, 1.10], p: [0, 1.68, -0.80], c: P.skinDark },
    { g: cone(4), s: [0.32, 0.50, 0.32], r: [-0.5, 0, 0.3], p: [-0.48, 2.00, -0.86], c: P.boneDark },
    { g: cone(4), s: [0.28, 0.42, 0.28], r: [-0.5, 0, -0.2], p: [0.40, 2.04, -0.80], c: P.boneDark },
    { g: cone(4), s: [0.24, 0.34, 0.24], r: [-0.6, 0, 0.1], p: [0.00, 1.92, -1.12], c: P.boneDark },
    // ASYMMETRY: the right shoulder is a bigger, higher slab than the left
    { g: taper(0.6, 1.0, 6), s: [1.10, 0.62, 1.06], r: [0, 0, 0.34], p: [-1.02, 1.66, 0.02], c: P.skinDark },
    { g: taper(0.6, 1.0, 6), s: [1.42, 0.80, 1.26], r: [0, 0, -0.30], p: [1.18, 1.80, 0.02], c: P.skinDark },
    { g: box(), s: [0.36, 0.20, 1.14], p: [0, 0.44, 0], r: [0, 0, 0.42], c: P.clothDark },
    { g: cone(4), s: [0.24, 0.36, 0.24], r: [0.3, 0, 0.8], p: [-1.30, 1.94, 0.02], c: P.bone },
    { g: cone(4), s: [0.30, 0.48, 0.30], r: [0.3, 0, -0.8], p: [1.56, 2.14, 0.02], c: P.bone },
  ]);
  // HEAD. Grown ~35% and re-massed around the JAW: a troll is a lower jaw with
  // a creature attached. Tiny hot eyes deep under a shelf brow, a gaping maw
  // with an underbite of tusks — the wave-B version had a smooth pumpkin here.
  g[K.head] = weld([
    { g: sph(1), s: [1.10, 0.94, 1.02], p: [0, 0.20, 0], c: P.skin },
    // brow shelf, thrown well forward: it puts the eyes in permanent shadow
    { g: box(), s: [1.14, 0.26, 0.46], p: [0, 0.46, 0.20], r: [0.26, 0, 0], c: P.skin },
    { g: box(), s: [0.28, 0.22, 0.34], p: [0, 0.54, 0.30], r: [0.26, 0, 0], c: P.skinDark },
    // the jaw, wider than the skull and hung low
    { g: taper(0.78, 1.05, 4), s: [1.14, 0.70, 0.86], p: [0, -0.34, 0.24], c: P.belly },
    { g: box(), s: [0.90, 0.20, 0.60], p: [0, -0.66, 0.26], c: P.skinDark },
    // warty ridges over the cranium so the top of the head is not a balloon
    { g: sph(0), s: [0.30, 0.20, 0.30], p: [-0.36, 0.62, -0.10], c: P.skinDark },
    { g: sph(0), s: [0.26, 0.18, 0.26], p: [0.30, 0.66, -0.16], c: P.skinDark },
    { g: cone(4), s: [0.18, 0.44, 0.34], r: [0.4, 0, 1.15], p: [-0.58, 0.28, -0.12], c: P.skin },
    { g: cone(4), s: [0.18, 0.44, 0.34], r: [0.4, 0, -1.15], p: [0.58, 0.28, -0.12], c: P.skin },
    ...face(P, {
      x: 0.27, y: 0.21, z: 0.62, r: 0.165, slant: 0.36,
      eyeCol: P.eye, eyeW: 1.7, eyeH: 1.05,
      sockW: 2.65, sockH: 2.10, browY: 1.40, browW: 2.45, browH: 0.72, browAng: 0.52,
      mouth: { y: -0.36, z: 0.66, w: 0.86, h: 0.24, drop: 0.26, teeth: 4, fangs: 3, tongue: 1, tusks: 0.60, tuskLean: 0.20, tuskX: 0.52, tuskY: 0.40 },
    }),
  ]);
  g[K.arm] = weld([
    { g: taper(1.0, 0.72, 6), s: [0.74, 0.98, 0.74], p: [0, -0.49, 0], c: P.skin },
    { g: sph(1), s: [0.66, 0.56, 0.66], p: [0, -1.00, 0.04], c: P.skinDark },
    { g: taper(0.8, 0.86, 6), s: [0.62, 0.94, 0.62], p: [0, -1.46, 0.06], c: P.skin },
    { g: sph(1), s: [0.76, 0.66, 0.76], p: [0, -2.02, 0.10], c: P.skinDark },
    { g: box(), s: [0.26, 0.22, 0.46], p: [-0.21, -2.14, 0.28], c: P.skinDark },
    { g: box(), s: [0.26, 0.22, 0.46], p: [0.21, -2.14, 0.28], c: P.skinDark },
  ]);

  const root = new THREE.Object3D();
  const n = humanoid(root, {
    hipY: 1.90, legX: 0.68, stance: 0.20, lean: 0.46, headScale: 1.42,
    torso: K.torso, leg: K.leg, arm: K.arm,
    head: K.head, headY: 2.02, headZ: 1.00, headLevel: 0.80, headTilt: 0.42,
    armX: 1.18, armY: 1.52,
  });
  n.armL.rotation.set(0.34, 0, 0.34);
  n.armR.rotation.set(0.22, 0, -0.26);
  n.armR.scale.setScalar(1.24);      // the oversized arm — no bilateral machine
  return { root, geos: g, nodes: n };
}

// ---------------------------------------------------------------------------
// WARLORD — the boss. WAVE C: a complete redesign.
// ---------------------------------------------------------------------------
/**
 * The wave-B warlord scored as "a Gundam": black and dark-red hard-edged box
 * armour, rectangular pedestal boots, flat-black shoulder panels, median V25
 * with a 10th percentile of 3 (the darkest object in the game against a
 * V22 floor), 305 px tall — 2.3x a tower — and wide enough to occlude two
 * build plots and the tower it was attacking. Four separate faults, all fixed
 * here by construction rather than by tuning:
 *
 *  1. ORGANIC, NOT PANELLED. There is no box in the silhouette any more. The
 *     mass is spheres and tapers: a barrel chest, a gut, round shoulders,
 *     haunched thighs and splayed three-toed feet with bone claws. The only
 *     straight lines left are the belt and the axe.
 *  2. ORCISH. It is unmistakably the same species as the orc and the
 *     shieldbearer — rust hide, violet plate, gold trim, cream bone — scaled up
 *     and given a bone-horned skullcap, a shoulder cape of tusks, and a ROARING
 *     open maw with tusks the size of the goblin's forearms. The head is 1.6x
 *     the head it replaced, carried low and forward between the shoulders,
 *     because on a boss the face is the whole point.
 *  3. LIGHTER. Every value is authored up: the hide is the brightest skin in
 *     the roster and the deepest note in the model is the violet plate, not
 *     black. Nothing in the model is authored below the COLOUR LAW's V22.
 *  4. SMALLER. def.height 11.5 -> 8.4, radius 2.9 -> 2.35, and the axe haft is
 *     cut from 4.8 to 2.9 and carried low across the body instead of over the
 *     head, so the weapon no longer sweeps through the tower it is fighting.
 */
function buildWarlord(def, K) {
  const P = def.palette;
  const plate = P.plate ?? P.metal;
  const plateD = P.plateDark ?? P.metalDark;
  const g = {};
  // LEGS: haunches. Thick round thigh, a real knee ball, a shorter shin and a
  // splayed foot with three bone claws — no pedestals.
  g[K.leg] = weld([
    { g: taper(0.96, 0.70, 6), s: [1.06, 1.16, 1.10], p: [0, -0.56, 0.06], c: P.skin },
    { g: sph(1), s: [0.92, 0.80, 0.94], p: [0, -1.16, 0.12], c: P.skinDark },
    { g: taper(0.80, 0.92, 6), s: [0.74, 0.94, 0.78], p: [0, -1.66, 0.02], c: P.skin },
    { g: sph(1), s: [0.86, 0.52, 1.06], p: [0, -2.16, 0.24], c: P.skinDark },
    { g: cone(4), s: [0.26, 0.44, 0.26], r: [Math.PI / 2 + 0.25, 0, 0], p: [-0.30, -2.20, 0.76], c: P.bone },
    { g: cone(4), s: [0.28, 0.48, 0.28], r: [Math.PI / 2 + 0.25, 0, 0], p: [0.02, -2.22, 0.82], c: P.bone },
    { g: cone(4), s: [0.26, 0.44, 0.26], r: [Math.PI / 2 + 0.25, 0, 0], p: [0.34, -2.20, 0.76], c: P.bone },
    // a wrapped violet greave, curved, not a box
    { g: taper(0.94, 0.86, 6), s: [0.80, 0.34, 0.84], p: [0, -1.42, 0.04], c: plate },
    { g: cone(4), s: [0.18, 0.34, 0.18], r: [0.5, 0, 0], p: [0, -1.34, 0.44], c: P.trim },
  ]);
  // TORSO: a barrel chest over a gut and two round shoulder caps. Everything
  // convex; nothing panelled. Wave C's first pass also carried a bone fur
  // mantle and a twelve-piece tusk ring here — at 225 px that resolved as an
  // undifferentiated pile, so the accessory count is cut to one spike per
  // shoulder and the mass budget spent on the head instead. A boss reads by
  // having FEWER, BIGGER shapes than a trash unit, not more.
  g[K.torso] = weld([
    { g: sph(1), s: [1.86, 1.30, 1.46], p: [0, -0.10, 0.06], c: P.skin },        // gut
    { g: sph(1), s: [1.42, 0.90, 1.10], p: [0, -0.22, 0.52], c: P.belly },
    { g: taper(1.06, 1.30, 8), s: [2.14, 1.50, 1.60], p: [0, 1.04, -0.02], c: P.skin }, // chest
    { g: sph(1), s: [1.34, 0.94, 0.98], p: [0, 1.02, 0.74], c: P.belly },        // pecs
    // war paint: two saturated stripes across the chest, the only hard graphic
    { g: box(), s: [0.32, 1.16, 0.62], p: [-0.46, 1.02, 0.78], r: [0, 0, 0.22], c: P.cloth },
    { g: box(), s: [0.32, 1.16, 0.62], p: [0.46, 1.02, 0.78], r: [0, 0, -0.22], c: P.cloth },
    // belt + gold boss
    { g: taper(1.0, 1.02, 8), s: [1.78, 0.34, 1.42], p: [0, 0.30, 0], c: plate },
    { g: sph(0), s: [0.62, 0.58, 0.34], p: [0, 0.30, 0.76], c: P.trim },
    { g: cone(4), s: [0.30, 0.44, 0.22], r: [Math.PI, 0, 0], p: [0, 0.02, 0.78], c: P.trim },
    // kilt: a soft flare, not a skirt of plates
    { g: taper(0.94, 1.30, 8), s: [1.72, 0.86, 1.44], p: [0, -0.36, 0], c: P.cloth },
    { g: cone(4), s: [0.40, 0.46, 0.34], r: [Math.PI, 0, 0], p: [-0.56, -0.80, 0.50], c: P.clothDark },
    { g: cone(4), s: [0.40, 0.46, 0.34], r: [Math.PI, 0, 0], p: [0.10, -0.82, 0.62], c: P.clothDark },
    { g: cone(4), s: [0.40, 0.46, 0.34], r: [Math.PI, 0, 0], p: [0.64, -0.80, 0.46], c: P.clothDark },
    // SHOULDERS: two violet caps, low and wide, one bone spike each. They must
    // sit clearly BELOW the jaw or the head stops being the subject.
    { g: sph(1), s: [1.30, 0.96, 1.22], p: [-1.46, 1.16, 0], c: plate },
    { g: sph(1), s: [1.44, 1.06, 1.34], p: [1.56, 1.22, 0], c: plate },
    { g: sph(1), s: [0.86, 0.62, 0.82], p: [-1.50, 1.30, 0.16], c: plateD },
    { g: sph(1), s: [0.94, 0.70, 0.90], p: [1.60, 1.38, 0.16], c: plateD },
    { g: cone(4), s: [0.30, 0.86, 0.30], r: [0.18, 0, 1.05], p: [-2.16, 1.44, 0.06], c: P.bone },
    { g: cone(4), s: [0.33, 0.94, 0.33], r: [0.18, 0, -1.05], p: [2.30, 1.52, 0.06], c: P.bone },
    // a low fur collar, behind and under the jaw — the wave-C croissant of a
    // mantle is gone; this is a rim, not a mass
    { g: taper(1.0, 0.62, 8), s: [2.10, 0.44, 1.60], p: [0, 1.62, -0.24], c: P.boneDark },
    { g: cyl(6), s: [0.80, 0.56, 0.80], p: [0, 1.72, 0.06], c: P.skinDark },
  ]);
  // HEAD: the point of the whole model, and now the largest single mass on it.
  // Bone skullcap, two huge sweeping horns clear of the shoulders, a jaw wider
  // than the cranium and a roaring maw with a red throat.
  g[K.head] = weld([
    { g: sph(1), s: [1.34, 1.16, 1.24], p: [0, 0.16, 0], c: P.skin },
    { g: box(), s: [1.32, 0.26, 0.52], p: [0, 0.48, 0.26], r: [0.26, 0, 0], c: P.skin },
    { g: taper(0.80, 1.06, 4), s: [1.40, 0.92, 1.06], p: [0, -0.46, 0.28], c: P.skin },   // jaw
    { g: box(), s: [1.06, 0.26, 0.70], p: [0, -0.88, 0.30], c: P.skinDark },
    // bone skullcap, pushed back so there is bare hide above the brow
    { g: taper(0.80, 1.04, 8), s: [1.16, 0.42, 1.12], p: [0, 0.66, -0.20], c: P.boneDark },
    { g: box(), s: [1.10, 0.14, 0.40], p: [0, 0.52, 0.30], c: P.trim },
    // THE HORNS. Two segments each so they curve, and long enough to be the
    // widest thing on the model — this is the 40 px blob test for a boss.
    ...[-1, 1].flatMap((sd) => ([
      { g: taper(0.40, 1.0, 5), s: [0.62, 1.20, 0.64], r: [0.14, 0, sd * 0.80], p: [sd * 0.98, 0.72, -0.08], c: P.bone },
      { g: taper(0.16, 0.92, 5), s: [0.52, 1.06, 0.54], r: [0.30, 0, sd * 1.70], p: [sd * 1.64, 1.44, -0.20], c: P.boneDark },
      { g: cyl(6), s: [0.34, 0.16, 0.34], r: [0, 0, sd * 0.86], p: [sd * 0.86, 0.52, -0.04], c: P.trim },
    ])),
    ...face(P, {
      x: 0.32, y: 0.22, z: 0.76, r: 0.215, slant: 0.34,
      eyeCol: P.eye, eyeW: 2.05, eyeH: 1.40,
      sockW: 2.55, sockH: 2.10, browY: 1.42, browW: 2.40, browH: 0.68, browAng: 0.50,
      mouth: { y: -0.46, z: 0.86, w: 0.96, h: 0.30, drop: 0.24, teeth: 4, fangs: 3, tongue: 1, tusks: 0.62, tuskLean: 0.26, tuskX: 0.52, tuskY: 0.38 },
    }),
  ]);
  g[K.arm] = weld([
    { g: taper(1.0, 0.76, 6), s: [1.06, 1.16, 1.06], p: [0, -0.58, 0], c: P.skin },
    { g: sph(1), s: [0.96, 0.82, 0.96], p: [0, -1.16, 0.04], c: P.skinDark },
    { g: taper(0.84, 0.86, 6), s: [0.86, 1.02, 0.86], p: [0, -1.70, 0.06], c: P.skin },
    // a wrapped violet vambrace with a gold band — curved, not a box
    { g: taper(0.94, 0.90, 6), s: [0.90, 0.44, 0.92], p: [0, -1.94, 0.04], c: plate },
    { g: cyl(6), s: [0.94, 0.12, 0.94], p: [0, -2.14, 0.04], c: P.trim },
    { g: sph(1), s: [0.86, 0.76, 0.86], p: [0, -2.36, 0.10], c: P.skinDark },
  ]);
  // AXE: cut from a 4.8-unit haft to 2.4 and carried LOW at the hip. A boss
  // that occludes the tower it is attacking is unreadable however good the
  // model is, and the wave-C first pass still swept the blade past the skull.
  g[K.weapon] = weld([
    { g: cyl(8), s: [0.26, 2.40, 0.26], p: [0, 0.40, 0], c: P.cloth },
    { g: cyl(6), s: [0.34, 0.22, 0.34], p: [0, -0.66, 0], c: P.trim },
    { g: cyl(6), s: [0.42, 0.48, 0.42], p: [0, 1.40, 0], c: plateD },
    { g: taper(1.0, 0.24, 4), s: [1.42, 1.24, 0.28], r: [0, 0, -0.10], p: [0.58, 1.52, 0], c: P.metal },
    { g: taper(1.0, 0.28, 4), s: [1.00, 0.88, 0.22], r: [0, 0, -0.10], p: [0.46, 1.50, 0.06], c: P.trim },
    { g: cone(4), s: [0.24, 0.52, 0.24], p: [0, 1.82, 0], c: P.bone },
  ]);
  g[K.glow] = weld([{ g: sph(0), s: 1.0, c: P.glow }]);

  const root = new THREE.Object3D();
  const n = humanoid(root, {
    hipY: 2.62, legX: 0.98, stance: 0.20, lean: 0.30,
    torso: K.torso, leg: K.leg, arm: K.arm,
    head: K.head, headY: 2.34, headZ: 0.50, headLevel: 0.78, headTilt: 0.40, headScale: 1.30,
    armX: 1.74, armY: 1.18,
  });
  n.armR.rotation.set(-0.24, 0, -0.40);
  n.armL.rotation.set(0.30, 0, 0.42);
  n.armR.scale.setScalar(1.10);
  // canted down and across the body, not raised over the head
  n.weapon = node(n.armR, 'weapon', { y: -2.34, rx: -0.85, rz: 1.35, part: K.weapon, nofit: true });
  // two hot pips sat inside the painted eyes: the only genuine emissive on the
  // model, so the boss's stare is the brightest thing on it (COLOUR LAW §4).
  n.eyeL = node(n.head, 'eyeL', { x: -0.32, y: 0.20, z: 0.80, s: 0.19, part: K.glow, nofit: true });
  n.eyeR = node(n.head, 'eyeR', { x: 0.32, y: 0.20, z: 0.80, s: 0.19, part: K.glow, nofit: true });
  return { root, geos: g, nodes: n };
}

// ---------------------------------------------------------------------------

const BUILDERS = {
  goblin: buildGoblin,
  orc: buildOrc,
  shieldbearer: buildShieldbearer,
  wolf: buildWolf,
  shaman: buildShaman,
  harpy: buildHarpy,
  troll: buildTroll,
  warlord: buildWarlord,
};

const _box = new THREE.Box3();
const _tmpBox = new THREE.Box3();

/**
 * Build the shared prototype for one enemy type.
 *
 * @returns {{proto:THREE.Object3D, geos:Object<string,THREE.BufferGeometry>,
 *            keys:string[], emissiveKeys:Set<string>, fitScale:number}}
 */
export function buildProto(typeId) {
  const def = enemyDef(typeId);
  const K = {
    torso: `${typeId}:torso`, head: `${typeId}:head`, leg: `${typeId}:leg`,
    arm: `${typeId}:arm`, weapon: `${typeId}:weapon`, shield: `${typeId}:shield`,
    wing: `${typeId}:wing`, wingTip: `${typeId}:wingTip`, glow: `${typeId}:glow`,
  };
  const built = (BUILDERS[typeId] ?? buildGoblin)(def, K);

  // --- measure the rest pose and rescale to the contract height -------------
  built.root.updateMatrixWorld(true);
  _box.makeEmpty();
  built.root.traverse((o) => {
    const key = o.userData.part;
    if (!key || o.userData.nofit) return;
    const geo = built.geos[key];
    if (!geo?.boundingBox) return;
    _tmpBox.copy(geo.boundingBox).applyMatrix4(o.matrixWorld);
    _box.union(_tmpBox);
  });
  const rawH = Math.max(1e-3, _box.max.y - _box.min.y);
  const fitScale = def.height / rawH;

  // --- presentation chain (see the tilt note at the top of this file) -------
  const proto = new THREE.Object3D();
  proto.name = 'e';
  const tilt = new THREE.Object3D(); tilt.name = 'tilt'; proto.add(tilt);
  const face_ = new THREE.Object3D(); face_.name = 'face'; tilt.add(face_);
  const fit = new THREE.Object3D(); fit.name = 'fit'; face_.add(fit);
  fit.scale.setScalar(fitScale);
  fit.position.y = -_box.min.y * fitScale;
  fit.add(built.root);
  built.root.name = 'body';

  const keys = Object.keys(built.geos);
  return { proto, geos: built.geos, keys, fitScale, footprint: _box.clone() };
}

export { BUILDERS };
