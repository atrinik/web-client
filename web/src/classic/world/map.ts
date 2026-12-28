import { LayerKind, MAXIMUM_DEPTH, SUB_LAYERS, tileKey, tileX, tileY, type Emitter, type Level, type Hit, type MapInfo, type MapObject, type MapState, type MapUpdate, type Occluder, type Tile } from '../../world/map.ts';
import { PacketReader, ProtocolError } from '../protocol/packet.ts';

const LAYERS = 49;
const MAXIMUM_CONTINUATIONS = 4096;
/** How far outside the view remembered tiles are kept, in tiles; `Grid` must reach that far. */
const MEMORY = 17;

const Update = { SAME: 0, NEW: 1, CONNECTED: 2, PARTIAL: 3 } as const;
const Mask = { HEIGHT: 1, CLEAR: 2, LIGHT: 4, LIGHT_MORE: 8, HARD_CLEAR: 16, FOG: 32 } as const;
const Flag = { PART: 1, NAME: 2, ANIMATION: 4, HEIGHT: 8, INFRAVISION: 16, ALIGN: 32, DOUBLE: 64, MORE: 128 } as const;
const More = {
  ALPHA: 1, ROTATE: 2, ZOOM: 4, TARGET: 8, HEALTH: 16, PRIORITY: 32, SECOND_PASS: 64, GLOW: 128,
  ROOF: 256, DOOR: 512, EXIT: 1024, EMITTER: 2048,
} as const;
const Extra = { DAMAGE: 1, LIGHT_RGB: 2, LOCAL_LIGHT: 8, OCCLUDER: 16 } as const;
const all = (bits: Record<string, number>) => Object.values(bits).reduce((sum, bit) => sum | bit, 0);
const UNKNOWN_MORE = ~all(More);
const UNKNOWN_EXTRA = ~all(Extra);
const MOVING = 1;

/** Far more than one update can show; what a server repeats beyond that is refused. */
const MAXIMUM_HITS = 10_000;
const NO_OCCLUDER: Occluder = { bits: 0, sides: 0, down: 0 };
const DARK: readonly number[] = [0, 0, 0, 0, 0, 0, 0];
const EMPTY: Tile = { height: 0, fog: false, light: DARK, local: [0], occluder: NO_OCCLUDER, objects: new Map() };
const REMEMBERED: readonly number[] = [LayerKind.FLOOR, LayerKind.FLOOR_MASK, LayerKind.WALL];

export function readEmitter(reader: PacketReader): Emitter {
  const [radius, flags] = [reader.i8(), reader.u8()];
  const color = [reader.u8(), reader.u8(), reader.u8()] as const;
  // Darkness has no colour and never flickers.
  if (radius === 0 || flags > 1 || (radius < 0 && (flags !== 0 || color.some((part) => part !== 0)))) {
    throw new ProtocolError('invalid map light');
  }
  return { radius, flicker: flags === 1, color };
}

/** What stays of a tile out of sight: its ground and walls, with the lamps on them. */
function remember(tile: Tile): Tile {
  const objects = new Map<number, MapObject>();
  for (const [layer, object] of tile.objects) {
    if (!REMEMBERED.includes(layer % SUB_LAYERS)) continue;
    const { target: _, health: __, ...rest } = object;
    objects.set(layer, rest);
  }
  const { inSight: _, ...rest } = tile;
  return { ...rest, fog: true, objects };
}

/** How many levels above the open ground a map is. Those of one place are named by their column and row, and the others than the ground's by their level too. */
const storeyOf = (path: string): number => Number(/_-?\d+_-?\d+_(-?\d{1,2})$/.exec(path)?.[1] ?? 0);

/** An update being built, on levels copied only once they change. */
class Draft {
  readonly generation: number;
  readonly reset: boolean;
  readonly changed = new Map<number, Set<number>>();
  readonly hits: Hit[] = [];
  readonly #levels: Map<number, Level>;
  readonly #owned = new Map<number, Map<number, Tile>>();
  readonly width: number;
  readonly height: number;
  info: MapInfo;
  /** The tile in the view's first corner, and the player's level. */
  originX: number;
  originY: number;
  base: number;

