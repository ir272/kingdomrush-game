import * as THREE from 'three';

/**
 * The single source of colour truth. Every material, particle and UI surface
 * pulls from here — that is what makes the frame read as one painting instead
 * of ten modules' worth of guesses.
 *
 * OWNER: the rendering agent may retune these values; other agents must
 * reference them rather than hardcoding hex.
 *
 * PROVENANCE: every value marked with a `kr-NN` comment is a programmatically
 * sampled pixel from the reference screenshots, transcribed from
 * docs/STYLE_BIBLE.md §2.1. Values without a citation are interpolations that
 * sit inside a sampled ramp. Do not "improve" a cited value by eye.
 *
 * Values are authored in sRGB hex (what you'd pick in an art tool). Use
 * `col()` to get a linear-space THREE.Color for materials.
 *
 * Two structural rules from the bible that the numbers below encode:
 *   1. The PATH is the highest-value, lowest-hue-variance region of the frame
 *      (V 80–99 against V 38–67 grass). It is a light ribbon on a dark field.
 *   2. Shadows are hue-rotated and desaturated, never a grey multiply.
 *      grass #4EAB02 (H93 S98 V67) shadows to #374920 (H86 S56 V28).
 *
 * ===========================================================================
 * THE COLOUR LAW — binding on every lane. Arbitrated by render, wave C.
 * ===========================================================================
 * Bands are HSV measured in SCREEN PIXELS off a 1920x1080 `battle-noui`
 * capture, not authored hex. Author whatever hex lands your asset in its band;
 * the frame is what gets graded.
 *
 *   ROLE              V median   V 10th pct   S median   Notes
 *   ----------------  ---------  -----------  ---------  ----------------------
 *   Terrain (ground)     48–62        >= 22      55–75   HARD CEILING S <= 82
 *   Path / walkable      80–99        >= 45      35–60   brightest, least
 *                                                        textured thing in frame
 *   Buildings/towers     55–75        22–40      28–55   + ONE family accent at
 *                                                        S 70–95 (crystal, flame,
 *                                                        banner) that is the
 *                                                        only saturated part
 *   Friendly actors      55-80        >= 24      45–75   blue / white / gold
 *   Enemy actors         55-80        >= 24      55–85   hue FOREIGN to the biome
 *   VFX cores            85–100          n/a       any   the only thing allowed
 *                                                        over V 90 or past bloom
 *   Ink lines            22–34           n/a     40–80   never black, never grey
 *
 * The four rules that follow from those bands, in priority order:
 *
 *  1. NOTHING IN THE FRAME GOES BELOW V 22. GradePass enforces a softplus
 *     black floor, so you cannot break this by accident — but do not author
 *     toward black expecting the floor to save the read, because it will
 *     arrive as a flat blue-grey and your form will vanish.
 *
 *  2. ACTORS OUT-VALUE THE GROUND. Every actor's median V must sit ABOVE the
 *     terrain it stands on, and its lit faces must reach V 85+. This is the
 *     inversion three lanes filed and it is the single biggest "not Kingdom
 *     Rush" tell we have measured: towers were at V42-47 on grass at V57.
 *
 *  3. SATURATION ORDERING IS ABOUT THE ACCENT, NOT THE BODY. Measured on
 *     kr-11, real KR towers are grey-blue stone at S 21-49 standing on grass at
 *     S 63-68 — the reference does NOT make the whole building more saturated
 *     than the lawn, and neither should you. What it does is give every family
 *     ONE fully saturated accent (mage crystal, artillery flame, barracks
 *     banner) that is the most saturated thing in its neighbourhood. Enemies
 *     are the exception: a creature's skin IS its accent and must clear the
 *     terrain's saturation outright.
 *
 *  4. ONLY VFX GLOWS. Bloom thresholds at max-channel 1.30, which no diffuse
 *     surface reaches under this rig. If you want something to glow, give it a
 *     real `emissive`; do not try to reach it with a bright albedo.
 * ===========================================================================
 */
