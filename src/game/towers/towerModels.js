import { HEX, inkOf } from '../../core/Palette.js';
import { TAU } from '../../core/MathUtils.js';
import {
  prims, torus, Builder, drum, merlons, corbel, roof, banner, flagpole,
  figure, doorway, buttress, planks, wheel, rivetBand,
} from './geom.js';

/**
 * TWENTY AUTHORED TOWER SILHOUETTES — 4 families x (3 tiers + 2 tier-4 specs).
 *
 * OWNER: tower agent.
 *
 * ROUND 2. Round 1 shipped twenty real models and lost the blind A/B anyway,
 * for three measurable reasons. All three are structural and all three are
 * fixed here:
 *
 *  1. SHAPE. Every family was 19-27% under the contract's minimum width while
 *     sitting at the top of the height band — a 0.58 width:height aspect
 *     against the 1.07 measured off kr-11's archer tower (102 px wide x 95 px
 *     tall). Kingdom Rush towers are WIDER THAN TALL; ours were chess pieces.
 *     Every footprint below is ~1.35x wider and every height is pulled back to
 *     mid-band, landing 0.85-1.05.
 *
 *  2. VALUE. Median V over the tower bodies measured 25-50 with a p10 of 1-10,
 *     i.e. large near-black areas, against kr-11's median 48-56 / p10 22-34.
 *     Bible §2.2 wants gameplay-critical elements to BREAK the terrain band
 *     UPWARD and §3.2 forbids black shadow. The ramp below therefore has no
 *     dark masonry value at all: the darkest colour ever applied to a whole
 *     face is `stoneShade` (#A89B8E, V 66) and the shader's own shadow does
 *     the rest. Deep values survive only in crevice-width slivers.
 *
 *  3. TIER AND FAMILY READ. Bible §8.2 wants each upgrade to "visibly rebuild
 *     the tower model" and §4.2 wants each family nameable from a 40 px blob.
 *     Round 1 changed hats. Round 2 changes PRIMARY MASS:
 *       archer    T1 one storey -> T2 two stepped storeys -> T3 pointed roof
 *       barracks  T1 open ring  -> T2 gabled hall         -> T3 domed keep
 *       mage      T1 crystal drum -> T2 drum + column     -> T3 clawed crown
 *       artillery T1 sunk mortar -> T2 wheeled twin gun   -> T3 Big Bertha
 *     and the four families no longer share a construction: only the archer
 *     is a crenellated column, only the barracks is domed, only the mage has
 *     a crystal floating clear of its roofline, only the artillery is wheeled.
 *
 *  4. DETAIL DENSITY. kr-11's archer tower resolves into about six large
 *     shapes. Round 1 stacked 40+ sub-forms of 3-5 px each, which aliased into
 *     noise and cost draw calls. Merlon counts are 5-7 (was 8-14) and larger,
 *     rivet bands and rope details are gone, and the rubble skirt is 4-5 big
 *     chunks welded into the plinth silhouette rather than a ring of gravel.
 *
 * OUTPUT SHAPE — a model is a small set of merged buffers, not a scene graph:
 *   body    static masonry, one merged buffer, casts the shadow
 *   head    the part that turns to face the target, merged (omitted entirely
 *           when nothing aims — an idle figure is baked into `body`, because a
 *           part that only breathes is not worth a draw call)
 *   shooter the element that draws/recoils/thrusts on fire, merged
 *   glow    emissive crystal / coil / core, merged, its own material — only
 *           where the effect needs bloom. Artillery embers are baked into the
 *           body as hot vertex colour instead, which is a draw call saved.
 *   banner  cloth that waves, merged
 * MEASURED draw cost, round 2 (each `tower-family` capture minus the `empty`
 * baseline, 5 towers per capture, so these are per-tower):
 *     archer 3.6   artillery 4.0   mage 5.6   barracks 2 (+ its soldiers,
 *                                              which belong to the units lane)
 * Round 1's header claimed "at most five draw calls for the most elaborate
 * tower" while a 16-tower board measured 12-15 per tower once the barracks
 * garrison was counted. The numbers above are what the harness actually
 * reports; the barracks figure excludes its three UnitSystem soldiers, which
 * cost roughly 11 draws each and are not this lane's to spend.
 */

// --------------------------------------------------------------- palette map
// Every value resolves to src/core/Palette.js. `inkOf` is the bible's own ink
// rule (§3.3) and is the sanctioned way to get a deeper, more saturated
// version of a palette colour rather than inventing hex.
const C = {
  // MASONRY. Note where this ramp STARTS. There is no dark stone: `stoneShade`
  // at V 66 is the floor, and it is only used at wall feet and in recesses.
  // A tower is supposed to be among the LIGHTEST masses in the frame.
  stoneCrease: inkOf(HEX.buildPlot, 0.62),  // ~V 50 — crevices only, never a face
  stoneShade: HEX.boneShadow,        // A89B8E — darkest whole-face value
  stoneMid: HEX.buildPlot,           // C0AB94
  stone: HEX.uiTextDim,              // D5CB92
  stoneLit: HEX.boneCream,           // E6DCC0
  stoneHi: HEX.uiTextCream,          // E8E4C8
  stonePale: HEX.uiParchment,        // FFEFB4
  stoneCut: HEX.stoneCut,
  moss: HEX.stoneMoss,

  // TIMBER. Same discipline: the old `woodDeep` was #28211D (V 16) and was
  // being used for whole barrel staves and plank decks. Everything moved up a
  // stop; the deepest value is a warm brown around V 30.
  woodCrease: inkOf(HEX.uiWoodLight, 0.5),  // ~V 30
  woodDark: HEX.uiWoodMid,           // 624224
  woodMid: HEX.uiWoodLight,          // 6B512F
  wood: HEX.dirtRim,                 // 8F5724
  woodLit: HEX.dirtDark,             // CC9725
  woodWarm: HEX.sand,                // E6CF92
  // Doorways were pure-black holes (V < 10). §3.2: shadow is never black.
  doorDark: inkOf(HEX.uiWoodMid, 0.62),
  doorLit: HEX.uiWoodLight,

  ironCrease: HEX.rockCold,          // 40474B — slivers only
  ironDark: HEX.uiSteelDark,         // 5D5958 — darkest iron face
  iron: HEX.rock,                    // A69E9E
  steel: HEX.uiSteel,                // B9BDBD
  steelHi: HEX.allyCream,            // E8E4C8

  goldDark: HEX.uiGoldDark,
  gold: HEX.uiGold,
  goldLit: HEX.uiGoldLight,
  goldHot: HEX.uiGoldBright,

  // FAMILY ACCENTS (§4.2) — present from TIER ONE, never a tier-3 unlock.
  blueDeep: inkOf(HEX.allyBlue, 0.62),
  blue: HEX.allyBlue,
  blueLit: HEX.skyFill,
  cream: HEX.allyCream,
  creamDim: HEX.uiTextDim,

  skin: HEX.pigPink,
  skinDark: HEX.pigPinkDark,

  arcaneDeep: HEX.demonViolet,
  arcaneMid: HEX.demonMagenta,
  arcane: HEX.magicArcane,
  arcaneHot: HEX.magicViolet,

  emberDeep: inkOf(HEX.fireEdge, 0.7),
  emberDark: HEX.fireEdge,
  ember: HEX.fireMid,
  emberLit: HEX.fireYellow,
  emberHot: HEX.fireCore,

  leafDark: HEX.hedgeDark,
  leaf: HEX.hedgeLight,
  leafHi: HEX.grassJungleHi,
  thatchDark: HEX.uiGoldDark,
  thatch: HEX.dirtDark,
  thatchHi: HEX.sand,

  sparkDeep: HEX.waterDeep,
  spark: HEX.lightning,
  sparkHot: HEX.snow,

  // Roofs are the one place a saturated mid value belongs: they cap a light
  // stone body and give the silhouette its hat. Steel-blue, because §4.2 fixes
  // the archer/militia accent as "steel-blue + white" and a roof is the
  // largest surface available to carry it.
  slateDeep: inkOf(HEX.allyBlue, 0.62),
  slate: HEX.allyBlue,               // 2E6DB4
  slateLit: HEX.skyFill,             // 7FA8C8

  tileDark: HEX.enemyRedDark,
  tile: HEX.uiRed,
  tileLit: HEX.fireMid,
};

/**
 * Plant a flagpole in the BODY buffer but put its cloth in a separate BANNER
 * buffer whose origin sits at the pole head. The barracks family's silhouette
 * gesture is the flag (bible §4.2) and a flag that never moves reads as a
 * painted decal, so the cloth has to be its own transformable part.
 * @returns {{top:number, banner:{pos:number[],yaw:number}}}
 */
function hangFlag(bodyB, flagB, o) {
  const G = prims();
  const {
    x = 0, y = 0, z = 0, yaw = 0, h = 2.2, poleColor = C.woodMid,
    cloth, clothDark, trim, crest, crestColor, bw = 0.8, bh = 0.72, drop = 0.3,
    side = 1,
  } = o;
  bodyB.push({ pos: [x, y, z], rot: yaw });
  bodyB.add(G.cyl6, { pos: [0, h * 0.5, 0], scale: [0.065, h, 0.065] }, { base: poleColor, top: C.woodWarm, y0: y, y1: y + h });
  bodyB.add(G.cyl8, { pos: [0, 0.11, 0], scale: [0.2, 0.22, 0.2] }, { base: C.stoneMid, top: C.stonePale });
  bodyB.add(G.cone6, { pos: [0, h + 0.24, 0], scale: [0.075, 0.34, 0.075] }, { base: trim ?? C.gold });
  bodyB.pop();

  // `side` lets a flag hang to the LEFT of its pole. The scene key comes from
  // upper-left-and-behind, so anything mounted on a tower's +Z face sits in
  // the building's own shadow; swinging the cloth out to -X puts it back in
  // the light and clear of the keep that was occluding it.
  flagB.push({ pos: [side * bw * 0.52, 0, 0] });
  banner(flagB, { w: bw, h: bh, cloth, clothDark, trim, crest, crestColor, fold: 0.16, bar: true, barColor: trim });
  flagB.pop();

  return { top: y + h + 0.45, banner: { pos: [x, y + h - drop, z], yaw } };
}

/**
 * Garrison figure scale. `figure()` is authored ~0.9 units tall at scale 1.
 * Round 1 used 1.34 (~1.2 units) and the archers were then hidden behind their
 * own parapet; in kr-11 two full helmeted heads and both bows sit clearly
 * above the wall line. 1.52 puts an occupant at ~1.37 units — still visibly
 * smaller than a 1.9-2.3 unit field soldier, but with head, shoulders and bow
 * clearing a 0.44-unit merlon by better than 0.5 units.
 */
const GARRISON = 1.52;

/** Family accent, held constant across every tier (§4.2). */
export const FAMILY_ACCENT = {
  archer: HEX.allyBlue,
  barracks: HEX.allyCream,
  mage: HEX.magicArcane,
  artillery: HEX.fireMid,
};

// ---------------------------------------------------------------- assembly
class Model {
  constructor(key) {
    this.key = key;
    this.height = 4.5;
    this.body = null;
    this.head = null;      // { geo, y, mode:'aim'|'idle' }
    this.shooter = null;   // { geo, pos, mode }
    this.glow = null;      // { geo, pos, color, emissive, mode, parent }
    this.banner = null;    // { geo, pos, mode:'wave' }
    this.muzzle = { r: 0.8, y: 3.0 };
    this.hitR = 2.2;
  }
  dispose() {
    this.body?.dispose();
    this.head?.geo.dispose();
    this.shooter?.geo.dispose();
    this.glow?.geo.dispose();
    this.banner?.geo.dispose();
  }
}

/**
 * The shared foundation every family stands on: a wide battered plinth with
 * four or five BIG boulders welded into its skirt. Round 1 ringed each tower
 * with 8-12 pebbles that were 3 px on screen; this is the same read at a
 * quarter of the triangles and it is what makes the footprint measure wide.
 */
