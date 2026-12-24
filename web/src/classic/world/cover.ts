import type { Structure } from '../../world/cover.ts';
import { MAXIMUM_DEPTH, tileKey } from '../../world/map.ts';
import { PacketReader, ProtocolError } from '../protocol/packet.ts';
import { NO_SKY } from './sky.ts';

const MAXIMUM_FRAGMENTS = 256;
const KNOWN = 1 << 15;
export const OPEN_COVER = 1 << 16;
export const SKY_EXIT = 1 << 17;
const OUTSIDE = 1 << 27;
const RESERVED = 0xf0000000;
/** What each class of ceiling stops: opaque, glass, grate and open. */
export const CEILING = [255, 70, 90, 0] as const;

/**
 * Reads the roofs from CELESTIAL_STRUCTURE (CLIENT_CELESTIAL.md). The view does
 * not show the ceiling of the room the player is in, so only this packet tells
 * a room from a yard.
 */
export function readCover(body: Uint8Array): Structure {
  const reader = new PacketReader(body);
  reader.u32(); // the generation, shared with CELESTIAL
  const count = reader.u16();
  if (count > MAXIMUM_FRAGMENTS) throw new ProtocolError('too many structure fragments');
  const levels = new Map<number, Map<number, { x: number; y: number; stops: number }>>();
  const skies = new Map<number, number>();
  for (let i = 0; i < count; i += 1) {
    const depth = reader.i8();
    const [left, top, width, height] = [reader.u8(), reader.u8(), reader.u8(), reader.u8()];
    const sky = reader.u8();
    if (Math.abs(depth) > MAXIMUM_DEPTH || width === 0 || height === 0 || left + width > 32 || top + height > 32) {
      throw new ProtocolError('invalid structure fragment');
    }
    let cells = levels.get(depth);
    if (cells === undefined) levels.set(depth, (cells = new Map()));
    for (let at = 0; at < width * height; ) {
      const run = reader.u8();
      const value = reader.u32();
      if (run === 0 || at + run > width * height) throw new ProtocolError('invalid structure run');
      if ((value !== 0 && !(value & KNOWN)) || value & RESERVED || (value & OUTSIDE && value !== ((KNOWN | OUTSIDE) >>> 0))) {
        throw new ProtocolError('invalid structure cell');
      }
      if (value !== 0) for (let cell = at; cell < at + run; cell += 1) {
        const [x, y] = [left + (cell % width), top + Math.floor(cell / width)];
        const key = tileKey(x, y);
        if (cells.has(key)) throw new ProtocolError('structure fragments overlap');
        const open = value & (OUTSIDE | SKY_EXIT);
        cells.set(key, { x, y, stops: sky === NO_SKY ? 255 : open ? 0 : value & OPEN_COVER ? CEILING[(value >>> 24) & 3]! : 255 });
        if (depth === 0) skies.set(key, sky);
      }
      at += run;
    }
  }
  reader.end();
  return { levels: [...levels].map(([depth, cells]) => ({ depth, cells: [...cells.values()] })), skies };
}