export const HEX = {
  // --- terrain: grass / vegetation ------------------------------------
  //
  // WAVE C: five of these were desaturated to the COLOUR LAW's S <= 82 terrain
  // ceiling. They are still sampled pixels — hue and value are untouched, only
  // the distance from the grey axis was pulled in. The original sample is kept
  // in the comment so the provenance is not lost.
  //
  // Why: sampled-at-full-saturation greens plus any grade gain at all clip the
  // blue channel to zero, and a clipped channel measures S=100. On the shipping
  // frame that was 50.7% of all pixels — a terrain that out-shouted every
  // character standing on it, which is exactly what CONTRACT 5a now forbids.
  grassLight:   0x9ABC22,   // kr-05 saturated lime, sunlit   (was #98BC1A, S86)
  grassMid:     0x5EAB1F,   // kr-06 bright key green         (was #4EAB02, S99)
  grassShade:   0x65A41E,   // kr-05 shadowed grass           (was #61A416, S87)
  grassDark:    0x3E502E,   // kr-01 under-canopy                        (S42)
  grassShadow:  0x374920,   // kr-06 deep shadow — the multiply target   (S56)
  grassJungle:  0x4CDB4E,   // kr-01 jungle key                          (S65)
  grassJungleHi:0x68E546,   // kr-01                                     (S69)
  grassElven:   0x1EA44F,   // kr-10 elven forest key         (was #01A43D, S99)
  grassElvenHi: 0x23C15B,   // kr-10                          (was #02C146, S99)
  hedgeDark:    0x247634,   // kr-11 topiary                             (S69)
  hedgeLight:   0x43AF47,   // kr-11                                     (S62)

  // --- terrain: dirt path (the gameplay-critical read) -----------------
  dirtLight:    0xF8E7A0,   // kr-11 pale bone highlight
  dirtMid:      0xF5D953,   // kr-05 gold-yellow path body
  dirtWarm:     0xF8D55B,   // kr-12 warm sand
  dirtDark:     0xCC9725,   // kr-06 path shadow
  dirtRim:      0x8F5724,   // kr-06 path rim / cut edge
  sand:         0xE6CF92,   // kr-11 pale bone
  pathStone:    0xB7A9A8,   // kr-02 neutral stone, lit — plot pads and tower masonry

  // --- terrain: stone ---------------------------------------------------
  rock:         0xA69E9E,   // kr-02 neutral stone, lit
  rockMid:      0x87777B,   // kr-02
  rockDark:     0x5C6467,   // kr-02 cool cave stone
  rockCold:     0x40474B,   // kr-02
  stoneCut:     0xDBCF88,   // kr-13 worked temple stone
  stoneMoss:    0xAEC79B,   // kr-13
  snow:         0xCDFDFE,   // kr-08 ice highlight

  // --- water -----------------------------------------------------------
  waterShallow: 0x6ED4C7,   // kr-05
  waterMid:     0x3AAF9F,   // kr-05
  waterDeep:    0x00667D,   // kr-08
  waterFoam:    0xB0F9FF,   // kr-08
  waterIce:     0x00D0DC,   // kr-08
  waterVoid:    0x215882,   // kr-03

  // --- void / edge-of-world ---------------------------------------------
  voidNavy:     0x151248,   // kr-03
  voidBlue:     0x122C56,   // kr-03
  voidViolet:   0x681D83,   // kr-03
  voidBlack:    0x282025,   // kr-02

  // --- lighting ---------------------------------------------------------
  sunWarm:      0xFFF3D0,   // §3.1 key: warm cream, top-left, ~35–55° up
  skyFill:      0x7FA8C8,   // §3.1 cool sky bounce, low intensity
  groundBounce: 0x8B7242,   // kr-05 warm earth bounce
  shadowTint:   0x5A6690,   // §3.2 shadows rotate toward blue-violet
  shadowWarm:   0x8F5724,   // the warm band that sits at the terminator
  fogFar:       0xAFC7CE,   // pale cool haze for the far edge of the field

  // --- factions ----------------------------------------------------------
  allyBlue:     0x2E6DB4,   // §4.2 player team colour
  allySteel:    0xB9BDBD,   // kr-16 pewter lit
  allyCream:    0xE8E4C8,   // kr-15 banner cream
  enemyRed:     0xC0392B,   // kr-02 demon red
  enemyRedDark: 0x7B3840,   // kr-02
  orcGreen:     0x7A9B3E,   // kr-06/kr-11 goblin skin
  orcSkin:      0x7A9B3E,   // kr-06/kr-11
  orcShadow:    0x3E5C22,   // kr-06/kr-11
  pigPink:      0xE4A88C,   // kr-01
  pigPinkDark:  0xA86B58,   // kr-01
  undeadPale:   0x9EB6A4,   // kr-02/kr-08
  boneCream:    0xE6DCC0,   // kr-03/kr-08
  boneShadow:   0xA89B8E,   // kr-03/kr-08
  demonMagenta: 0x8E5BA8,   // kr-11 arachnid violet
  demonViolet:  0x4A2B5E,   // kr-11

  // --- vfx (§7 — every ramp is white-hot core → sat mid → sat dark) ------
  fireCore:     0xFFF6C0,   // §7 explosion core
  fireYellow:   0xFFD23F,   // §7
  fireMid:      0xF2802B,   // §7
  fireEdge:     0xA02010,   // §7 fire tail
  fireSmoke:    0x5A4030,   // §7
  smoke:        0x6B6055,   // §7
  smokeLight:   0xA79C90,   // §7
  magicArcane:  0xC04CFF,   // §7 arcane violet — the mage family accent
  magicViolet:  0xFF3CE0,   // §7 arcane magenta bolt core
  frostCyan:    0x4CE0FF,   // §7
  natureGreen:  0x7CFF3C,   // §7
  poison:       0x8CE01E,   // §7
  poisonDark:   0x3E7A14,   // §7
  lightning:    0x4CC8FF,   // §7 outer stroke (core is pure white)
  holy:         0xFFD84A,   // §7
  blood:        0x7B1E18,   // §7 restrained dark-red splat

  // --- UI (§5.5–5.7) -----------------------------------------------------
  uiWood:       0x3B322B,   // kr-14 dark stained plate face
  uiWoodLight:  0x6B512F,   // kr-16 stained plank
  uiWoodMid:    0x624224,   // kr-16
  uiWoodDark:   0x28211D,   // kr-15 inset shadow
  uiGold:       0xC99B4D,   // kr-16 hammered gold bevel
  uiGoldLight:  0xFEDF84,   // kr-16 bevel highlight
  uiGoldDark:   0x6C5334,   // kr-16 parchment/gold shadow
  uiGoldBright: 0xFFE500,   // kr-16 cost numerals / connector rails
  uiStar:       0xFFEA26,   // kr-16 star currency
  uiSteel:      0xB9BDBD,   // kr-16 pewter lit
  uiSteelDark:  0x5D5958,   // kr-14 pewter mid
  uiParchment:  0xFFEFB4,   // kr-16
  uiInk:        0x1E1A10,   // kr-01 HUD pill fill (use at ~80% alpha)
  uiTooltip:    0x28251F,   // kr-15 tooltip card (use at ~92% alpha)
  uiAcid:       0xCCF337,   // kr-15 tooltip title
  uiTextCream:  0xE8E4C8,   // kr-15 body copy
  uiTextDim:    0xD5CB92,   // kr-14
  uiRed:        0xC0392B,   // kr-02
  uiGreen:      0x7FC23D,   // kr-15 valid-range edge
  uiOrange:     0xE8701C,   // kr-10 call-wave ring
  uiDisabled:   0x5D5958,   // kr-14

  // --- gameplay signalling -----------------------------------------------
  hpFull:       0x95FF4D,   // kr-11 health bar full
  hpMid:        0xFFD23F,
  hpLow:        0xE03A2F,   // kr-01 health bar damaged
  hpTrack:      0x2A2A22,   // kr-10 bar track
  rangeRing:    0x7FC23D,   // kr-15 range indicator edge
  buildPlot:    0xC0AB94,   // §2.2 the only pure-neutral shape in the terrain
  selection:    0xFFE500,   // kr-16
  invalid:      0xE03A2F,
};

