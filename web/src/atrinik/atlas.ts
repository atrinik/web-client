import type { Piece, PieceLook, PieceValue } from '@seraphinastudios/tilewright-pack/piece';
import type { WalkTile } from '@seraphinastudios/tilewright-pack/walk';
import { LayerKind, SUB_LAYERS, tileKey, tileX, tileY, type Emitter, type MapObject, type Occluder, type Tile } from '../world/map.ts';
import type { Grid } from './sight.ts';
import type { Pack } from './pack.ts';
import { floorOf, type Floor } from './weather.ts';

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
  /** The name of the area whose weather its zone has, or nothing. */
  readonly area: string;
  /** What snow does on it. */
  readonly floor: Floor;
  readonly light: number;
  readonly occluder: Occluder;
  /** Whether its door shows as open; undefined without one. */
  readonly door: boolean | undefined;
  readonly shown: readonly Shown[];
  readonly lights: readonly Emitter[];
  /** What it does to whoever walks: as it is, and with its doors open. */
  readonly walks: readonly [asIs: WalkTile, open: WalkTile];
  /** The tiles made of it, by what of it shows. */
  readonly tiles: Map<number, Tile>;
}

/** What the server said about a tile. */
export interface Told { readonly door: 'none' | 'open' | 'closed'; readonly blocked: boolean; readonly takesAlong: boolean }
/** Where nothing is, nobody can stand. */
const NOTHING: WalkTile = { height: 0, solid: true, radius: 0 };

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
  /** By level and tile. */
  readonly #told = new Map<number, Map<number, Told>>();
  /** Doors that the player has opened, before the server said so. */
  #opened = new Map<number, Set<number>>();
  /** Things that are not in the pieces and stop people, by level and tile. */
  #bodies = new Map<number, Map<number, 'square' | 'round'>>();
  /** How large a round thing is, in units. */
  thingRadius = 0;
  /** Counts the changes. */
  version = 0;
  /** And those of doors, which change neither the sky nor the roofs. */
  doors = 0;

  /** And those of exits that take people along. */
  exits = 0;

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
    } else {
      level.delete(key);
      // What was said about its tiles goes with it.
      const told = this.#told.get(chunk.level);
      for (const tile of told?.keys() ?? []) if (Math.floor(tileX(tile) / this.size) === chunk.x && Math.floor(tileY(tile) / this.size) === chunk.y) told!.delete(tile);
    }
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

  /** What the server says about a tile, until it says something else. */
  tell(level: number, x: number, y: number, told: Told): void {
    const tiles = this.#told.get(level) ?? new Map<number, Told>();
    this.#told.set(level, tiles);
    const key = tileKey(x, y);
    if (told.takesAlong !== (tiles.get(key)?.takesAlong ?? false)) this.exits += 1;
    if (told.door === 'none' && !told.blocked && !told.takesAlong) tiles.delete(key);
    else tiles.set(key, told);
    this.#stale.add(`${level} ${x} ${y}`);
  }

  told(level: number, x: number, y: number): Told | undefined { return this.#told.get(level)?.get(tileKey(x, y)); }

  /** The doors that count as open although the server has not said so yet. */
  open(doors: Iterable<{ readonly level: number; readonly tile: { readonly x: number; readonly y: number } }>): void {
    const before = this.#opened;
    this.#opened = new Map();
    for (const { level, tile } of doors) this.#opened.set(level, (this.#opened.get(level) ?? new Set()).add(tileKey(tile.x, tile.y)));
    for (const [one, other] of [[before, this.#opened], [this.#opened, before]] as const) for (const [level, keys] of one) for (const key of keys) {
      if (!other.get(level)?.has(key)) this.#stale.add(`${level} ${tileX(key)} ${tileY(key)}`);
    }
  }

  /** Tiles whose doors may look different now; one may close and open again before anybody looks. */
  readonly #stale = new Set<string>();
  /** Shows the doors as they are now. It comes before every picture. */
  settleDoors(): void {
    for (const name of this.#stale) {
      const [level, x, y] = name.split(' ').map(Number) as [number, number, number];
      const sheet = this.#sheet(level, x, y);
      const cell = sheet?.cells[this.#at(sheet, x, y)];
      if (cell && cell.door !== undefined && cell.door !== this.#isOpen(level, x, y)) this.#turn(level, x, y);
    }
    this.#stale.clear();
  }

  /** Whether the door on a tile is open; undefined if only the piece knows. */
  #isOpen(level: number, x: number, y: number): boolean | undefined {
    const key = tileKey(x, y);
    if (this.#opened.get(level)?.has(key)) return true;
    const door = this.#told.get(level)?.get(key)?.door ?? 'none';
    return door === 'none' ? undefined : door === 'open';
  }

  /** The door of a tile has moved. */
  #turn(level: number, x: number, y: number): void {
    const sheet = this.#sheet(level, x, y);
    if (sheet) sheet.cells[this.#at(sheet, x, y)] = undefined;
    this.doors += 1;
  }

  /** Things that stop people and are in no piece. */
  set bodies(bodies: Iterable<{ readonly level: number; readonly x: number; readonly y: number; readonly body: 'square' | 'round' }>) {
    this.#bodies = new Map();
    for (const { level, x, y, body } of bodies) {
      const tiles = this.#bodies.get(level) ?? new Map<number, 'square' | 'round'>();
      this.#bodies.set(level, tiles);
      if (tiles.get(tileKey(x, y)) !== 'square') tiles.set(tileKey(x, y), body);
    }
  }

  /** What a tile does to the player who walks; `through` takes every door as open that may open. */
  walk(level: number, x: number, y: number, through = false): WalkTile {
    const cell = this.cell(level, x, y);
    if (!cell) return NOTHING;
    const key = tileKey(x, y);
    const told = this.#told.get(level)?.get(key);
    const open = through || this.#opened.get(level)?.has(key) === true || told?.door === 'open';
    const found = cell.walks[open ? 1 : 0];
    const body = this.#bodies.get(level)?.get(key);
    if (told?.blocked || (told?.door === 'closed' && !open) || body === 'square') return found.solid ? found : { ...found, solid: true };
    return body === 'round' && found.radius === 0 ? { ...found, radius: this.thingRadius } : found;
  }

  /** Whether a piece that may hold one of the tiles around is still on its way. */
  waits(level: number, x: number, y: number): boolean {
    for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) if (this.#unknown(level, x + dx, y + dy) && !this.#sheet(level, x + dx, y + dy)!.settled) return true;
    return false;
  }

  /** What is on a tile; nothing also where a piece has not arrived. */
  cell(level: number, x: number, y: number): Cell | undefined {
    const sheet = this.#sheet(level, x, y);
    if (!sheet) return undefined;
    const at = this.#at(sheet, x, y);
    let cell = sheet.cells[at];
    if (cell === undefined) sheet.cells[at] = cell = this.#read(sheet, at, this.#isOpen(level, x, y));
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

  /** Whether what falls from the sky reaches a tile. A roof may be on the level of the floor that it covers; without a floor it is what gets wet. */
  isUnderSky(level: number, x: number, y: number): boolean {
    const bits = this.cell(level, x, y)?.occluder.bits ?? 0;
    return ((bits & Bit.FLOOR) === 0 || (bits & Bit.ROOF) === 0) && this.#open(level, x, y);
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

  /**
   * Whether one sees a tile from a higher level: nothing is between, or it lies at the far edge of an opening,
   * under a wall. One looks from the south-east, so without that edge the room below would end in nothing.
   */
  through(level: number, x: number, y: number, upTo: number): boolean {
    if (this.clear(level, x, y, upTo)) return true;
    for (let above = level + 1; above <= upTo; above += 1) {
      const cell = this.cell(above, x, y);
      if (cell && cell.shown.length > 0 && !(cell.occluder.bits & Bit.BLOCKS)) return false;
    }
    return [[1, 0], [0, 1], [1, 1]].some(([dx, dy]) => this.clear(level, x + dx!, y + dy!, upTo));
  }

  /** Reads a tile. Where several pieces of a chunk hold it, the last one counts. */
  #read({ pieces }: Sheet, at: number, open: boolean | undefined): Cell | null {
    const found = pieces.findLast(({ piece, starts }) => piece.ground.some((layer) => layer[at] !== 0) || starts[at] !== starts[at + 1] || piece.zoneGrid[at] !== 0);
    if (!found) return null;
    const { piece, starts } = found;
    const zone = piece.zones[piece.zoneGrid[at]! - 1];
    const grounds = piece.ground.flatMap((layer) => (layer[at] ? [{ look: layer[at]! - 1, z: 0 }] : []));
    const here = [...grounds, ...piece.things.slice(starts[at], starts[at + 1])].map(({ look, z }) => ({ look: piece.looks[look]!, index: look, z }));
    const height = piece.heights[at]!;
    // What lies on top counts, if it says anything.
    const floor = here.findLast(({ look }) => text(look.fields.get('weather_ground')) !== '');
    const ground = grounds.length > 0 || here.some(({ look }) => look.tag === 'ground');
    const roof = here.some(({ look }) => look.roof);
    // An open door stops neither sight nor people; whatever else is there still does.
    const opaque = here.some(({ look }) => look.opaque && !(open && look.tag === 'door'));
    const hasDoor = here.some(({ look }) => look.tag === 'door');
    const taken = new Set<number>();
    const seen: { readonly look: PieceLook; readonly index: number; readonly z: number; readonly layer: number }[] = [];
    for (const { look, index, z } of here) {
      const kind = LAYERS[look.layer];
      if (kind === undefined) continue;
      let sub = Math.max(0, Math.min(SUB_LAYERS - 1, look.subLayer));
      while (sub < SUB_LAYERS && taken.has(sub * SUB_LAYERS + kind)) sub += 1;
      if (sub === SUB_LAYERS) continue;
      const layer = sub * SUB_LAYERS + kind;
      taken.add(layer);
      seen.push({ look, index, z, layer });
    }
    // The piece has all heights above the ground of the tile, and the map those of things above the floor of their sub-layer.
    const floors = new Map(seen.flatMap(({ layer, z }) => (layer % SUB_LAYERS === LayerKind.FLOOR ? [[Math.floor(layer / SUB_LAYERS), height + z] as const] : [])));
    const shown = seen.flatMap(({ look, index, z, layer }) => {
      const under = layer % SUB_LAYERS === LayerKind.FLOOR ? 0 : floors.get(Math.floor(layer / SUB_LAYERS)) ?? 0;
      return this.#thing(piece, index, layer, height + z - under, look.tag === 'door' ? open ?? look.body === 'none' : false) ?? [];
    });
    return {
      height, ground, opaque, covers: ground || roof, sky: hasSky(zone), area: text(zone?.get('weather_area')), floor: floorOf(text(floor?.look.fields.get('weather_ground'))), light: number(zone?.get('light')) * LIGHT, shown,
      occluder: {
        bits: (opaque ? Bit.BLOCKS : 0) | (ground ? Bit.FLOOR : 0) | (roof ? Bit.ROOF : 0) | (opaque && here.some(({ look }) => look.tag === 'door') ? Bit.DOOR : 0),
        sides: opaque ? 0xffff : 0, down: ground || roof ? 15 : 0,
      },
      lights: here.flatMap(({ look }) => (look.tag === 'light' ? emitterOf(look) ?? [] : [])), tiles: new Map(),
      door: hasDoor ? open ?? here.every(({ look }) => look.tag !== 'door' || look.body === 'none') : undefined,
      walks: this.#walks(pieces, at),
    };
  }

  /** What a tile does to whoever walks there. Here a piece with no more than a zone on it does not count. */
  #walks(pieces: Sheet['pieces'], at: number): Cell['walks'] {
    const found = pieces.findLast(({ piece, starts }) => piece.ground.some((layer) => layer[at] !== 0) || starts[at] !== starts[at + 1]);
    if (!found) return [NOTHING, NOTHING];
    const { piece, starts } = found;
    const floors = piece.ground.flatMap((layer) => (layer[at] ? [piece.looks[layer[at]! - 1]!] : []));
    const looks = [...floors, ...piece.things.slice(starts[at], starts[at + 1]).map(({ look }) => piece.looks[look]!)];
    const ground = floors.length > 0 || looks.some(({ tag }) => tag === 'ground');
    const walk = (some: readonly PieceLook[]): WalkTile => ({
      height: piece.heights[at]!, solid: !ground || some.some(({ body }) => body === 'square'), radius: some.some(({ body }) => body === 'round') ? this.thingRadius : 0,
    });
    const asIs = walk(looks);
    return [asIs, looks.some(({ tag }) => tag === 'door') ? walk(looks.filter(({ tag }) => tag !== 'door')) : asIs];
  }

  #thing(piece: Piece, index: number, layer: number, height: number, open: boolean): Shown | null {
    const known = this.#things.get(piece) ?? new Map<string, Shown | null>();
    this.#things.set(piece, known);
    const name = `${index} ${layer} ${height} ${open}`;
    let thing = known.get(name);
    if (thing === undefined) known.set(name, (thing = this.#pack ? describe(piece.looks[index]!, layer, height, this.#pack, open) : null));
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
function describe(look: PieceLook, layer: number, height: number, pack: Pack, open: boolean): Shown {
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
  const last = look.tag === 'door' && (text(fields.get('kind')) === 'gate') !== open;
  // Roofs and lamps stand still, but their direction chooses the picture among those of an animation.
  const face = () => (name === '' ? undefined : pack.still(name, direction + 1, last)) ?? pack.face(image || name, flat);
  const emitter = look.tag === 'light' ? undefined : emitterOf(look);
  // A side of its own counts before the size of both, and below 0 it is mirrored.
  const both = number(fields.get('scale'), 1);
  const [across, up] = ['scale_x', 'scale_y'].map((field) => Math.round((number(fields.get(field)) || both) * 100)) as [number, number];
  const [align, rotate] = [number(fields.get('offset_x')), number(fields.get('rotation_degrees'))];
  return {
    object: {
      layer, flags: 0, face: elsewhere ? 0 : animation ?? face(),
      ...(animation !== undefined && { animated: { speed: Math.max(1, Math.round(steps)), direction: direction + 1, flags: 0, state: 0 } }),
      ...(height !== 0 && { height }), ...(align !== 0 && { align }), ...(rotate !== 0 && { rotate }),
      ...((across !== 100 || up !== 100) && { zoom: [across, up] as const }),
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
