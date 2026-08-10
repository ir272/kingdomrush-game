import { DamageType } from '../enemies/enemyDefs.js';

/**
 * The four tower families, each with three linear tiers and two divergent
 * tier-4 specialisations — the Kingdom Rush progression shape.
 *
 * OWNER: tower agent. Balance numbers here are a playable first pass; the
 * agent owns retuning them against the wave script.
 */
export const TOWER_FAMILIES = {
  archer: {
    id: 'archer', name: 'Archer Tower', family: 'archer',
    icon: 'bow', damageType: DamageType.PHYSICAL,
    blurb: 'Fast single-target physical damage. Hits air.',
    tiers: [
      { name: 'Archer Tower',    cost: 70,  damage: [6, 10],  range: 9.5,  interval: 0.72, projectile: 'arrow', targetsAir: true },
      { name: 'Marksmen',        cost: 105, damage: [10, 16], range: 10.5, interval: 0.66, projectile: 'arrow', targetsAir: true },
      { name: 'Sharpshooters',   cost: 175, damage: [16, 26], range: 11.5, interval: 0.60, projectile: 'arrow', targetsAir: true },
    ],
    specializations: [
      {
        id: 'musketeer', name: 'Musketeer Garrison', cost: 445,
        damage: [40, 62], range: 14.0, interval: 1.05, projectile: 'bullet', targetsAir: true,
        blurb: 'Long-range armour-piercing shots.',
        abilities: [{ id: 'shrapnel', name: 'Shrapnel Shot', cost: 300, cooldown: 9, blurb: 'Cone blast that shreds groups.' }],
      },
      {
        id: 'ranger', name: 'Ranger Hideout', cost: 465,
        damage: [22, 34], range: 12.0, interval: 0.5, projectile: 'arrow', targetsAir: true,
        blurb: 'Rapid volleys plus poison-tipped arrows.',
        abilities: [{ id: 'poisonArrow', name: 'Poison Arrows', cost: 280, cooldown: 0, blurb: 'All shots apply poison.' }],
      },
    ],
  },

  barracks: {
    id: 'barracks', name: 'Militia Barracks', family: 'barracks',
    icon: 'shield', damageType: DamageType.PHYSICAL,
    blurb: 'Spawns soldiers that physically block the lane.',
    tiers: [
      { name: 'Militia Barracks',  cost: 70,  soldiers: 3, soldierHp: 120, soldierDamage: [4, 7],   soldierArmor: 0.10, respawn: 11, range: 8.5 },
      { name: 'Footmen Barracks',  cost: 100, soldiers: 3, soldierHp: 180, soldierDamage: [7, 11],  soldierArmor: 0.20, respawn: 10, range: 9.0 },
      { name: 'Knights Barracks',  cost: 180, soldiers: 3, soldierHp: 260, soldierDamage: [11, 17], soldierArmor: 0.30, respawn: 9,  range: 9.5 },
    ],
    specializations: [
      {
        id: 'holyOrder', name: 'Holy Order', cost: 420,
        soldiers: 3, soldierHp: 420, soldierDamage: [16, 24], soldierArmor: 0.40, respawn: 8, range: 10,
        blurb: 'Heavily armoured paladins that heal themselves.',
        abilities: [{ id: 'healingPrayer', name: 'Healing Prayer', cost: 250, cooldown: 12 }],
      },
      {
        id: 'barbarian', name: 'Barbarian Mead Hall', cost: 400,
        soldiers: 3, soldierHp: 330, soldierDamage: [22, 34], soldierArmor: 0.15, respawn: 7, range: 10,
        blurb: 'Fewer defences, far more damage. Throws axes.',
        abilities: [{ id: 'whirlwind', name: 'Whirlwind', cost: 280, cooldown: 10 }],
      },
    ],
  },

  mage: {
    id: 'mage', name: 'Mage Tower', family: 'mage',
    icon: 'orb', damageType: DamageType.MAGIC,
    blurb: 'Magic damage that bypasses heavy armour.',
    tiers: [
      { name: 'Mage Tower',        cost: 100, damage: [16, 22], range: 8.5, interval: 1.25, projectile: 'bolt', targetsAir: true },
      { name: 'Adept Tower',       cost: 150, damage: [26, 36], range: 9.0, interval: 1.18, projectile: 'bolt', targetsAir: true },
      { name: 'Wizard Tower',      cost: 230, damage: [40, 56], range: 9.5, interval: 1.10, projectile: 'bolt', targetsAir: true },
    ],
    specializations: [
      {
        id: 'arcaneWizard', name: 'Arcane Wizard', cost: 560,
        damage: [74, 104], range: 10.5, interval: 1.05, projectile: 'bolt', targetsAir: true,
        blurb: 'Devastating arcane beams; can disintegrate weak foes outright.',
        abilities: [{ id: 'polymorph', name: 'Polymorph', cost: 320, cooldown: 14 }],
      },
      {
        id: 'sorcerer', name: 'Sorcerer Mage', cost: 540,
        damage: [58, 78], range: 10.0, interval: 1.15, projectile: 'bolt', targetsAir: true,
        blurb: 'Summons an elemental servant and curses armour away.',
        abilities: [{ id: 'summonElemental', name: 'Summon Elemental', cost: 400, cooldown: 25 }],
      },
    ],
  },

  artillery: {
    id: 'artillery', name: 'Bombard', family: 'artillery',
    icon: 'bomb', damageType: DamageType.TRUE,
    blurb: 'Slow splash damage. Cannot hit air.',
    tiers: [
      { name: 'Dwarven Bombard',   cost: 125, damage: [22, 40], range: 9.0,  interval: 2.1, splash: 2.2, projectile: 'shell', targetsAir: false },
      { name: 'Dwarven Mortar',    cost: 190, damage: [38, 66], range: 10.0, interval: 2.0, splash: 2.6, projectile: 'shell', targetsAir: false },
      { name: 'Big Bertha',        cost: 300, damage: [60, 104], range: 11.0, interval: 1.9, splash: 3.0, projectile: 'shell', targetsAir: false },
    ],
    specializations: [
      {
        id: 'dwaarpTower', name: 'DWAARP', cost: 640,
        damage: [95, 150], range: 11.5, interval: 1.85, splash: 3.4, projectile: 'shell', targetsAir: false,
        blurb: 'Ground-scorching flame vents that also burn over time.',
        abilities: [{ id: 'flameGeyser', name: 'Flame Geyser', cost: 350, cooldown: 11 }],
      },
      {
        id: 'necromancer', name: 'Tesla x104', cost: 610,
        damage: [80, 120], range: 12.0, interval: 1.6, splash: 2.4, projectile: 'shell', targetsAir: true,
        blurb: 'Chain lightning that arcs between clustered enemies.',
        abilities: [{ id: 'overcharge', name: 'Overcharge', cost: 330, cooldown: 13 }],
      },
    ],
  },
};

export const towerFamily = (id) => TOWER_FAMILIES[id];
export const familyIds = Object.keys(TOWER_FAMILIES);

/**
 * Resolve the live stat block for a tower at (family, tier, spec).
 * tier 0-2 = base tiers; tier 3 = the chosen specialisation.
 */
export function towerStats(familyId, tier, specId = null) {
  const fam = TOWER_FAMILIES[familyId];
  if (!fam) return null;
  if (tier < 3) return { ...fam.tiers[tier], family: familyId, tier, damageType: fam.damageType };
  const spec = fam.specializations.find((s) => s.id === specId) ?? fam.specializations[0];
  return { ...spec, family: familyId, tier: 3, damageType: fam.damageType };
}

/** Total gold sunk into a tower — sell refunds a fraction of this. */
export function investedGold(familyId, tier, specId = null) {
  const fam = TOWER_FAMILIES[familyId];
  let sum = 0;
  for (let i = 0; i <= Math.min(tier, 2); i++) sum += fam.tiers[i].cost;
  if (tier >= 3) {
    const spec = fam.specializations.find((s) => s.id === specId) ?? fam.specializations[0];
    sum += spec.cost;
  }
  return sum;
}

export const SELL_REFUND = 0.7;
