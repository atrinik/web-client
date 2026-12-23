import { PacketReader, ProtocolError } from '../protocol/packet.ts';
import { MAXIMUM_DEPTH, readEmitter, type Emitter, type MapObject, type Occluder } from './map.ts';

/** Server doc MAP_GEOMETRY.md is the contract for all of this. */
const FORMAT = 1;
const LAYERS = 49;
const LINKS = 10;
const MAXIMUM_MAPS = 256;
export const MAXIMUM_PIECE = 262_144;
export const DIGEST = 32;
const Has = { ANIMATION: 1, HEIGHT: 2, ALIGN: 4, PART: 8, ALPHA: 16, ROTATION: 32, ZOOM: 64, EMITTER: 128 } as const;
const Kind = { DOOR: 1, ROOF: 2, DOUBLE: 4, SIDED: 8, EXIT: 16 } as const;
const STILL = 14;
/** Tiles of the numbered shapes of larger objects. */
const PARTS: Readonly<Record<number, number>> = { 1: 2, 2: 2, 3: 4, 4: 6, 5: 6, 6: 9, 15: 16 };
const STRUCTURE = 0x3ffff;
const KNOWN = 1 << 15;

/** One map of the area around the player. Its place counts from the first tile of the player's map. */
export interface Offer {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly level: number;
  /** 1 open, 2 a map is linked above, 3 sealed. */
  readonly sky: number;
  /** For each link: 0 none, 1 light does not cross, 2 it does if the other side says so too. */
  readonly seams: readonly number[];
  readonly slot: number;
  readonly size: number;
  /** SHA-256 of the piece, in hexadecimal digits. */
  readonly digest: string;
}

export interface AreaList { readonly distance: number; readonly maps: readonly Offer[] }

/** An object as its map's author placed it. */
export interface Authored {
  readonly object: MapObject;
  /** It shows only from some sides of this direction. */
  readonly side?: number;
  /** A way in or out, which the server may withhold without it being gone. */
  readonly exit?: boolean;
}

/** What stands on a tile; tiles that are alike share one. */
export interface Cell {
  readonly things: ReadonlyMap<number, Authored>;
  /** Which faces let the light of the sky through (CLIENT_CELESTIAL.md). */
  readonly structure: number;
  readonly occluder: Occluder;
  readonly light: number;
  readonly height: number;
}

/** A light without a lamp to see. */
export interface RoomLight { readonly x: number; readonly y: number; readonly emitter: Emitter }

/** A whole map as its author drew it. */
export interface MapPiece {
  readonly width: number;
  readonly height: number;
  readonly cells: readonly Cell[];
  /** The cell of each tile, row by row. */
  readonly tiles: Uint16Array;
  readonly lights: readonly RoomLight[];
}

const refuse = (what: string): never => { throw new ProtocolError(`invalid map piece: ${what}`); };
export const hex = (bytes: Uint8Array): string => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

/** Reads MAP_AREA: which maps there are around the player. */
export function readArea(body: Uint8Array): AreaList {
  const reader = new PacketReader(body);
  const [distance, count] = [reader.u8(), reader.u16()];
  if (count > MAXIMUM_MAPS) throw new ProtocolError('too many maps in the area');
  const maps: Offer[] = [];
  const ids = new Set<number>();
  for (let i = 0; i < count; i += 1) {
    const [id, x, y, level, sky, links, slot, size] = [reader.u32(), reader.i16(), reader.i16(), reader.i8(), reader.u8(), reader.u32(), reader.u8(), reader.u32()];
    const seams = Array.from({ length: LINKS }, (_, link) => (links >>> (link * 2)) & 3);
    if (ids.has(id) || Math.abs(level) > MAXIMUM_DEPTH || sky < 1 || sky > 3 || links >>> (LINKS * 2) || seams.includes(3) || size === 0 || size > MAXIMUM_PIECE) {
      throw new ProtocolError('invalid map in the area');
    }
    ids.add(id);
    maps.push({ id, x, y, level, sky, seams, slot, size, digest: hex(reader.bytes(DIGEST)) });
  }
  reader.end();
  return { distance, maps };
}

function readObject(reader: PacketReader): Omit<Authored, 'object'> & { readonly object: Omit<MapObject, 'layer'> } {
  const [has, kind] = [reader.u8(), reader.u8()];
  if (kind > 31) refuse('kind');
  const object: { -readonly [K in keyof MapObject]?: MapObject[K] } & { face: number; flags: number } = { face: reader.u16(), flags: 0 };
  if (has & Has.ANIMATION) {
    const [speed, direction, flags] = [reader.u8(), reader.u8(), reader.u8()];
    // Something that moves by itself would need a state, which pieces do not have.
    if (flags & ~STILL) refuse('animation');
    object.animated = { speed, direction, flags, state: 0 };
  }
  if (has & Has.HEIGHT) object.height = reader.i16();
  if (has & Has.ALIGN) object.align = reader.i16();
  if (has & Has.PART) {
    object.part = reader.u8();
    if (!((object.part & 15) < (PARTS[object.part >> 4] ?? 0))) refuse('part');
  }
  if (has & Has.ALPHA) object.alpha = reader.u8();
  if (has & Has.ROTATION) object.rotate = reader.i16();
  if (has & Has.ZOOM) object.zoom = [reader.u16(), reader.u16()];
  if (has & Has.EMITTER) object.emitter = readEmitter(reader);
  if (kind & Kind.DOOR) object.door = true;
  if (kind & Kind.ROOF) object.roof = true;
  if (kind & Kind.DOUBLE) object.double = true;
  if (kind & Kind.EXIT) object.exit = true;
  return { object, ...(kind & Kind.SIDED && { side: reader.u8() }), ...(kind & Kind.EXIT && { exit: true }) };
}

/** Reads one piece, unpacked. Anything out of order refuses all of it. */
export function readPiece(body: Uint8Array): MapPiece {
  const reader = new PacketReader(body);
  if (reader.u8() !== FORMAT) refuse('format');
  const [width, height] = [reader.u8(), reader.u8()];
  const [objectCount, lightCount, cellCount] = [reader.u16(), reader.u16(), reader.u16()];
  if (width === 0 || height === 0 || cellCount === 0) refuse('size');
  const objects = Array.from({ length: objectCount }, () => readObject(reader));
  const lights = Array.from({ length: lightCount }, () => {
    const [x, y] = [reader.u8(), reader.u8()];
    if (x >= width || y >= height) refuse('room light');
    return { x, y, emitter: readEmitter(reader) };
  });
  const cells = Array.from({ length: cellCount }, (): Cell => {
    const [count, structure] = [reader.u8(), reader.u32()];
    const [bits, sides, down] = [reader.u16(), reader.u16(), reader.u8()];
    const [light, support] = [reader.i16(), reader.i16()];
    if (count > LAYERS || !(structure & KNOWN) || (structure & ~STRUCTURE) !== 0 || bits > 15 || down > 15) refuse('cell');
    const things = new Map<number, Authored>();
    for (let i = 0, last = -1; i < count; i += 1) {
      const [layer, record] = [reader.u8(), objects[reader.u16()]];
      if (layer <= last || layer >= LAYERS || !record) return refuse('layer');
      things.set((last = layer), { ...record, object: { ...record.object, layer } });
    }
    return { things, structure, occluder: { bits, sides, down }, light, height: support };
  });
  const tiles = Uint16Array.from({ length: width * height }, () => {
    const cell = cellCount <= 256 ? reader.u8() : reader.u16();
    return cell < cellCount ? cell : refuse('tile');
  });
  reader.end();
  return { width, height, cells, tiles, lights };
}