function plinth(b, o) {
  const { r = 2.2, h = 0.52, sides = 8, rocks = 3, phase = 0.5 } = o;
  const G = prims();
  // Boulders are SUNK and DARKER than the plinth they lean on, so they merge
  // into one contact mass instead of reading as loose white pebbles ringed by
  // their own ink lines.
  for (let i = 0; i < rocks; i++) {
    const a = phase + (i / rocks) * TAU;
    const s = 0.58 + (i % 3) * 0.08;
    b.add(G.dode, {
      pos: [Math.sin(a) * r * 0.9, h * 0.02, Math.cos(a) * r * 0.9],
      rot: [i * 0.6, a, i * 0.35], scale: [s, s * 0.52, s * 0.86],
    }, { base: C.stoneCrease, top: C.stoneMid, y0: 0, y1: h });
  }
  drum(b, { y0: 0, h, r0: r, r1: r * 0.9, sides, base: C.stoneShade, top: C.stone });
  drum(b, { y0: h, h: 0.2, r0: r * 0.87, r1: r * 0.83, sides, base: C.stoneMid, top: C.stoneLit });
  return h + 0.2;
}

/** A painted shield plaque — how a family shows its accent at tier one. */
function shieldBoss(b, o) {
  const G = prims();
  const { x = 0, y = 0, z = 0, s = 0.5, face, edge = C.gold, mark = C.cream } = o;
  b.push({ pos: [x, y, z] });
  b.add(G.cyl6, { pos: [0, 0, 0], rot: [Math.PI / 2, 0, 0], scale: [s * 1.12, 0.09, s * 1.22] }, { base: edge, top: C.goldLit, y0: y - s, y1: y + s });
  b.add(G.cyl6, { pos: [0, 0, 0.07], rot: [Math.PI / 2, 0, 0], scale: [s * 0.92, 0.08, s * 1.0] }, { base: face, top: face, y0: y - s, y1: y + s });
  b.add(G.box, { pos: [0, -s * 0.06, 0.13], scale: [s * 0.24, s * 1.06, 0.07] }, { base: mark });
  b.add(G.box, { pos: [0, s * 0.24, 0.13], scale: [s * 0.86, s * 0.24, 0.07] }, { base: mark });
  b.pop();
}

/**
 * @param {'archer'|'barracks'|'mage'|'artillery'} family
 * @param {number} tier 0..3 (3 = specialisation)
 * @param {string|null} spec specialisation id at tier 3
 */
export function buildTowerModel(family, tier, spec = null) {
  const key = `${family}:${tier}:${tier >= 3 ? spec ?? '-' : '-'}`;
  switch (family) {
    case 'archer': return tier < 3 ? archerTower(key, tier)
      : (spec === 'ranger' ? rangerHideout(key) : musketeerGarrison(key));
    case 'barracks': return tier < 3 ? barracksHall(key, tier)
      : (spec === 'barbarian' ? meadHall(key) : holyOrder(key));
    case 'mage': return tier < 3 ? mageTower(key, tier)
      : (spec === 'sorcerer' ? sorcererMage(key) : arcaneWizard(key));
    case 'artillery': return tier < 3 ? bombard(key, tier)
      : (spec === 'necromancer' ? teslaCoil(key) : dwaarp(key));
    default: return archerTower(key, 0);
  }
}

// ===========================================================================
// ARCHER — a TAPERED crenellated column. Widest at the ground, narrowest at
// the top, no flaring crown. That monotone taper is the whole family tell and
// it is what stops the archer colliding with the mage and the barracks, both
// of which round 1 built out of the same drum-plus-flared-cream-crown kit.
// Tier changes the number of STOREYS and then the crown outline.
// ===========================================================================
function archerTower(key, tier) {
  const G = prims();
  const m = new Model(key);
  const S = [
    // r0/r1 = shaft foot / shaft head. Plinth is always the widest row, and
    // 2.15-2.35 puts the measured footprint at 99-108 px (CONTRACT 5a: 95-130).
    { pR: 2.15, pH: 0.52, r0: 1.98, r1: 1.62, top1: 2.62, merl: 6, mh: 0.50, storeys: 1, gR: 0.92 },
    { pR: 2.25, pH: 0.55, r0: 2.08, r1: 1.84, top1: 2.45, merl: 6, mh: 0.42, storeys: 2, gR: 1.46 },
    { pR: 2.35, pH: 0.58, r0: 2.18, r1: 1.94, top1: 2.50, merl: 7, mh: 0.44, storeys: 2, gR: 1.54 },
  ][tier];

  const b = new Builder();
  const py = plinth(b, { r: S.pR, h: S.pH, sides: 8, rocks: 4 });

  // --- first storey ----------------------------------------------------
  drum(b, {
    y0: py, h: S.top1 - py, r0: S.r0, r1: S.r1, sides: 8,
    base: C.stoneMid, top: C.stonePale, courses: 2, courseInset: 0.045,
  });
  // Four BIG quoins, not eight small ones. At 100 px on screen an 0.17-wide
  // pilaster is 4 px and aliases; 0.34 is 8 px and reads as masonry.
  const sh = S.top1 - py;
  const batter = Math.atan2(S.r0 - S.r1, sh);
  b.ring(4, (S.r0 + S.r1) * 0.5, py + sh * 0.5, () => {
    b.add(G.box, { pos: [0, 0, 0.06], rot: [-batter, 0, 0], scale: [0.34, sh - 0.1, 0.14] },
      { base: C.stone, top: C.stonePale, y0: py, y1: S.top1 });
  }, Math.PI / 4);

  doorway(b, {
    y: py, z: S.r0 * 0.95, w: 0.7, h: 1.0, depth: 0.34,
    stone: C.stoneLit, stoneLit: C.stonePale, door: C.doorDark, doorLit: C.doorLit,
  });
  // THE ACCENT AT TIER ONE (§4.2). A steel-blue shield on the front face of
  // every archer tower, at every tier. Round 1 shipped grey towers whose only
  // blue was a tier-3 roof, and the family was unidentifiable until then.
  shieldBoss(b, { x: 0, y: py + 1.42, z: S.r1 + 0.16, s: 0.46, face: C.blue, mark: C.cream });

  // --- deck one ---------------------------------------------------------
  corbel(b, { y: S.top1, h: 0.2, r0: S.r1, r1: S.r1 + 0.1, sides: 8, base: C.stoneShade, top: C.stoneMid, brackets: 4 });
  let deckY = S.top1 + 0.2;
  b.add(G.cyl8, { pos: [0, deckY + 0.07, 0], scale: [S.r1 + 0.12, 0.14, S.r1 + 0.12] },
    { base: C.stoneMid, top: C.stonePale, y0: deckY, y1: deckY + 0.14 });
  let parY = deckY + 0.14;
  const merlR = S.r1 - 0.06;
  merlons(b, {
    n: S.merl, r: merlR, y: parY, w: 0.68, h: S.mh, d: 0.36,
    base: C.stoneMid, top: C.stoneLit,
  });
  // Warm timber floor so the eye reads INTO the tower rather than off a disc.
  b.add(G.cyl8, { pos: [0, parY + 0.04, 0], scale: [merlR - 0.3, 0.08, merlR - 0.3] },
    { base: C.woodMid, top: C.woodLit, y0: parY, y1: parY + 0.08 });

  let top = parY + S.mh + 0.1;
  let garrisonY = parY;

  if (S.storeys === 1) {
    // Tier 1 is one storey and an open crenellated top. A single arrow barrel
    // is the only deck dressing — round 1 put a barrel, a quiver, four loose
    // arrows and two pennants up here and it read as static.
    b.add(G.cyl8, { pos: [-0.72, parY + 0.26, -0.58], scale: [0.24, 0.5, 0.24] },
      { base: C.wood, top: C.woodWarm, y0: parY, y1: parY + 0.52 });
    b.push({ pos: [0.82, parY, -0.5], rot: -0.7 });
    top = Math.max(top, parY + flagpole(b, {
      y: 0, h: 1.5, r: 0.055, poleColor: C.woodMid,
      cloth: C.blue, clothDark: C.blueDeep, trim: C.goldLit, bw: 0.8, bh: 0.6, bannerDrop: 0.26,
    }));
    b.pop();
  } else {
    // Tier 2 rebuilds the mass: a projecting timber hoarding at the joint and
    // a SECOND, visibly narrower storey stood on the first. The outline goes
    // from "one battered cylinder" to "a stepped wedding cake".
    const gy = S.top1 - 0.66;
    b.ring(6, S.r1 + 0.2, gy, () => {
      b.add(G.box, { pos: [0, 0.34, 0], scale: [0.82, 0.68, 0.26] },
        { base: C.woodMid, top: C.woodWarm, y0: gy, y1: gy + 0.68 });
      b.add(G.box, { pos: [0, -0.02, 0.08], rot: [0.62, 0, 0], scale: [0.18, 0.46, 0.18] },
        { base: C.woodDark, top: C.wood, y0: gy - 0.24, y1: gy + 0.24 });
    });

    const u0 = parY;
    const uTop = tier === 1 ? 4.02 : 3.62;
    const ur0 = tier === 1 ? 1.32 : 1.40, ur1 = tier === 1 ? 1.18 : 1.26;
    drum(b, { y0: u0, h: uTop - u0, r0: ur0, r1: ur1, sides: 8, base: C.stoneMid, top: C.stonePale, courses: 1 });
    b.ring(4, (ur0 + ur1) * 0.5, u0 + (uTop - u0) * 0.5, () => {
      b.add(G.box, { pos: [0, 0, 0.05], scale: [0.3, uTop - u0 - 0.1, 0.12] },
        { base: C.stone, top: C.stonePale, y0: u0, y1: uTop });
    }, Math.PI / 4);
    // two tall arrow slits, front and back
    for (const sgn of [1, -1]) {
      b.add(G.box, { pos: [0, u0 + (uTop - u0) * 0.55, sgn * (ur1 + 0.02)], scale: [0.18, 0.66, 0.1] },
        { base: C.stoneCrease });
    }

    if (tier === 1) {
      // T2 crown: a second crenellated ring. Still "notched".
      corbel(b, { y: uTop, h: 0.16, r0: ur1, r1: ur1 + 0.1, sides: 8, base: C.stoneShade, top: C.stoneMid, brackets: 4 });
      const d2 = uTop + 0.16;
      b.add(G.cyl8, { pos: [0, d2 + 0.06, 0], scale: [ur1 + 0.12, 0.12, ur1 + 0.12] },
        { base: C.stoneMid, top: C.stonePale, y0: d2, y1: d2 + 0.12 });
      merlons(b, { n: 5, r: ur1 - 0.02, y: d2 + 0.12, w: 0.6, h: 0.44, d: 0.32, base: C.stoneMid, top: C.stoneLit });
      top = d2 + 0.56;
      b.push({ pos: [0, d2 + 0.12, 0], rot: 0.4 });
      top = Math.max(top, d2 + 0.12 + flagpole(b, {
        y: 0, h: 0.6, r: 0.05, poleColor: C.woodMid,
        cloth: C.blue, clothDark: C.blueDeep, trim: C.goldLit, bw: 0.66, bh: 0.5, bannerDrop: 0.2, pennant: true,
      }));
      b.pop();
    } else {
      // T3 crown: the outline changes ENTIRELY — a steep steel-blue conical
      // roof with a gold finial replaces the notched ring, plus four corner
      // pinnacles on the lower deck. Nameable at 40 px purely from outline.
      // The roof radius is barely wider than the turret it caps. A wide cone
      // is a trap at a 53-degree camera: round 1 used r 1.58 over an r 1.26
      // drum and the overhang projected DOWN far enough to swallow the deck,
      // the second storey and the entire garrison — the tower read as a blue
      // table. Front edge screen-Y must stay above the deck's, which means
      // the eave can only clear the wall by about a fifth of a unit.
      roof(b, {
        y: uTop, h: 1.28, r: 1.0, sides: 8, base: C.slate, top: C.slateLit,
        eave: 0.13, eaveColor: C.woodMid, ribs: 4, ribColor: C.cream,
        finial: 0.16, finialColor: C.goldLit,
      });
      top = uTop + 1.28 + 0.45;
      // Pinnacles are STONE with a blue cap. Round 1 made them solid slate and
      // the tier-3 tower became an all-blue mush in which the blue-tunicked
      // archers were invisible: roof, pinnacles, banner and garrison were the
      // same hue and the same value.
      b.ring(4, merlR - 0.12, parY, () => {
        b.add(G.cone6, { pos: [0, 0.52, 0], scale: [0.3, 1.04, 0.3] },
          { base: C.stoneLit, top: C.slate, y0: parY, y1: parY + 1.04, hard: true });
      }, Math.PI / 4);
      // A big front banner slung off the parapet — the family's largest blue.
      b.push({ pos: [0, parY + 0.36, merlR + 0.16] });
      banner(b, {
        w: 1.02, h: 1.34, cloth: C.blue, clothDark: C.blueDeep, trim: C.gold,
        crest: C.cream, crestColor: C.goldLit, fold: 0.1, bar: true, barColor: C.woodMid,
      });
      b.pop();
    }
    garrisonY = parY;
  }

  m.body = b.build(key + ':body');
  m.height = top;

  // --- garrison: the archers turn, the tower does not ------------------
  const hb = new Builder();
  const nBack = tier === 0 ? 1 : 2;
  // FLANKING THE SHOOTER, NOT BEHIND IT. Round 1 put the extra archers at
  // ±2.0-2.45 rad, i.e. on the far side of the tower from the target, where
  // the masonry hides them completely. ±0.95 rad puts them either side of the
  // firing line, clear of the parapet and facing the same way the player is.
  for (let i = 0; i < nBack; i++) {
    const a = (i === 0 ? -1 : 1) * 0.95;
    hb.push({ pos: [Math.sin(a) * S.gR, 0, Math.cos(a) * S.gR], rot: a * 0.6 });
    figure(hb, {
      skin: C.skin, cloth: C.blue, clothDark: C.blueDeep,
      metal: C.steelHi, metalDark: C.ironDark, accent: C.cream,
      weapon: i === 0 ? 'bow' : 'spear', helm: tier >= 1 ? 'kettle' : 'none', scale: GARRISON,
    });
    hb.pop();
  }
  // The lead archer lives in the SAME buffer as the flankers. A separate
  // shooter mesh cost a draw call per tower per pass for one figure's worth of
  // geometry; the yaw now lives on a zero-cost Object3D pivot and the draw
  // pose is applied to the merged mesh in the pivot's local space, so the
  // whole volley leans into the shot together. 16 archer towers on a board
  // save ~80 draws this way.
  hb.push({ pos: [0.05, 0, S.gR + 0.06] });
  figure(hb, {
    skin: C.skin, cloth: C.blue, clothDark: C.blueDeep,
    metal: C.steelHi, metalDark: C.ironDark, accent: tier >= 2 ? C.goldLit : C.cream,
    weapon: tier >= 2 ? 'crossbow' : 'bow', helm: tier >= 1 ? 'kettle' : 'none', scale: GARRISON * 1.05,
  });
  hb.pop();
  m.head = { geo: hb.build(key + ':head'), y: garrisonY + 0.06, mode: 'aim', fire: 'draw' };

  m.muzzle = { r: S.gR + 0.55, y: garrisonY + 0.95 };
  m.hitR = S.pR;
  return m;
}

