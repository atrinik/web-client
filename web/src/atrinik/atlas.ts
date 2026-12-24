import type { Piece, PieceLook, PieceValue } from '@seraphinastudios/tilewright-pack/piece';
import { LayerKind, SUB_LAYERS, tileKey, type Emitter, type MapObject, type Occluder, type Tile } from '../world/map.ts';
import type { Grid } from './sight.ts';
import type { Pack } from './pack.ts';

/** The render layers of the pack. The rest, such as `sys`, has nothing to see. */
const LAYERS: Readonly<Record<string, number>> = {
  floor: LayerKind.FLOOR, mask: LayerKind.FLOOR_MASK, item: LayerKind.ITEM, item2: LayerKind.ITEM2, wall: LayerKind.WALL, living: LayerKind.LIVING, effect: LayerKind.EFFECT,
};
const DIRECTIONS = ['none', 'north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
/** Steps of an animation are told in seconds and drawn in eighths of them. */
const TICKS = 8;
/** The pack's light of a zone where 1280 is daylight, in the units of the map, where 2048 is. */
const LIGHT = 2048 / 1280;
/** The occluder's bits, as `map.ts` names them. */
const Bit = { BLOCKS: 1, FLOOR: 2, ROOF: 4, DOOR: 8 } as const;
const WHITE = [255, 255, 255] as const;

/** One of the things on a tile, as it is to be drawn. */
interface Shown {
  readonly object: MapObject;
  /** It shows only from some sides of this direction, 1 to 8, or 0 where the piece does not name it. */
  readonly side?: number;
  /** It shows only to somebody on its own level. */
  readonly near?: boolean;
}

/** What a piece holds on one tile. */
export interface Cell {
  /** The ground's own height. */
  readonly height: number;
  readonly ground: boolean;
  readonly opaque: boolean;
  /** Ground or a roof, which hides the sky from what is below. */
  readonly covers: boolean;
  /** Its zone has a sky. */
  readonly sky: boolean;
  readonly light: number;
  readonly occluder: Occluder;
  readonly shown: readonly Shown[];
  readonly lights: readonly Emitter[];
  /** The tiles made of it, by what of it shows. */
  readonly tiles: Map<number, Tile>;
}

/** The pieces listed for one chunk. */
export interface Chunk { readonly level: number; readonly x: number; readonly y: number; readonly names: readonly string[] }

interface Sheet extends Chunk {
  /** Those that have arrived. */
  pieces: readonly { readonly piece: Piece; readonly starts: Uint32Array }[];
  /** Nothing more is worth waiting for. Some of it may be missing for good. */
  settled: boolean;
  /** All of it is here. Until then a tile without anything is dark and solid. */
  complete: boolean;
  /** Listed anew: what was here before stays until all of the new is here, so that nothing blinks. */
  kept: boolean;
  /** Some zone in it has a sky. */
  sky: boolean;
  /** Null for a tile without anything. */
  cells: (Cell | null | undefined)[];
  /** Whether each tile is under the open sky, and whether it can be seen from there: 0 not known, 1 no, 2 yes. */
  open: Uint8Array;
  exposed: Uint8Array;
}

const text = (value: PieceValue | undefined): string => (typeof value === 'string' ? value : '');
const number = (value: PieceValue | undefined, otherwise = 0): number => (typeof value === 'number' ? value : otherwise);
const hasSky = (zone: ReadonlyMap<string, PieceValue> | undefined): boolean => zone !== undefined && ['open', 'linked'].includes(text(zone.get('sky_above')));

function emitterOf({ fields }: PieceLook): Emitter | undefined {
  const radius = number(fields.get('light.strength'));
  if (radius === 0) return undefined;
  const hex = /^[0-9a-f]{6}$/i.exec(text(fields.get('light.color')))?.[0];
  return { radius, flicker: false, color: hex ? [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16)) as [number, number, number] : WHITE };
}

/** The pieces around the player side by side and on top of each other, to look up any tile of them. */
export class Atlas implements Grid {
  /** How many tiles a chunk is long and wide. */
  readonly size: number;
  readonly #levels = new Map<number, Map<number, Sheet>>();
  /** The sheet found last on each level; neighbouring tiles are mostly on the same. */
  readonly #last = new Map<number, Sheet>();
  /** What a look becomes at a height, for each piece. */
  readonly #things = new WeakMap<Piece, Map<string, Shown | null>>();
  #pack: Pack | undefined;
  /** Counts the changes. */
  version = 0;

