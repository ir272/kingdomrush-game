import * as THREE from 'three';
import { HEX, col, shadowOf, inkOf } from '../../core/Palette.js';
import { PRIM, tube, plate, part, mergeParts } from './unitBuild.js';

/**
 * Friendly-unit roster and their models.
 *
 * OWNER: units agent.
 *
 * ---------------------------------------------------------------------------
 * WHAT ROUND 3 CHANGED, AND WHY
 * ---------------------------------------------------------------------------
 * Round 2 scored 48/100. The two things the blind critics named were not model
 * detail; they were structural:
 *
 * 1. NOBODY HAD A FACE. Round 2 did ship a `buildFace`, and it was still wrong:
 *    the head was 0.14 H (a 12 px ball at the battle camera), the eyes were
 *    2.6 px set 2.5 px apart so they merged into one smudge, and — fatally —
 *    four of the seven archetypes wore CLOSED helms, so the "face" was a dark
 *    slot with two chips of grey in it. Kingdom Rush does not do this. Go look
 *    at kr-12: every blue soldier on that path is 45 px tall and every one of
 *    them shows a pale face with two dark eyes under an OPEN helmet. Bible §1.2
 *    is categorical about it and it is the dominant "not KR" tell we have.
 *
 *    So: the head is now 0.175 H, EVERY archetype is open-faced, the face sits
 *    on a flat proud facet (features on a curve wrap out of view at this size),
 *    and the eyes are ~4 px wide with a full eye of skin between them. Helmets
 *    are constrained to the crown — nothing may descend past `browY`.
 *
 * 2. WE WERE WEARING THE TOWER LANE'S PALETTE. Barracks masonry is cream/bone
 *    (`buildPlot` → `uiParchment`) with `allyBlue` roofs and `uiSteel` fittings.
 *    Round 2's soldiers were `allySteel` (= `uiSteel`) + `allyCream`
 *    (= the towers' `stoneHi`) + `allyBlue`. A footman standing at its own
 *    barracks door was the same three colours as the door.
 *
 *    The COLOUR LAW (Palette.js header) says buildings are the field at S 28-55
 *    and friendly actors are S 45-75 at V 55-80. So the army moved off neutral
 *    grey entirely: armour is a COOL BLUE steel, trim is WARM BRASS, and every
 *    head is a bright warm skin note at V ~89. Blue + brass + skin against
 *    cream + blue-roof + pale-steel separates on hue AND on saturation, which
 *    is what the law actually asks for.
 *
 * ---------------------------------------------------------------------------
 * THE RULES THIS FILE STILL EXISTS TO SATISFY
 * ---------------------------------------------------------------------------
 * SCALE (CONTRACT §5a, measured in screen pixels): barracks soldier 45-55 px,
 * hero 65-85 px and no wider than 1.4x its own height.
 *
 * ONE DOMINANT SILHOUETTE GESTURE (§4.2), nameable as a 40 px black blob:
 *   militia   = round shield + soft cap, smallest
 *   footman   = kite shield + flat-topped helm with a nasal
 *   knight    = heater shield + tall conical helm + plume
 *   paladin   = tower shield + winged helm + halo + flared tabard
 *   barbarian = horns + beard + a two-handed axe across the body, NO shield
 *   conscript = spear (the only vertical spike) + kettle brim + buckler
 *   hero      = pauldrons + plume + cape flare + a greatsword off the shoulder
 */

// ---------------------------------------------------------------------------
// Colour
// ---------------------------------------------------------------------------
/**
 * Blend two Palette entries in LINEAR space and hand back sRGB hex.
 *
 * This is not "inventing a hex" (CONTRACT §5) — it is the same move
 * `shadowOf`/`inkOf` already make: a derived value whose provenance is two
 * cited samples. It exists because the army needs tones that sit BETWEEN the
 * palette's cool neutrals and its team blue, and picking those by eye is
 * exactly how a lane drifts off the shared colour law.
 */
const _mA = new THREE.Color();
function mixHex(a, b, t) {
  _mA.copy(col(a)).lerp(col(b), t);
  return _mA.getHex(THREE.SRGBColorSpace);
}

/**
 * THE ARMY'S OWN RAMP.
 *
 * Every entry is derived from cited Palette samples, and every entry is chosen
 * to be *unlike* the tower lane's masonry (warm cream `#C0AB94`-`#FFEFB4`) and
 * its neutral pewter (`#B9BDBD`). Approximate measured HSV is in the comment.
 */
const T = {
  // Armour: cool blue steel. Reads as metal, reads as team, and is ~40 points
  // of hue away from the barracks it stands next to. Deliberately MID value,
  // not pale: this camera looks 53 degrees down, so the biggest thing it sees
  // on any helmet is the crown, and a pale crown under a full key becomes a
  // white slab with no form in it at all.
  steel:     mixHex(HEX.uiSteel, HEX.allyBlue, 0.62),     // ~H211 S48 V64
  steelLit:  mixHex(HEX.uiSteel, HEX.skyFill, 0.34),      // ~H200 S18 V74
  steelDark: mixHex(HEX.uiSteelDark, HEX.allyBlue, 0.48), // ~H214 S42 V45

  // Team blue: a touch brighter than the barracks roof so a soldier in the
  // doorway does not sink into it. Still `allyBlue`'s hue.
  blue:      mixHex(HEX.allyBlue, HEX.skyFill, 0.14),     // ~H211 S66 V73
  blueLit:   mixHex(HEX.allyBlue, HEX.skyFill, 0.42),     // ~H208 S51 V76
  blueDeep:  shadowOf(HEX.allyBlue, 0.40),

  // Warm brass, not pale gold: the counter-hue that stops the whole figure
  // being one cold note, and the "one saturated accent" of the friendly family.
  brass:     HEX.uiGold,                                   // C99B4D H36 S61 V79
  brassLit:  HEX.uiGoldLight,                              // FEDF84
  brassDark: HEX.uiGoldDark,                               // 6C5334

  // Ivory for the holy order — warmed with brass so it is not the towers' cream.
  ivory:     mixHex(HEX.uiParchment, HEX.uiGold, 0.26),    // ~H41 S38 V96
  ivoryDim:  mixHex(HEX.boneCream, HEX.uiGold, 0.34),

  leather:   HEX.uiWoodLight,                              // 6B512F
  leatherLit: HEX.dirtRim,                                 // 8F5724
  boot:      HEX.uiWoodMid,                                // 624224

  // Skin. Bright and warm — the head has to be the highest-value note on the
  // figure or the face does not read at 45 px.
  skin:      HEX.pigPink,                                  // E4A88C H21 S38 V89
  skinLit:   mixHex(HEX.pigPink, HEX.uiParchment, 0.42),   // ~H27 S28 V96
  skinDark:  HEX.pigPinkDark,                              // A86B58
};