// --- tier 4a: MUSKETEER GARRISON — slim stem, wide walled gun gallery ------
function musketeerGarrison(key) {
  const G = prims();
  const m = new Model(key);
  const b = new Builder();

  const py = plinth(b, { r: 2.3, h: 0.56, sides: 8, rocks: 5 });
  // A deliberately SLIM stem so the walled gallery above reads as a mushroom —
  // the opposite mass distribution to the base line's monotone taper.
  drum(b, { y0: py, h: 1.7, r0: 1.24, r1: 1.0, sides: 8, base: C.stoneMid, top: C.stonePale, courses: 2 });
  b.ring(4, 1.2, py, () => {
    buttress(b, { h: 1.2, w: 0.46, d: 0.46, base: C.stoneShade, top: C.stoneLit, capColor: C.stonePale });
  }, Math.PI / 4);
  doorway(b, { y: py, z: 1.16, w: 0.6, h: 0.9, depth: 0.34, stone: C.stoneLit, stoneLit: C.stonePale, door: C.doorDark, doorLit: C.doorLit });

  const flareY = py + 1.7;
  corbel(b, { y: flareY, h: 0.48, r0: 1.0, r1: 2.16, sides: 8, base: C.stoneShade, top: C.stoneMid, brackets: 6 });
  const deckY = flareY + 0.48;
  planks(b, { y: deckY, r: 2.22, n: 7, thick: 0.18, base: C.woodMid, top: C.woodWarm });
  const galY = deckY + 0.18;
  // Walled gun gallery: six large panels with big ports, not eight small ones.
  b.ring(6, 2.02, galY, () => {
    b.add(G.box, { pos: [0, 0.44, 0], scale: [1.9, 0.88, 0.3] }, { base: C.stoneLit, top: C.stonePale, y0: galY, y1: galY + 0.88 });
    b.add(G.box, { pos: [0, 0.44, 0.13], scale: [0.62, 0.36, 0.16] }, { base: C.stoneCrease });
    b.add(G.box, { pos: [0, 0.94, 0], scale: [1.98, 0.12, 0.4] }, { base: C.stoneHi, top: C.stonePale, y0: galY + 0.86, y1: galY + 1.06 });
  }, Math.PI / 6);
  const gTop = galY + 1.0;

  drum(b, { y0: gTop, h: 0.5, r0: 1.0, r1: 0.94, sides: 8, base: C.stoneMid, top: C.stonePale });
  roof(b, {
    y: gTop + 0.5, h: 1.5, r: 1.12, sides: 4, rot: Math.PI / 4, base: C.slate, top: C.slateLit,
    eave: 0.16, eaveColor: C.woodMid, ribs: 4, ribColor: C.cream, finial: 0.16, finialColor: C.goldLit,
  });
  shieldBoss(b, { x: 0, y: galY + 0.46, z: 2.2, s: 0.44, face: C.blue, mark: C.cream });
  // one powder keg, not four
  b.add(G.cyl8, { pos: [-1.3, deckY + 0.36, -0.9], scale: [0.3, 0.38, 0.3] }, { base: C.wood, top: C.woodWarm, y0: deckY, y1: deckY + 0.74 });

  m.body = b.build(key + ':body');
  m.height = gTop + 0.5 + 1.5 + 0.5;

  const hb = new Builder();
  for (const a of [-2.15, 2.15]) {
    hb.push({ pos: [Math.sin(a) * 1.5, 0, Math.cos(a) * 1.5], rot: a * 0.5 });
    figure(hb, { skin: C.skin, cloth: C.blue, clothDark: C.blueDeep, metal: C.steel, metalDark: C.ironDark, accent: C.gold, weapon: 'musket', helm: 'kettle', scale: GARRISON });
    hb.pop();
  }
  hb.push({ pos: [0, 0, 1.52] });
  figure(hb, { skin: C.skin, cloth: C.blue, clothDark: C.blueDeep, metal: C.steel, metalDark: C.ironDark, accent: C.goldLit, weapon: 'musket', helm: 'kettle', scale: GARRISON * 1.06 });
  hb.pop();
  m.head = { geo: hb.build(key + ':head'), y: galY + 0.18, mode: 'aim', fire: 'draw' };

  m.muzzle = { r: 2.5, y: galY + 1.05 };
  m.hitR = 2.3;
  return m;
}

// --- tier 4b: RANGER HIDEOUT — timber-and-foliage lodge on posts -----------
function rangerHideout(key) {
  const G = prims();
  const m = new Model(key);
  const b = new Builder();

  const py = plinth(b, { r: 2.25, h: 0.5, sides: 10, rocks: 4 });
  drum(b, { y0: py, h: 0.66, r0: 1.86, r1: 1.72, sides: 10, base: C.stoneMid, top: C.moss, courses: 1 });
  b.ring(5, 1.78, py + 0.66, (i) => {
    b.add(G.ico0, { pos: [0, 0.06, 0], rot: [i * 0.6, i, 0.2], scale: [0.5, 0.22, 0.44] },
      { base: C.leaf, top: C.leafHi, y0: py + 0.6, y1: py + 0.94 });
  });

  // three fat posts carrying the platform
  const posts = [[0, 1.1], [-1.0, -0.55], [1.0, -0.55]];
  for (const [px, pz] of posts) {
    b.add(G.cyl6, { pos: [px, 1.9, pz], rot: [0, 0.4, 0], scale: [0.26, 1.5, 0.26] },
      { base: C.woodMid, top: C.woodWarm, y0: 1.2, y1: 2.6 });
  }
  b.add(G.cyl8, { pos: [0, 2.0, 0], scale: [0.52, 1.6, 0.52] }, { base: C.woodDark, top: C.woodLit, y0: 1.2, y1: 2.7 });

  const deckY = 2.6;
  b.add(G.cyl10, { pos: [0, deckY - 0.1, 0], scale: [2.0, 0.18, 2.0] }, { base: C.woodDark, top: C.woodLit, y0: deckY - 0.24, y1: deckY });
  planks(b, { y: deckY, r: 2.16, n: 7, thick: 0.16, base: C.woodMid, top: C.woodWarm, rot: 0.3 });
  // sharpened log palisade — 8 fat stakes, not 13 thin ones
  b.ring(8, 2.02, deckY + 0.16, (i) => {
    const hh = 0.66 + (i % 2) * 0.14;
    b.add(G.cyl6, { pos: [0, hh * 0.5, 0], scale: [0.2, hh, 0.2] }, { base: C.woodMid, top: C.woodWarm, y0: deckY, y1: deckY + hh });
    b.add(G.cone6, { pos: [0, hh + 0.12, 0], scale: [0.2, 0.26, 0.2] }, { base: C.wood, top: C.thatchHi });
  });

  b.add(G.box, { pos: [-0.1, deckY + 0.6, -0.5], rot: [0, 0.22, 0], scale: [1.8, 1.0, 1.4] },
    { base: C.woodMid, top: C.woodWarm, y0: deckY, y1: deckY + 1.2 });
  roof(b, {
    y: deckY + 1.1, h: 1.2, r: 1.86, sides: 6, rot: 0.22, base: C.thatch, top: C.thatchHi,
    eave: 0.12, eaveColor: C.woodMid,
  });
  const hutTop = deckY + 2.3;

  // three big canopy blobs, not five small ones
  for (const [bx, by, bz, r, h] of [
    [-0.15, hutTop + 0.2, -0.5, 1.34, 0.86],
    [-1.15, hutTop - 0.06, 0.05, 0.9, 0.66],
    [1.05, hutTop + 0.02, -0.1, 0.86, 0.62],
  ]) {
    b.add(G.ico1, { pos: [bx, by, bz], rot: [bx, by, bz], scale: [r, h, r * 0.95] },
      { base: C.leaf, top: C.leafHi, y0: by - h, y1: by + h });
  }
  shieldBoss(b, { x: 0, y: deckY + 0.5, z: 2.1, s: 0.4, face: C.blue, mark: C.cream });

  m.body = b.build(key + ':body');
  m.height = hutTop + 1.1;

  const hb = new Builder();
  for (const a of [-1.05, 1.05]) {
    hb.push({ pos: [Math.sin(a) * 1.1, 0, Math.cos(a) * 1.1], rot: a * 0.5 });
    figure(hb, { skin: C.skin, cloth: C.leaf, clothDark: C.leafDark, metal: C.steel, metalDark: C.iron, accent: C.leafHi, weapon: 'bow', helm: 'hood', scale: GARRISON * 0.96 });
    hb.pop();
  }
  hb.push({ pos: [0, 0, 1.24] });
  figure(hb, { skin: C.skin, cloth: C.leaf, clothDark: C.leafDark, metal: C.steel, metalDark: C.iron, accent: C.thatchHi, weapon: 'bow', helm: 'hood', scale: GARRISON * 1.04 });
  hb.pop();
  m.head = { geo: hb.build(key + ':head'), y: deckY + 0.16, mode: 'aim', fire: 'draw' };

  m.muzzle = { r: 1.75, y: deckY + 0.95 };
  m.hitR = 2.25;
  return m;
}