  constructor(from: MapState | undefined, reset: boolean, width: number, height: number, info: MapInfo) {
    this.reset = reset;
    this.width = width;
    this.height = height;
    this.info = info;
    this.generation = (from?.generation ?? 0) + (reset ? 1 : 0);
    this.#levels = new Map(reset ? [] : from?.levels);
    this.originX = reset || !from ? 0 : from.player.x - (width >> 1);
    this.originY = reset || !from ? 0 : from.player.y - (height >> 1);
    this.base = reset || !from ? 0 : from.player.level;
  }

  #own(level: number): Map<number, Tile> {
    let tiles = this.#owned.get(level);
    if (tiles === undefined) {
      tiles = new Map(this.#levels.get(level));
      this.#owned.set(level, tiles);
      this.#levels.set(level, tiles);
    }
    return tiles;
  }

  get(level: number, key: number): Tile | undefined {
    return this.#levels.get(level)?.get(key);
  }

  set(level: number, key: number, tile: Tile | undefined): void {
    const tiles = this.#own(level);
    if (tile === undefined) tiles.delete(key);
    else tiles.set(key, tile);
    let changed = this.changed.get(level);
    if (changed === undefined) this.changed.set(level, (changed = new Set()));
    changed.add(key);
  }

  /** Moves the view. What it leaves behind is remembered, or forgotten far away. */
  scroll(dx: number, dy: number): void {
    if (dx === 0 && dy === 0) return;
    this.originX += dx;
    this.originY += dy;
    for (const [level, tiles] of [...this.#levels]) {
      for (const [key, tile] of tiles) {
        const [x, y] = [tileX(key) - this.originX, tileY(key) - this.originY];
        if (x >= 0 && y >= 0 && x < this.width && y < this.height) continue;
        if (x < -MEMORY || y < -MEMORY || x >= this.width + MEMORY || y >= this.height + MEMORY) this.set(level, key, undefined);
        else if (!tile.stale) this.set(level, key, { ...remember(tile), stale: true });
      }
    }
  }

  /** Keeps only these levels, relative to the player's. */
  declare(depths: ReadonlySet<number>): void {
    for (const level of [...this.#levels.keys()]) {
      if (depths.has(level - this.base)) continue;
      this.#levels.delete(level);
      this.#owned.delete(level);
      this.changed.set(level, new Set());
    }
    for (const depth of depths) if (!this.#levels.has(this.base + depth)) this.#own(this.base + depth);
  }

  publish(px: number, py: number, subLayer: number): MapUpdate {
    return {
      reset: this.reset, changed: this.changed, hits: this.hits,
      state: {
        generation: this.generation, info: this.info, width: this.width, height: this.height,
        player: { x: this.originX + (this.width >> 1), y: this.originY + (this.height >> 1), level: this.base, subLayer },
        ground: this.base - storeyOf(this.info.path), position: [px, py], levels: this.#levels,
      },
    };
  }
}

interface Pending { draft: Draft; total: number; next: number; px: number; py: number; subLayer: number; depths: ReadonlySet<number> }

/**
 * Turns MAP packets into published updates. A packet is checked whole before
 * any of it shows, and one split over several shows with its last part.
 */
export class MapDecoder {
  readonly #width: number;
  readonly #height: number;
  #state: MapState | undefined;
  #pending: Pending | undefined;

  constructor(width: number, height: number) {
    this.#width = width;
    this.#height = height;
  }

  get state(): MapState | undefined {
    return this.#state;
  }

  /** Whether parts of an update are still to come. */
  get unfinished(): boolean {
    return this.#pending !== undefined;
  }

  /** Reads one packet's body; gives nothing while parts are still to come. */
  read(body: Uint8Array): MapUpdate | undefined {
    const reader = new PacketReader(body);
    const update = reader.u8();
    if (update === Update.PARTIAL) return this.#continue(reader);
    if (update > Update.PARTIAL) throw new ProtocolError('unknown map update');
    // A new update supersedes one that never got its last part.
    this.#pending = undefined;
    const before = this.#state;
    if (before === undefined && update !== Update.NEW) throw new ProtocolError('map update before any map');
    let info = before?.info ?? { name: '', music: '', weather: '', region: '', regionId: '', path: '' };
    let size: [number, number] | undefined;
    let shift: [number, number, number] | undefined;
    if (update !== Update.SAME) {
      const [name, music, weather] = [reader.string(4095), reader.string(4095), reader.string(255)];
      if (reader.u8() > 1 || reader.u8() > 1) throw new ProtocolError('invalid map metadata');
      const regionId = reader.string(255);
      const region = reader.string(255);
      info = { name, music, weather, region, regionId, path: reader.string(4095) };
      if (update === Update.NEW) {
        size = [reader.u8(), reader.u8()];
        if (size[0] === 0 || size[1] === 0) throw new ProtocolError('invalid map size');
      } else {
        const side = reader.u8();
        shift = [reader.i8(), reader.i8(), reader.i8()];
        const up = side === 9 ? 1 : side === 10 ? -1 : 0;
        if (side < 1 || side > 10 || shift[2] !== up) throw new ProtocolError('invalid map connection');
      }
    }
    const draft = new Draft(before, update === Update.NEW, this.#width, this.#height, info);
    const [px, py, subLayer] = [reader.u8(), reader.u8(), reader.u8()];
    const parts = reader.u16();
    if (subLayer >= SUB_LAYERS || (size && (px >= size[0] || py >= size[1]))) throw new ProtocolError('invalid player position');
    if (parts > MAXIMUM_CONTINUATIONS) throw new ProtocolError('invalid map continuation count');
    // The world counts from the first tile of the map where it begins. So what repeats over many tiles, such as the ornament of a floor, lies the
    // same there after every login. It goes on into the maps beside it, and never shifts while somebody walks. A map of which the way there is no
    // multiple of 8 tiles has it elsewhere than when the world begins on that map.
    if (update === Update.NEW) [draft.originX, draft.originY] = [px - (this.#width >> 1), py - (this.#height >> 1)];
    if (shift) {
      draft.base += shift[2];
      draft.scroll(shift[0], shift[1]);
    } else if (before && update === Update.SAME) {
      draft.scroll(px - before.position[0], py - before.position[1]);
    }
    const depths = this.#levels(reader, draft, false);
    if (!depths.has(0)) throw new ProtocolError('map update without the player\'s level');
    draft.declare(depths);
    if (parts > 0) {
      this.#pending = { draft, total: parts, next: 1, px, py, subLayer, depths };
      return undefined;
    }
    return this.#publish(draft, px, py, subLayer);
  }

  #continue(reader: PacketReader): MapUpdate | undefined {
    const pending = this.#pending;
    this.#pending = undefined; // Only an accepted part keeps the update going.
    if (pending === undefined) throw new ProtocolError('unexpected map continuation');
    const { draft, px, py, subLayer } = pending;
    if (reader.u8() !== px || reader.u8() !== py || reader.u8() !== subLayer || reader.u16() !== pending.next) {
      throw new ProtocolError('map continuation out of order');
    }
    for (const depth of this.#levels(reader, draft, true)) {
      if (!pending.depths.has(depth)) throw new ProtocolError('undeclared level in a map continuation');
    }
    if (pending.next === pending.total) return this.#publish(draft, px, py, subLayer);
    pending.next += 1;
    this.#pending = pending;
    return undefined;
  }

  #publish(draft: Draft, px: number, py: number, subLayer: number): MapUpdate {
    const update = draft.publish(px, py, subLayer);
    this.#state = update.state;
    return update;
  }

  #levels(reader: PacketReader, draft: Draft, partial: boolean): Set<number> {
    const count = reader.u8();
    if (count < 1 || count > 2 * MAXIMUM_DEPTH + 1) throw new ProtocolError('invalid number of map levels');
    const depths = new Set<number>();
    for (let i = 0; i < count; i += 1) {
      const depth = reader.i8();
      const size = reader.u32();
      if (Math.abs(depth) > MAXIMUM_DEPTH || depths.has(depth) || (partial && size === 0)) throw new ProtocolError('invalid map level');
      depths.add(depth);
      const tiles = new PacketReader(reader.bytes(size));
      while (tiles.remaining > 0) this.#tile(tiles, draft, draft.base + depth);
    }
    reader.end();
    return depths;
  }

  #tile(reader: PacketReader, draft: Draft, level: number): void {
    const word = reader.u16();
    const [x, y, mask] = [word >> 11, (word >> 6) & 31, word & 63];
    if (x >= draft.width || y >= draft.height) throw new ProtocolError('map tile outside the view');
    const key = tileKey(draft.originX + x, draft.originY + y);
    const before = draft.get(level, key);
    if (mask & Mask.CLEAR) {
      if (mask & ~(Mask.CLEAR | Mask.HARD_CLEAR)) throw new ProtocolError('invalid map clear');
      if (mask & Mask.HARD_CLEAR || before === undefined) draft.set(level, key, undefined);
      else draft.set(level, key, { ...remember(before), cleared: true });
      return;
    }
    if (mask & Mask.HARD_CLEAR) throw new ProtocolError('invalid map clear');
    const height = mask & Mask.HEIGHT ? reader.i16() : undefined;
    // The server sends a tile that comes back into view from scratch.
    let fog = before !== undefined && !before.stale && before.fog;
    if (mask & Mask.FOG) {
      const value = reader.u8();
      if (value > 1) throw new ProtocolError('invalid map fog');
      fog = value === 1;
    }
    const first = mask & Mask.LIGHT ? reader.i16() : undefined;
    const others = mask & Mask.LIGHT_MORE ? Array.from({ length: SUB_LAYERS - 1 }, () => reader.i16()) : undefined;
    const count = reader.u8();
    // Height or light alone tell nothing of what stands there, so a tile remembered from before stays as it was.
    const aside = before?.stale === true && !(mask & Mask.FOG) && count === 0;
    if (aside) fog = true;
    const inSight = mask & Mask.FOG ? !fog : before?.stale !== true && before?.inSight === true;
    const { stale: _, inSight: __, ...from } = before === undefined || (before.stale && !fog) ? EMPTY : before;
    const light = first === undefined && others === undefined ? from.light : [first ?? from.light[0]!, ...(others ?? from.light.slice(1))];
    const fresh = from.cleared === true && (mask & Mask.FOG) !== 0;
    const objects = new Map(fresh ? [] : from.objects);
    if (count > LAYERS) throw new ProtocolError('too many map layers');
    let seen = 0n;
    for (let i = 0; i < count; i += 1) {
      let layer = reader.u8();
      const gone = layer === 255;
      if (gone) layer = reader.u8();
      const bit = 1n << BigInt(layer);
      if (layer >= LAYERS || seen & bit) throw new ProtocolError('invalid map layer');
      seen |= bit;
      if (gone) objects.delete(layer);
      else {
        const object = this.#object(reader, layer);
        // Out of sight the server sends walls without the lamps on them.
        const lamp = fog ? from.objects.get(layer) : undefined;
        objects.set(layer, lamp?.emitter && !object.emitter && lamp.face === object.face ? { ...object, emitter: lamp.emitter, remembered: true } : object);
      }
    }
    // In sight again, the server resends every lamp it had left out, unless it went out meanwhile.
    if (!fog) for (const [layer, { remembered, emitter: _, ...object }] of objects) if (remembered && !(seen & (1n << BigInt(layer)))) objects.set(layer, object);
    const extra = this.#extra(reader, draft, level, key);
    const tile: Tile = {
      height: height ?? from.height, fog, light, objects,
      local: extra.local ?? from.local, occluder: extra.occluder ?? from.occluder,
      ...(from.cleared && !fresh && { cleared: true }), ...(aside && { stale: true }), ...(inSight && { inSight }),
    };
    draft.set(level, key, fog ? remember(tile) : tile);
  }

  #object(reader: PacketReader, layer: number): MapObject {
    const face = reader.u16();
    const object: { -readonly [K in keyof MapObject]: MapObject[K] } = { layer, face, flags: reader.u8() };
    const has = reader.u8();
    if (has & Flag.PART) object.part = reader.u8();
    if (has & Flag.NAME) {
      object.name = reader.string(63);
      object.nameColor = reader.string(6);
    }
    if (has & Flag.ANIMATION) {
      const [speed, direction, flags] = [reader.u8(), reader.u8(), reader.u8()];
      if (flags & ~15) throw new ProtocolError('invalid map animation');
      object.animated = { speed, direction, flags, state: flags & MOVING ? reader.u8() : 0 };
    }
    if (has & Flag.HEIGHT) object.height = reader.i16();
    if (has & Flag.INFRAVISION) object.infravision = true;
    if (has & Flag.ALIGN) object.align = reader.i16();
    if (has & Flag.DOUBLE) object.double = true;
    if (!(has & Flag.MORE)) return object;
    const more = reader.u32();
    if (more & UNKNOWN_MORE) throw new ProtocolError('unknown map object flags');
    if (more & More.ALPHA) object.alpha = reader.u8();
    if (more & More.ROTATE) object.rotate = reader.i16();
    if (more & More.ZOOM) object.zoom = [reader.i16(), reader.i16()];
    if (more & More.TARGET) {
      const [id, friend] = [reader.u32(), reader.u8()];
      if (friend > 1) throw new ProtocolError('invalid map target');
      object.target = { id, friend: friend === 1 };
    }
    if (more & More.HEALTH) {
      object.health = reader.u8();
      if (object.health > 100) throw new ProtocolError('invalid map target');
    }
    if (more & More.PRIORITY) object.priority = true;
    if (more & More.SECOND_PASS) object.secondPass = true;
    if (more & More.GLOW) object.glow = { color: reader.string(6), speed: reader.u8() };
    if (more & More.ROOF) object.roof = true;
    if (more & More.DOOR) object.door = true;
    if (more & More.EXIT) object.exit = true;
    if (more & More.EMITTER) {
      object.emitter = readEmitter(reader);
    }
    return object;
  }

  #extra(reader: PacketReader, draft: Draft, level: number, key: number): { local?: number[]; occluder?: Occluder } {
    const has = reader.u8();
    if (has & UNKNOWN_EXTRA) throw new ProtocolError('unknown map tile flags');
    if (has & Extra.LIGHT_RGB) {
      const subs = reader.u8();
      if (subs > 127) throw new ProtocolError('invalid map light');
      // Protocol 1085 keeps the environment without colour, so it equals the scalar.
      for (let sub = 0; sub < SUB_LAYERS; sub += 1) if (subs & (1 << sub)) reader.bytes(6);
    }
    if (has & Extra.DAMAGE) {
      const count = reader.u8();
      if (count > SUB_LAYERS) throw new ProtocolError('too many map hits');
      let seen = 0;
      for (let i = 0; i < count; i += 1) {
        const [sub, kind, value] = [reader.u8(), reader.u8(), reader.i16()];
        if (sub >= SUB_LAYERS || seen & (1 << sub) || kind < 1 || kind > 2) throw new ProtocolError('invalid map hit');
        seen |= 1 << sub;
        if (draft.hits.length >= MAXIMUM_HITS) throw new ProtocolError('too many map hits');
        draft.hits.push({ x: tileX(key), y: tileY(key), level, subLayer: sub, kind: kind === 1 ? 'damage' : 'kill', value });
      }
    }
    const result: { local?: number[]; occluder?: Occluder } = {};
    if (has & Extra.LOCAL_LIGHT) {
      const count = reader.u8();
      if (count < 1 || count > SUB_LAYERS) throw new ProtocolError('invalid map local light');
      result.local = [...reader.bytes(count)];
      if (result.local.some((value) => value & 64 || (value & 31) === 16)) throw new ProtocolError('invalid map local light');
    }
    if (has & Extra.OCCLUDER) {
      const [bits, sides, down] = [reader.u16(), reader.u16(), reader.u8()];
      if (bits & 0xc0f0 || down > 15) throw new ProtocolError('invalid map occluder');
      result.occluder = { bits, sides, down };
    }
    return result;
  }
}