const _cache = new Map();
/** @returns {THREE.Color} linear-space colour, cached. Do not mutate. */
export function col(hex) {
  let c = _cache.get(hex);
  if (!c) { c = new THREE.Color().setHex(hex, THREE.SRGBColorSpace); _cache.set(hex, c); }
  return c;
}
/** Fresh clone when you need to mutate. */
export const colc = (hex) => col(hex).clone();
/** CSS string for UI code. */
export const css = (hex, alpha = 1) =>
  alpha >= 1 ? `#${hex.toString(16).padStart(6, '0')}`
             : `rgba(${(hex >> 16) & 255},${(hex >> 8) & 255},${hex & 255},${alpha})`;

/** Health-bar colour ramp: green → amber → red as hp drops. */
export function hpColor(frac) {
  if (frac > 0.55) return HEX.hpFull;
  if (frac > 0.25) return HEX.hpMid;
  return HEX.hpLow;
}

/**
 * The Kingdom Rush ink rule (§3.3): an outline is never black — it is a very
 * dark, *more saturated* version of the surface's own local colour. Green
 * creatures get `#1E3312`-ish lines, red demons `#3A1010`-ish.
 *
 * Kept here (rather than in the shader alone) so CPU-side code — sprite
 * atlases, UI icons, decals — inks with exactly the same rule as the GPU pass.
 *
 * @param {number} hex sRGB hex of the local surface colour
 * @returns {number} sRGB hex of its ink line
 */
export function inkOf(hex, value = 0.28, sat = 1.75) {
  const r = ((hex >> 16) & 255) / 255, g = ((hex >> 8) & 255) / 255, b = (hex & 255) / 255;
  const mx = Math.max(r, g, b) || 1e-4;
  // Normalise to the hue, deepen saturation with a gamma, then crush value.
  const k = (c) => Math.round(Math.min(1, Math.pow(c / mx, sat) * mx * value + 0.045) * 255);
  return (k(r) << 16) | (k(g) << 8) | k(b);
}

/** Shadow rule (§3.2): hue-rotate toward blue-violet and drop saturation. */
export function shadowOf(hex, amount = 0.6) {
  const c = col(hex).clone();
  const t = col(HEX.shadowTint);
  const lum = c.r * 0.2126 + c.g * 0.7152 + c.b * 0.0722;
  c.lerp(new THREE.Color(t.r * lum * 2.2, t.g * lum * 2.2, t.b * lum * 2.2), amount);
  c.multiplyScalar(0.5);
  return c.getHex(THREE.SRGBColorSpace);
}