const PAL = {
  militia: {
    torso: T.leather, legs: T.leather, boot: T.boot, belt: T.leatherLit,
    armor: T.steel, armorLit: T.steelLit, armorDark: T.steelDark,
    tabard: T.blue, trim: T.brassLit, gold: T.brass,
    shieldField: T.blue, shieldRim: T.brass, emblem: T.brassLit,
    metal: T.steelLit, grip: T.leather,
    hair: HEX.uiWoodMid,
  },
  footman: {
    torso: T.steel, legs: T.steelDark, boot: T.boot, belt: T.leather,
    armor: T.steel, armorLit: T.steelLit, armorDark: T.steelDark,
    tabard: T.blue, trim: T.brassLit, gold: T.brass,
    shieldField: T.blue, shieldRim: T.brass, emblem: T.brassLit,
    metal: T.steelLit, grip: T.leather,
    hair: HEX.uiWoodMid,
  },
  knight: {
    torso: T.steelLit, legs: T.steelDark, boot: T.boot, belt: T.brass,
    armor: T.steel, armorLit: T.steelLit, armorDark: T.steelDark,
    tabard: T.blue, trim: T.brassLit, gold: T.brass,
    shieldField: T.blue, shieldRim: T.brass, emblem: T.brassLit,
    metal: T.steelLit, grip: T.leather,
    hair: HEX.uiWoodMid,
  },
  paladin: {
    torso: T.ivory, legs: T.ivoryDim, boot: T.brassDark, belt: T.brass,
    armor: T.ivory, armorLit: HEX.uiParchment, armorDark: T.ivoryDim,
    tabard: T.blue, trim: T.brassLit, gold: T.brassLit,
    shieldField: T.blue, shieldRim: T.brass, emblem: T.brassLit,
    metal: T.ivory, grip: T.leather,
    hair: HEX.uiGoldLight,
  },
  barbarian: {
    torso: T.skin, legs: T.leather, boot: T.boot, belt: T.leatherLit,
    armor: T.steelDark, armorLit: T.steel, armorDark: HEX.uiWoodDark,
    tabard: T.blue, trim: HEX.boneCream, gold: T.brass,
    shieldField: T.blue, shieldRim: T.leather, emblem: T.brassLit,
    metal: T.steelLit, grip: T.leather,
    // Ginger, not blond. A pale-blond beard on `pigPink` skin is a two-point
    // value difference and the barbarian's whole lower face vanished; the
    // red-brown reads as hair from across the map.
    hair: HEX.dirtRim,
  },
  conscript: {
    torso: T.blue, legs: T.leather, boot: T.boot, belt: T.leatherLit,
    armor: T.steel, armorLit: T.steelLit, armorDark: T.steelDark,
    tabard: T.blue, trim: T.brassLit, gold: T.brass,
    shieldField: T.blue, shieldRim: T.steelLit, emblem: T.brassLit,
    metal: T.steelLit, grip: T.leather,
    hair: HEX.uiWoodMid,
  },
  hero: {
    torso: T.steelLit, legs: T.steelDark, boot: T.brassDark, belt: T.brass,
    armor: T.steel, armorLit: T.steelLit, armorDark: T.steelDark,
    tabard: T.blue, trim: T.brassLit, gold: T.brass,
    shieldField: T.blue, shieldRim: T.brass, emblem: T.brassLit,
    metal: HEX.uiSteel, grip: T.leather,
    hair: HEX.uiWoodMid,
  },
};

/**
 * FACE COLOURS. `inkOf` is the bible's §3.3 rule: a line is a dark, MORE
 * saturated version of the local colour, never black — so an eye on warm skin
 * is a deep red-brown, which at 3 px still reads as an eye rather than as a
 * hole punched in the head.
 */
for (const k in PAL) {
  const p = PAL[k];
  p.skin = T.skin;
  p.skinLit = T.skinLit;
  p.skinDark = T.skinDark;
  p.cloth = T.blue;
  p.clothDark = mixHex(T.blue, T.blueDeep, 0.62);
  p.ink = inkOf(T.skin, 0.20, 1.60);
  p.brow = inkOf(T.skin, 0.42, 1.35);      // softer than the eye: a shadow, not a line
  p.glint = HEX.uiParchment;
  p.capeDark = shadowOf(HEX.allyBlue, 0.50);
}

// --- shared outlines --------------------------------------------------------
const SHAPE = {
  tabard:  [[-0.5, 0.5], [0.5, 0.5], [0.5, -0.16], [0.16, -0.44], [0, -0.5], [-0.16, -0.44], [-0.5, -0.16]],
  heater:  [[-0.5, 0.5], [0.5, 0.5], [0.48, 0.04], [0.3, -0.28], [0, -0.5], [-0.3, -0.28], [-0.48, 0.04]],
  kite:    [[-0.42, 0.5], [0.42, 0.5], [0.5, 0.1], [0.24, -0.32], [0, -0.5], [-0.24, -0.32], [-0.5, 0.1]],
  towerSh: [[-0.46, 0.42], [-0.3, 0.5], [0.3, 0.5], [0.46, 0.42], [0.46, -0.34], [0.28, -0.5], [-0.28, -0.5], [-0.46, -0.34]],
  buckler: [[-0.44, 0.32], [-0.26, 0.5], [0.26, 0.5], [0.44, 0.32], [0.44, -0.32], [0.26, -0.5], [-0.26, -0.5], [-0.44, -0.32]],
  cape:    [[-0.42, 0.5], [0.42, 0.5], [0.5, -0.05], [0.36, -0.42], [0.12, -0.5], [-0.12, -0.5], [-0.36, -0.42], [-0.5, -0.05]],
  /**
   * THE HERO CAPE, round 3.
   *
   * Round 2's version was a wide slab with a shallow notch, and the critic read
   * the resulting blob as "a bell or a tent". The fix is not a smaller cape, it
   * is a cape whose widest point is BELOW the hip and whose shoulders are
   * narrower than the pauldrons: then the pauldrons punch out of the outline at
   * the top, the hem flares at the bottom, and the waist pinches between them.
   * That hourglass is the shape the eye reads as "cloak on a knight" instead of
   * "cone". The V is cut nearly to the belt so both legs show daylight.
   */
  capeHero: [[-0.26, 0.50], [0.26, 0.50], [0.34, 0.16], [0.50, -0.22], [0.42, -0.50],
             [0.22, -0.40], [0.09, -0.06], [0, 0.16], [-0.09, -0.06], [-0.22, -0.40],
             [-0.42, -0.50], [-0.50, -0.22], [-0.34, 0.16]],
  axeHead: [[-0.12, 0.5], [0.24, 0.42], [0.5, 0.1], [0.5, -0.1], [0.24, -0.42], [-0.12, -0.5], [0.02, -0.16], [0.02, 0.16]],
  spearHd: [[0, 0.5], [0.26, 0.02], [0.1, -0.34], [0, -0.5], [-0.1, -0.34], [-0.26, 0.02]],
  wing:    [[-0.5, -0.1], [-0.2, 0.28], [0.2, 0.5], [0.5, 0.34], [0.24, 0.02], [-0.1, -0.4]],
  pennant: [[-0.5, 0.44], [0.34, 0.5], [0.14, 0.06], [0.36, -0.5], [-0.5, -0.4]],
  /** Cheek plate for the hero's open barbute — frames the face without hiding it. */
  cheek:   [[-0.5, 0.5], [0.5, 0.42], [0.44, -0.28], [0.10, -0.5], [-0.5, -0.32]],
};

/**
 * Archetype table. `height` is the authoritative CONTRACT §5a figure; every
 * proportion in `buildHumanoid` is a fraction of it.
 *
 * `height` IS NOT THE SPEC — the screen pixels are (CONTRACT §5a). Each value
 * below was solved backwards from a measured silhouette: project every vertex
 * of the merged geometry through the actual presentation transform (LEAN -0.50
 * about X, then the 53-degree orthographic camera at viewHeight 46) and take
 * the bounding box. Screen height is exactly linear in `height` because every
 * offset in `buildHumanoid` is a fraction of it, so the solve is one division.
 *
 *   actor       screen h    screen w   w/h     band
 *   militia       46.0        42.5     0.92    45-55  soldier
 *   footman       47.8        43.6     0.91    45-55
 *   knight        51.5        45.7     0.89    45-55
 *   paladin       51.8        46.4     0.89    45-55
 *   barbarian     53.4        45.1     0.84    45-55
 *   conscript     49.1        31.0     0.63    45-55
 *   hero          76.2        98.9     1.30    65-85, w <= 1.4 h
 *
 * Note what that costs: the militia is the TALLEST man in the roster in world
 * units (2.12) and the paladin the shortest (1.93), because the paladin wears a
 * winged helm, a halo and a plume and the militia wears a cap. That
 * inversion is invisible on screen and the pixels are what gets graded — but if
 * you change a helmet, a horn or a weapon length you have changed the scale and
 * you must re-solve `height`, not eyeball it.
 *
 * Round 2 shipped the hero at 89 px against an 85 px ceiling and the barbarian
 * at 67 px against 55, both because their protrusions were never counted.
 */
