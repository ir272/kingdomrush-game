import { HEX } from '../../core/Palette.js';
import { mix, shade } from './EnemyGeometry.js';

/**
 * Enemy roster.
 *
 * OWNER: enemy agent.
 *
 * ---------------------------------------------------------------------------
 * SCALE — the numbers below are PROJECTED, not nominal
 * ---------------------------------------------------------------------------
 * Contract §5a states "1 world unit = 23.5 px" from viewHeight 46 at 1080p.
 * That figure is unprojected. Two things eat into it before a pixel lands:
 *
 *   1. cameraHome runs at viewHeight 47 (bounds-clamped), so 22.98 px/unit.
 *   2. An actor is tilted back by `def.tilt` (~0.5 rad) under a 53 deg camera,
 *      so a unit of its local height projects at cos(53deg - tilt) ~ 0.94,
 *      giving ~21.5 px per world unit of MODEL height. Weapons and crests are
 *      excluded from the auto-fit box, so the measured blob is smaller again.
 *
 * The round-1 roster was authored to the nominal number and shipped a goblin at
 * 37 px against a 131 px tower — a 3.54:1 ratio where the contract mandates
 * 2.5:1. Everything below is re-derived from the measured density so the
 * RENDERED pixel heights, not the world units, hit bible §4.1:
 *
 *   trash 40-55 px | caster 50-60 | elite 90-140 | boss 200-350 | tower 100-140
 *
 * WAVE C re-measure. On the shipping `battle-noui` frame an archer tower now
 * measures 140 px (top of its band) and the wave-B goblin measured 43 px, i.e.
 * a 3.25:1 tower:trash ratio against the contract's binding 2.4-2.8:1. Every
 * height below is therefore up 14%: the goblin lands at ~49 px (still inside
 * 40-55) and the ratio at 2.85:1. That is the closest the two constraints get
 * while the tower sits at 140 - see the report; if towers come down to their
 * band centre of ~120 the ratio lands at 2.45:1 with nothing else changing.
 *
 * ---------------------------------------------------------------------------
 * SILHOUETTE (bible §4.2 — one exaggerated feature each, no two alike)
 * ---------------------------------------------------------------------------
 *   goblin        pink hunched imp; EARS wider than the whole body
 *   wolf          LOW horizontal quadruped; head thrust past the front paws
 *   orc           pauldrons wider than the hips + a cleaver over the shoulder
 *   shieldbearer  a WALL: a full-height tower shield presented flat to camera
 *   shaman        flared scalloped robe, hunched cowl, crooked staff off-body
 *   harpy         a V of chord-tapered wings + a detached ground shadow
 *   troll         violet elite: knock-kneed A-stance, one oversized arm
 *   warlord       boss: horned helm, cliff pauldrons, two-handed axe
 *
 * ---------------------------------------------------------------------------
 * HUE (bible §2.2 + the COLOUR LAW — "hue FOREIGN to the biome", S 55-85)
 * ---------------------------------------------------------------------------
 * The biome is H90-120 grass over a H48 path. Round 1 put the whole roster in
 * olive green and the wave read as one brown-black caterpillar. Round 2 fixed
 * five of the eight but left the orc, the shieldbearer and the goblin's ally
 * tones inside the grass family, and the critique came back unchanged:
 * "goblin, orc, shieldbearer and troll are all olive/mid-green standing on
 * bright green grass".
 *
 * WAVE C: NOTHING in the roster is green any more. The reference's own answer
 * to this exact problem is pink-skinned pigs and PURPLE-ARMOURED orcs (kr-01,
 * kr-06), so the roster is now built on two enemy factions plus three loners,
 * and every hue is at least 60 deg off the H90-120 grass band:
 *
 *   goblin        H 25  salmon-pink hide, hot-orange rag     (the kr-01 pig)
 *   wolf          H 164 BONE-PALE undead pelt, orange eyes   (see PELT below)
 *   orc           H 22  rust hide under H 280 VIOLET plate   (the kr-06 orc)
 *   shieldbearer  H 22  rust hide, BONE plate, crimson wall
 *   shaman        H 300 magenta robe, bone skin, ACID glow
 *   harpy         H 6   crimson plumage, gold beak
 *   troll         H 285 violet hide, bone spines
 *   warlord       H 22  + H 280 + gold — the orc faction's chieftain
 *
 * The three orcish types share one faction palette on purpose (bible §4.2's
 * team-colour rule cuts both ways) and are told apart by silhouette, not hue.
 *
 * VALUE. The COLOUR LAW requires every actor's median V to sit ABOVE the
 * terrain it stands on and its lit faces to reach V85+. Skins are therefore
 * authored at the top of the sampled ramps, not the middle, and NO enemy
 * surface is authored below V 30 — that budget belongs to the ink lines and
 * the face sockets, which are the only near-dark shapes on a model.
 *
 * Armour model (Kingdom Rush): `armor` is flat physical reduction 0..1 applied
 * to PHYSICAL damage only; `magicResist` applies to MAGIC. TRUE ignores both.
 * `armorPips` is the shield-pip count drawn on the health bar (bible §8.6).
 */
