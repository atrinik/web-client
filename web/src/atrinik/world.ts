import { UNITS_PER_TILE, type Arrived, type Chunk, type Pieces as List, type Sight, type Thing } from '@atrinik/play-protocol';
import { Cover, type Structured } from '../world/cover.ts';
import { STOREY, TILE_HEIGHT, TILE_WIDTH } from '../world/grid.ts';
import { LayerKind, MAXIMUM_DEPTH, tileKey, type Level, type MapInfo, type MapObject, type MapState, type MapUpdate, type Off, type Tile } from '../world/map.ts';
import { fixed } from '../world/sky.ts';
import type { WorldSource } from '../world/source.ts';
import { Atlas, showsFrom, type Cell } from './atlas.ts';
import type { Pack } from './pack.ts';
import type { Pieces } from './pieces.ts';
import { clear, SIGHT } from './sight.ts';

/** How wide the round view is, as in Classic's. */
const VIEW = 25;
/** How far around the player the world is drawn, in tiles. `Grid` must reach that far. */
export const REACH = 30;
/** What lies this near may change the picture: a roof there still throws its shadow. It is waited for at first. */
const NEAR = 48;
/** How much more than the screen is drawn: what is there throws shadows and light into it. The small map needs some of it as well. */
const MARGIN = 8;
const LEAST = 24;
/** How many tiles down the screen one level is further up. */
const RISE = (2 * STOREY) / TILE_HEIGHT;
/** Players have no picture of their own yet. */
const STAND_IN = 'human_male';
/** Of the 256 parts of a turn, so many are one of the eight directions of the art. */
const EIGHTH = 32;

const EMPTY: Tile = { height: 0, fog: false, light: [0], local: [0], occluder: { bits: 0, sides: 0, down: 0 }, objects: new Map() };
const hex = (bytes: Uint8Array): string => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

/** Where the pieces come from. */
export type Stock = Pick<Pieces, 'want' | 'get' | 'settled' | 'all' | 'adopt' | 'stop'>;

interface Spot { readonly level: number; readonly x: number; readonly y: number; readonly off?: Off; readonly above: number }

function spotOf({ position }: { readonly position?: Thing['position'] }): Spot {
  const { level, x, y, aboveGround } = position!;
  const [column, row] = [Math.floor(x / UNITS_PER_TILE), Math.floor(y / UNITS_PER_TILE)];
  const off: Off = [x / UNITS_PER_TILE - column - 0.5, y / UNITS_PER_TILE - row - 0.5];
  return { level, x: column, y: row, above: aboveGround, ...((off[0] !== 0 || off[1] !== 0) && { off }) };
}

/**
 * The world as its pieces and the server's messages make it, in the plane's own
 * coordinates. Only what the player has seen shows, or what one sees from outdoors:
 * rooms never entered stay dark, although their pieces are here.
 */
export class World implements WorldSource {
  readonly cover: Cover;
  readonly time = fixed(12);
  /** Nothing has to be told at once: the view asks often enough. */
  shows: WorldSource['shows'];
  /** Told whenever there is another picture of the world. */
  changed: ((state: MapState) => void) | undefined;
  /** The world can be seen, with all of its pieces near the player. */
  readonly ready: Promise<void>;
  #isReady!: () => void;
  readonly #pieces: Stock;
  #atlas = new Atlas(32);
  #pack: Pack | undefined;
  #plane = '';
  #generation = 0;
  /** The number of the player's character. */
  #id = 0;
  #at: Spot | undefined;
  #facing = 128;
  #own: MapObject | undefined;
  #ownTile: { readonly under: Tile; readonly own: MapObject; readonly tile: Tile } | undefined;
  #state: MapState | undefined;
  /** What was seen of each plane since the page was opened, by level. */
  #explored = new Map<string, Map<number, Set<number>>>();
  /** The tiles in sight on the player's level. */
  #sight: ReadonlySet<number> = new Set();
  #lookedFrom = '';
  /** Changes of the roofs: the version of the atlas that the last picture was made from. */
  #version = -1;
  #dirty = false;
  /** The place is new, and its pieces are on their way. */
  #waiting = true;
  #across = 2 * REACH;
  #down = 2 * REACH;