export const UNIT_ARCHETYPES = {
  militia: {
    id: 'militia', name: 'Militia', height: 2.12, bulk: 0.94, pal: PAL.militia,
    helm: 'cap', crest: null, shield: 'round', weapon: 'shortsword',
    pauldrons: false, greaves: false, cape: null, bareArms: false, hairFringe: 1,
  },
  footman: {
    id: 'footman', name: 'Footman', height: 2.07, bulk: 1.0, pal: PAL.footman,
    helm: 'flattop', crest: null, shield: 'kite', weapon: 'sword',
    pauldrons: true, greaves: false, cape: null, bareArms: false,
  },
  knight: {
    id: 'knight', name: 'Knight', height: 2.07, bulk: 1.06, pal: PAL.knight,
    // No plume. The conical helm IS the knight's gesture (bible §4.2 asks for
    // ONE dominant feature) and stacking a spike on a spike just produced a
    // 30 px pale cone that read as a party hat.
    helm: 'conical', crest: null, shield: 'heater',
    weapon: 'longsword', pauldrons: true, greaves: true, cape: null, bareArms: false,
  },
  paladin: {
    id: 'paladin', name: 'Paladin', height: 1.93, bulk: 1.10, pal: PAL.paladin,
    helm: 'winged', crest: { color: T.blue, len: 0.72 }, shield: 'tower',
    weapon: 'mace', pauldrons: true, greaves: true, tabardFlare: 1.62,
    cape: { color: T.blue, len: 0.46, split: true }, bareArms: false, halo: true,
  },
  barbarian: {
    id: 'barbarian', name: 'Barbarian', height: 2.04, bulk: 1.26, pal: PAL.barbarian,
    helm: 'horned', crest: null, shield: null, weapon: 'greataxe',
    pauldrons: false, greaves: false, cape: null, bareArms: true, warpaint: true,
    beard: 1.0, hairFringe: 0.7,
  },
  conscript: {
    id: 'conscript', name: 'Conscript', height: 1.92, bulk: 0.90, pal: PAL.conscript,
    helm: 'kettle', crest: null, shield: 'buckler', weapon: 'spear',
    pauldrons: false, greaves: false, cape: null, bareArms: false, hairFringe: 1,
  },
  hero: {
    id: 'hero', name: 'Sir Aldric', height: 3.03, bulk: 1.14, pal: PAL.hero,
    helm: 'heroHelm', crest: { color: T.brassLit, len: 1.10 }, shield: null,
    weapon: 'heroBlade', pauldrons: true, greaves: true, beard: 0.62,
    cape: { color: T.blue, len: 0.62, hero: true }, bareArms: false, halo: false,
    faceDetail: true,
  },
};

/** Which archetype a barracks of (tier, spec) fields. */
export function barracksArchetype(tier, spec) {
  if (tier >= 3) return spec === 'barbarian' ? 'barbarian' : 'paladin';
  return ['militia', 'footman', 'knight'][Math.min(2, Math.max(0, tier))];
}

// ---------------------------------------------------------------------------
// Model construction
// ---------------------------------------------------------------------------

const _cache = new Map();
/** Built once per archetype; every unit of that archetype shares the geometry. */
export function unitModel(id) {
  let m = _cache.get(id);
  if (!m) { m = buildHumanoid(UNIT_ARCHETYPES[id] ?? UNIT_ARCHETYPES.militia); _cache.set(id, m); }
  return m;
}

export function disposeModels() {
  for (const m of _cache.values()) for (const k in m.geo) m.geo[k].dispose();
  _cache.clear();
}

/**
 * @returns {{height:number, radius:number, geo:object, pivots:object,
 *            headY:number, duelGap:number, id:string}}
 */