// ===========================================================================
// BARRACKS — squat, wide, HEAVY, dominated by a flag. The built mass stays
// under 3.6 units so the family never competes with the archer column; the
// silhouette height comes from the banner, exactly as §4.2 specifies.
// Tier changes the ROOFLINE: open ring -> gabled hall -> dome.
// ===========================================================================
function barracksHall(key, tier) {
  const G = prims();
  const m = new Model(key);
  const S = [
    // poleH is measured from `flagBase`, which climbs as the keep is built —
    // the flag stays the tallest thing in the silhouette at every tier without
    // the whole tower growing past mid-band.
    { pR: 2.15, r: 2.05, wallH: 1.16, merl: 6, poleH: 2.4 },
    { pR: 2.25, r: 2.15, wallH: 1.28, merl: 7, poleH: 2.9 },
    { pR: 2.35, r: 2.25, wallH: 1.34, merl: 7, poleH: 3.0 },
  ][tier];
  const b = new Builder();

  const py = plinth(b, { r: S.pR, h: 0.34, sides: 12, rocks: 5 });
  drum(b, {
    y0: py, h: S.wallH, r0: S.r, r1: S.r - 0.1, sides: 12,
    base: C.stoneMid, top: C.stonePale, courses: 2, courseInset: 0.04,
  });
  const wallTop = py + S.wallH;
  corbel(b, { y: wallTop, h: 0.18, r0: S.r - 0.1, r1: S.r + 0.04, sides: 12, base: C.stoneShade, top: C.stoneMid, brackets: 6 });
  const walkY = wallTop + 0.18;
  b.add(G.cyl12, { pos: [0, walkY + 0.06, 0], scale: [S.r + 0.04, 0.12, S.r + 0.04] },
    { base: C.stoneMid, top: C.stonePale, y0: walkY, y1: walkY + 0.12 });
  const parY = walkY + 0.12;
  merlons(b, { n: S.merl, r: S.r - 0.1, y: parY, w: 0.78, h: 0.38, d: 0.32, base: C.stoneMid, top: C.stoneLit });
  // Warm sunk courtyard so the eye reads INTO the fort.
  b.add(G.cyl12, { pos: [0, walkY + 0.14, 0], scale: [S.r - 0.5, 0.08, S.r - 0.5] },
    { base: C.woodMid, top: C.woodLit, y0: walkY + 0.1, y1: walkY + 0.2, lift: 0.45 });

  // Gatehouse: one big block with a portcullis, and the FAMILY ACCENT — a blue
  // shield over the gate, present at tier one (§4.2).
  b.push({ pos: [0, 0, S.r - 0.12] });
  b.add(G.box, { pos: [0, (S.wallH + 0.86) * 0.5 + py * 0.5, 0.3], scale: [1.86, S.wallH + 0.86, 0.96] },
    { base: C.stoneMid, top: C.stonePale, y0: 0, y1: S.wallH + 0.9 });
  b.add(G.box, { pos: [0, S.wallH + 0.9, 0.32], scale: [2.04, 0.18, 1.1] },
    { base: C.stoneLit, top: C.stonePale, y0: S.wallH + 0.8, y1: S.wallH + 1.0 });
  merlons(b, { n: 4, r: 0.68, y: S.wallH + 0.98, w: 0.46, h: 0.34, d: 0.3, base: C.stoneLit, top: C.stonePale });
  b.add(G.box, { pos: [0, 0.68, 0.78], scale: [0.98, 1.36, 0.24] }, { base: C.doorDark, top: C.doorLit, y0: 0, y1: 1.36 });
  b.add(G.cyl10, { pos: [0, 1.32, 0.78], rot: [Math.PI / 2, 0, 0], scale: [0.49, 0.24, 0.49] }, { base: C.doorDark, top: C.doorLit, y0: 1.0, y1: 1.7 });
  for (let i = -1; i <= 1; i++) {
    b.add(G.box, { pos: [i * 0.3, 0.74, 0.9], scale: [0.08, 1.44, 0.06] }, { base: C.iron, top: C.steel, y0: 0.1, y1: 1.5 });
  }
  b.pop();
  shieldBoss(b, { x: 0, y: py + S.wallH + 0.42, z: S.r + 0.72, s: 0.52, face: C.blue, mark: C.cream });

  let top = parY + 0.4;
  let flagBase = parY;

  if (tier === 1) {
    // T2 REBUILDS THE ROOFLINE: a gabled timber hall breaks the ring outline.
    b.push({ rot: 0.16 });
    b.add(G.box, { pos: [0, walkY + 0.55, -0.15], scale: [2.7, 1.1, 1.9] },
      { base: C.stoneLit, top: C.stonePale, y0: walkY, y1: walkY + 1.1 });
    // A STEEP gable, not a slab. At 0.86 rad and 1.44 deep the round 1 roof
    // projected as a flat blue table indistinguishable from an awning; 1.12
    // rad over a 1.2 depth gives a real ridge, which is the shape difference
    // that separates this tier from the archer's cone at 40 px.
    const eaveY = walkY + 1.1;
    for (const sz of [-1, 1]) {
      b.add(G.box, { pos: [0, eaveY + 0.62, -0.15 + sz * 0.42], rot: [sz * -1.12, 0, 0], scale: [2.5, 0.2, 1.5] },
        { base: C.slate, top: C.slateLit, y0: eaveY, y1: eaveY + 1.3 });
    }
    b.add(G.box, { pos: [0, eaveY + 1.26, -0.15], scale: [2.6, 0.22, 0.28] }, { base: C.woodMid, top: C.woodWarm });
    b.pop();
    top = Math.max(top, walkY + 2.5);
    flagBase = walkY;
  } else if (tier === 2) {
    // T3 REBUILDS AGAIN: a stone keep under a broad cream DOME. The dome is
    // the barracks family's exclusive form — the mage no longer has one, which
    // is what makes the two nameable apart at 40 px.
    const ky = walkY;
    drum(b, { y0: ky, h: 0.96, r0: 1.24, r1: 1.16, sides: 10, base: C.stoneLit, top: C.stonePale, courses: 1 });
    b.ring(4, 1.18, ky + 0.2, () => {
      b.add(G.box, { pos: [0, 0.3, 0.04], scale: [0.28, 0.56, 0.1] }, { base: C.stoneCrease });
    }, Math.PI / 4);
    const domeY = ky + 0.96;
    b.add(G.cyl12, { pos: [0, domeY + 0.08, 0], scale: [1.3, 0.16, 1.3] }, { base: C.stoneMid, top: C.stonePale, y0: domeY, y1: domeY + 0.16 });
    // A TALL dome, not a plate. Scaled 1.22 x 1.16 it still reads as a dome
    // from 53 degrees above; round 1's 1.42 x 0.98 flattened into a pancake
    // that covered the whole courtyard.
    b.add(G.dome, { pos: [0, domeY + 0.16, 0], scale: [1.22, 1.16, 1.22] },
      { base: C.stoneLit, top: C.stoneHi, y0: domeY, y1: domeY + 1.32 });
    b.ring(6, 0, domeY + 0.16, () => {
      b.add(torus(0.028, 5, 10, Math.PI * 0.52), { rot: [0, Math.PI / 2, 0], scale: [1.2, 1.14, 1.2] }, { base: C.gold, top: C.goldLit });
    });
    b.add(G.sphereLo, { pos: [0, domeY + 1.38, 0], scale: 0.16 }, { base: C.gold, top: C.goldLit });
    b.add(G.cone6, { pos: [0, domeY + 1.64, 0], scale: [0.09, 0.4, 0.09] }, { base: C.goldLit });
    top = Math.max(top, domeY + 1.9);
    flagBase = walkY;

    // two flanking turrets with blue cone roofs (was red — §4.2 says the
    // barracks accent is BLUE shield plus cream banner, never red)
    for (const sx of [-1, 1]) {
      b.push({ pos: [sx * (S.r - 0.46), 0, S.r * 0.34] });
      drum(b, { y0: py, h: S.wallH + 0.86, r0: 0.6, r1: 0.54, sides: 8, base: C.stoneMid, top: C.stonePale, courses: 1 });
      const ty = py + S.wallH + 0.86;
      roof(b, { y: ty, h: 1.05, r: 0.7, sides: 8, base: C.slate, top: C.slateLit, eave: 0.09, eaveColor: C.woodMid, finial: 0.1, finialColor: C.goldLit });
      b.pop();
    }
  } else {
    // T1: the ring is open. A weapon rack and a brazier are the only dressing.
    b.add(G.box, { pos: [-0.8, walkY + 0.34, -0.7], rot: [0, 0.4, 0], scale: [1.0, 0.14, 0.18] },
      { base: C.woodMid, top: C.woodWarm, y0: walkY, y1: walkY + 0.44 });
    for (let i = 0; i < 3; i++) {
      b.add(G.cyl3, { pos: [-1.0 + i * 0.2, walkY + 0.6, -0.7], rot: [0.05 * i, 0, 0.07 * (i - 1)], scale: [0.035, 0.8, 0.035] },
        { base: C.woodMid, top: C.steel, y0: walkY, y1: walkY + 1.0 });
    }
  }

  // --- THE FLAG: the family's silhouette gesture -----------------------
  // Pole on the FRONT-LEFT of the wall walk, cloth square to the viewer. Round
  // 1 planted it at z -0.5, behind the keep, where the dome hid the one thing
  // §4.2 says has to be visible. The cloth is 1.72 units across — at 23 px per
  // unit that is a 40 px banner, which is the biggest single read on the model.
  const fb = new Builder();
  const main = hangFlag(b, fb, {
    x: -1.15, y: flagBase, z: -0.2, yaw: 0.05, h: S.poleH,
    poleColor: C.woodMid, cloth: C.stonePale, clothDark: C.cream, trim: C.gold,
    crest: C.blue, crestColor: C.blueLit, bw: 1.06, bh: 0.94, drop: 0.3,
  });
  top = Math.max(top, main.top);
  m.banner = { geo: fb.build(key + ':banner'), pos: main.banner.pos, yaw: main.banner.yaw, mode: 'wave' };

  // Guards baked into the BODY buffer: they never aim and never fire, and a
  // part that only breathes is not worth a draw call (the scene renders twice).
  const guards = [[-0.9, 0.5], [0.85, -0.62], [0.2, 1.0]].slice(0, 2 + Math.min(tier, 1));
  const walkR = S.r - 0.5;
  for (const [gxx, gzz] of guards) {
    const gl = Math.hypot(gxx, gzz) || 1;
    b.push({ pos: [(gxx / gl) * walkR, parY - 0.08, (gzz / gl) * walkR], rot: Math.atan2(gxx, gzz) });
    figure(b, {
      skin: C.skin, cloth: C.blue, clothDark: C.blueDeep, metal: C.steel, metalDark: C.ironDark,
      accent: tier >= 2 ? C.gold : C.cream,
      weapon: tier >= 2 ? 'sword' : 'spear', helm: tier >= 1 ? 'kettle' : 'none', scale: GARRISON,
    });
    b.pop();
  }

  m.body = b.build(key + ':body');
  m.height = top;
  m.muzzle = { r: 0.9, y: walkY + 0.6 };
  m.hitR = S.pR;
  return m;
}

