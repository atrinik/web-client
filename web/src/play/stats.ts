import { PacketReader, ProtocolError } from '../classic/protocol/packet.ts';

/** STATS numbers this client uses; docs/wire/world.md section 9 lists them all. */
export const Stat = {
  HEALTH: 1, MAX_HEALTH: 2, MANA: 3, MAX_MANA: 4, STRENGTH: 5, DEXTERITY: 6, CONSTITUTION: 7, INTELLIGENCE: 8, POWER: 9,
  EXPERIENCE: 11, LEVEL: 12, WEAPON_CLASS: 13, ARMOUR_CLASS: 14, DAMAGE: 15, SPEED: 17, WEAPON_SPEED: 19,
  WEIGHT_LIMIT: 26, HEALTH_REGENERATION: 28, MANA_REGENERATION: 29, TARGET_HEALTH: 31, COOLDOWN: 36,
  RANGED_DAMAGE: 37, RANGED_CLASS: 38, RANGED_SPEED: 39, ATTUNED: 40, REPELLED: 41, DENIED: 42, EQUIPMENT: 100, AMMUNITION: 100, RANGED_WEAPON: 113, PROTECTION: 130,
} as const;
export const EQUIPMENT_SLOTS = 17;
export const PROTECTIONS = 20;

type Width = 'u8' | 'i8' | 'u16' | 'i16' | 'u32' | 'i32' | 'u64' | 'f32' | 'f64';
const WIDTHS: Readonly<Record<number, Width>> = {
  1: 'i32', 2: 'i32', 3: 'i16', 4: 'i16', 5: 'u8', 6: 'u8', 7: 'u8', 8: 'u8', 9: 'u8', 11: 'u64', 12: 'u8', 13: 'u16', 14: 'u16', 15: 'u16',
  17: 'f64', 18: 'u16', 19: 'f64', 25: 'u16', 26: 'u32', 28: 'u16', 29: 'u16', 31: 'u8', 35: 'u8', 36: 'f32',
  37: 'u16', 38: 'u16', 39: 'f32', 40: 'u32', 41: 'u32', 42: 'u32',
};

/** Known values by number. */
export type Stats = ReadonlyMap<number, number>;

/** Adds the changes of a STATS packet. `told` hears of each, also of a value that is the same as before. */
export function readStats(body: Uint8Array, before: Stats, told?: (id: number, value: number) => void): Stats {
  const reader = new PacketReader(body);
  const stats = new Map(before);
  while (reader.remaining > 0) {
    const id = reader.u8();
    const width = id >= Stat.EQUIPMENT && id < Stat.EQUIPMENT + EQUIPMENT_SLOTS ? 'u32' : id >= Stat.PROTECTION && id < Stat.PROTECTION + PROTECTIONS ? 'i8' : WIDTHS[id];
    // Without knowing its length, nothing behind it can be read.
    if (width === undefined) break;
    const value = Number(reader[width]());
    if (!Number.isFinite(value)) throw new ProtocolError(`invalid stat ${id}`);
    stats.set(id, value);
    told?.(id, value);
  }
  return stats;
}

/** How far a character is within its level: experience gained and needed. At the highest level both are 0. */
export function progress(level: number, experience: number, levels: readonly number[]): { gained: number; needed: number } {
  const [from, to] = [levels[level], levels[level + 1]];
  return from === undefined || to === undefined || to <= from ? { gained: 0, needed: 0 } : { gained: Math.max(0, Math.min(to, experience) - from), needed: to - from };
}
