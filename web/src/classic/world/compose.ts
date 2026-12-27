import { sameOccluder } from '../../world/changes.ts';
import type { Structured } from '../../world/cover.ts';
import { STOREY, TILE_HEIGHT, TILE_WIDTH } from '../../world/grid.ts';
import { LayerKind, MAXIMUM_DEPTH, SUB_LAYERS, tileKey, tileX, tileY, type MapObject, type MapState, type MapUpdate, type Occluder, type Tile } from '../../world/map.ts';
import type { Area, Neighbour } from './area.ts';
import { Atlas } from './atlas.ts';
import type { Authored, Cell, RoomLight } from './piece.ts';

/** How far around the player the world is drawn, in tiles. `Grid` must reach that far. */
export const REACH = 30;
/** How much more than the screen: what is there throws shadows and light into it. The small map needs some of it as well. */
const MARGIN = 8;
const LEAST = 24;
/** What was explored is remembered this far away. */
const RECALL = 128;
/** Pieces taken up at once, so that a large area does not stop the picture. */
const AT_ONCE = 8;
const LARGEST = 4;
/** How many tiles down the screen one level is further up. */
const RISE = (2 * STOREY) / TILE_HEIGHT;

/** The level of a map, and its left, top, right and bottom. */
type Place = readonly [number, number, number, number, number];

/** How the structure of a tile was when it was last in sight, where that is not as in the piece. */
interface Seen {
  /** There was no piece yet to compare with, so these are all there were. */
  readonly all?: boolean;
  /** Undefined for what was gone. */
  readonly objects: ReadonlyMap<number, MapObject | undefined>;
  readonly occluder: Occluder | undefined;
}

/** Ground and walls: the server shows them whenever they are in sight, so they are gone if it does not. */
const isStructure = (layer: number): boolean => {
  const kind = layer % SUB_LAYERS;
  return kind === LayerKind.FLOOR || kind === LayerKind.FLOOR_MASK || kind === LayerKind.WALL;
};

/** Whether the player's side of something that hangs on a wall is the one it shows on (MAP_GEOMETRY.md). */
export function shownFrom(direction: number, dx: number, dy: number): boolean {
  if (dx <= 0 && dy <= 0) return true;
  if (direction === 1 || direction === 5) return dx > 0 && dy < 0;
  if (direction === 3 || direction === 7) return dx < 0 && dy > 0;
  return false;
}

const FIELDS = ['face', 'flags', 'height', 'align', 'part', 'alpha', 'rotate', 'double', 'roof', 'door', 'exit', 'glow', 'priority', 'secondPass', 'infravision'] as const;
/** Whether the server shows an object as its author placed it; its name and its lamp do not count. */
function alike(live: MapObject, authored: MapObject): boolean {
  if (FIELDS.some((field) => live[field] !== authored[field])) return false;
  const [a, b] = [live.animated, authored.animated];
  if (a !== b && (!a || !b || a.speed !== b.speed || a.direction !== b.direction || a.flags !== b.flags)) return false;
  return live.zoom?.[0] === authored.zoom?.[0] && live.zoom?.[1] === authored.zoom?.[1];
}
const sameLamp = ({ emitter: a }: MapObject, { emitter: b }: MapObject): boolean => a === b || (a !== undefined && b !== undefined && a.radius === b.radius && a.color.join() === b.color.join());