  constructor(size: number) { this.size = size; }

  /** Without the names of the pictures there is nothing to draw. */
  set pack(pack: Pack) {
    this.#pack = pack;
    for (const sheet of this.sheets()) sheet.cells = [];
    this.version += 1;
  }

  get levels(): Iterable<number> { return this.#levels.keys(); }

  *sheets(): Generator<Sheet> { for (const level of this.#levels.values()) yield* level.values(); }

  /** Lists the pieces of a chunk, instead of those before. */
  list(chunk: Chunk): void {
    const key = tileKey(chunk.x, chunk.y);
    const level = this.#levels.get(chunk.level) ?? new Map<number, Sheet>();
    const before = level.get(key);
    if (before?.names.join() === chunk.names.join()) return;
    this.#levels.set(chunk.level, level);
    this.#last.delete(chunk.level);
    if (chunk.names.length > 0) {
      const tiles = this.size ** 2;
      level.set(key, before?.complete ? { ...before, names: chunk.names, settled: false, kept: true }
        : { ...chunk, pieces: [], settled: false, complete: false, kept: false, sky: false, cells: [], open: new Uint8Array(tiles), exposed: new Uint8Array(tiles) });
    } else level.delete(key);
    if (level.size === 0) this.#levels.delete(chunk.level);
    this.#changed();
  }

  /** Takes up the pieces that have arrived. */
  take(get: (name: string) => Piece | undefined, settled: (name: string) => boolean): void {
    let changed = false;
    for (const sheet of this.sheets()) {
      if (sheet.settled && sheet.complete && !sheet.kept) continue;
      const pieces = sheet.names.flatMap((name) => get(name) ?? []).filter(({ chunkSize }) => chunkSize === this.size);
      const done = sheet.names.every(settled);
      if (sheet.kept && pieces.length < sheet.names.length) {
        sheet.settled = done;
        continue;
      }
      if (!sheet.kept && pieces.length === sheet.pieces.length && done === sheet.settled) continue;
      sheet.kept = false;
      sheet.complete = pieces.length === sheet.names.length;
      sheet.pieces = pieces.map((piece) => ({ piece, starts: startsOf(piece) }));
      sheet.sky = pieces.some(({ zones }) => zones.some(hasSky));
      sheet.settled = done;
      sheet.cells = [];
      changed = true;
    }
    if (changed) this.#changed();
  }

  #changed(): void {
    // What is under the open sky depends on the levels above, and what is seen from there on the chunks beside.
    for (const { open, exposed } of this.sheets()) {
      open.fill(0);
      exposed.fill(0);
    }
    this.version += 1;
  }

  #sheet(level: number, x: number, y: number): Sheet | undefined {
    const [cx, cy] = [Math.floor(x / this.size), Math.floor(y / this.size)];
    const last = this.#last.get(level);
    if (last && last.x === cx && last.y === cy) return last;
    const found = this.#levels.get(level)?.get(tileKey(cx, cy));
    if (found) this.#last.set(level, found);
    return found;
  }

  #at({ x: cx, y: cy }: Sheet, x: number, y: number): number { return (y - cy * this.size) * this.size + x - cx * this.size; }

  /** What is on a tile; nothing also where a piece has not arrived. */
  cell(level: number, x: number, y: number): Cell | undefined {
    const sheet = this.#sheet(level, x, y);
    if (!sheet) return undefined;
    const at = this.#at(sheet, x, y);
    let cell = sheet.cells[at];
    if (cell === undefined) sheet.cells[at] = cell = this.#read(sheet, at);
    return cell ?? undefined;
  }

  /** Whether a piece that is listed but not here may hold the tile. */
  #unknown(level: number, x: number, y: number): boolean { return this.#sheet(level, x, y)?.complete === false && !this.cell(level, x, y); }

  opaque(level: number, x: number, y: number): boolean { return this.cell(level, x, y)?.opaque ?? this.#unknown(level, x, y); }
  ground(level: number, x: number, y: number): boolean { return this.cell(level, x, y)?.ground ?? this.#unknown(level, x, y); }
  #covers(level: number, x: number, y: number): boolean { return this.cell(level, x, y)?.covers ?? this.#unknown(level, x, y); }

  /** What stops the light of the sky right above a tile, 0 to 255; undefined while a piece is on its way. */
  stops(level: number, x: number, y: number): number | undefined {
    for (const at of [level, level + 1]) if (this.#unknown(at, x, y) && !this.#sheet(at, x, y)!.settled) return undefined;
    if (this.#covers(level + 1, x, y)) return 255;
    return this.#sky(level, x, y, this.#sheet(level, x, y)) ? 0 : 255;
  }

  /** Whether a tile is in a place with a sky. */
  #sky(level: number, x: number, y: number, sheet: Sheet | undefined): boolean {
    const cell = this.cell(level, x, y);
    if (cell) return cell.sky;
    // Nothing is there, which is like the rest of the place: air over a town, and rock around a cave.
    if (sheet) return sheet.complete && sheet.sky;
    const others = this.#levels.get(level);
    return !others || [...others.values()].some(({ sky }) => sky);
  }

  /** Whether the open sky is over a tile. */
  #open(level: number, x: number, y: number): boolean {
    const sheet = this.#sheet(level, x, y);
    if (!sheet) return this.#sky(level, x, y, undefined) && this.#free(level, x, y);
    const at = this.#at(sheet, x, y);
    if (sheet.open[at] === 0) sheet.open[at] = this.#sky(level, x, y, sheet) && this.#free(level, x, y) ? 2 : 1;
    return sheet.open[at] === 2;
  }

  /** Whether nothing covers a tile, however many levels up. */
  #free(level: number, x: number, y: number): boolean {
    for (const above of this.#levels.keys()) if (above > level && this.#covers(above, x, y)) return false;
    return true;
  }

  /** Whether one sees a tile from outdoors: it is under the open sky, or a wall beside such a tile. */
  exposed(level: number, x: number, y: number): boolean {
    const sheet = this.#sheet(level, x, y);
    if (!sheet) return false;
    const at = this.#at(sheet, x, y);
    if (sheet.exposed[at] === 0) {
      let found = false;
      for (let dy = -1; dy <= 1 && !found; dy += 1) for (let dx = -1; dx <= 1 && !found; dx += 1) found = this.#open(level, x + dx, y + dy);
      sheet.exposed[at] = found ? 2 : 1;
    }
    return sheet.exposed[at] === 2;
  }

  /** Whether nothing is between a tile and a higher level. */
  clear(level: number, x: number, y: number, upTo: number): boolean {
    for (let above = level + 1; above <= upTo; above += 1) if ((this.cell(above, x, y)?.shown.length ?? 0) > 0) return false;
    return true;
  }

  /** Reads a tile. Where several pieces of a chunk hold it, the last one counts. */
  #read({ pieces }: Sheet, at: number): Cell | null {
    const found = pieces.findLast(({ piece, starts }) => piece.ground.some((layer) => layer[at] !== 0) || starts[at] !== starts[at + 1] || piece.zoneGrid[at] !== 0);
    if (!found) return null;
    const { piece, starts } = found;
    const zone = piece.zones[piece.zoneGrid[at]! - 1];
    const floors = piece.ground.flatMap((layer) => (layer[at] ? [{ look: layer[at]! - 1, z: 0 }] : []));
    const here = [...floors, ...piece.things.slice(starts[at], starts[at + 1])].map(({ look, z }) => ({ look: piece.looks[look]!, index: look, z }));
    const height = piece.heights[at]!;
    const ground = floors.length > 0 || here.some(({ look }) => look.tag === 'ground');
    const roof = here.some(({ look }) => look.roof);
    const opaque = here.some(({ look }) => look.opaque);
    const taken = new Set<number>();
    /** How high the floors are above the ground, by their sub-layers. What is on them is drawn from there. */
    const raised = new Map<number, number>();
    const shown: Shown[] = [];
    for (const { look, index, z } of here) {
      const kind = LAYERS[look.layer];
      if (kind === undefined) continue;
      let sub = Math.max(0, Math.min(SUB_LAYERS - 1, look.subLayer));
      while (sub < SUB_LAYERS && taken.has(sub * SUB_LAYERS + kind)) sub += 1;
      if (sub === SUB_LAYERS) continue;
      const layer = sub * SUB_LAYERS + kind;
      taken.add(layer);
      if (kind === LayerKind.FLOOR) raised.set(sub, z);
      let under = 0;
      if (kind !== LayerKind.FLOOR) for (let below = sub; below >= 0; below -= 1) if (raised.has(below)) {
        under = raised.get(below)!;
        break;
      }
      const thing = this.#thing(piece, index, layer, kind === LayerKind.FLOOR ? height + z : z - under);
      if (thing) shown.push(thing);
    }
    return {
      height, ground, opaque, covers: ground || roof, sky: hasSky(zone), light: number(zone?.get('light')) * LIGHT, shown,
      occluder: {
        bits: (opaque ? Bit.BLOCKS : 0) | (ground ? Bit.FLOOR : 0) | (roof ? Bit.ROOF : 0) | (opaque && here.some(({ look }) => look.tag === 'door') ? Bit.DOOR : 0),
        sides: opaque ? 0xffff : 0, down: ground || roof ? 15 : 0,
      },
      lights: here.flatMap(({ look }) => (look.tag === 'light' ? emitterOf(look) ?? [] : [])), tiles: new Map(),
    };
  }

  #thing(piece: Piece, index: number, layer: number, height: number): Shown | null {
    const known = this.#things.get(piece) ?? new Map<string, Shown | null>();
    this.#things.set(piece, known);
    const name = `${index} ${layer} ${height}`;
    let thing = known.get(name);
    if (thing === undefined) known.set(name, (thing = this.#pack ? describe(piece.looks[index]!, layer, height, this.#pack) : null));
    return thing;
  }
}

/** Where the things of each tile begin; they are in the order of the tiles. */
function startsOf({ things, chunkSize }: Piece): Uint32Array {
  const starts = new Uint32Array(chunkSize ** 2 + 1);
  for (const { tile } of things) starts[tile + 1]! += 1;
  for (let at = 1; at < starts.length; at += 1) starts[at]! += starts[at - 1]!;
  return starts;
}

/** How a thing of a piece looks. Every field may be missing. */
function describe(look: PieceLook, layer: number, height: number, pack: Pack): Shown {
  const { fields } = look;
  const flat = layer % SUB_LAYERS === LayerKind.FLOOR || layer % SUB_LAYERS === LayerKind.FLOOR_MASK;
  const direction = Math.max(0, DIRECTIONS.indexOf(text(fields.get('direction'))));
  const [shape, part] = [number(fields.get('part.shape')), number(fields.get('part.number'))];
  // The first tile of a larger object has the picture of all.
  const elsewhere = shape > 0 && part > 0;
  const steps = number(fields.get('animation_step_seconds')) * TICKS;
  const [image, name] = [text(fields.get('image')), text(fields.get('animation'))];
  const animation = !elsewhere && steps > 0 ? pack.animation(name) : undefined;
  // The pictures of a door go from closed to open, and those of a gate from open to closed.
  const last = look.tag === 'door' && (text(fields.get('kind')) === 'gate') === (look.body !== 'none');
  // Roofs and lamps stand still, but their direction chooses the picture among those of an animation.
  const face = () => (name === '' ? undefined : pack.still(name, direction + 1, last)) ?? pack.face(image || name, flat);
  const emitter = look.tag === 'light' ? undefined : emitterOf(look);
  const scale = Math.round(number(fields.get('scale'), 1) * 100);
  const [align, rotate] = [number(fields.get('offset_x')), number(fields.get('rotation_degrees'))];
  return {
    object: {
      layer, flags: 0, face: elsewhere ? 0 : animation ?? face(),
      ...(animation !== undefined && { animated: { speed: Math.max(1, Math.round(steps)), direction: direction + 1, flags: 0, state: 0 } }),
      ...(height !== 0 && { height }), ...(align !== 0 && { align }), ...(rotate !== 0 && { rotate }),
      ...(scale !== 100 && scale > 0 && { zoom: [scale, scale] as const }),
      ...(shape > 0 && { part: (shape << 4) | part }),
      ...(fields.get('is_drawn_double') === true && { double: true }),
      ...(look.roof && { roof: true }), ...(look.tag === 'door' && { door: true }), ...(emitter && { emitter }),
    },
    ...(fields.get('shows_only_from_its_side') === true && { side: direction }),
    ...(look.ownLayerOnly && { near: true }),
  };
}

/** Whether something that hangs on a wall shows to a player, from whom its tile is so far away along x and y. */
export function showsFrom(side: number, dx: number, dy: number): boolean {
  if (dx <= 0 && dy <= 0) return true;
  if (side === 1 || side === 5) return dx > 0 && dy < 0;
  if (side === 3 || side === 7) return dx < 0 && dy > 0;
  return false;
}