// --- tier 4a: HOLY ORDER — a GOLD dome, side spires and a cross ------------
function holyOrder(key) {
  const G = prims();
  const m = new Model(key);
  const b = new Builder();

  const py = plinth(b, { r: 2.4, h: 0.44, sides: 12, rocks: 5 });
  drum(b, { y0: py, h: 1.62, r0: 1.96, r1: 1.86, sides: 8, base: C.stoneLit, top: C.stonePale, courses: 2, courseInset: 0.035 });
  b.ring(4, 1.9, py, () => {
    b.add(G.box, { pos: [0, 0.82, 0.08], scale: [0.3, 1.62, 0.18] }, { base: C.stoneHi, top: C.stonePale, y0: py, y1: py + 1.62 });
  }, Math.PI / 8);
  b.ring(4, 1.86, py + 0.4, () => {
    b.add(G.box, { pos: [0, 0.44, 0.1], scale: [0.42, 0.9, 0.14] }, { base: C.arcaneDeep, top: C.arcaneMid, y0: py + 0.4, y1: py + 1.34 });
    b.add(G.cyl8, { pos: [0, 0.88, 0.1], rot: [Math.PI / 2, 0, 0], scale: [0.21, 0.14, 0.21] }, { base: C.gold, top: C.goldLit });
  }, Math.PI / 4);
  doorway(b, { y: py, z: 1.9, w: 0.74, h: 1.1, depth: 0.3, stone: C.stonePale, stoneLit: C.stoneHi, door: C.doorDark, doorLit: C.gold });

  const cy = py + 1.62;
  corbel(b, { y: cy, h: 0.26, r0: 1.86, r1: 2.1, sides: 12, base: C.gold, top: C.goldLit, brackets: 6 });
  b.add(G.cyl12, { pos: [0, cy + 0.42, 0], scale: [1.76, 0.32, 1.76] }, { base: C.stonePale, top: C.stoneHi, y0: cy + 0.26, y1: cy + 0.58 });
  const domeY = cy + 0.58;
  b.add(G.dome, { pos: [0, domeY, 0], scale: [1.74, 1.32, 1.74] }, { base: C.gold, top: C.goldLit, y0: domeY, y1: domeY + 1.32 });
  b.ring(6, 0, domeY, () => {
    b.add(torus(0.03, 5, 12, Math.PI * 0.52), { rot: [0, Math.PI / 2, 0], scale: [1.72, 1.3, 1.72] }, { base: C.goldHot });
  });
  const lanternY = domeY + 1.28;
  b.add(G.cyl8, { pos: [0, lanternY + 0.22, 0], scale: [0.42, 0.44, 0.42] }, { base: C.stonePale, top: C.stoneHi, y0: lanternY, y1: lanternY + 0.44 });
  b.add(G.box, { pos: [0, lanternY + 1.06, 0], scale: [0.1, 0.9, 0.1] }, { base: C.goldHot });
  b.add(G.box, { pos: [0, lanternY + 1.14, 0], scale: [0.52, 0.1, 0.1] }, { base: C.goldHot });

  for (const sx of [-1, 1]) {
    b.push({ pos: [sx * 1.82, 0, 0.6] });
    drum(b, { y0: py, h: 1.9, r0: 0.48, r1: 0.42, sides: 6, base: C.stoneLit, top: C.stonePale, courses: 1 });
    roof(b, { y: py + 1.9, h: 0.86, r: 0.6, sides: 6, base: C.gold, top: C.goldLit, eave: 0.08, eaveColor: C.stoneHi, finial: 0.1, finialColor: C.goldHot });
    b.pop();
  }

  const fb = new Builder();
  const main = hangFlag(b, fb, {
    x: 1.35, y: py, z: 1.3, yaw: 0.5, h: 3.1, poleColor: C.stonePale,
    cloth: C.cream, clothDark: C.creamDim, trim: C.goldHot, crest: C.gold,
    crestColor: C.goldLit, bw: 1.34, bh: 1.24, drop: 0.4,
  });
  m.banner = { geo: fb.build(key + ':banner'), pos: main.banner.pos, yaw: main.banner.yaw, mode: 'wave' };

  for (const a of [-0.95, 0.95]) {
    b.push({ pos: [Math.sin(a) * 1.6, cy + 0.26, Math.cos(a) * 1.6], rot: a * 0.4 });
    figure(b, { skin: C.skin, cloth: C.stonePale, clothDark: C.creamDim, metal: C.goldLit, metalDark: C.goldDark, accent: C.gold, weapon: 'sword', helm: 'mitre', scale: GARRISON });
    b.pop();
  }

  m.body = b.build(key + ':body');
  m.height = Math.max(lanternY + 1.6, main.top);
  m.muzzle = { r: 1.0, y: cy + 0.6 };
  m.hitR = 2.4;
  return m;
}

// --- tier 4b: BARBARIAN MEAD HALL — a big thatched A-frame and horns -------
function meadHall(key) {
  const G = prims();
  const m = new Model(key);
  const b = new Builder();

  for (let i = 0; i < 5; i++) {
    const a = 0.4 + (i / 5) * TAU;
    const s = 0.56 + (i % 3) * 0.1;
    b.add(G.dode, { pos: [Math.sin(a) * 2.1, 0.1, Math.cos(a) * 2.0], rot: [i * 0.6, a, i * 0.3], scale: [s, s * 0.58, s * 0.9] },
      { base: C.stoneShade, top: C.stoneLit, y0: 0, y1: 0.5 });
  }
  b.add(G.box, { pos: [0, 0.22, 0], rot: 0.18, scale: [3.9, 0.44, 3.3] }, { base: C.stoneShade, top: C.stone, y0: 0, y1: 0.44 });

  b.push({ rot: 0.18 });
  // stacked-log walls — four courses of fat logs, not five thin ones
  for (let i = 0; i < 4; i++) {
    const yy = 0.5 + i * 0.34;
    b.add(G.cyl8, { pos: [0, yy, 1.4 - (i % 2) * 0.04], rot: [0, 0, Math.PI / 2], scale: [0.18, 3.5, 0.18] }, { base: C.wood, top: C.woodWarm, y0: yy - 0.18, y1: yy + 0.18 });
    b.add(G.cyl8, { pos: [0, yy, -1.4 + (i % 2) * 0.04], rot: [0, 0, Math.PI / 2], scale: [0.18, 3.5, 0.18] }, { base: C.woodMid, top: C.woodLit, y0: yy - 0.18, y1: yy + 0.18 });
    b.add(G.cyl8, { pos: [1.8, yy, 0], rot: [Math.PI / 2, 0, 0], scale: [0.18, 2.8, 0.18] }, { base: C.woodMid, top: C.woodLit, y0: yy - 0.18, y1: yy + 0.18 });
    b.add(G.cyl8, { pos: [-1.8, yy, 0], rot: [Math.PI / 2, 0, 0], scale: [0.18, 2.8, 0.18] }, { base: C.woodMid, top: C.woodLit, y0: yy - 0.18, y1: yy + 0.18 });
  }
  const eaveY = 1.9;
  for (const sz of [-1, 1]) {
    b.add(G.box, { pos: [0, eaveY + 0.86, sz * 0.78], rot: [sz * -0.9, 0, 0], scale: [3.9, 0.26, 2.3] },
      { base: C.wood, top: C.thatch, y0: eaveY, y1: eaveY + 1.8, lift: 0.9 });
  }
  b.add(G.box, { pos: [0, eaveY + 1.78, 0], scale: [4.1, 0.3, 0.38] }, { base: C.woodMid, top: C.woodWarm, y0: eaveY + 1.6, y1: eaveY + 1.94 });
  for (const sx of [-1, 1]) {
    b.add(G.cone6, { pos: [sx * 2.02, eaveY + 2.1, 0], rot: [0, 0, sx * 0.55], scale: [0.18, 0.76, 0.18] }, { base: C.woodLit, top: C.thatchHi, y0: eaveY + 1.78, y1: eaveY + 2.5 });
    for (const sz of [-1, 1]) {
      b.add(G.cone6, { pos: [sx * 2.14, eaveY + 2.14, sz * 0.4], rot: [sz * 0.55, 0, sx * 0.5], scale: [0.14, 0.9, 0.14] }, { base: C.stonePale, top: C.stoneLit, y0: eaveY + 1.8, y1: eaveY + 2.7 });
    }
  }
  b.add(G.box, { pos: [0, 1.05, 1.5], scale: [1.2, 1.3, 0.22] }, { base: C.doorDark, top: C.doorLit, y0: 0.44, y1: 1.7 });
  for (const s of [-1, 1]) {
    b.add(G.box, { pos: [s * 0.4, 1.5, 1.62], rot: [0, 0, s * 0.7], scale: [0.28, 0.34, 0.07] }, { base: C.steel, top: C.steelHi, y0: 1.3, y1: 1.7 });
  }
  for (let i = 0; i < 2; i++) {
    b.add(G.cyl6, { pos: [-1.94, 1.1 + i * 0.24, -0.6 + i * 1.2], rot: [0, 0, Math.PI / 2], scale: [0.44, 0.1, 0.44] },
      { base: i % 2 ? C.tile : C.blue, top: i % 2 ? C.tileLit : C.blueLit, y0: 0.7, y1: 1.6 });
  }
  b.pop();

  // horned skull totem
  b.push({ pos: [2.15, 0, -1.15], rot: -0.4 });
  b.add(G.cyl6, { pos: [0, 1.45, 0], scale: [0.11, 2.9, 0.11] }, { base: C.woodMid, top: C.woodLit, y0: 0, y1: 2.9 });
  b.add(G.sphereLo, { pos: [0, 3.04, 0], scale: [0.28, 0.3, 0.32] }, { base: C.stonePale, top: C.stoneHi, y0: 2.8, y1: 3.3 });
  for (const sx of [-1, 1]) {
    b.add(G.cone6, { pos: [sx * 0.3, 3.22, 0], rot: [0, 0, sx * -1.0], scale: [0.09, 0.66, 0.09] }, { base: C.stonePale, top: C.stoneLit, y0: 3.0, y1: 3.6 });
  }
  b.pop();

  // Cream banner with a red crest: the barbarian identity without dropping the
  // family accent (§4.2 — the barracks banner is cream, always).
  const fb = new Builder();
  const main = hangFlag(b, fb, {
    x: -2.15, y: 0.3, z: 1.25, yaw: 0.7, h: 3.3, poleColor: C.woodMid,
    cloth: C.cream, clothDark: C.creamDim, trim: C.goldDark, crest: C.tile,
    crestColor: C.tileLit, bw: 1.34, bh: 1.2, drop: 0.4,
  });
  m.banner = { geo: fb.build(key + ':banner'), pos: main.banner.pos, yaw: main.banner.yaw, mode: 'wave' };

  for (const [hx, hz] of [[-1.3, 1.8], [1.4, 1.6]]) {
    b.push({ pos: [hx, 0.44, hz], rot: Math.atan2(hx, hz) * 0.5 });
    figure(b, { skin: C.skin, cloth: C.tile, clothDark: C.tileDark, metal: C.steel, metalDark: C.iron, accent: C.stonePale, weapon: 'axe', helm: 'horned', scale: GARRISON * 1.04 });
    b.pop();
  }

  m.body = b.build(key + ':body');
  m.height = Math.max(eaveY + 2.7, main.top);
  m.muzzle = { r: 1.1, y: 1.5 };
  m.hitR = 2.3;
  return m;
}