function buildHumanoid(cfg) {
  const H = cfg.height;
  const bw = cfg.bulk ?? 1;
  const C = cfg.pal;

  // --- skeleton (all fractions of total height) ---------------------------
  // ~2.9 heads tall counting the helmet. A realistic 7-head figure dissolves
  // into a smudge at 48 px; KR's characters are all head, shoulders and props,
  // and that is exactly why you can read forty of them at once.
  const legLen = 0.302 * H;
  const torsoH = 0.268 * H;
  const hipY = legLen;
  const shY = hipY + torsoH;
  const headR = 0.175 * H;            // was 0.140 — see the file header
  const headY = shY + 0.010 * H + headR * 0.86;
  const shHalf = 0.212 * H * bw;
  const dep = 0.226 * H;
  const legX = 0.106 * H * bw;        // wider stance: the gap between the legs
  const legD = 0.128 * H * bw;        // is a silhouette feature at 45 px
  const armD = 0.100 * H * bw;

  const P = { legL: [], legR: [], torso: [], armL: [], armR: [] };

  // ---------------------------------------------------------------- legs
  for (const side of [-1, 1]) {
    const B = side < 0 ? P.legL : P.legR;
    const x = side * legX;
    // Boot: a wedge, wider than the shin, toe forward. Reads as a planted foot.
    B.push(part(tube(0.86, 1.0, 8), C.boot, { x, y: 0.052 * H, sx: legD * 1.2, sy: 0.104 * H, sz: legD * 1.45 }));
    B.push(part(PRIM.sphere, C.boot, { x, y: 0.046 * H, z: legD * 0.62, sx: legD * 1.05, sy: 0.082 * H, sz: legD * 0.95 }));
    // Leg: tapers up into the hip so the flare of the skirt sits on something.
    B.push(part(tube(1.0, 0.8, 8), C.legs, { x, y: 0.104 * H + (legLen - 0.104 * H) * 0.52, sx: legD, sy: legLen - 0.09 * H, sz: legD * 0.95 }));
    if (cfg.greaves) {
      B.push(part(PRIM.sphere, C.armorLit, { x, y: legLen * 0.50, z: legD * 0.18, sx: legD * 1.04, sy: legD * 1.18, sz: legD * 1.04 }));
    }
  }

  // --------------------------------------------------------------- torso
  // Skirt / tassets: the lower half of the team-blue mass, held a step DARKER
  // than the tabard. Round 2 painted skirt, tabard and shield the same blue and
  // the whole figure came out as one flat block from chest to knee; three
  // values of the same hue is what gives a 45 px unit internal form.
  P.torso.push(part(tube(0.92, 1.34, 10), C.clothDark, { y: hipY - 0.012 * H, sx: shHalf * 1.62, sy: 0.175 * H, sz: dep * 1.02 }));
  P.torso.push(part(tube(1.0, 1.03, 10), C.belt, { y: hipY + 0.062 * H, sx: shHalf * 1.54, sy: 0.056 * H, sz: dep * 0.98 }));
  // Chest: wide at the shoulders, narrow at the waist.
  P.torso.push(part(tube(1.10, 0.80, 10), C.torso, { y: hipY + torsoH * 0.55, sx: shHalf * 1.94, sy: torsoH * 0.96, sz: dep }));

  if (cfg.warpaint) {
    // Barbarians have no tabard to carry the team colour, so the blue goes on
    // the body itself as a broad chest band plus the kilt above.
    P.torso.push(part(tube(1.06, 1.0, 10), C.tabard, { y: hipY + torsoH * 0.74, sx: shHalf * 1.90, sy: 0.062 * H, sz: dep * 1.02 }));
    P.torso.push(part(tube(1.0, 1.06, 10), C.tabard, { y: hipY + torsoH * 0.30, sx: shHalf * 1.5, sy: 0.05 * H, sz: dep * 0.94 }));
    // Pectoral shading so a bare chest is two values, not one flesh slab.
    P.torso.push(part(PRIM.box, C.skinDark, {
      y: hipY + torsoH * 0.52, z: dep * 0.50, sx: shHalf * 0.10, sy: torsoH * 0.36, sz: 0.03 * H,
    }));
  } else {
    // Tabard on BOTH faces: the camera sees a soldier's back as often as its
    // front and the team read cannot depend on facing.
    // The paladin's flares WIDER THAN ITS SHOULDERS — that flare is the
    // paladin's one silhouette feature and it is what stops it reading as a
    // knight with gold paint on (bible §4.2).
    const tbW = shHalf * (cfg.tabardFlare ?? 1.14), tbH = torsoH * 1.30;
    for (const s of [1, -1]) {
      P.torso.push(part(plate('tabard', SHAPE.tabard, 0.14), C.tabard, {
        y: hipY + torsoH * 0.46, z: s * dep * 0.505, ry: s > 0 ? 0 : Math.PI,
        sx: tbW, sy: tbH, sz: 0.055 * H,
      }));
      // Brass centre stripe. The bible pairs "blue shield + cream banner", but
      // cream is the barracks TOWER's masonry value and a cream stripe on a
      // soldier standing at its own door disappears; brass keeps the two-tone
      // read and moves the accent 40 degrees of hue away from the building.
      P.torso.push(part(PRIM.box, C.trim, {
        y: hipY + torsoH * 0.44, z: s * dep * 0.545, sx: tbW * 0.19, sy: tbH * 0.62, sz: 0.05 * H,
      }));
      // Chest boss: one warm dot at the sternum. At 45 px it is the mark that
      // says "this is the front", which is what stops a rank of soldiers
      // reading as interchangeable slabs.
      P.torso.push(part(PRIM.sphere, C.gold, {
        y: hipY + torsoH * 0.86, z: s * dep * 0.56,
        sx: tbW * 0.21, sy: tbW * 0.21, sz: 0.040 * H,
      }));
    }
  }

  if (cfg.cape) buildCape(P.torso, cfg, C, { shHalf, shY, dep, H });

  if (cfg.pauldrons) {
    for (const side of [-1, 1]) {
      // Flat plate, not a ball: from 53 degrees above, the pauldron is one of
      // the biggest things on screen and a sphere just reads as a bubble.
      // The hero's are oversized on purpose — see buildCape: the pauldrons have
      // to break OUT of the cape's outline or the whole thing reads as a cone.
      const pw = (cfg.cape?.hero ? 0.222 : 0.192) * H * bw;
      P.torso.push(part(tube(1.0, 0.66, 8), C.armor, {
        x: side * shHalf * 1.02, y: shY - 0.020 * H, rz: side * 0.36,
        sx: pw, sy: 0.080 * H, sz: pw * 0.94,
      }));
      P.torso.push(part(tube(1.0, 1.0, 8), C.gold, {
        x: side * shHalf * 1.02, y: shY + 0.014 * H, rz: side * 0.36,
        sx: pw * 1.03, sy: 0.020 * H, sz: pw * 0.97,
      }));
    }
  }

  // Neck + head.
  P.torso.push(part(tube(0.82, 0.94, 8), C.skinDark, { y: shY + 0.026 * H, sx: 0.086 * H, sy: 0.060 * H, sz: 0.086 * H }));
  buildHead(P.torso, cfg, C, { headR, headY, H, bw });

  if (cfg.halo) {
    P.torso.push(part(PRIM.torus, C.gold, { y: headY + headR * 1.22, rx: Math.PI / 2, sx: headR * 2.2, sy: headR * 2.2, sz: headR * 0.66 }));
  }

  // ---------------------------------------------------------------- arms
  // Left = shield arm (held across the front), right = weapon arm.
  buildArm(P.armL, -1, cfg, C, { shHalf, shY, H, bw, armD, dep });
  buildArm(P.armR, +1, cfg, C, { shHalf, shY, H, bw, armD, dep });
  if (cfg.shield) buildShield(P.armL, cfg, C, { shHalf, shY, H, dep });
  buildWeapon(P.armR, cfg, C, { shHalf, shY, H, bw, dep });

  // ------------------------------------------------------------- assemble
  const pivots = {
    legL: [-legX, hipY + 0.01 * H, 0],
    legR: [legX, hipY + 0.01 * H, 0],
    torso: [0, hipY - 0.02 * H, 0],
    armL: [-shHalf * 0.92, shY - 0.018 * H, 0],
    armR: [shHalf * 0.92, shY - 0.018 * H, 0],
  };
  const geo = {};
  for (const k in P) geo[k] = mergeParts(P[k], pivots[k]);

  return {
    id: cfg.id, height: H, headY, radius: shHalf * 1.15,
    geo, pivots,
    hipY, shY, shHalf, dep,
    // Duel spacing: close enough that the weapons visibly cross.
    duelGap: 0.62 + shHalf * 1.2,
  };
}

// ----------------------------------------------------------------- the head
/**
 * THE HEAD AND FACE — the highest-value item of round 3.
 *
 * Everything here is sized off the fact that a barracks soldier is 45-55 px
 * tall on screen (CONTRACT §5a) and the head is therefore ~15 px across. At
 * that size you get to spend roughly five marks: a bright skin mass, a dark
 * brow, two eyes, a nose and a mouth-or-beard. Any sixth mark is mud.
 *
 * Three rules the round-2 face broke, in order of how much damage they did:
 *
 *  1. THE FEATURES MUST SIT ON A FLAT FACET. On a sphere the eyes wrap toward
 *     the silhouette edge and foreshorten to nothing under the camera's 53
 *     degrees. The facet is a BOX so its front is a genuine plane, and it is
 *     proud of the cranium so the boundary reads as a jawline rather than as a
 *     seam.
 *
 *  2. THE EYES NEED A WHOLE EYE OF SKIN BETWEEN THEM. Round 2 had 2.6 px eyes
 *     2.5 px apart, which resolves as one 6 px smudge — i.e. exactly the "dark
 *     slot" the critic described. These are ~0.44 R wide at ~1.06 R centres,
 *     so at the battle camera it is 4 px / 4 px / 4 px: eye, skin, eye.
 *
 *  3. NOTHING MAY COME DOWN PAST THE BROW. `browY` is published to buildHelm
 *     for exactly this reason. Round 2's skullcaps and visors sat at eye level
 *     and put the whole face in their own shadow.
 */
