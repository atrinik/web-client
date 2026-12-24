import { EQUIPMENT_SLOTS, PROTECTIONS, Stat, type Stats } from '../../play/stats.ts';
import { PacketReader, ProtocolError } from '../protocol/packet.ts';

type Width = 'u8' | 'i8' | 'u16' | 'i16' | 'u32' | 'i32' | 'u64' | 'f32' | 'f64';
const WIDTHS: Readonly<Record<number, Width>> = {
  1: 'i32', 2: 'i32', 3: 'i16', 4: 'i16', 5: 'u8', 6: 'u8', 7: 'u8', 8: 'u8', 9: 'u8', 11: 'u64', 12: 'u8', 13: 'u16', 14: 'u16', 15: 'u16',
  17: 'f64', 18: 'u16', 19: 'f64', 25: 'u16', 26: 'u32', 28: 'u16', 29: 'u16', 31: 'u8', 35: 'u8', 36: 'f32',
  37: 'u16', 38: 'u16', 39: 'f32', 40: 'u32', 41: 'u32', 42: 'u32',
};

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