/** Sets by level, made when needed. */
class ByLevel<T extends Map<number, unknown> | Set<number>> extends Map<number, T> {
  readonly #make: () => T;
  constructor(make: () => T) { super(); this.#make = make; }
  of(level: number): T {
    let found = this.get(level);
    if (found === undefined) this.set(level, (found = this.#make()));
    return found;
  }
}

/**
 * Puts together what the server shows and what it gave as whole maps, by the
 * rules of MAP_GEOMETRY.md. The result has the shape of the map itself, so
 * whatever draws it need not know. Without pieces it is the map, unchanged.
 *
 * Of a piece only that shows which the player has explored, or would see from
 * outdoors: rooms and caves never entered stay dark.
 */
export class Composer implements Structured {
  readonly #area: Area | undefined;
  #atlas = new Atlas([]);
  /** The maps in the atlas, by name; those that have a piece. */
  #taken = new Map<string, Place>();
  #live: MapState | undefined;
  #state: MapState | undefined;
  #levels = new Map<number, Map<number, Tile>>();
  readonly #explored = new ByLevel<Set<number>>(() => new Set());
  readonly #seen = new ByLevel<Map<number, Seen>>(() => new Map());
  /** Tiles with something that shows from some sides only, and what of it showed. */
  readonly #sided = new ByLevel<Map<number, string>>(() => new Map());
  #lights = new Map<number, Map<number, RoomLight[]>>();
  /** The tile of a cell that nobody has changed: the same for all such places. */
  readonly #plain = new WeakMap<Cell, Tile>();
  readonly #blank = new WeakMap<MapObject, MapObject>();
  #waiting = false;
  /** How far from the player the screen reaches, along its rows of tiles and down through them. */
  #across = 2 * REACH;
  #down = 2 * REACH;
  #resized = false;
  /** Counts the changes of the atlas. */
  version = 0;
  /** An atlas never changes: whatever arrives makes a new one. */
  readonly isFinal = true;

  /** Without an area it only hands on what the server shows. */
  constructor(area: Area | undefined) { this.#area = area; }

  /** The world to draw. */
  get state(): MapState | undefined { return this.#state; }
  /** Whether pieces are part of it. */
  get whole(): boolean { return this.#taken.size > 0; }

  stops(level: number, x: number, y: number): number | undefined { return this.#atlas.stops(level, x, y); }
  height(level: number, x: number, y: number): number | undefined {
    const cell = this.#atlas.at(level, x, y);
    // Where nothing is, or the server keeps something back, a height of 0 says nothing.
    return cell && (cell.things.size > 0 || cell.height !== 0) ? cell.height : undefined;
  }

  /** Whether something that is in sight belongs to the place, as its author built it; undefined where no piece tells. */
  fixed(level: number, x: number, y: number, object: MapObject): boolean | undefined {
    const cell = this.#atlas.at(level, x, y);
    if (!cell) return undefined;
    const authored = cell.things.get(object.layer)?.object;
    // The server may name the picture of a larger object on another of its tiles than the piece.
    return authored !== undefined && (alike(object, authored) || (object.part !== undefined && object.part === authored.part));
  }

  /** The area or a piece of it has changed; `fill` takes it up. */
  changed(): void { this.#waiting = true; }

  /** Tells how large the world is on the screen, in art pixels. No more than that is put together. */
  view(width: number, height: number): void {
    const reach = (tiles: number) => Math.min(2 * REACH, Math.max(LEAST, Math.ceil(tiles) + MARGIN));
    const [across, down] = [reach(width / TILE_WIDTH), reach(height / TILE_HEIGHT)];
    if (across === this.#across && down === this.#down) return;
    [this.#across, this.#down] = [across, down];
    this.#resized = true;
  }

  /** Takes an update of the map. */
  update(update: MapUpdate): MapUpdate {
    if (!this.#area) {
      this.#state = update.state;
      return update;
    }
    const before = this.#live;
    this.#live = update.state;
    if (update.reset) this.#forget();
    this.#note(update);
    if (!this.whole) {
      this.#state = update.state;
      return update;
    }
    const { player } = update.state;
    const dirty = new ByLevel<Set<number>>(() => new Set());
    for (const [level, keys] of update.changed) for (const key of keys) this.#touch(dirty, level, key);
    // On another level others are in sight, and levels that went take their tiles along.
    if (before?.player.level !== player.level) this.#all(dirty);
    else {
      this.#enter(dirty, before.player);
      for (const [level, tiles] of before.levels) if (!update.state.levels.has(level)) for (const key of tiles.keys()) dirty.of(level).add(key);
      for (const [level, tiles] of this.#sided) for (const [key, shown] of tiles) {
        if (shown !== this.#sides(this.#atlas.at(level, tileX(key), tileY(key)), key)) dirty.of(level).add(key);
      }
    }
    return this.#compose(dirty, update);
  }

  /** Takes up pieces that have arrived, the nearest first; gives nothing if there are none. */
  fill(): MapUpdate | undefined {
    const state = this.#live;
    if (!state || !this.#area) return undefined;
    if (this.#resized) {
      this.#resized = false;
      const all = new ByLevel<Set<number>>(() => new Set());
      if (this.whole) this.#all(all);
      if (all.size > 0) return this.#compose(all, { state, reset: false, changed: new Map(), hits: [] });
    }
    if (!this.#waiting) return undefined;
    const maps = this.#area.maps(state);
    // The server offers nothing here. What is there stays until the player goes elsewhere.
    if (maps.length === 0) {
      this.#waiting = false;
      return undefined;
    }
    const { player } = state;
    const taken = new Map<string, Place>();
    const [fresh, kept]: [[string, Neighbour][], Neighbour[]] = [[], []];
    for (const map of maps) if (map.piece) {
      const name = `${map.digest} ${map.x} ${map.y} ${map.level} ${map.slot} ${map.seams}`;
      if (this.#taken.has(name)) kept.push(map);
      else fresh.push([name, map]);
      taken.set(name, [map.level, map.x, map.y, map.x + map.piece.width, map.y + map.piece.height]);
    }
    const far = ({ x, y, level, piece }: Neighbour) =>
      Math.max(x - player.x, player.x - x - piece!.width, y - player.y, player.y - y - piece!.height, 0) + 8 * Math.abs(level - player.level);
    fresh.sort(([, a], [, b]) => far(a) - far(b));
    for (const [name] of fresh.splice(AT_ONCE)) taken.delete(name);
    this.#waiting = maps.filter(({ piece }) => piece).length > taken.size;
    const gone = [...this.#taken].filter(([name]) => !taken.has(name));
    if (fresh.length === 0 && gone.length === 0) return undefined;
    const first = !this.whole;
    this.#taken = taken;
    this.#atlas = new Atlas([...kept, ...fresh.map(([, map]) => map)]);
    this.#light();
    this.version += 1;
    const dirty = new ByLevel<Set<number>>(() => new Set());
    if (first) {
      this.#levels = new Map([...state.levels].map(([level, tiles]) => [level, new Map(tiles)]));
      this.#all(dirty);
    } else for (const [level, left, top, right, bottom] of [...fresh.map(([name]) => taken.get(name)!), ...gone.map(([, place]) => place)]) {
      // What is open to the sky on lower levels, and the walls beside it, may depend on this map; so may what the player sees below them.
      for (let at = player.level - MAXIMUM_DEPTH; at <= level; at += 1) this.#inside(dirty, at, left - LARGEST, top - LARGEST, right + LARGEST, bottom + LARGEST);
    }
    return this.#compose(dirty, { state, reset: false, changed: new Map(), hits: [] });
  }

  #forget(): void {
    for (const map of [this.#explored, this.#seen, this.#sided]) map.clear();
    // The last state is still in use elsewhere until the next one is there.
    [this.#levels, this.#lights, this.#taken] = [new Map(), new Map(), new Map()];
    this.#atlas = new Atlas([]);
    this.#waiting = true;
    this.version += 1;
  }

  /** Keeps what an update shows for when it is out of sight. */
  #note({ state, changed }: MapUpdate): void {
    const { player, width, height } = state;
    const [left, top] = [player.x - (width >> 1), player.y - (height >> 1)];
    for (const [level, keys] of changed) for (const key of keys) {
      const tile = state.levels.get(level)?.get(key);
      const [x, y] = [tileX(key), tileY(key)];
      if (!tile) {
        // Cut away by the camera, or built anew. Far away it is only forgotten by the map, and below a floor only covered.
        const covered = level < player.level && !this.#atlas.clear(level, x, y, player.level);
        if (!covered && state.levels.has(level) && x >= left && y >= top && x < left + width && y < top + height) this.#seen.get(level)?.delete(key);
      } else if (tile.inSight) {
        this.#explored.of(level).add(key);
        const seen = this.#difference(tile, this.#atlas.at(level, x, y), key);
        if (seen) this.#seen.of(level).set(key, seen);
        else this.#seen.get(level)?.delete(key);
      }
    }
    for (const each of [this.#explored, this.#seen]) for (const [level, tiles] of each) {
      if (tiles.size < 4 * RECALL * RECALL) continue;
      for (const key of tiles.keys()) if (Math.abs(tileX(key) - player.x) > RECALL || Math.abs(tileY(key) - player.y) > RECALL) tiles.delete(key);
      if (tiles.size === 0) each.delete(level);
    }
  }

  #difference(tile: Tile, cell: Cell | undefined, key: number): Seen | undefined {
    const objects = new Map<number, MapObject | undefined>();
    // Without a piece it cannot be told what is missing, so everything is kept.
    for (const [layer, object] of tile.objects) if (isStructure(layer)) {
      const authored = cell?.things.get(layer)?.object;
      if (authored && alike(object, authored) && sameLamp(object, authored)) continue;
      const { target: _, health: __, ...rest } = object;
      objects.set(layer, rest);
    }
    for (const [layer, thing] of cell?.things ?? []) if (isStructure(layer) && !tile.objects.has(layer) && !thing.exit && this.#shows(thing, key)) objects.set(layer, undefined);
    if (!cell) return { all: true, objects, occluder: tile.occluder };
    const occluder = sameOccluder(tile.occluder, cell.occluder) ? undefined : tile.occluder;
    return objects.size > 0 || occluder ? { objects, occluder } : undefined;
  }

  #shows({ side }: Authored, key: number): boolean {
    const { player } = this.#live!;
    return side === undefined || shownFrom(side, tileX(key) - player.x, tileY(key) - player.y);
  }

  /** Which things of a tile show from here, for those that do not show from everywhere. */
  #sides(cell: Cell | undefined, key: number): string {
    let shown = '';
    for (const [layer, thing] of cell?.things ?? []) if (thing.side !== undefined && this.#shows(thing, key)) shown += `${layer} `;
    return shown;
  }

  /** Whether a tile may show on the screen, or throw a shadow there. Higher levels are drawn further up. */
  #near(level: number, x: number, y: number, player = this.#live!.player): boolean {
    const [dx, dy] = [x - player.x, y - player.y];
    const down = dx + dy;
    // What stands on ground that shows counts too, however high: its shadow falls there.
    return Math.abs(dx) <= REACH && Math.abs(dy) <= REACH && Math.abs(dx - dy) <= this.#across
      && (Math.abs(down) <= this.#down || Math.abs(down - Math.round((level - player.level) * RISE)) <= this.#down);
  }

  #inside(dirty: ByLevel<Set<number>>, level: number, left: number, top: number, right: number, bottom: number): void {
    const { player } = this.#live!;
    if (Math.abs(level - player.level) > MAXIMUM_DEPTH) return;
    const keys = dirty.of(level);
    for (let y = Math.max(top, player.y - REACH); y < Math.min(bottom, player.y + REACH + 1); y += 1) {
      for (let x = Math.max(left, player.x - REACH); x < Math.min(right, player.x + REACH + 1); x += 1) if (this.#near(level, x, y)) keys.add(tileKey(x, y));
    }
  }

  /** Marks everything that shows or could. */
  #all(dirty: ByLevel<Set<number>>): void {
    for (const [level, tiles] of this.#levels) for (const key of tiles.keys()) dirty.of(level).add(key);
    for (const level of new Set([...this.#atlas.levels, ...this.#live!.levels.keys()])) this.#inside(dirty, level, -Infinity, -Infinity, Infinity, Infinity);
  }

  /** Marks what comes into reach with a step, and what goes. */
  #enter(dirty: ByLevel<Set<number>>, before: MapState['player']): void {
    const { player } = this.#live!;
    if (before.x === player.x && before.y === player.y) return;
    for (const level of new Set([...this.#atlas.levels, ...this.#live!.levels.keys()])) if (Math.abs(level - player.level) <= MAXIMUM_DEPTH) {
      const keys = dirty.of(level);
      for (let y = player.y - REACH; y <= player.y + REACH; y += 1) for (let x = player.x - REACH; x <= player.x + REACH; x += 1) {
        if (this.#near(level, x, y) && !this.#near(level, x, y, before)) keys.add(tileKey(x, y));
      }
    }
    for (const [level, tiles] of this.#levels) for (const key of tiles.keys()) if (!this.#near(level, tileX(key), tileY(key))) dirty.of(level).add(key);
  }

  /** Marks a changed tile, and those that show or hide the picture of a larger object with it. */
  #touch(dirty: ByLevel<Set<number>>, level: number, key: number): void {
    dirty.of(level).add(key);
    const [x, y] = [tileX(key), tileY(key)];
    for (const { object } of this.#atlas.at(level, x, y)?.things.values() ?? []) if (object.part !== undefined && object.face !== 0) {
      for (let dy = 0; dy < LARGEST; dy += 1) for (let dx = 0; dx < LARGEST; dx += 1) {
        const near = tileKey(x + dx, y + dy);
        if (this.#live!.levels.get(level)?.has(near) || this.#seen.get(level)?.has(near)) dirty.of(level).add(near);
      }
    }
  }

  #compose(dirty: ReadonlyMap<number, ReadonlySet<number>>, update: MapUpdate): MapUpdate {
    const { state } = update;
    const levels = new Map(this.#levels);
    const changed = new Map<number, Set<number>>();
    for (const [level, keys] of dirty) {
      const before = this.#levels.get(level);
      const out = new Set<number>();
      let tiles: Map<number, Tile> | undefined;
      for (const key of keys) {
        const tile = Math.abs(level - state.player.level) > MAXIMUM_DEPTH ? undefined : this.#tile(level, key);
        if (tile === before?.get(key)) continue;
        tiles ??= new Map(before);
        if (tile) tiles.set(key, tile);
        else tiles.delete(key);
        out.add(key);
      }
      if (out.size > 0) changed.set(level, out);
      if (tiles) levels.set(level, tiles);
    }
    for (const [level, tiles] of levels) if (tiles.size === 0 && !state.levels.has(level)) {
      levels.delete(level);
      this.#sided.delete(level);
      changed.set(level, changed.get(level) ?? new Set());
    }
    for (const level of state.levels.keys()) if (!levels.has(level)) levels.set(level, new Map());
    this.#levels = levels;
    this.#state = { ...state, levels, whole: true };
    return { ...update, state: this.#state, changed };
  }

  /** The room lights by tile. */
  #light(): void {
    this.#lights = new Map();
    for (const { level, x, y, piece } of this.#atlas.sheets) for (const light of piece.lights) {
      const here = this.#lights.get(level) ?? new Map<number, RoomLight[]>();
      this.#lights.set(level, here);
      const key = tileKey(x + light.x, y + light.y);
      here.set(key, [...(here.get(key) ?? []), light]);
    }
  }

  /** Whether a tile shows that is not in sight. */
  #visible(level: number, x: number, y: number): boolean {
    const { player } = this.#live!;
    return this.#atlas.exposed(level, x, y)
      || (this.#explored.get(level)?.has(tileKey(x, y)) === true && (level >= player.level || this.#atlas.through(level, x, y, player.level)));
  }

  #tile(level: number, key: number): Tile | undefined {
    const [x, y] = [tileX(key), tileY(key)];
    const live = this.#live!.levels.get(level)?.get(key);
    this.#sided.get(level)?.delete(key);
    if (!this.#near(level, x, y)) return undefined;
    const cell = this.#atlas.at(level, x, y);
    if (!cell) return live;
    if (!this.#visible(level, x, y)) return live;
    const sides = this.#sides(cell, key);
    let sided = false;
    for (const { side } of cell.things.values()) sided ||= side !== undefined;
    if (sided) this.#sided.of(level).set(key, sides);
    const seen = live?.inSight ? undefined : this.#seen.get(level)?.get(key);
    const lights = this.#lights.get(level)?.get(key)?.map(({ emitter }) => emitter);
    if (!live && !seen && !sided && !lights) {
      let plain = this.#plain.get(cell);
      if (!plain) this.#plain.set(cell, (plain = this.#join(level, key, cell, undefined, undefined)));
      return plain.objects.size > 0 ? plain : undefined;
    }
    const tile = this.#join(level, key, cell, live, seen);
    if (tile.objects.size === 0 && !live && !lights) return undefined;
    return lights ? { ...tile, lights } : tile;
  }

  #join(level: number, key: number, cell: Cell, live: Tile | undefined, seen: Seen | undefined): Tile {
    const objects = new Map<number, MapObject>();
    const inSight = live?.inSight === true;
    for (const [layer, thing] of cell.things) {
      if (!this.#shows(thing, key)) continue;
      if (inSight && isStructure(layer) && !thing.exit) continue;
      objects.set(layer, thing.object);
    }
    if (seen?.all) for (const [layer, thing] of cell.things) if (isStructure(layer) && !thing.exit && thing.side === undefined) objects.delete(layer);
    for (const [layer, object] of seen?.objects ?? []) {
      const thing = seen!.all ? cell.things.get(layer) : undefined;
      const known = thing?.object;
      if (object && thing && !this.#shows(thing, key) && alike(object, thing.object)) continue;
      if (object) objects.set(layer, known && alike(object, known) && sameLamp(object, known) ? known : this.#whole(level, key, object));
      else objects.delete(layer);
    }
    for (const [layer, object] of live?.objects ?? []) {
      const known = cell.things.get(layer)?.object;
      const base = objects.get(layer) ?? (inSight ? known : undefined);
      // The same objects stay, so that nothing is drawn again when it goes out of sight. There the server leaves lamps out.
      if (base && alike(object, base) && (sameLamp(object, base) || !inSight) && (object.name === undefined || object.name === base.name)) objects.set(layer, base);
      else objects.set(layer, this.#whole(level, key, object));
    }
    const light = live && (inSight || live.light[0] !== 0) ? live.light : [cell.light];
    return {
      height: inSight ? live.height : cell.height, fog: !inSight, light, local: live?.local ?? [0],
      occluder: inSight ? live.occluder : seen?.occluder ?? cell.occluder, objects,
    };
  }

  /** The server names the picture of a larger object on its first tile in sight, the piece on its own first tile. One of them is enough. */
  #whole(level: number, key: number, object: MapObject): MapObject {
    if (object.part === undefined || object.face === 0) return object;
    const [shape, part] = [object.part >> 4, object.part & 15];
    const wide = WIDTHS[shape] ?? 1;
    const [left, top] = [tileX(key) - (part % wide), tileY(key) - Math.floor(part / wide)];
    for (let first = 0; first < part; first += 1) {
      const [x, y] = [left + (first % wide), top + Math.floor(first / wide)];
      const head = this.#atlas.at(level, x, y)?.things.get(object.layer)?.object;
      if (head?.part !== (shape << 4 | first) || head.face !== object.face) continue;
      const tile = this.#live!.levels.get(level)?.get(tileKey(x, y));
      const seen = this.#seen.get(level)?.get(tileKey(x, y));
      const shows = this.#near(level, x, y) && (tile?.inSight ? tile.objects.get(object.layer)?.face === object.face
        : this.#visible(level, x, y)
          && (seen?.objects.has(object.layer) ? seen.objects.get(object.layer)?.face === object.face : !seen?.all || !isStructure(object.layer)));
      if (!shows) return object;
      let blank = this.#blank.get(object);
      if (!blank) this.#blank.set(object, (blank = { ...object, face: 0 }));
      return blank;
    }
    return object;
  }
}
const WIDTHS: Readonly<Record<number, number>> = { 1: 1, 2: 2, 3: 2, 4: 2, 5: 3, 6: 3, 15: 4 };
