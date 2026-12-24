
/** The numbers of the values that windows show. They are those of Classic (docs/wire/world.md section 9). */
export const Stat = {
  HEALTH: 1, MAX_HEALTH: 2, MANA: 3, MAX_MANA: 4, STRENGTH: 5, DEXTERITY: 6, CONSTITUTION: 7, INTELLIGENCE: 8, POWER: 9,
  EXPERIENCE: 11, LEVEL: 12, WEAPON_CLASS: 13, ARMOUR_CLASS: 14, DAMAGE: 15, SPEED: 17, WEAPON_SPEED: 19,
  WEIGHT_LIMIT: 26, HEALTH_REGENERATION: 28, MANA_REGENERATION: 29, TARGET_HEALTH: 31, COOLDOWN: 36,
  RANGED_DAMAGE: 37, RANGED_CLASS: 38, RANGED_SPEED: 39, ATTUNED: 40, REPELLED: 41, DENIED: 42, EQUIPMENT: 100, AMMUNITION: 100, RANGED_WEAPON: 113, PROTECTION: 130,
} as const;
export const EQUIPMENT_SLOTS = 17;
export const PROTECTIONS = 20;

/** Known values by number. */
export type Stats = ReadonlyMap<number, number>;

/** How far a character is within its level: experience gained and needed. At the highest level both are 0. */
export function progress(level: number, experience: number, levels: readonly number[]): { gained: number; needed: number } {
  const [from, to] = [levels[level], levels[level + 1]];
  return from === undefined || to === undefined || to <= from ? { gained: 0, needed: 0 } : { gained: Math.max(0, Math.min(to, experience) - from), needed: to - from };
}