  constructor(pieces: Stock) {
    this.#pieces = pieces;
    this.ready = new Promise((done) => (this.#isReady = done));
    const atlas = () => this.#atlas;
    const generation = () => this.#generation;
    const maps: Structured = {
      whole: true,
      get version() { return generation() * 1e6 + atlas().version; },
      stops: (level, x, y) => atlas().stops(level, x, y),
    };
    this.cover = new Cover(maps);
  }

  get state(): MapState | undefined { return this.#state; }

  /** The pictures have arrived. */
  use(pack: Pack): void {
    this.#pack = pack;
    this.#atlas.pack = pack;
    this.#own = undefined;
    this.#touch();
  }

  /** Goes on from the connection before: what was seen is still known. */
  resume(before: World): void {
    this.#explored = before.#explored;
    this.#pieces.adopt(before.#pieces);
    this.#touch();
  }

  /** The player is somewhere, and everything about the place follows. */
  arrived({ plane, chunkTiles, ownId, self }: Arrived): void {
    if (plane !== this.#plane) this.#generation += 1;
    this.#plane = plane;
    this.#id = ownId;
    this.#at = spotOf(self!);
    this.#own = undefined;
    const { version } = this.#atlas;
    this.#atlas = new Atlas(chunkTiles);
    this.#atlas.version = version + 1;
    if (this.#pack) this.#atlas.pack = this.#pack;
    this.#waiting = true;
  }

  /** Which pieces there are. */
  list({ chunks }: List): void {
    for (const { level, x, y, names } of chunks as readonly Chunk[]) this.#atlas.list({ level, x, y, names: names.map(hex) });
    this.#pieces.want([...this.#atlas.sheets()].sort((a, b) => this.#far(a) - this.#far(b)).flatMap(({ names }) => names));
    this.#touch();
  }

  /** What is in sight. So far only the player's own character is drawn. */
  see({ things, moved }: Sight): void {
    for (const thing of [...things, ...moved]) if (thing.id === this.#id) {
      this.#at = spotOf(thing);
      this.#facing = thing.facing;
      this.#own = undefined;
      this.#touch();
    }
  }

  /** Something about the pieces is new. */
  touch(): void { this.#touch(); }

  #touch(): void {
    this.#atlas.take((name) => this.#pieces.get(name), (name) => this.#pieces.settled(name));
    this.#dirty = true;
    if (!this.#waiting || !this.#complete()) return;
    this.#waiting = false;
    this.#isReady();
  }

  /** How far a chunk is from the player; those on other levels count as further. */
  #far({ level, x, y }: { readonly level: number; readonly x: number; readonly y: number }): number {
    const at = this.#at!;
    const size = this.#atlas.size;
    return Math.max(x * size - at.x, at.x - (x + 1) * size + 1, y * size - at.y, at.y - (y + 1) * size + 1, 0) + 8 * Math.abs(level - at.level);
  }

  /** Whether the picture would not change with the pieces still on their way. */
  #complete(): boolean {
    if (!this.#pack || !this.#at) return false;
    let any = false;
    for (const sheet of this.#atlas.sheets()) {
      any = true;
      if (!sheet.settled && this.#far(sheet) - 8 * Math.abs(sheet.level - this.#at.level) <= NEAR) return false;
    }
    return any;
  }

  view(width: number, height: number): void {
    const reach = (tiles: number) => Math.min(2 * REACH, Math.max(LEAST, Math.ceil(tiles) + MARGIN));
    const [across, down] = [reach(width / TILE_WIDTH), reach(height / TILE_HEIGHT)];
    if (across === this.#across && down === this.#down) return;
    [this.#across, this.#down] = [across, down];
    this.#dirty = true;
  }

  fill(): MapUpdate | undefined {
    if (!this.#dirty || this.#waiting) return undefined;
    this.#dirty = false;
    return this.#compose();
  }

  /** Nothing here can be found: things that lie around are not sent yet. */
  fixed(): boolean { return true; }

  /** Works out what is in sight, from the middle of the player's tile. */
  #look(): void {
    const { level, x, y } = this.#at!;
    const from = `${this.#plane} ${this.#atlas.version} ${level} ${x} ${y}`;
    if (from === this.#lookedFrom) return;
    this.#lookedFrom = from;
    const all = this.#explored.get(this.#plane) ?? new Map<number, Set<number>>();
    this.#explored.set(this.#plane, all);
    const sight = new Set<number>();
    for (const other of this.#atlas.levels) if (Math.abs(other - level) <= MAXIMUM_DEPTH) {
      const known = all.get(other) ?? new Set<number>();
      all.set(other, known);
      for (let dy = -SIGHT; dy <= SIGHT; dy += 1) for (let dx = -SIGHT; dx <= SIGHT; dx += 1) {
        if (dx * dx + dy * dy > SIGHT * SIGHT) continue;
        const key = tileKey(x + dx, y + dy);
        // On other levels it only matters whether something was ever seen that does not show anyway.
        if (other !== level && (known.has(key) || !this.#atlas.cell(other, x + dx, y + dy) || this.#atlas.exposed(other, x + dx, y + dy))) continue;
        if (!clear(this.#atlas, [level, x, y], [other, x + dx, y + dy])) continue;
        known.add(key);
        if (other === level) sight.add(key);
      }
    }
    this.#sight = sight;
  }

  /** Whether a tile may show on the screen, or throw a shadow there. Higher levels are drawn further up. */
  #shows(level: number, dx: number, dy: number): boolean {
    const down = dx + dy;
    return Math.abs(dx - dy) <= this.#across && (Math.abs(down) <= this.#down || Math.abs(down - Math.round(level * RISE)) <= this.#down);
  }

  #compose(): MapUpdate | undefined {
    this.#look();
    const { level: own, x, y, off } = this.#at!;
    const before = this.#state?.generation === this.#generation ? this.#state : undefined;
    const levels = new Map<number, Level>();
    const changed = new Map<number, Set<number>>();
    for (const level of new Set([own, ...this.#atlas.levels])) if (Math.abs(level - own) <= MAXIMUM_DEPTH) {
      const last = before?.levels.get(level);
      const [tiles, out] = [new Map<number, Tile>(), new Set<number>()];
      for (let dy = -REACH; dy <= REACH; dy += 1) for (let dx = -REACH; dx <= REACH; dx += 1) if (this.#shows(level - own, dx, dy)) {
        const key = tileKey(x + dx, y + dy);
        const tile = this.#tile(level, x + dx, y + dy, key, dx, dy);
        if (!tile) continue;
        tiles.set(key, tile);
        if (last?.get(key) !== tile) out.add(key);
      }
      for (const key of last?.keys() ?? []) if (!tiles.has(key)) out.add(key);
      if (tiles.size === 0 && level !== own) continue;
      levels.set(level, last && out.size === 0 ? last : tiles);
      if (out.size > 0) changed.set(level, out);
    }
    for (const [level, tiles] of before?.levels ?? []) if (!levels.has(level)) changed.set(level, new Set(tiles.keys()));
    const { version } = this.#atlas;
    const player: MapState['player'] = { x, y, level: own, subLayer: 0, ...(off && { off }) };
    if (before && version === this.#version && changed.size === 0 && sameSpot(before.player, player)) return undefined;
    this.#version = version;
    this.#state = {
      generation: this.#generation, info: { ...NOWHERE, path: this.#plane }, width: VIEW, height: VIEW, player, position: [x, y], levels, whole: true,
    };
    this.changed?.(this.#state);
    return { state: this.#state, reset: before === undefined, changed, hits: [] };
  }

  /** `dx` and `dy` are how far the tile is from the player. */
  #tile(level: number, x: number, y: number, key: number, dx: number, dy: number): Tile | undefined {
    const atlas = this.#atlas;
    const own = level === this.#at!.level;
    const cell = atlas.cell(level, x, y);
    const visible = cell && (atlas.exposed(level, x, y) || (this.#explored.get(this.#plane)?.get(level)?.has(key) === true && (level >= this.#at!.level || atlas.clear(level, x, y, this.#at!.level))));
    const tile = visible ? this.#made(cell, !own || !this.#sight.has(key), own, dx, dy) : undefined;
    if (!own || dx !== 0 || dy !== 0) return tile && (tile.objects.size > 0 || tile.lights) ? tile : undefined;
    return this.#withPlayer(tile ?? EMPTY);
  }

  /** The same tile again for as long as the same shows of it, so that nothing is drawn twice. */
  #made(cell: Cell, fog: boolean, own: boolean, dx: number, dy: number): Tile {
    let name = Number(fog);
    cell.shown.forEach(({ side, near }, at) => {
      if ((side === undefined || showsFrom(side, dx, dy)) && (!near || own)) name += 2 ** (at + 1);
    });
    let tile = cell.tiles.get(name);
    if (!tile) {
      const objects = new Map(cell.shown.flatMap(({ object }, at) => (Math.floor(name / 2 ** (at + 1)) % 2 === 1 ? [[object.layer, object] as const] : [])));
      const { height, light, occluder, lights } = cell;
      cell.tiles.set(name, (tile = { height, fog, light: [light], local: [0], occluder, objects, ...(lights.length > 0 && { lights }) }));
    }
    return tile;
  }

  #withPlayer(under: Tile): Tile {
    const own = this.#own ??= this.#self();
    if (this.#ownTile?.under !== under || this.#ownTile.own !== own) {
      this.#ownTile = { under, own, tile: { ...under, objects: new Map([...under.objects, [own.layer, own]]) } };
    }
    return this.#ownTile.tile;
  }

  #self(): MapObject {
    const { off, above } = this.#at!;
    const animation = this.#pack!.animation(STAND_IN);
    return {
      layer: LayerKind.LIVING, flags: 0, face: animation ?? this.#pack!.face(STAND_IN, false),
      // The art counts from 1, which is no direction, and then clockwise from north.
      ...(animation !== undefined && { animated: { speed: 1, direction: 2 + (Math.round(this.#facing / EIGHTH) % 8), flags: 0, state: 0 } }),
      ...(off && { off }), ...(above !== 0 && { height: above }),
    };
  }

  stop(): void { this.#pieces.stop(); }
}

const NOWHERE: MapInfo = { name: '', music: '', weather: '', region: '', regionId: '', path: '' };
const sameSpot = (a: MapState['player'], b: MapState['player']): boolean =>
  a.x === b.x && a.y === b.y && a.level === b.level && a.off?.[0] === b.off?.[0] && a.off?.[1] === b.off?.[1];