function buildHead(B, cfg, C, { headR, headY, H, bw }) {
  const R = headR;

  // Cranium. Slightly ovoid, slightly narrower than the face facet so the facet
  // reads as cheeks and jaw sitting in front of a skull.
  B.push(part(PRIM.sphere, C.skin, { y: headY + R * 0.10, sx: R * 1.66, sy: R * 1.74, sz: R * 1.56 }));

  // THE FACE FACET. A box, so the front is a plane.
  const fw = R * 1.42, fh = R * 1.30, fd = R * 1.12;
  const fz = R * 0.30;
  const front = fz + fd * 0.5;             // world z of the flat face plane
  B.push(part(PRIM.box, C.skinLit, { y: headY - R * 0.06, z: fz, sx: fw, sy: fh, sz: fd }));
  // Jaw: a narrower block under the facet. Gives the head a chin instead of a
  // hemisphere, which is 90% of "this is a person" at thumbnail size.
  B.push(part(tube(0.94, 0.62, 8), C.skin, {
    y: headY - R * 0.68, z: fz * 0.92, sx: fw * 0.90, sy: R * 0.44, sz: fd * 0.88,
  }));

  const browY = headY + R * 0.40;

  // Brow shadow: a soft dark band the eyes hang from. Not the hair — the hair
  // sits above it — so a bare-headed unit still has a defined eye socket.
  B.push(part(PRIM.box, C.brow, {
    y: browY + R * 0.02, z: front - R * 0.06,
    sx: fw * 0.98, sy: R * 0.16, sz: R * 0.16,
  }));

  // EYES. Set a little BELOW the mid-line: the camera looks 53 degrees down, so
  // anything at eye level is partly occluded by whatever sits on the brow, and
  // round 3's first pass lost the eyes under the helmet rims of exactly the
  // archetypes (footman, conscript) whose helmets have a brim.
  const eyeW = R * 0.46, eyeH = R * 0.42, eyeX = R * 0.53;
  for (const s of [-1, 1]) {
    B.push(part(PRIM.box, C.ink, {
      x: s * eyeX, y: headY - R * 0.04, z: front - R * 0.01,
      sx: eyeW, sy: eyeH, sz: R * 0.24,
    }));
    if (cfg.faceDetail) {
      // The hero is graded at 75 px, where a flat black eye is a dead eye. One
      // bright chip in the upper-outer corner of each is enough to make him
      // look at you.
      B.push(part(PRIM.box, C.glint, {
        x: s * (eyeX + eyeW * 0.20), y: headY + R * 0.05, z: front + R * 0.07,
        sx: eyeW * 0.36, sy: eyeH * 0.36, sz: R * 0.10,
      }));
    }
  }

  // Nose: a wedge between and below the eyes, pointing at the camera so it
  // catches the key from the upper-left and throws a shadow onto the cheek.
  B.push(part(PRIM.cone, C.skinDark, {
    y: headY - R * 0.30, z: front - R * 0.02, rx: Math.PI / 2,
    sx: R * 0.34, sy: R * 0.52, sz: R * 0.44,
  }));

  if (cfg.beard) {
    const b = cfg.beard;
    // A real beard mass, jaw-wrapping — the barbarian's second identifying
    // feature and the hero's whole "veteran" read.
    B.push(part(PRIM.sphere, C.hair, {
      y: headY - R * 0.86, z: fz * 0.70,
      sx: fw * 1.06 * b, sy: R * 1.02 * b, sz: fd * 1.10 * b,
    }));
    B.push(part(PRIM.box, C.hair, {
      y: headY - R * 0.56, z: front - R * 0.06,
      sx: fw * 0.98 * b, sy: R * 0.34 * b, sz: R * 0.24,
    }));
    // Moustache gap: a chip of skin so the beard is not one closed lump.
    B.push(part(PRIM.box, C.skinDark, {
      y: headY - R * 0.60, z: front + R * 0.02, sx: R * 0.30, sy: R * 0.13, sz: R * 0.10,
    }));
  } else {
    // Mouth: one dark mark. At 45 px it is a single pixel of shadow under the
    // nose and it is still worth having — it stops the lower face reading blank.
    B.push(part(PRIM.box, C.brow, {
      y: headY - R * 0.62, z: front - R * 0.03, sx: R * 0.46, sy: R * 0.13, sz: R * 0.16,
    }));
  }

  if (cfg.hairFringe) {
    // Fringe under the helmet rim. Two values on the head instead of one, and
    // it hides the seam where a skullcap meets the skull.
    B.push(part(PRIM.box, C.hair, {
      y: browY + R * 0.22, z: front - R * 0.14,
      sx: fw * 1.02, sy: R * 0.30 * cfg.hairFringe, sz: R * 0.30,
    }));
    B.push(part(PRIM.sphere, C.hair, {
      y: headY + R * 0.44, z: -R * 0.16,
      sx: R * 1.60, sy: R * 1.10, sz: R * 1.46,
    }));
  }

  buildHelm(B, cfg, C, { headR, headY, browY, front, H, bw });
}

// ---------------------------------------------------------------------- helms
/**
 * Helms, round 3.
 *
 * EVERY ONE IS OPEN-FACED. Round 2 had four closed helms and the critics read
 * all four as "a bucket with a slot", which is fair — a visor at 45 px is a
 * dark rectangle, and a dark rectangle where the face should be is worse than
 * no head at all. Real Kingdom Rush barracks soldiers, right up to the Holy
 * Order, show their faces (kr-01, kr-12); the helmet is a shape ABOVE the eyes
 * plus, at most, a nasal bar and cheek plates FLANKING them.
 *
 * `browY` is the hard floor: nothing in here descends below it at the centre.
 */
function buildHelm(B, cfg, C, { headR, headY, browY, front, H, bw }) {
  const k = cfg.helm;
  const R = headR;
  const crownY = browY + R * 0.30;

  // Nasal bar: a thin vertical strip down the centreline, between the eyes.
  const nasal = (colr) => B.push(part(PRIM.box, colr, {
    y: headY + R * 0.06, z: front + R * 0.05, sx: R * 0.22, sy: R * 1.02, sz: R * 0.22,
  }));
  // Rim band: the dark line that separates helmet from face.
  const rim = (colr, w = 2.10, y = browY + R * 0.06) =>
    B.push(part(tube(1, 1, 16), colr, { y, sx: R * w, sy: R * 0.20, sz: R * (w - 0.06) }));

  if (k === 'cap') {
    B.push(part(PRIM.dome, C.armor, { y: crownY - R * 0.10, sx: R * 2.02, sy: R * 1.34, sz: R * 1.94 }));
    rim(C.armorDark, 2.06);
  }

  if (k === 'flattop') {
    // The footman's tell: a hard FLAT top where every other open helm is a
    // dome, plus a nasal bar. Two straight lines in a field of curves.
    B.push(part(tube(1.0, 1.04, 10), C.armor, { y: crownY + R * 0.22, sx: R * 2.04, sy: R * 0.74, sz: R * 1.96 }));
    // The top plate is the surface the camera sees MOST of, so it takes the
    // dark value, not the light one. Round 2 had it in `armorLit` and the
    // footman's head came out as a cream box with no face under it.
    // A ROUND inset disc, not a box. A square plate on top of a round crown is
    // the biggest surface this camera sees and it read as a graduation cap.
    B.push(part(tube(1, 1, 10), C.armorDark, { y: crownY + R * 0.58, sx: R * 1.82, sy: R * 0.16, sz: R * 1.76 }));
    rim(C.armorDark, 2.12);
    nasal(C.armorLit);
  }

  if (k === 'conical') {
    // The knight's tell: a TALL cone, and it is the only helm in the roster
    // whose top is a point. At 45 px that point is the whole read.
    B.push(part(tube(1.02, 1.10, 12), C.armor, { y: crownY + R * 0.24, sx: R * 2.00, sy: R * 0.80, sz: R * 1.94 }));
    B.push(part(PRIM.cone, C.armor, { y: crownY + R * 0.94, sx: R * 1.96, sy: R * 1.16, sz: R * 1.90 }));
    rim(C.gold, 2.10);
    nasal(C.armorLit);
  }

  if (k === 'kettle') {
    // Wide brim — the conscript reads as "levy in a hat", not a knight. It has
    // to sit clear ABOVE the brow or the levy goes back to being a mushroom.
    B.push(part(PRIM.dome, C.armor, { y: crownY - R * 0.06, sx: R * 1.90, sy: R * 1.10, sz: R * 1.84 }));
    B.push(part(tube(1, 1, 16), C.armor, {
      y: crownY + R * 0.06, rx: 0.10, sx: R * 2.72, sy: R * 0.14, sz: R * 2.62,
    }));
    rim(C.armorDark, 1.94, crownY - R * 0.04);
  }

  if (k === 'horned') {
    // No steel cap: a barbarian in a helmet is a knight. A leather circlet
    // instead, so the horns are the only hard shape on the head.
    B.push(part(tube(1.0, 1.06, 12), C.belt, { y: browY + R * 0.24, sx: R * 1.98, sy: R * 0.32, sz: R * 1.92 }));
    for (const side of [-1, 1]) {
      B.push(part(PRIM.cone, C.trim, {
        x: side * R * 1.16, y: browY + R * 0.72, rz: side * 0.62, rx: -0.22,
        sx: R * 0.54, sy: R * 1.38, sz: R * 0.54,
      }));
      B.push(part(tube(1, 1, 8), C.armorDark, {
        x: side * R * 0.82, y: browY + R * 0.34, rz: side * 0.62,
        sx: R * 0.60, sy: R * 0.22, sz: R * 0.60,
      }));
    }
  }

  if (k === 'winged') {
    B.push(part(PRIM.dome, C.armor, { y: crownY - R * 0.08, sx: R * 2.04, sy: R * 1.42, sz: R * 1.96 }));
    rim(C.gold, 2.10);
    // Gold brow bar sitting ON the rim, framing the eyes from above.
    B.push(part(PRIM.box, C.gold, {
      y: browY + R * 0.10, z: front + R * 0.02, sx: R * 1.60, sy: R * 0.22, sz: R * 0.26,
    }));
    for (const side of [-1, 1]) {
      B.push(part(plate('wing', SHAPE.wing, 0.1), C.gold, {
        x: side * R * 1.12, y: crownY + R * 0.16, z: -R * 0.18,
        ry: side * (Math.PI / 2) * 0.92, rz: side * -0.34,
        sx: R * 1.30, sy: R * 1.26, sz: R * 0.18,
      }));
    }
  }

  if (k === 'heroHelm') {
    // AN OPEN BARBUTE. The crown is a dome, two cheek plates flank the face and
    // stop well short of the centreline, and a brass brow bar caps the eyes.
    // The face is the brightest thing on the model and it is fully exposed —
    // that is the entire difference between "hero knight" and "grey bucket".
    B.push(part(PRIM.dome, C.armor, { y: crownY - R * 0.06, sx: R * 2.06, sy: R * 1.46, sz: R * 1.98 }));
    rim(C.gold, 2.12);
    B.push(part(PRIM.box, C.gold, {
      y: browY + R * 0.12, z: front + R * 0.04, sx: R * 1.72, sy: R * 0.24, sz: R * 0.28,
    }));
    for (const side of [-1, 1]) {
      // Tucked well back and angled inward, so it frames the jaw rather than
      // hanging off the head like an ear defender.
      B.push(part(plate('cheek', SHAPE.cheek, 0.1), C.armorLit, {
        x: side * R * 0.94, y: headY - R * 0.20, z: front - R * 0.52,
        ry: side * 0.72, rz: side * -0.10,
        sx: R * 0.50, sy: R * 1.24, sz: R * 0.18,
      }));
      // One brass rivet each: at 75 px it is the detail that says "forged"
      // rather than "moulded".
      B.push(part(PRIM.sphere, C.gold, {
        x: side * R * 1.00, y: headY + R * 0.14, z: front - R * 0.44,
        sx: R * 0.18, sy: R * 0.18, sz: R * 0.14,
      }));
    }
  }

  if (cfg.crest) {
    // A PLUME, not a fore-aft crest fin. A fin is a plane, and a plane seen
    // from the front under this camera is a one-pixel line — the crest simply
    // vanishes. One tapered swept mass reads as a plume from every heading.
    //
    // Round 3 halved it. The round-2 plume was 2.5 R above the crown in the
    // helmet's own value, so on the knight it welded itself to the conical helm
    // and the pair read as one enormous party hat. It is now a compact tuft in
    // a CONTRASTING colour, swept far enough back (0.86 rad) that its mass sits
    // behind the crown rather than on top of it.
    // BLUNT, not spiked. `tube(0.18, 1.0)` is a cone with a point on top, and a
    // point on top of a head is a party hat no matter what colour it is — that
    // is precisely what the round-2 knight and hero were wearing. A truncated
    // taper with a rounded cap reads as horsehair.
    const L = cfg.crest.len * 0.88;
    const c = cfg.crest.color;
    const baseY = crownY + R * 0.52;
    const pl = R * (0.90 + 0.42 * L);
    const tilt = -0.72;                          // 41 deg back over the crown
    const cy = Math.cos(tilt), sy = Math.sin(-tilt);
    B.push(part(tube(0.7, 1.0, 8), C.gold, { y: baseY - R * 0.06, sx: R * 0.46, sy: R * 0.16, sz: R * 0.46 }));
    B.push(part(tube(0.46, 1.0, 8), c, {
      y: baseY + cy * pl * 0.5, z: -R * 0.06 + sy * pl * 0.5,
      rx: tilt, sx: R * 0.62, sy: pl, sz: R * 0.54,
    }));
    B.push(part(PRIM.sphere, c, {
      y: baseY + cy * pl * 0.94, z: -R * 0.06 + sy * pl * 0.94,
      sx: R * 0.32, sy: R * 0.28, sz: R * 0.30,
    }));
  }
  void bw; void H;
}