export const DamageType = { PHYSICAL: 'physical', MAGIC: 'magic', TRUE: 'true' };

// ---------------------------------------------------------------------------
// THE RAMPS — wave C round 3, re-authored under the COLOUR LAW
// ---------------------------------------------------------------------------
// Round 2 authored the SKINS bright (the goblin hide measured V92) and still
// shipped a wave that rendered at median V42-55 against terrain at V54-63. The
// diagnosis is not the ramps, it is the AREA each ramp covers: on the round-2
// goblin, `skin` was two spheres behind a red headband, red ear linings, a red
// loincloth, a red chest strap and a face made of ink cards, so ~70% of the
// pixels the player actually saw were `cloth` (#C0392B, V75 authored, V45
// rendered) or an ink tone. A bright ramp used on a quarter of the model is a
// dark model.
//
// So two things changed together, and both matter:
//   1. Every SHADOW/dark variant below is now 12-25 V under its base, never the
//      40-55 V that `shade(x, 0.4+)` produces. `shade()` rotates toward
//      0.34/0.36/0.52 of the source, which is a bible-correct HUE rotation and
//      a catastrophic VALUE drop when it is applied to a whole limb.
//   2. Every model (see EnemyModels.js) now spends 60%+ of its projected area
//      on `skin`/`plate`/`belly` and reserves cloth and ink for straps, sashes
//      and lines.
//
// Every value below is a lerp inside a ramp the bible already lists (§2.1),
// taken toward the light end rather than the dark end.
const LEATHER  = mix(mix(HEX.uiWoodMid, HEX.dirtRim, 0.55), HEX.boneCream, 0.30); // H31 S31 V65
const LEATHER_D = mix(HEX.uiWoodMid, HEX.dirtRim, 0.55);                          // H28 S71 V49
const IRON     = mix(HEX.uiSteelDark, HEX.uiSteel, 0.50);  // V59, not V36
const IRON_LIT = mix(HEX.uiSteel, HEX.boneCream, 0.30);    // V78
const BONE     = mix(HEX.boneCream, HEX.uiParchment, 0.45);// H46 S23 V95
const BONE_D   = mix(HEX.boneShadow, HEX.boneCream, 0.38); // H38 S16 V76
const CRIMSON  = mix(HEX.enemyRed, HEX.fireMid, 0.34);     // H16 S80 V83
const CRIMSON_D = mix(HEX.enemyRed, HEX.enemyRedDark, 0.45);// H2 S67 V65

// --- the ORC FACTION: rust hide, violet plate, gold trim, cream bone.
// Rust is the kr-06 orange-boar hue rather than the kr-06 green-orc hue: the
// green sits inside the biome band and the orange does not (bible §2.2). It is
// taken toward fireYellow rather than toward enemyRed, which is the whole
// 88 -> 97 V difference between the round-2 hide and this one.
const RUST     = mix(HEX.fireMid, HEX.fireYellow, 0.36);   // H35 S79 V97
const RUST_D   = mix(RUST, HEX.enemyRedDark, 0.34);        // H31 S74 V84
const VIOLET   = mix(HEX.magicArcane, HEX.uiParchment, 0.20); // H281 S45 V95
const VIOLET_D = mix(HEX.demonMagenta, HEX.magicArcane, 0.42);// H278 S60 V82