// ===========================================================================
// MAGE — a WIDE crystal-studded rune drum carrying a SLENDER column, with the
// crystal floating clear of every solid form above it. There is no dome and no
// crenellation anywhere in this family: round 1's cream ellipsoid crown read
// as a skull face at every zoom (two merlon gaps for eyes, one for a mouth)
// and shared its construction with both the archer and the barracks. §4.2 is
// explicit that the mage is "a column with a floating/glowing crystal top" —
// so above the parapet line there is nothing but crystal.
// Tier changes the mass: crystal drum -> drum + column -> clawed crown.
// ===========================================================================
function mageTower(key, tier) {
  const G = prims();
  const m = new Model(key);
  // `gap` is colTop -> crystal CENTRE. It is tuned so the crystal's lower
  // vertex always clears the tallest solid by ~0.3 units: the whole point of
  // this family is that the crystal FLOATS, and round 1 buried it in a dome.
  const S = [
    { pR: 2.10, step: 0, colR0: 0.82, colR1: 0.66, colTop: 2.45, xr: 1.80, xs: 0.34, xh: 0.72, crystal: 0.50, shards: 0, gap: 1.10, crown: false, balcony: false },
    { pR: 2.20, step: 0.42, colR0: 0.88, colR1: 0.72, colTop: 2.75, xr: 1.90, xs: 0.40, xh: 1.12, crystal: 0.56, shards: 2, gap: 1.20, crown: false, balcony: true },
    { pR: 2.30, step: 0.44, colR0: 0.94, colR1: 0.78, colTop: 3.05, xr: 2.00, xs: 0.46, xh: 1.5, crystal: 0.62, shards: 3, gap: 1.25, crown: true, balcony: true },
  ][tier];
  const b = new Builder();

  const py = plinth(b, { r: S.pR, h: 0.58, sides: 6, rocks: 4 });
  // Rune band — the family's base tell, and the ACCENT AT TIER ONE.
  drum(b, { y0: py, h: 0.36, r0: S.pR * 0.8, r1: S.pR * 0.78, sides: 6, base: C.arcaneMid, top: C.arcane });
  let colY0 = py + 0.36;
  if (S.step > 0) {
    drum(b, { y0: colY0, h: S.step, r0: S.pR * 0.74, r1: S.pR * 0.66, sides: 6, base: C.stoneMid, top: C.stonePale, courses: 1 });
    colY0 += S.step;
  }

  // THE CRYSTAL RING. Six big violet shards growing out of the drum rim,
  // straight from kr-11's mage tower. This is what makes the family nameable
  // at tier one and what gives the footprint its width.
  b.ring(6, S.xr, py + 0.1, (i) => {
    const hh = S.xh * (i % 2 ? 1.0 : 0.78);
    b.add(G.octa, { pos: [0, hh * 0.42, 0.06], rot: [0.24, 0, (i % 2 ? 1 : -1) * 0.16], scale: [S.xs, hh, S.xs * 0.82] },
      { base: C.arcane, top: C.arcaneHot, y0: py, y1: py + hh });
  });

  // Slender column.
  drum(b, { y0: colY0, h: S.colTop - colY0, r0: S.colR0, r1: S.colR1, sides: 6, base: C.stoneMid, top: C.stonePale });
  const colH = S.colTop - colY0;
  b.ring(3, (S.colR0 + S.colR1) * 0.5, colY0 + colH * 0.5, () => {
    b.add(G.box, { pos: [0, 0, 0.05], scale: [0.22, colH - 0.1, 0.12] },
      { base: C.stoneLit, top: C.stonePale, y0: colY0, y1: S.colTop });
  });
  doorway(b, { y: py + 0.36, z: S.pR * 0.72, w: 0.54, h: 0.84, depth: 0.3, stone: C.stoneLit, stoneLit: C.stonePale, door: C.doorDark, doorLit: C.arcaneMid });

  let deckY = colY0;
  if (S.balcony) {
    // A mid-column balcony carries the mage. Its radius is well under the
    // crystal ring's, so the column still reads slender.
    deckY = colY0 + colH * 0.52;
    b.add(G.cyl6, { pos: [0, deckY + 0.08, 0], scale: [1.34, 0.16, 1.34] }, { base: C.stoneMid, top: C.stonePale, y0: deckY, y1: deckY + 0.16 });
    b.ring(5, 1.2, deckY + 0.16, () => {
      b.add(G.cyl6, { pos: [0, 0.2, 0], scale: [0.11, 0.4, 0.11] }, { base: C.stoneLit, top: C.stonePale, y0: deckY, y1: deckY + 0.44 });
    }, Math.PI / 5);
    deckY += 0.16;
  }

  const crystalY = S.colTop + S.gap;
  if (S.crown) {
    // T3 CROWN: three tall stone claws reaching up AROUND the crystal — an
    // open frame, so the crystal is still the only solid above the roofline.
    b.ring(3, 0.84, S.colTop - 0.1, () => {
      b.add(G.cone4, { pos: [0, 0.78, -0.16], rot: [0.2, 0, 0], scale: [0.28, 1.62, 0.26] },
        { base: C.stoneLit, top: C.stonePale, y0: S.colTop - 0.1, y1: S.colTop + 1.52 });
      b.add(G.octa, { pos: [0, 1.46, -0.4], scale: [0.14, 0.3, 0.14] }, { base: C.arcaneHot });
    });
  } else {
    b.add(G.cyl6, { pos: [0, S.colTop + 0.08, 0], scale: [S.colR1 + 0.26, 0.16, S.colR1 + 0.26] },
      { base: C.stoneLit, top: C.stonePale, y0: S.colTop, y1: S.colTop + 0.16 });
    b.ring(3, 0.42, S.colTop + 0.16, () => {
      b.add(G.cone3, { pos: [0, 0.24, -0.06], rot: [-0.3, 0, 0], scale: [0.15, 0.52, 0.15] },
        { base: C.stoneMid, top: C.arcane, y0: S.colTop, y1: S.colTop + 0.68 });
    });
  }

  m.body = b.build(key + ':body');

  // --- the floating crystal (its own emissive buffer) -------------------
  const gb = new Builder();
  const cs = S.crystal;
  gb.add(G.octa, { pos: [0, 0, 0], scale: [cs, cs * 1.6, cs] }, { base: C.arcaneHot, top: C.arcane, y0: -cs * 1.6, y1: cs * 1.6 });
  gb.add(G.octa, { pos: [0, 0, 0], rot: [0, Math.PI / 4, 0], scale: [cs * 0.7, cs * 1.85, cs * 0.7] }, { base: C.arcane, top: C.arcaneHot, y0: -cs * 1.85, y1: cs * 1.85 });
  for (let i = 0; i < S.shards; i++) {
    const a = (i / Math.max(1, S.shards)) * TAU;
    gb.add(G.octa, { pos: [Math.sin(a) * (cs + 0.58), Math.cos(a * 1.7) * 0.26, Math.cos(a) * (cs + 0.58)], rot: [a, a * 1.3, 0.4], scale: [cs * 0.3, cs * 0.66, cs * 0.3] }, { base: C.arcaneHot });
  }
  m.glow = {
    geo: gb.build(key + ':glow'), pos: [0, crystalY, 0], color: C.arcane,
    emissive: 1.9, mode: 'float', parent: 'body',
  };
  m.height = crystalY + cs * 1.85 + 0.15;

  // the mage on the balcony (or on the plinth step at tier 1)
  const sb = new Builder();
  figure(sb, {
    skin: C.skin, cloth: tier >= 2 ? C.arcane : C.arcaneMid, clothDark: C.arcaneDeep,
    metal: C.goldLit, metalDark: C.goldDark, accent: C.arcaneHot,
    weapon: 'staff', helm: 'wizard', scale: GARRISON * 1.02,
  });
  const shZ = S.balcony ? 0.86 : S.pR * 0.66;
  m.shooter = { geo: sb.build(key + ':shooter'), pos: [0, deckY + 0.02, shZ], mode: 'thrust' };

  m.muzzle = { r: 0.0, y: crystalY };
  m.hitR = S.pR;
  return m;
}

// --- tier 4a: ARCANE WIZARD — one enormous vertical crystal spike ----------
function arcaneWizard(key) {
  const G = prims();
  const m = new Model(key);
  const b = new Builder();

  const py = plinth(b, { r: 2.3, h: 0.5, sides: 6, rocks: 4 });
  drum(b, { y0: py, h: 0.42, r0: 1.7, r1: 1.56, sides: 6, base: C.arcaneMid, top: C.arcane });
  drum(b, { y0: py + 0.42, h: 2.4, r0: 1.2, r1: 0.9, sides: 6, base: C.stoneMid, top: C.stonePale });
  b.ring(6, 1.04, py + 1.6, () => {
    b.add(G.box, { pos: [0, 0, 0.05], rot: [-0.11, 0, 0], scale: [0.16, 2.3, 0.1] }, { base: C.arcaneMid, top: C.arcaneHot, y0: py + 0.42, y1: py + 2.82 });
  }, Math.PI / 6);
  b.ring(3, 1.5, py, () => {
    buttress(b, { h: 1.5, w: 0.4, d: 0.48, base: C.stoneMid, top: C.stonePale, capColor: C.arcane });
  });
  doorway(b, { y: py + 0.42, z: 1.12, w: 0.52, h: 0.84, depth: 0.3, stone: C.stoneLit, stoneLit: C.stonePale, door: C.doorDark, doorLit: C.arcane });

  const parY = py + 2.82;
  corbel(b, { y: parY - 0.28, h: 0.28, r0: 0.9, r1: 1.4, sides: 6, base: C.stoneMid, top: C.stonePale, brackets: 4 });
  b.add(G.cyl6, { pos: [0, parY + 0.08, 0], scale: [1.42, 0.16, 1.42] }, { base: C.stoneLit, top: C.stonePale, y0: parY, y1: parY + 0.16 });
  b.ring(5, 1.16, parY + 0.16, (i) => {
    const hh = 0.95 + (i % 2) * 0.36;
    b.add(G.cone4, { pos: [0, hh * 0.5, -0.06], rot: [-0.18, 0, 0], scale: [0.26, hh, 0.24] },
      { base: C.stoneMid, top: C.arcane, y0: parY, y1: parY + hh });
  }, 0.3);

  m.body = b.build(key + ':body');

  const spikeY = parY + 2.0;
  const gb = new Builder();
  gb.add(G.octa, { pos: [0, 0, 0], scale: [0.5, 1.74, 0.5] }, { base: C.arcaneHot, top: C.arcane, y0: -1.7, y1: 1.7 });
  gb.add(G.octa, { pos: [0, -0.1, 0], rot: [0, Math.PI / 4, 0], scale: [0.32, 2.1, 0.32] }, { base: C.arcane, top: C.arcaneHot, y0: -2, y1: 2 });
  for (let i = 0; i < 4; i++) {
    const a = i * 1.57 + 0.3;
    gb.add(G.octa, { pos: [Math.sin(a) * 0.95, Math.sin(a * 2.1) * 0.6 - 0.3, Math.cos(a) * 0.95], rot: [a, a * 1.7, 0.5], scale: [0.15, 0.46, 0.15] }, { base: C.arcaneHot });
  }
  m.glow = { geo: gb.build(key + ':glow'), pos: [0, spikeY, 0], color: C.arcaneHot, emissive: 2.4, mode: 'float', parent: 'body' };
  m.height = spikeY + 2.1;

  const sb = new Builder();
  figure(sb, { skin: C.skin, cloth: C.arcane, clothDark: C.arcaneDeep, metal: C.goldLit, metalDark: C.goldDark, accent: C.arcaneHot, weapon: 'staff', helm: 'wizard', scale: GARRISON * 1.06 });
  m.shooter = { geo: sb.build(key + ':shooter'), pos: [0, parY + 0.18, 0.72], mode: 'thrust' };

  m.muzzle = { r: 0, y: spikeY };
  m.hitR = 2.3;
  return m;
}

// --- tier 4b: SORCERER MAGE — a clawed crown holding a heavy orb ----------
function sorcererMage(key) {
  const G = prims();
  const m = new Model(key);
  const b = new Builder();

  const py = plinth(b, { r: 2.34, h: 0.54, sides: 8, rocks: 5 });
  // squat, heavy obelisk — the opposite mass distribution to the Arcane spike
  b.add(G.cyl4, { pos: [0, py + 1.24, 0], rot: Math.PI / 4, scale: [1.44, 2.48, 1.44] }, { base: C.stoneMid, top: C.stonePale, y0: py, y1: py + 2.48 });
  for (const s of [-1, 1]) {
    b.add(G.box, { pos: [s * 1.42, py + 1.1, 0], scale: [0.18, 2.2, 0.8] }, { base: C.stoneLit, top: C.stonePale, y0: py, y1: py + 2.3 });
    b.add(G.box, { pos: [0, py + 1.1, s * 1.42], scale: [0.8, 2.2, 0.18] }, { base: C.stoneLit, top: C.stonePale, y0: py, y1: py + 2.3 });
  }
  b.ring(4, 1.48, py + 0.7, () => {
    b.add(G.cyl6, { pos: [0, 0.4, 0.05], rot: [Math.PI / 2, 0, 0], scale: [0.32, 0.09, 0.32] }, { base: C.arcaneMid, top: C.arcane, y0: py + 0.8, y1: py + 1.4 });
    b.add(G.octa, { pos: [0, 0.4, 0.1], scale: [0.14, 0.2, 0.07] }, { base: C.arcaneHot });
  }, Math.PI / 4);
  doorway(b, { y: py, z: 1.46, w: 0.56, h: 0.9, depth: 0.32, stone: C.stoneLit, stoneLit: C.stonePale, door: C.doorDark, doorLit: C.arcaneMid });

  const crownY = py + 2.48;
  b.add(G.cyl8, { pos: [0, crownY + 0.16, 0], scale: [1.42, 0.32, 1.42] }, { base: C.stoneMid, top: C.stonePale, y0: crownY, y1: crownY + 0.32 });
  b.ring(4, 1.06, crownY + 0.3, () => {
    b.add(G.cone4, { pos: [0, 0.66, -0.26], rot: [0.42, 0, 0], scale: [0.28, 1.4, 0.28] }, { base: C.stoneLit, top: C.stonePale, y0: crownY, y1: crownY + 1.5 });
  }, Math.PI / 4);

  // stone construct at the base — the spec's tactical identity
  b.push({ pos: [1.72, 0, 1.3], rot: -0.7 });
  b.add(G.box, { pos: [0, 0.38, 0], scale: [0.56, 0.76, 0.44] }, { base: C.stoneMid, top: C.stonePale, y0: 0, y1: 0.8 });
  b.add(G.box, { pos: [0, 0.9, 0.02], scale: [0.46, 0.36, 0.4] }, { base: C.stoneLit, top: C.stonePale, y0: 0.72, y1: 1.1 });
  b.add(G.box, { pos: [0, 0.94, 0.22], scale: [0.18, 0.1, 0.06] }, { base: C.arcaneHot });
  for (const s of [-1, 1]) {
    b.add(G.cyl5, { pos: [s * 0.4, 0.48, 0.04], rot: [0, 0, s * 0.2], scale: [0.14, 0.44, 0.14] }, { base: C.stoneMid, top: C.stonePale, y0: 0.1, y1: 0.88 });
  }
  b.pop();

  m.body = b.build(key + ':body');

  const orbY = crownY + 1.3;
  const gb = new Builder();
  gb.add(G.sphere, { pos: [0, 0, 0], scale: 0.7 }, { base: C.arcane, top: C.arcaneHot, y0: -0.72, y1: 0.72 });
  gb.add(torus(0.05, 5, 20), { rot: [1.2, 0.4, 0], scale: 0.98 }, { base: C.arcaneHot });
  gb.add(torus(0.045, 5, 20), { rot: [-0.9, 1.1, 0], scale: 0.9 }, { base: C.arcane });
  m.glow = { geo: gb.build(key + ':glow'), pos: [0, orbY, 0], color: C.arcane, emissive: 2.1, mode: 'float', parent: 'body' };
  m.height = orbY + 1.0;

  const sb = new Builder();
  figure(sb, { skin: C.skinDark, cloth: C.arcaneMid, clothDark: C.arcaneDeep, metal: C.gold, metalDark: C.goldDark, accent: C.arcaneHot, weapon: 'staff', helm: 'wizard', scale: GARRISON * 1.06 });
  m.shooter = { geo: sb.build(key + ':shooter'), pos: [-1.6, 0, 1.15], mode: 'thrust' };

  m.muzzle = { r: 0, y: orbY };
  m.hitR = 2.34;
  return m;
}