// ----------------------------------------------------------------------- cape
function buildCape(B, cfg, C, { shHalf, shY, dep, H }) {
  const cl = cfg.cape.len * H;
  if (cfg.cape.hero) {
    // See SHAPE.capeHero. Narrow at the collar, widest below the hip, deep V.
    // Sits well behind the body (z = -0.80 dep) so the arms and the pauldrons
    // read in front of it rather than merging into it.
    // The hem has to clear the PAULDRONS or the cape contributes nothing to the
    // outline: the pauldrons reach shHalf*1.02 + 0.111 H, so the cape's widest
    // points (+-0.50 of the shape) are taken out to shHalf*3.06/2 ~= 1.5 shHalf
    // plus the flare of the rx tilt. Round 2's cape was narrower than the
    // shoulders and simply hid behind the torso — which is why the critic could
    // see a bell in the battle frame and no cape at all in the close-up.
    B.push(part(plate('capeHero', SHAPE.capeHero, 0.1), cfg.cape.color, {
      y: shY - cl * 0.44, z: -dep * 0.86, rx: 0.26,
      sx: shHalf * 3.06, sy: cl * 1.06, sz: 0.05 * H,
    }));
    // Two fold ribs in the shadow value: the panel must not be one dead field
    // of blue, and the ribs also give the ink pass something to bite on.
    for (const side of [-1, 1]) {
      B.push(part(PRIM.box, C.capeDark, {
        x: side * shHalf * 0.74, y: shY - cl * 0.46, z: -dep * 0.90, rx: 0.26, rz: side * 0.16,
        sx: shHalf * 0.20, sy: cl * 0.82, sz: 0.05 * H,
      }));
    }
  } else {
    // Two swept panels plus a flared hem: an open cloak breaks the silhouette
    // on both sides and is instantly "an officer".
    for (const side of [-1, 1]) {
      B.push(part(plate('cape', SHAPE.cape, 0.1), cfg.cape.color, {
        x: side * shHalf * 0.54, y: shY - cl * 0.42, z: -dep * 0.66,
        rx: 0.20, rz: side * 0.14, ry: side * -0.20,
        sx: shHalf * 1.46, sy: cl, sz: 0.05 * H,
      }));
    }
  }
  // Collar + a brass clasp on EACH shoulder: at 40 px the pair of warm dots on
  // the shoulder line is the accent that says "this one is not a line soldier".
  B.push(part(tube(1.0, 1.06, 10), C.gold, { y: shY + 0.018 * H, sx: shHalf * 1.60, sy: 0.052 * H, sz: dep * 1.10 }));
  for (const side of [-1, 1]) {
    B.push(part(PRIM.sphere, C.gold, {
      x: side * shHalf * 0.88, y: shY + 0.014 * H, z: dep * 0.42,
      sx: 0.082 * H, sy: 0.082 * H, sz: 0.060 * H,
    }));
  }
}

// ----------------------------------------------------------------------- arms
function buildArm(B, side, cfg, C, { shHalf, shY, H, bw, armD, dep }) {
  const sleeve = cfg.bareArms ? C.skin : C.torso;
  const cuff = cfg.bareArms ? C.skinDark : C.armorDark;
  const x = side * shHalf * 0.94;
  // Shoulder -> elbow -> hand as a connected chain. Three disjoint stubs read
  // as floating beads at 48 px; the joints have to overlap.
  B.push(part(tube(1.05, 0.90, 8), sleeve, {
    x: x + side * 0.010 * H, y: shY - 0.088 * H, z: 0.014 * H, rz: side * -0.12, rx: -0.10,
    sx: armD, sy: 0.190 * H, sz: armD,
  }));
  B.push(part(PRIM.sphere, sleeve, {
    x: x + side * 0.022 * H, y: shY - 0.172 * H, z: 0.040 * H,
    sx: armD * 0.98, sy: armD * 0.98, sz: armD * 0.98,
  }));
  B.push(part(tube(0.94, 0.88, 8), cuff, {
    x: x + side * 0.042 * H, y: shY - 0.238 * H, z: 0.102 * H, rx: -0.66, rz: side * -0.08,
    sx: armD * 0.92, sy: 0.205 * H, sz: armD * 0.92,
  }));
  B.push(part(PRIM.sphere, cfg.bareArms ? C.belt : C.armor, {
    x: x + side * 0.062 * H, y: shY - 0.318 * H, z: 0.178 * H,
    sx: armD * 0.86, sy: armD * 0.82, sz: armD * 0.86,
  }));
  void bw; void dep;
}