// --- the GOBLIN line: the kr-01 pig ramp. kr-01's pigs measure V87 on V72
// grass; ours has to clear a V96 path as well, so the hide is warmed toward the
// explosion core rather than toward the demon red.
const PIG      = mix(mix(HEX.pigPink, HEX.fireMid, 0.34), HEX.fireCore, 0.20); // H25 S42 V93
const PIG_DARK = mix(PIG, HEX.enemyRed, 0.34);             // H19 S48 V88
const PIG_HOT  = mix(PIG, HEX.enemyRed, 0.20);             // H22 S46 V90 — ears, snout

// --- the DIRE WOLF, wave-C round 3: it is no longer blue.
//
// Round 2 authored the pelt off the kr-03 water ramp and measured H209 S41 V44
// against the player's barracks soldier at H217 S41 V38 — eight degrees of hue,
// identical saturation, five points of value. The critique found it "drawn
// overlapping three blue soldiers and indistinguishable from them", which is a
// direct violation of bible §4.2's team-colour rule: player units carry
// blue/white/gold, enemies carry red/green/violet/BONE.
//
// The roster had no bone/undead entry, so the wolf becomes one: the kr-02/kr-08
// undead grey-green ramp (#9EB6A4 -> #94A98B) taken UP to near-bone, with hot
// orange eyes and a rust war-collar as the only warm notes. That is H~130 at
// S~20 — 87 degrees off the soldier's H217, 40+ points of value above it, and
// too desaturated to belong to the H90-120 grass even though it shares its
// quadrant. A pale animal is also the correct answer to "the wolf vanishes into
// the bridge planks": it is now the LIGHTEST thing in the roster.
const PELT     = mix(HEX.undeadPale, HEX.snow, 0.34);       // H164 S16 V82
const PELT_D   = mix(HEX.undeadPale, HEX.rockDark, 0.34);   // H141 S12 V63
const PELT_L   = mix(PELT, HEX.snow, 0.45);                 // H174 S18 V91

// kr-11 arachnid violet, taken UP the ramp rather than down: the COLOUR LAW
// requires an elite to out-value the grass it stands on.
const TROLL_S  = mix(HEX.magicArcane, HEX.uiParchment, 0.26); // H283 S39 V93
const TROLL_D  = mix(HEX.demonMagenta, HEX.magicArcane, 0.30);// H279 S56 V78
const EYE      = HEX.uiGoldBright;
const EYE_HOT  = mix(HEX.enemyRed, HEX.fireYellow, 0.55);  // wolf: hot orange