// ===========================================================================
// ARTILLERY — a WIDE, LOW mass whose silhouette is broken HORIZONTALLY by a
// barrel. Nothing else in the set is wheeled and nothing else is under 3.7
// units of built mass, so this family is nameable from outline alone.
// Tier changes the gun: sunk mortar -> wheeled twin gun -> Big Bertha.
// ===========================================================================
function bombard(key, tier) {
  const G = prims();
  const m = new Model(key);
  const S = [
    { pR: 2.32, r: 2.2, pitH: 1.14, deck: 1.5, bl: 1.6, br: 0.52, barrels: 1, wheelR: 0, pitch: -0.62, mast: 2.7, stack: 1.5 },
    { pR: 2.38, r: 2.26, pitH: 1.22, deck: 1.6, bl: 2.3, br: 0.34, barrels: 2, wheelR: 0.74, pitch: -0.5, mast: 2.7, stack: 1.7 },
    { pR: 2.44, r: 2.32, pitH: 1.3, deck: 1.7, bl: 2.9, br: 0.7, barrels: 1, wheelR: 0.88, pitch: -0.44, mast: 2.7, stack: 2.3 },
  ][tier];
  const b = new Builder();

  const py = plinth(b, { r: S.pR, h: 0.34, sides: 12, rocks: 5 });
  // EIGHT fat timber balks, not fourteen thin stakes. Same read, quarter cost.
  // Timber has to stay TIMBER. Ramping these to `woodWarm` (#E6CF92) turned
  // the palisade into cream columns and the whole engine read as masonry; the
  // family's tell is heavy dark-warm wood against light iron.
  b.ring(8, S.r - 0.14, py, (i) => {
    const hh = S.pitH * (0.92 + (i % 3) * 0.05);
    b.add(G.cyl6, { pos: [0, hh * 0.5, 0], scale: [0.3, hh, 0.3] }, { base: C.woodDark, top: C.wood, y0: py, y1: py + hh });
    b.add(G.cyl6, { pos: [0, hh + 0.06, 0], scale: [0.31, 0.12, 0.31] }, { base: C.wood, top: C.woodLit });
  });
  // one iron hoop, no rivets: at this size a rivet is 1 px
  b.add(G.cyl12, { pos: [0, py + 0.46, 0], scale: [S.r + 0.06, 0.18, S.r + 0.06] }, { base: C.ironDark, top: C.steel, y0: py + 0.36, y1: py + 0.56 });

  const deckY = S.deck;
  planks(b, { y: deckY - 0.18, r: S.r - 0.24, n: 7, thick: 0.2, base: C.woodDark, top: C.woodMid, rot: 0.4 });
  // six big canvas sandbags, not ten small ones
  b.ring(6, S.r - 0.34, deckY, (i) => {
    b.add(G.sphereLo, { pos: [0, 0.12, 0], rot: [0, i * 0.5, 0.1], scale: [0.42, 0.2, 0.3] },
      { base: C.stoneShade, top: C.stone, y0: deckY, y1: deckY + 0.26, lift: 0.6 });
  }, 0.3);

  // THE ACCENT AT TIER ONE (§4.2): a glowing coal brazier. Baked as hot vertex
  // colour into the body instead of a separate emissive part — one draw saved,
  // and the family reads as "fire" from the first purchase.
  b.add(G.cyl8, { pos: [-1.24, deckY + 0.22, -0.84], scale: [0.4, 0.26, 0.4] }, { base: C.ironDark, top: C.iron, y0: deckY, y1: deckY + 0.44 });
  b.add(G.cyl8, { pos: [-1.24, deckY + 0.4, -0.84], scale: [0.34, 0.12, 0.34] }, { base: C.ember, top: C.emberHot, y0: deckY + 0.34, y1: deckY + 0.48, lit: 1.5 });
  b.add(G.cone6, { pos: [-1.24, deckY + 0.62, -0.84], scale: [0.2, 0.34, 0.2] }, { base: C.emberLit, top: C.emberHot, y0: deckY + 0.46, y1: deckY + 0.8, lit: 1.6 });
  // one powder keg
  b.add(G.cyl8, { pos: [1.18, deckY + 0.3, -0.98], scale: [0.32, 0.36, 0.32] }, { base: C.woodMid, top: C.woodLit, y0: deckY, y1: deckY + 0.66 });

  // gun carriage
  b.add(G.cyl8, { pos: [0, deckY + 0.22, 0], scale: [1.06, 0.44, 1.06] }, { base: C.woodDark, top: C.wood, y0: deckY, y1: deckY + 0.44 });
  b.add(G.cyl8, { pos: [0, deckY + 0.46, 0], scale: [1.0, 0.16, 1.0] }, { base: C.ironDark, top: C.steel });

  if (S.wheelR > 0) {
    // WHEELS: the tier-2 mass change and the family's exclusive silhouette
    // element. Two big circles either side of a horizontal bar.
    for (const sx of [-1, 1]) {
      b.push({ pos: [sx * (S.wheelR + 0.86), deckY + S.wheelR * 0.5, -0.12] });
      wheel(b, { r: S.wheelR, tread: 0.2, spokes: 6, wood: C.woodMid, woodLit: C.woodWarm, iron: C.ironDark });
      b.pop();
    }
    b.add(G.box, { pos: [0, deckY + S.wheelR * 0.5, -0.12], scale: [(S.wheelR + 0.86) * 2, 0.18, 0.2] }, { base: C.ironDark, top: C.iron });
  }

  // Boiler + smokestack: the vertical that clears the contract's height floor.
  const stackX = 1.32, stackZ = -0.98;
  b.add(G.cyl8, { pos: [stackX, deckY + 0.46, stackZ], scale: [0.56, 0.9, 0.56] }, { base: C.ironDark, top: C.steel, y0: deckY, y1: deckY + 0.92 });
  const sh = S.stack;
  b.add(G.cyl8, { pos: [stackX, deckY + 0.92 + sh * 0.5, stackZ], scale: [0.28, sh, 0.28] }, { base: C.ironDark, top: C.steel, y0: deckY + 0.92, y1: deckY + 0.92 + sh });
  b.add(G.cyl8, { pos: [stackX, deckY + 0.92 + sh + 0.12, stackZ], scale: [0.4, 0.24, 0.4] }, { base: C.iron, top: C.steelHi });

  if (tier === 1) {
    // rear lean-to: shelters the powder, leaves the gun in plain view
    const pz = -S.r + 0.6;
    for (const sx of [-1, 1]) {
      b.add(G.cyl6, { pos: [sx * 1.25, deckY + 0.78, pz], scale: [0.17, 1.56, 0.17] }, { base: C.woodMid, top: C.woodLit, y0: deckY, y1: deckY + 1.56 });
    }
    b.add(G.box, { pos: [0, deckY + 1.46, pz + 0.4], rot: [0.72, 0, 0], scale: [2.4, 0.17, 1.12] },
      { base: C.woodDark, top: C.wood, y0: deckY + 1.16, y1: deckY + 1.8 });
  }

  b.push({ pos: [-1.42, deckY, -0.9], rot: -0.5 });
  const ft = flagpole(b, {
    y: 0, h: S.mast, r: 0.055, poleColor: C.woodMid,
    cloth: C.ember, clothDark: C.emberDark, trim: C.goldLit, bw: 0.74, bh: 0.56, bannerDrop: 0.26, pennant: true,
  });
  b.pop();
  const top = Math.max(deckY + 0.92 + sh + 0.3, deckY + ft);

  m.body = b.build(key + ':body');

  // --- rotating gun mount ----------------------------------------------
  const mountY = deckY + 0.46;
  const hb = new Builder();
  hb.add(G.cyl8, { pos: [0, 0.16, 0], scale: [0.92, 0.32, 0.92] }, { base: C.ironDark, top: C.iron, y0: 0, y1: 0.32 });
  for (const sx of [-1, 1]) {
    hb.add(G.box, { pos: [sx * 0.7, 0.54, -0.02], rot: [0, 0, sx * -0.06], scale: [0.26, 0.86, 0.8] }, { base: C.woodDark, top: C.wood, y0: 0.16, y1: 1.0 });
  }
  if (tier >= 2) {
    // Big Bertha gets an armoured blast shield across the front.
    // Big Bertha's tell: a wide armoured blast shield instead of tier 2's
    // timber lean-to, so the two heavy tiers do not read as the same blob.
    hb.add(G.box, { pos: [0, 0.7, 0.8], rot: [-0.2, 0, 0], scale: [2.3, 1.15, 0.2] }, { base: C.iron, top: C.steel, y0: 0.2, y1: 1.3 });
    hb.add(G.box, { pos: [0, 1.3, 0.74], scale: [2.36, 0.16, 0.28] }, { base: C.steel, top: C.steelHi });
  }
  hb.push({ pos: [-1.4, 0.26, 0.58], rot: 0.62 });
  figure(hb, {
    skin: C.skin, cloth: C.ember, clothDark: C.emberDark,
    metal: C.steel, metalDark: C.ironDark, accent: C.emberLit,
    weapon: 'ramrod', helm: 'kettle', scale: GARRISON,
  });
  hb.pop();
  // --- the barrel: the protruding silhouette element --------------------
  // Barrel, trunnions and gunner are ONE buffer. Bible §6 says the recoil
  // "kicks the whole tower sprite back", so there was never a reason for the
  // barrel to slide independently of the carriage that holds it — and merging
  // them halves this family's per-tower draw cost.
  const sb = hb;
  const pitch = S.pitch, bl = S.bl, br = S.br;
  sb.push({ pos: [0, 0.66, 0], rot: [pitch, 0, 0] });
  if (S.barrels === 1) {
    sb.add(G.cyl12, { pos: [0, 0, bl * 0.4], rot: [Math.PI / 2, 0, 0], scale: [br, bl, br] }, { base: C.ironDark, top: C.iron, y0: -br, y1: br, lift: 0.45 });
    sb.add(G.sphereLo, { pos: [0, 0, -0.34], scale: br * 1.12 }, { base: C.ironDark, top: C.iron, y0: -br, y1: br, lift: 0.45 });
    sb.add(G.cyl12, { pos: [0, 0, bl * 0.9], rot: [Math.PI / 2, 0, 0], scale: [br * 1.18, 0.26, br * 1.18] }, { base: C.iron, top: C.steel, y0: -br, y1: br, lift: 0.45 });
    sb.add(G.tube12, { pos: [0, 0, bl * 0.93], rot: [Math.PI / 2, 0, 0], scale: [br * 0.82, 0.3, br * 0.82] }, { base: C.ironCrease, lift: 0.4 });
    sb.add(G.cyl12, { pos: [0, 0, bl * 0.38], rot: [Math.PI / 2, 0, 0], scale: [br * 1.1, 0.16, br * 1.1] }, { base: C.iron, top: C.steel, y0: -br, y1: br, lift: 0.45 });
  } else {
    // Twin gun: two long tubes on a common cradle — a wide horizontal bar.
    sb.add(G.cyl12, { pos: [0, 0, bl * 0.18], rot: [Math.PI / 2, 0, 0], scale: [0.72, bl * 0.66, 0.72] }, { base: C.ironDark, top: C.iron, y0: -0.7, y1: 0.7, lift: 0.45 });
    for (const sx of [-1, 1]) {
      const ox = sx * 0.58;
      sb.add(G.cyl10, { pos: [ox, 0.06, bl * 0.5], rot: [Math.PI / 2, 0, 0], scale: [br, bl, br] }, { base: C.ironDark, top: C.iron, y0: -br, y1: br, lift: 0.45 });
      sb.add(G.cyl10, { pos: [ox, 0.06, bl * 0.96], rot: [Math.PI / 2, 0, 0], scale: [br * 1.2, 0.2, br * 1.2] }, { base: C.iron, top: C.steel, y0: -br, y1: br, lift: 0.45 });
      sb.add(G.tube12, { pos: [ox, 0.06, bl * 0.98], rot: [Math.PI / 2, 0, 0], scale: [br * 0.8, 0.24, br * 0.8] }, { base: C.ironCrease, lift: 0.4 });
    }
  }
  sb.pop();
  m.head = { geo: hb.build(key + ':head'), y: mountY, mode: 'aim', fire: 'recoil' };

  const reach = bl * 0.95;
  m.muzzle = { r: Math.cos(-pitch) * reach, y: mountY + 0.66 + Math.sin(-pitch) * reach };
  m.height = Math.max(top, m.muzzle.y + 0.4);
  m.hitR = S.pR;
  return m;
}