// -------------------------------------------------------------------- shields
function buildShield(B, cfg, C, { shHalf, shY, H, dep }) {
  const k = cfg.shield;
  const cx = -shHalf * 0.98;
  const cy = shY - 0.185 * H;
  const cz = dep * 1.35;
  const ry = 0.34;      // angled so the face turns toward the camera side
  const rx = 0.08;      // shield face turned slightly up into the view

  if (k === 'round') {
    const D = 0.40 * H;
    B.push(part(tube(1, 1, 16), C.shieldField, { x: cx, y: cy, z: cz, rx: Math.PI / 2 + rx, ry, sx: D, sy: 0.06 * H, sz: D }));
    B.push(part(tube(1, 1, 16), C.shieldRim, { x: cx, y: cy, z: cz, rx: Math.PI / 2 + rx, ry, sx: D * 1.1, sy: 0.045 * H, sz: D * 1.1 }));
    B.push(part(PRIM.sphere, C.emblem, { x: cx + 0.02 * H, y: cy, z: cz + 0.075 * H, sx: 0.11 * H, sy: 0.11 * H, sz: 0.08 * H }));
    return;
  }

  const shape = k === 'kite' ? SHAPE.kite : k === 'tower' ? SHAPE.towerSh : k === 'buckler' ? SHAPE.buckler : SHAPE.heater;
  const W = (k === 'buckler' ? 0.30 : k === 'tower' ? 0.40 : 0.375) * H;
  const Ht = (k === 'buckler' ? 0.32 : k === 'tower' ? 0.62 : 0.50) * H;
  B.push(part(plate('sh_' + k, shape, 0.16), C.shieldField, {
    x: cx, y: cy - (k === 'tower' ? 0.05 * H : 0), z: cz, rx, ry, sx: W, sy: Ht, sz: 0.07 * H,
  }));
  // Rim: a slightly bigger plate behind, so the edge is a clean second value.
  B.push(part(plate('sh_' + k, shape, 0.16), C.shieldRim, {
    x: cx, y: cy - (k === 'tower' ? 0.05 * H : 0), z: cz - 0.025 * H, rx, ry, sx: W * 1.10, sy: Ht * 1.07, sz: 0.055 * H,
  }));
  // Emblem: a cross for the orders, a chevron for the line troops.
  const ez = cz + 0.055 * H;
  if (k === 'tower' || k === 'heater') {
    B.push(part(PRIM.box, C.emblem, { x: cx, y: cy, z: ez, rx, ry, sx: W * 0.20, sy: Ht * 0.78, sz: 0.05 * H }));
    B.push(part(PRIM.box, C.emblem, { x: cx, y: cy + Ht * 0.14, z: ez, rx, ry, sx: W * 0.66, sy: Ht * 0.17, sz: 0.05 * H }));
  } else {
    B.push(part(PRIM.box, C.emblem, { x: cx, y: cy + Ht * 0.16, z: ez, rx, ry, sx: W * 0.72, sy: Ht * 0.15, sz: 0.05 * H }));
    B.push(part(PRIM.sphere, C.metal, { x: cx, y: cy - Ht * 0.10, z: ez + 0.01 * H, sx: 0.085 * H, sy: 0.085 * H, sz: 0.06 * H }));
  }
}