export const ENEMY_DEFS = {
  // -------------------------------------------------------------- tier 1
  goblin: {
    id: 'goblin', name: 'Goblin', tier: 1, kind: 'trash',
    hp: 55, speed: 3.4, armor: 0.0, magicResist: 0.0, armorPips: 0,
    bounty: 3, leakDamage: 1,
    radius: 0.48, height: 2.76,
    blockable: true, flying: false, aggression: 1.0,
    melee: { damage: 5, interval: 0.9, range: 0.85 },
    // presentation
    gait: 'scurry', stride: 1.05, tilt: 0.58, jitter: 1.0,
    barWidth: 1.5, shadow: 0.80, deathStyle: 'collapse', deathTime: 2.7,
    palette: {
      // pig pink-tan against H90-120 grass — bible §2.2's canonical solve.
      // Cloth is a hot ORANGE-red, not a maroon: it appears only as a
      // loincloth and a shoulder strap, and at 46 px a dark accent on a pale
      // body is a hole in the silhouette.
      skin: PIG, skinDark: PIG_DARK, cloth: CRIMSON,
      clothDark: CRIMSON_D,
      metal: IRON_LIT, metalDark: IRON,
      bone: BONE, eye: HEX.uiParchment, ear: PIG_HOT,
    },
  },

  wolf: {
    id: 'wolf', name: 'Dire Wolf', tier: 1, kind: 'trash',
    hp: 42, speed: 5.6, armor: 0.0, magicResist: 0.0, armorPips: 0,
    bounty: 4, leakDamage: 1,
    // WAVE C r3 SCALE. Measured 37 px tall x 79 px wide — 7.5% under the 40 px
    // trash floor, wider than a tower's base, and a 3.57:1 tower:trash ratio
    // against a 2.4-2.8 ceiling. The body is compressed ~25% along its length
    // in buildWolf and the shoulder is raised; height goes 2.50 -> 3.05 so the
    // standing figure lands 42-46 px alongside the goblin, which brings the
    // ratio to ~2.9:1 and the animal back inside its band.
    radius: 0.62, height: 3.05,
    blockable: true, flying: false, aggression: 1.3,
    melee: { damage: 7, interval: 0.7, range: 0.9 },
    // TILT is high for a quadruped and that is deliberate. For a type clamped
    // to a side profile the presentation tilt rotates about the animal's OWN
    // spine (its long axis lies along screen-X), so raising it rolls the flank
    // up toward the viewer instead of leaning the body back. At 0.34 the
    // camera saw the top of a smooth capsule and the wolf read as a blimp; at
    // 0.60 you get the side view the reference always draws.
    gait: 'gallop', stride: 2.35, tilt: 0.46, jitter: 0.4, profile: true,
    barWidth: 1.5, shadow: 1.06, shadowLong: 1.20,
    deathStyle: 'tumble', deathTime: 2.5,
    palette: {
      // Pale bone-green hide. The value break is INVERTED from wave B: the
      // saddle over the spine is the only mid tone, everything the eye lands on
      // first (flank, muzzle, haunch) is near-bone, and the rust harness plus
      // the hot orange eye are the two warm interruptions that keep it from
      // reading as a pale slug.
      skin: PELT, skinDark: PELT_D,
      cloth: mix(HEX.enemyRed, HEX.fireMid, 0.30), clothDark: shade(PELT_D, 0.30),
      metal: IRON_LIT, metalDark: IRON, bone: BONE, eye: EYE_HOT,
      belly: PELT_L,
    },
  },

  // -------------------------------------------------------------- tier 2
  orc: {
    id: 'orc', name: 'Orc Warrior', tier: 2, kind: 'trash',
    hp: 165, speed: 2.7, armor: 0.25, magicResist: 0.0, armorPips: 1,
    bounty: 8, leakDamage: 2,
    radius: 0.66, height: 3.05,
    blockable: true, flying: false, aggression: 1.1,
    melee: { damage: 14, interval: 1.1, range: 1.0 },
    gait: 'stomp', stride: 1.5, tilt: 0.56, jitter: 0.25,
    barWidth: 1.7, shadow: 0.98, deathStyle: 'collapse', deathTime: 2.8,
    palette: {
      // rust hide + VIOLET plate: the kr-06 "purple-armoured orc". The blade
      // stays steel — a violet cleaver reads as a prop, not a weapon.
      skin: RUST, skinDark: RUST_D,
      cloth: VIOLET_D, clothDark: mix(HEX.demonMagenta, HEX.demonViolet, 0.35),
      plate: VIOLET, plateDark: VIOLET_D,
      metal: IRON_LIT, metalDark: IRON, bone: BONE, eye: EYE,
      belly: mix(RUST, BONE, 0.42),
    },
  },

  shieldbearer: {
    id: 'shieldbearer', name: 'Orc Shieldbearer', tier: 2, kind: 'armored',
    hp: 210, speed: 1.95, armor: 0.6, magicResist: 0.0, armorPips: 3,
    bounty: 12, leakDamage: 2,
    radius: 0.68, height: 3.10,
    blockable: true, flying: false, aggression: 0.9,
    melee: { damage: 12, interval: 1.2, range: 1.0 },
    gait: 'trudge', stride: 1.35, tilt: 0.56, jitter: 0.12,
    barWidth: 1.8, shadow: 1.04, deathStyle: 'collapse', deathTime: 2.9,
    palette: {
      // bone-cream plate over a crimson shield: bible §4.2 team colour — the
      // round-1 cream BANNER read as friendly in a scrum, so all the cloth on
      // this type is deep enemy red and only the plate stays bone. The device
      // painted on the shield is a THREE-CLAW SLASH, not a cross: see
      // buildShieldbearer for why the cross had to go.
      skin: mix(RUST, HEX.enemyRedDark, 0.18), skinDark: RUST_D,
      cloth: CRIMSON, clothDark: CRIMSON_D,
      metal: BONE, metalDark: BONE_D,
      plate: BONE, plateDark: BONE_D,
      bone: BONE, eye: EYE,
    },
  },

  shaman: {
    id: 'shaman', name: 'Goblin Shaman', tier: 2, kind: 'caster',
    hp: 120, speed: 2.6, armor: 0.0, magicResist: 0.4, armorPips: 0,
    bounty: 10, leakDamage: 2,
    // WAVE C r3: measured 70 px against the 50-60 px caster band (+17%), and
    // 15 px taller than a barracks soldier, which breaks the fair-duel read.
    // 3.40 -> 2.90 targets 55-58 px. The hem flare is untouched so the
    // silhouette — one of the two that already passes the blob test — survives
    // the reduction.
    radius: 0.56, height: 2.90,
    blockable: true, flying: false, aggression: 0.6,
    melee: { damage: 8, interval: 1.4, range: 1.0 },
    ability: { type: 'heal', radius: 5.5, amount: 28, cooldown: 6 },
    gait: 'glide', stride: 1.4, tilt: 0.56, jitter: 0.3,
    barWidth: 1.6, shadow: 1.02, deathStyle: 'crumple', deathTime: 2.4,
    palette: {
      // hot magenta robe over bone-grey skin, with an ACID-GREEN glow. The
      // green is deliberately the mage tower's opposite: the player's arcane
      // accent is violet, so an enemy caster must not signal in violet light.
      skin: mix(HEX.undeadPale, HEX.boneCream, 0.55), skinDark: mix(HEX.boneShadow, HEX.boneCream, 0.25),
      cloth: mix(HEX.magicViolet, HEX.uiParchment, 0.20),
      clothDark: mix(HEX.demonMagenta, HEX.magicViolet, 0.50),
      metal: HEX.uiGoldLight, metalDark: HEX.uiGold, bone: BONE, eye: HEX.natureGreen,
      glow: HEX.poison,
    },
  },

  harpy: {
    id: 'harpy', name: 'Harpy', tier: 2, kind: 'flyer',
    hp: 95, speed: 4.6, armor: 0.0, magicResist: 0.15, armorPips: 0,
    bounty: 7, leakDamage: 1,
    radius: 0.62, height: 2.82,
    blockable: false, flying: true, flyHeight: 4.6, aggression: 0,
    gait: 'fly', stride: 1.0, tilt: 0.46, jitter: 0.5,
    barWidth: 1.5, shadow: 1.30, shadowLong: 0.62,
    deathStyle: 'plummet', deathTime: 2.6,
    palette: {
      skin: mix(HEX.enemyRed, HEX.fireMid, 0.50), skinDark: mix(HEX.enemyRed, HEX.enemyRedDark, 0.35),
      cloth: CRIMSON, clothDark: CRIMSON_D,
      metal: HEX.uiGoldLight, metalDark: HEX.uiGold, bone: BONE, eye: HEX.fireYellow,
      belly: mix(HEX.enemyRed, HEX.fireYellow, 0.62),
    },
  },

  // -------------------------------------------------------------- tier 3
  troll: {
    id: 'troll', name: 'Cave Troll', tier: 3, kind: 'elite',
    hp: 640, speed: 2.0, armor: 0.45, magicResist: 0.1, armorPips: 2,
    bounty: 26, leakDamage: 4, blockCost: 2,
    radius: 1.25, height: 6.05,
    blockable: true, flying: false, aggression: 1.0,
    melee: { damage: 34, interval: 1.5, range: 1.3 },
    // tilt is lower than the trash tiers on purpose: a 5.5-unit actor tilted
    // 0.52 rad throws its head 2.7 world units AWAY from the camera, and every
    // shorter enemy within 2.7 units behind it then draws in front of its face.
    // See the depth-flatten note in EnemySystem.render.
    gait: 'lumber', stride: 2.6, tilt: 0.40, jitter: 0.2,
    barWidth: 2.0, shadow: 1.62, deathStyle: 'topple', deathTime: 3.1,
    palette: {
      skin: TROLL_S, skinDark: TROLL_D,
      cloth: LEATHER, clothDark: LEATHER_D,
      metal: IRON_LIT, metalDark: IRON, bone: BONE, eye: HEX.fireYellow,
      belly: mix(TROLL_S, BONE, 0.42),
    },
  },

  // -------------------------------------------------------------- boss
  warlord: {
    id: 'warlord', name: 'Gorehorn, Orc Warlord', tier: 4, kind: 'boss', boss: true,
    hp: 3200, speed: 1.45, armor: 0.55, magicResist: 0.35, armorPips: 3,
    bounty: 150, leakDamage: 20, blockCost: 4,
    // CONTRACT §5a: a boss is 200-350 px and "must not exceed 2x a tower".
    // Wave B measured 305 px (2.33x a tower) and got cut to 8.4 units — which
    // overshot in the other direction: wave-C round 2 measured 190-203 px at
    // the 1.55x `enemies-boss` camera, i.e. ~123-131 px at cameraHome, 37%
    // UNDER the floor and DEAD LEVEL with a 121-132 px archer tower. A boss a
    // player cannot tell from a building is a failed encounter.
    // 8.4 -> 13.0 targets 200-230 px measured on a cameraHome frame, which is
    // 1.6-1.8x a tower — inside the 2x ceiling with room to spare. The horns
    // and pauldrons widen with it (see buildWarlord) so the mass grows in both
    // axes rather than becoming a lamppost.
    radius: 2.90, height: 13.0,
    blockable: true, flying: false, aggression: 1.2,
    melee: { damage: 70, interval: 1.6, range: 2.3 },
    ability: { type: 'warcry', radius: 8, cooldown: 12 },
    gait: 'titan', stride: 4.4, tilt: 0.30, jitter: 0.1,
    barWidth: 2.4, shadow: 3.05, deathStyle: 'topple', deathTime: 3.0,
    palette: {
      // the ORC FACTION palette at its brightest. Wave B measured this model at
      // median V25 / p10 V3 — the darkest object in the frame against a V22
      // floor. Nothing here is authored dark: the deepest note is the violet
      // plate at V~50 and the hide is the lightest skin in the roster.
      skin: mix(RUST, HEX.fireYellow, 0.18), skinDark: RUST_D,
      cloth: CRIMSON, clothDark: CRIMSON_D,
      plate: VIOLET, plateDark: VIOLET_D,
      metal: IRON_LIT, metalDark: IRON,
      trim: HEX.uiGoldLight, trimDark: HEX.uiGold,
      bone: BONE, boneDark: BONE_D, eye: HEX.fireYellow, glow: HEX.fireYellow,
    },
  },
};