// --- tier 4a: DWAARP — wide armoured dome, radial flame vents -------------
function dwaarp(key) {
  const G = prims();
  const m = new Model(key);
  const b = new Builder();

  const py = plinth(b, { r: 2.48, h: 0.4, sides: 12, rocks: 5 });
  drum(b, { y0: py, h: 1.12, r0: 2.06, r1: 1.92, sides: 12, base: C.ironDark, top: C.steel });
  rivetBand(b, { y: py + 0.2, r: 2.1, h: 0.2, sides: 12, base: C.ironDark, top: C.steelHi, rivets: 8, rivetColor: C.steelHi, rivetR: 0.07 });
  b.ring(4, 2.08, py, () => {
    b.add(G.cyl8, { pos: [0, 0.54, 0.2], rot: [0.26, 0, 0], scale: [0.28, 1.1, 0.28] }, { base: C.ironDark, top: C.steel, y0: py, y1: py + 1.2 });
    b.add(G.cyl8, { pos: [0, 0.14, 0.3], scale: [0.38, 0.28, 0.38] }, { base: C.iron, top: C.steelHi });
  }, Math.PI / 4);

  const domeY = py + 1.12;
  b.add(G.dome, { pos: [0, domeY, 0], scale: [1.9, 1.2, 1.9] }, { base: C.ironDark, top: C.steel, y0: domeY, y1: domeY + 1.2 });
  b.ring(6, 0, domeY, () => {
    b.add(torus(0.04, 5, 10, Math.PI * 0.5), { rot: [0, Math.PI / 2, 0], scale: [1.88, 1.18, 1.88] }, { base: C.iron, top: C.steelHi, y0: domeY, y1: domeY + 1.16 });
  });
  b.ring(6, 1.82, py + 0.62, () => {
    b.add(G.cyl8, { pos: [0, 0.06, 0.44], rot: [1.15, 0, 0], scale: [0.22, 1.0, 0.22] }, { base: C.ironDark, top: C.iron, y0: py + 0.3, y1: py + 1.0 });
    b.add(G.cyl8, { pos: [0, -0.24, 0.82], rot: [1.15, 0, 0], scale: [0.3, 0.22, 0.3] }, { base: C.iron, top: C.steelHi });
  }, Math.PI / 6);
  b.add(G.cyl12, { pos: [0, domeY + 0.34, 1.42], rot: [1.28, 0, 0], scale: [0.48, 1.6, 0.48] }, { base: C.ironDark, top: C.iron, y0: domeY - 0.2, y1: domeY + 0.9 });
  b.add(G.cyl12, { pos: [0, domeY + 0.66, 2.14], rot: [1.28, 0, 0], scale: [0.58, 0.26, 0.58] }, { base: C.iron, top: C.steelHi });
  for (const [cx, cz] of [[-1.12, -0.95], [1.12, -0.95]]) {
    b.add(G.cyl8, { pos: [cx, domeY + 0.9, cz], rot: [0.12, 0, cx > 0 ? -0.14 : 0.14], scale: [0.24, 1.5, 0.24] }, { base: C.ironDark, top: C.steel, y0: domeY, y1: domeY + 1.6 });
    b.add(G.cyl8, { pos: [cx * 1.1, domeY + 1.66, cz], scale: [0.32, 0.22, 0.32] }, { base: C.iron, top: C.steelHi });
  }

  b.push({ pos: [1.08, py + 0.4, 1.08], rot: -0.7 });
  figure(b, { skin: C.skin, cloth: C.ember, clothDark: C.emberDark, metal: C.steel, metalDark: C.iron, accent: C.emberLit, weapon: 'ramrod', helm: 'kettle', scale: GARRISON });
  b.pop();

  m.body = b.build(key + ':body');

  const gb = new Builder();
  gb.add(G.cyl12, { pos: [0, 0, 0], scale: [0.68, 0.26, 0.68] }, { base: C.emberHot, top: C.emberLit, y0: -0.2, y1: 0.2 });
  gb.ring(6, 1.82, -1.02, () => {
    gb.add(G.cyl8, { pos: [0, -0.26, 0.84], rot: [1.15, 0, 0], scale: [0.22, 0.08, 0.22] }, { base: C.emberLit });
  }, Math.PI / 6);
  m.glow = { geo: gb.build(key + ':glow'), pos: [0, domeY + 1.28, 0], color: C.ember, emissive: 1.7, mode: 'pulse', parent: 'body' };

  m.height = domeY + 1.8;

  const sb = new Builder();
  sb.add(G.cyl12, { pos: [0, 0, 0.74], rot: [Math.PI / 2 - 1.28, 0, 0], scale: [0.4, 1.4, 0.4] }, { base: C.ironDark, top: C.iron, y0: -0.4, y1: 0.4, lift: 0.45 });
  sb.add(G.cyl12, { pos: [0, -0.38, 1.12], rot: [Math.PI / 2 - 1.28, 0, 0], scale: [0.48, 0.24, 0.48] }, { base: C.iron, top: C.emberLit });
  m.shooter = { geo: sb.build(key + ':shooter'), pos: [0, domeY + 0.7, 0.5], mode: 'recoil' };

  m.muzzle = { r: 2.0, y: domeY + 1.1 };
  m.hitR = 2.48;
  return m;
}

// --- tier 4b: TESLA x104 — a tall coil with a glowing ball ---------------
function teslaCoil(key) {
  const G = prims();
  const m = new Model(key);
  const b = new Builder();

  const py = plinth(b, { r: 2.4, h: 0.38, sides: 12, rocks: 5 });
  drum(b, { y0: py, h: 0.88, r0: 1.9, r1: 1.76, sides: 12, base: C.ironDark, top: C.steel });
  rivetBand(b, { y: py + 0.2, r: 1.94, h: 0.18, sides: 12, base: C.ironDark, top: C.steelHi, rivets: 8, rivetColor: C.steelHi, rivetR: 0.07 });
  planks(b, { y: py + 0.88, r: 1.7, n: 7, thick: 0.16, base: C.woodMid, top: C.woodWarm, rot: 0.4 });
  const deckY = py + 1.04;

  // four ceramic insulator stacks and a copper bus ring
  b.ring(4, 1.5, deckY, () => {
    for (let i = 0; i < 2; i++) {
      b.add(G.cyl8, { pos: [0, 0.16 + i * 0.3, 0], scale: [0.3 - i * 0.03, 0.14, 0.3 - i * 0.03] }, { base: C.stonePale, top: C.stoneHi, y0: deckY, y1: deckY + 0.8 });
    }
    b.add(G.cyl6, { pos: [0, 0.86, 0], scale: [0.12, 0.6, 0.12] }, { base: C.gold, top: C.goldLit, y0: deckY + 0.5, y1: deckY + 1.2 });
  }, Math.PI / 4);
  b.add(torus(0.055, 5, 20), { pos: [0, deckY + 1.18, 0], rot: [Math.PI / 2, 0, 0], scale: 1.5 }, { base: C.gold, top: C.goldLit, y0: deckY + 1.06, y1: deckY + 1.3 });

  const coilY = deckY;
  b.add(G.cyl12, { pos: [0, coilY + 0.95, 0], scale: [0.46, 1.9, 0.46] }, { base: C.woodMid, top: C.woodLit, y0: coilY, y1: coilY + 1.9 });
  for (let i = 0; i < 8; i++) {
    const t = i / 7;
    const yy = coilY + 0.24 + t * 1.6;
    const rr = 0.68 - t * 0.22;
    b.add(torus(0.075 / rr, 4, 14), { pos: [0, yy, 0], rot: [Math.PI / 2, 0, 0], scale: rr },
      { base: i % 2 ? C.gold : C.goldLit, top: C.goldLit, y0: yy - 0.08, y1: yy + 0.08 });
  }
  const capY = coilY + 2.02;
  b.add(G.cyl8, { pos: [0, capY, 0], scale: [0.38, 0.22, 0.38] }, { base: C.ironDark, top: C.steelHi, y0: capY - 0.11, y1: capY + 0.11 });
  b.ring(3, 0.34, capY, () => {
    b.add(G.cyl5, { pos: [0, 0.52, 0.3], rot: [0.5, 0, 0], scale: [0.06, 1.1, 0.06] }, { base: C.steel, top: C.sparkHot, y0: capY, y1: capY + 1.15 });
    b.add(G.sphereLo, { pos: [0, 0.98, 0.56], scale: 0.13 }, { base: C.spark });
  });

  b.push({ pos: [1.34, deckY, 0.98], rot: -0.6 });
  b.add(G.box, { pos: [0, 0.3, 0], scale: [0.8, 0.6, 0.44] }, { base: C.ironDark, top: C.steel, y0: deckY, y1: deckY + 0.62 });
  b.add(G.box, { pos: [0, 0.62, 0.06], rot: [-0.4, 0, 0], scale: [0.74, 0.1, 0.36] }, { base: C.iron, top: C.steelHi });
  b.pop();
  b.push({ pos: [-1.2, deckY, 1.06], rot: 0.7 });
  figure(b, { skin: C.skin, cloth: C.blue, clothDark: C.blueDeep, metal: C.steel, metalDark: C.iron, accent: C.spark, weapon: 'ramrod', helm: 'kettle', scale: GARRISON });
  b.pop();

  m.body = b.build(key + ':body');

  const ballY = capY + 0.5;
  const gb = new Builder();
  gb.add(G.sphere, { pos: [0, 0, 0], scale: 0.6 }, { base: C.sparkHot, top: C.spark, y0: -0.62, y1: 0.62 });
  gb.add(torus(0.06, 5, 18), { rot: [1.3, 0.3, 0], scale: 0.88 }, { base: C.spark });
  gb.add(torus(0.05, 5, 18), { rot: [-0.7, 1.2, 0], scale: 0.8 }, { base: C.sparkHot });
  m.glow = { geo: gb.build(key + ':glow'), pos: [0, ballY, 0], color: C.spark, emissive: 2.3, mode: 'pulse', parent: 'body' };
  m.height = ballY + 0.9;

  m.muzzle = { r: 0, y: ballY };
  m.hitR = 2.4;
  return m;
}

export { C as TOWER_COLORS };