// -------------------------------------------------------------------- weapons
function buildWeapon(B, cfg, C, { shHalf, shY, H, bw, dep }) {
  const k = cfg.weapon;
  // Hand position, matching the gauntlet in buildArm exactly.
  const hx = shHalf * 0.94 + 0.062 * H;
  const hy = shY - 0.318 * H;
  const hz = 0.178 * H;

  if (k === 'greataxe') {
    // THE BARBARIAN'S SILHOUETTE. No shield at all, and a two-handed axe
    // carried ACROSS the body — haft from the right hip up over the LEFT
    // shoulder — so the outline is a hard diagonal nothing else owns (§4.2).
    const L = 0.90 * H;
    const rz = 0.86, rx = -0.14;
    const ux = -Math.sin(rz), uy = Math.cos(rz) * Math.cos(rx), uz = Math.cos(rz) * Math.sin(rx);
    // The haft sits low enough that the blade clears the chin — an axe head
    // parked over the face costs the barbarian his beard AND his eyes.
    const mx = hx - 0.10 * H, my = hy - 0.02 * H, mz = hz + 0.02 * H;
    B.push(part(tube(1, 1, 8), C.grip, { x: mx, y: my, z: mz, rz, rx, sx: 0.062 * H, sy: L, sz: 0.062 * H }));
    // Second grip: two hands on the haft is what says "two-handed".
    B.push(part(tube(1, 1, 8), C.armorDark, {
      x: mx - ux * L * 0.22, y: my - uy * L * 0.22, z: mz - uz * L * 0.22, rz, rx,
      sx: 0.075 * H, sy: 0.11 * H, sz: 0.075 * H,
    }));
    const t = L * 0.40;
    const tx = mx + ux * t, ty = my + uy * t, tz = mz + uz * t;
    for (const s2 of [-1, 1]) {
      B.push(part(plate('axeHead', SHAPE.axeHead, 0.12), C.metal, {
        x: tx, y: ty, z: tz + s2 * 0.02 * H, ry: s2 > 0 ? 0 : Math.PI, rz: rz - 1.05, rx,
        sx: 0.40 * H, sy: 0.46 * H, sz: 0.055 * H,
      }));
    }
    B.push(part(PRIM.cone, C.metal, { x: tx + ux * 0.20 * H, y: ty + uy * 0.20 * H, z: tz + uz * 0.20 * H, rz, rx, sx: 0.070 * H, sy: 0.20 * H, sz: 0.070 * H }));
    return;
  }

  if (k === 'heroBlade') {
    // THE HERO'S ONE GESTURE. An oversized blade held high and swung outward,
    // tip well clear of the helmet, so the 40 px blob has a spike coming off
    // its shoulder that no soldier and no tower has.
    const bladeLen = 0.82 * H, bladeW = 0.132 * H;
    const rz = -0.80, rx = -0.16;
    const ux = -Math.sin(rz), uy = Math.cos(rz) * Math.cos(rx), uz = Math.cos(rz) * Math.sin(rx);
    const bx = hx + 0.02 * H, by = hy + 0.18 * H, bz = hz - 0.02 * H;
    const at = (d) => ({ x: bx + ux * d, y: by + uy * d, z: bz + uz * d });
    const g0 = at(-0.02 * H);
    B.push(part(tube(1, 1, 8), C.grip, { x: g0.x, y: g0.y, z: g0.z, rz, rx, sx: 0.055 * H, sy: 0.22 * H, sz: 0.055 * H }));
    const p0 = at(-0.15 * H);
    B.push(part(PRIM.sphere, C.gold, { x: p0.x, y: p0.y, z: p0.z, sx: 0.085 * H, sy: 0.085 * H, sz: 0.085 * H }));
    const c0 = at(0.13 * H);
    // The crossguard was 3.6 blade-widths across — a 30 px gold bar lying at 45
    // degrees over the shoulder, which at the hero close-up read as a plank of
    // timber rather than as a sword. 2.4 keeps the cruciform read and lets the
    // blade be the longest thing in the shape.
    B.push(part(PRIM.box, C.gold, { x: c0.x, y: c0.y, z: c0.z, rz, rx, sx: bladeW * 2.4, sy: 0.052 * H, sz: 0.078 * H }));
    const b0 = at(0.13 * H + bladeLen * 0.5);
    // NO `ry`. `part()` composes its Euler as 'YXZ', i.e. R = Ry * Rx * Rz, so a
    // `ry` here is a rotation in WORLD space applied AFTER the blade has been
    // laid along (ux, uy, uz) — it does not roll the blade about its own axis,
    // it swings the whole blade 45 degrees away from the camera while the grip
    // and crossguard stay put. That is why round 2's greatsword read as two
    // unrelated planks crossing behind the hero's shoulder. Leaving the 4-sided
    // section unrolled also puts a flat face toward the camera, which is what
    // makes it read as a blade rather than as a rod.
    B.push(part(tube(0.26, 1.0, 4), C.armorLit, {
      x: b0.x, y: b0.y, z: b0.z, rz, rx,
      sx: bladeW, sy: bladeLen, sz: bladeW * 0.42,
    }));
    // A near-white fuller so the blade is two values and reads as polished
    // steel. Brass here (round 3's first pass) made the whole weapon warm and
    // it disappeared into the crossguard.
    B.push(part(PRIM.box, HEX.uiParchment, {
      x: b0.x, y: b0.y, z: b0.z + 0.014 * H, rz, rx,
      sx: bladeW * 0.26, sy: bladeLen * 0.88, sz: bladeW * 0.26,
    }));
    return;
  }

  if (k === 'spear') {
    // The conscript's tell: the only long vertical spike in the roster, tip
    // ~40% of body height clear of the helmet (bible §4.2).
    const L = 0.94 * H;
    const rz = -0.13, rx = -0.10;
    const ux = -Math.sin(rz), uy = Math.cos(rz) * Math.cos(rx), uz = Math.cos(rz) * Math.sin(rx);
    const mx = hx + 0.01 * H, my = hy + 0.30 * H, mz = hz + 0.01 * H;
    B.push(part(tube(1, 1, 8), C.grip, { x: mx, y: my, z: mz, rz, rx, sx: 0.040 * H, sy: L, sz: 0.040 * H }));
    const t = L * 0.56;
    B.push(part(plate('spearHd', SHAPE.spearHd, 0.1), C.metal, {
      x: mx + ux * t, y: my + uy * t, z: mz + uz * t, rz,
      sx: 0.115 * H, sy: 0.28 * H, sz: 0.035 * H,
    }));
    B.push(part(plate('pennant', SHAPE.pennant, 0.08), C.cloth, {
      x: mx + ux * t * 0.72 - 0.085 * H, y: my + uy * t * 0.72, z: mz + uz * t * 0.72 - 0.02 * H,
      sx: 0.17 * H, sy: 0.15 * H, sz: 0.022 * H,
    }));
    return;
  }

  if (k === 'mace') {
    const rz = -0.42, rx = -0.16;
    const ux = -Math.sin(rz), uy = Math.cos(rz) * Math.cos(rx), uz = Math.cos(rz) * Math.sin(rx);
    const L = 0.36 * H;
    B.push(part(tube(1, 1, 8), C.grip, { x: hx + ux * L * 0.32, y: hy + uy * L * 0.32, z: hz + uz * L * 0.32, rz, rx, sx: 0.052 * H, sy: L * 0.72, sz: 0.052 * H }));
    const tx = hx + ux * L, ty = hy + uy * L, tz = hz + uz * L;
    B.push(part(PRIM.ico, C.gold, { x: tx, y: ty, z: tz, sx: 0.21 * H, sy: 0.22 * H, sz: 0.21 * H }));
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + 0.4;
      B.push(part(PRIM.cone, C.metal, {
        x: tx + Math.cos(a) * 0.115 * H, y: ty, z: tz + Math.sin(a) * 0.115 * H,
        rz: -Math.cos(a) * 1.45, rx: Math.sin(a) * 1.45, sx: 0.052 * H, sy: 0.11 * H, sz: 0.052 * H,
      }));
    }
    return;
  }

  // Straight blades. Held up and swung OUT from the body: a vertical blade
  // hides inside the torso silhouette, a diagonal one is a clean bright streak
  // against the grass and is the fastest "this unit is armed" cue there is.
  const bladeLen = k === 'longsword' ? 0.50 * H : k === 'sword' ? 0.44 * H : 0.36 * H;
  const bladeW = k === 'longsword' ? 0.078 * H : 0.066 * H;
  const rz = -0.40;
  const rx = -0.20;
  const ux = -Math.sin(rz), uy = Math.cos(rz) * Math.cos(rx), uz = Math.cos(rz) * Math.sin(rx);
  const at = (d) => ({ x: hx + ux * d, y: hy + uy * d, z: hz + uz * d });

  const g0 = at(0.02 * H);
  B.push(part(tube(1, 1, 8), C.grip, { x: g0.x, y: g0.y, z: g0.z, rz, rx, sx: 0.048 * H, sy: 0.17 * H, sz: 0.048 * H }));
  const p0 = at(-0.10 * H);
  B.push(part(PRIM.sphere, k === 'shortsword' ? C.metal : C.gold, { x: p0.x, y: p0.y, z: p0.z, sx: 0.068 * H, sy: 0.068 * H, sz: 0.068 * H }));
  const c0 = at(0.115 * H);
  B.push(part(PRIM.box, k === 'shortsword' ? C.metal : C.gold, {
    x: c0.x, y: c0.y, z: c0.z, rz, rx, sx: bladeW * 3.0, sy: 0.045 * H, sz: 0.07 * H,
  }));
  const b0 = at(0.115 * H + bladeLen * 0.5);
  // See the heroBlade comment: `ry` in a 'YXZ' Euler swings the blade out of
  // its own plane instead of rolling it, and the sword stops lining up with the
  // hand that is holding it.
  B.push(part(tube(0.30, 1.0, 4), C.armorLit, {
    x: b0.x, y: b0.y, z: b0.z, rz, rx,
    sx: bladeW, sy: bladeLen, sz: bladeW * 0.44,
  }));
  void bw; void dep;
}

/**
 * Rally banner: a pole with a blue shield-pennant, as in kr-11 / kr-12.
 *
 * UnitSystem parks it a metre camera-left of the rally point so the soldiers do
 * not stand on top of it; here it gets a fat pole, a wide flag and a ground
 * spike so it reads as a planted marker from across the map (bible §5.6, §8.3).
 */
export function buildRallyBanner(materials) {
  const P = [];
  const H = 2.30;
  P.push(part(PRIM.cone, HEX.uiWoodDark, { y: 0.10, rx: Math.PI, sx: 0.22, sy: 0.26, sz: 0.22 }));
  P.push(part(tube(0.9, 1.0, 8), HEX.uiWoodMid, { y: H * 0.5, sx: 0.17, sy: H, sz: 0.17 }));
  P.push(part(PRIM.cone, T.brassLit, { y: H + 0.17, sx: 0.21, sy: 0.40, sz: 0.21 }));
  P.push(part(tube(1, 1, 8), T.brass, { y: H - 0.06, sx: 0.25, sy: 0.09, sz: 0.25 }));
  P.push(part(plate('sh_heater', SHAPE.heater, 0.16), T.brass, {
    x: 0.52, y: H * 0.70, z: -0.05, sx: 1.30, sy: 1.52, sz: 0.10,
  }));
  P.push(part(plate('sh_heater', SHAPE.heater, 0.16), T.blue, {
    x: 0.52, y: H * 0.70, sx: 1.12, sy: 1.34, sz: 0.13,
  }));
  P.push(part(PRIM.box, T.brassLit, { x: 0.52, y: H * 0.71, z: 0.09, sx: 0.25, sy: 0.84, sz: 0.07 }));
  P.push(part(PRIM.box, T.brassLit, { x: 0.52, y: H * 0.80, z: 0.09, sx: 0.70, sy: 0.24, sz: 0.07 }));
  const geo = mergeParts(P, [0, 0, 0]);
  const mesh = new THREE.Mesh(geo, materials);
  mesh.name = 'rallyBanner';
  return mesh;
}

export { SHAPE, T as UNIT_TONES };