// Fill in the shared defaults so model/anim code never has to null-check.
for (const d of Object.values(ENEMY_DEFS)) {
  d.palette.trim ??= d.palette.metal;
  d.palette.trimDark ??= d.palette.metalDark;
  // `plate` is the ARMOUR tone, split out from `metal` (the weapon tone) so the
  // orc faction can wear violet plate and still swing a steel cleaver.
  d.palette.plate ??= d.palette.metal;
  d.palette.plateDark ??= d.palette.metalDark;
  d.palette.boneDark ??= BONE_D;
  d.palette.glow ??= d.palette.eye;
  // lit underside: bellies, muzzles and guts read as a value break, which is
  // what stops a monochrome creature from becoming a single blob (bible §4.2)
  d.palette.belly ??= mix(d.palette.skin, BONE, 0.38);
  d.shadowLong ??= 0.55;
  d.jitter ??= 0.3;
}

export const ENEMY_TYPES = Object.keys(ENEMY_DEFS);
export const enemyDef = (id) => ENEMY_DEFS[id] ?? ENEMY_DEFS.goblin;

/** Post-mitigation damage. Kept here so towers, spells and units agree. */
export function applyResist(amount, type, def) {
  if (type === DamageType.TRUE) return amount;
  const r = type === DamageType.MAGIC ? (def.magicResist ?? 0) : (def.armor ?? 0);
  return amount * (1 - Math.min(0.9, r));
}
