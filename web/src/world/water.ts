import type { World, WorldObjectInput } from '@seraphinastudios/tilewright-render';
import { AROUND, WATERS, type Beside, type Kind, type Shore } from '../assets/shore.ts';
import type { Painting, Waters } from '../assets/waters.ts';
import { tinted } from '../assets/soils.ts';
import type { Land } from './land.ts';
import { LayerKind, SUB_LAYERS, tileKey, tileX, tileY, type Level, type MapObject, type Tile } from './map.ts';

/** How each kind moves. */
export const MOVES: Readonly<Record<Kind, NonNullable<WorldObjectInput['water']>>> = {
  calm: { size: 1.7, speed: 0.6, ripple: 0.34, glint: 0.12 },
  lively: { size: 1.4, speed: 1.25, ripple: 0.3, glint: 0.14 },
  dark: { size: 2.2, speed: 0.5, ripple: 0.3, glint: 0.05 },
};

/** The last word of a picture's name says which water it is; without one it is the lively one. */
const WORDS: Readonly<Record<string, Kind>> = { calm: 'calm', dark: 'dark' };
const NAME = /^(?:water_(?:lt|md|dk)\d*|water_still|lake)(?:_([a-z]+))?\./;
const EDGE = /^water_(?:lt|md|dk)\d*_m(?:_[a-z]+)?\./;
/** Whether a picture is of an old shore, which the maps lay over the ground beside water. */
export const isOldShore = (name: string): boolean => EDGE.test(name);
/** Which water a picture shows; nothing if it shows none. */
export function waterOf(name: string): Kind | undefined {
  const found = isOldShore(name) ? null : NAME.exec(name);
  return found ? WORDS[found[1] ?? ''] ?? 'lively' : undefined;
}

/** Soils that go down into the water. All others, and floors that keep their pictures, end at it with a straight side. */
const SOFT = new Set(['grass', 'sand', 'dirt', 'gravel', 'mud', 'snow', 'swamp', 'sandstone', 'cave', 'field']);
const DECK = /bridge|ship|plank|wood/;
const WALL = /wall/;
/** Farther from land than this, in tiles, water is deeper. */
const [MIDDLE, DEEP] = [1.5, 3.6] as const;
const between = (dx: number, dy: number) => Math.hypot(Math.max(Math.abs(dx) - 1, 0), Math.max(Math.abs(dy) - 1, 0));
const RING = Array.from({ length: 81 }, (_, at) => [at % 9 - 4, Math.floor(at / 9) - 4] as const).map(([dx, dy]) => [dx, dy, between(dx, dy)] as const).filter(([, , far]) => far < DEEP);
/** Where two waters meet, each corner of a tile goes by the tiles so near to it, and the change is that wide. */
const MEETING = Array.from({ length: 16 }, (_, at) => [at % 4 - 2, Math.floor(at / 4) - 2] as const).filter(([dx, dy]) => Math.hypot(dx + 0.5, dy + 0.5) < 2);
const CORNERS = [[0, 0], [1, 0], [0, 1], [1, 1]] as const;

/** The ripples of two waters do not fit together, so they get lower towards the other one, within so many tiles. */
const STILL = 3;
const LEAST = 0.15;
const STILLER = Object.fromEntries(WATERS.map((kind) => [kind, Array.from({ length: STILL + 1 }, (_, far) => {
  if (far === STILL) return MOVES[kind];
  const { ripple = 0, glint = 0, ...rest } = MOVES[kind];
  const part = LEAST + (1 - LEAST) * far / STILL;
  return { ...rest, ripple: ripple * part, glint: glint * part };
})])) as unknown as Readonly<Record<Kind, readonly NonNullable<WorldObjectInput['water']>[]>>;

/** What a tile is to the water beside it. */
type Cell = { readonly is: 'water'; readonly kind: Kind; /** As the map has it. */ readonly depth: number; readonly surface: number } | (Exclude<Beside, { is: 'water' }> & { readonly isLand: boolean });
interface Shown { readonly picture: number; readonly kind: Kind; /** Of which floor of the tile. */ readonly surface: number; /** Tiles to another water, up to `STILL`. */ readonly apart: number }
interface Held { readonly shore: Shore; readonly painting: Painting; isShown: boolean; ids: readonly number[]; /** What shows until this one is there. */ before?: Held | undefined }
interface Water { readonly cells: Map<number, Cell>; /** How far land is. */ readonly far: Map<number, number>; readonly shown: Map<number, Shown>; /** Tiles with something beside them. */ readonly shores: Map<number, Shore>; readonly held: Map<number, Held>; readonly kinds: Set<Kind>; /** The rings of rain on its tiles. */ readonly rings: Map<number, number> }

export interface WaterSite {
  next(): number;
  /** The picture of an object, or the first one of an animation. */
  name(object: MapObject): string;
  isEmpty(object: MapObject): boolean;
  /** The number that an object of a tile has in the world. */
  id(level: number, key: number, layer: number): number | undefined;
}

/** Shows the water of the map: which it is, how deep, and its shores. */
export class Tides {
  readonly #world: World;
  readonly #waters: Waters;
  readonly #land: Land;
  readonly #site: WaterSite;
  readonly #cells = new WeakMap<Tile, { readonly cell: Cell | undefined }>();
  readonly #levels = new Map<number, Water>();
  /** Tiles to look at again. */
  readonly #dirty = new Map<number, Set<number>>();
  #view = '';
  /** Where rain falls; nothing if there is none. */
  rains: ((level: number, x: number, y: number) => boolean) | undefined;
  /** How dull the grass of a tile is, as `Shades` has it. */
  dullness: ((level: number, key: number) => number) | undefined;

  constructor(world: World, waters: Waters, land: Land, site: WaterSite) { [this.#world, this.#waters, this.#land, this.#site] = [world, waters, land, site]; }

  /** How the water of a floor looks; nothing if it is none. */
  floor(level: number, key: number, object: MapObject): Pick<WorldObjectInput, 'picture' | 'water'> | undefined {
    const kind = waterOf(this.#site.name(object));
    if (!kind) return undefined;
    const its = this.#levels.get(level);
    const cell = its?.cells.get(key);
    const known = its?.shown.get(key);
    const surface = Math.floor(object.layer / SUB_LAYERS);
    // Only the lowest water of a tile has a shore. A new tile is drawn before it is looked at, with that one first, and one of another kind is new.
    if ((cell?.is === 'water' ? cell.surface : known?.surface ?? surface) !== surface || (known && known.kind !== kind)) return { picture: this.#waters.open(kind, 3), water: MOVES[kind] };
    const { picture } = known ?? this.#show(level, key, { picture: this.#waters.open(kind, 3), kind, surface, apart: STILL });
    return { picture, water: STILLER[kind][known?.apart ?? STILL]! };
  }

  /** Whether there is water at the ground of a tile. */
  isWater(tile: Tile): boolean { return this.#cell(tile)?.is === 'water'; }

  mark(level: number, tiles: Level | undefined, keys: Iterable<number>): void {
    const its = this.#at(level);
    const dirty = this.#dirtyOf(level);
    const around = (key: number, ring: Iterable<readonly number[]>) => { for (const [dx, dy] of ring) dirty.add(tileKey(tileX(key) + dx!, tileY(key) + dy!)); };
    const [fresh, land]: [number[], number[]] = [[], []];
    for (const key of keys) {
      const tile = tiles?.get(key);
      const [cell, before] = [tile && this.#cell(tile), its.cells.get(key)];
      if (!tile) this.#forget(its, key);
      if (same(cell, before)) continue;
      // What it had belongs to that kind and that floor.
      if (before?.is === 'water') {
        this.#drop(level, key, true);
        this.#dry(its, [key]);
      }
      if (cell) its.cells.set(key, cell);
      else its.cells.delete(key);
      if (cell?.is !== 'water') its.far.delete(key);
      dirty.add(key);
      around(key, AROUND);
      if (cell?.is === 'water') {
        its.kinds.add(cell.kind);
        if (its.kinds.size > 1) around(key, RING);
        if (!its.far.has(key)) fresh.push(key);
      } else {
        if (cell?.isLand) land.push(key);
        if (cell && before?.is === 'water' && its.kinds.size > 1) around(key, RING);
      }
      // Land that is gone while the tile is not: the water around it may be deeper now.
      if (cell && before && before.is !== 'water' && before.isLand && !(cell.is !== 'water' && cell.isLand)) for (const [dx, dy] of RING) {
        const beside = tileKey(tileX(key) + dx, tileY(key) + dy);
        if (its.far.has(beside)) fresh.push(beside);
        around(beside, [[0, 0], ...AROUND]);
      }
    }
    const isFresh = new Set(fresh);
    const near = (key: number, far: number) => {
      const before = its.far.get(key) ?? 9;
      if (far >= before) return;
      its.far.set(key, far);
      if (depthAt(far) !== depthAt(before)) for (const [dx, dy] of [[0, 0], ...AROUND]) dirty.add(tileKey(tileX(key) + dx!, tileY(key) + dy!));
    };
    for (const key of fresh) {
      its.far.set(key, 9);
      for (const [dx, dy, far] of RING) {
        const cell = its.cells.get(tileKey(tileX(key) + dx, tileY(key) + dy));
        if (cell && cell.is !== 'water' && cell.isLand) near(key, far);
      }
    }
    for (const key of land) for (const [dx, dy, far] of RING) {
      const beside = tileKey(tileX(key) + dx, tileY(key) + dy);
      if (its.far.has(beside) && !isFresh.has(beside)) near(beside, far);
    }
  }

  /** The ground of a tile has another colour now, and so have the shores beside it. */
  renew(level: number, key: number): void {
    const cells = this.#levels.get(level)?.cells;
    for (const [dx, dy] of AROUND) {
      const beside = tileKey(tileX(key) + dx, tileY(key) + dy);
      if (cells?.get(beside)?.is === 'water') this.#dirtyOf(level).add(beside);
    }
  }

  clear(): void {
    for (const { held } of this.#levels.values()) for (const { painting, before } of held.values()) for (const each of [painting, before?.painting]) if (each) this.#waters.give(each);
    this.#levels.clear();
    this.#dirty.clear();
    this.#view = '';
  }

  drawn(): void { this.#waters.drawn(); }

  /** Before a picture of the world. `shows` tells whether a tile is near the screen, and `view` for which screen that is so. */
  frame(clock: number, levels: readonly number[], view: string, shows: (level: number, key: number) => boolean, limit?: number): void {
    const rings = this.rains && this.#waters.fine ? this.#waters.rings : undefined;
    view += ` ${rings}`;
    const isNew = view !== this.#view;
    this.#view = view;
    for (const [level, its] of this.#levels) if (!levels.includes(level)) {
      for (const key of [...its.held.keys()]) this.#drop(level, key);
      this.#dry(its);
    }
    for (const [level, keys] of this.#dirty) for (const key of keys) this.#look(level, key);
    for (const level of levels) {
      const its = this.#levels.get(level);
      if (!its || (!isNew && !this.#dirty.has(level))) continue;
      for (const key of [...its.held.keys()]) if (!its.shores.has(key) || !shows(level, key)) this.#drop(level, key);
      for (const [key, shore] of its.shores) {
        const held = its.held.get(key);
        if (held?.shore === shore || !shows(level, key)) continue;
        // The old painting stays until the new one is there.
        const before = held?.isShown ? held : held?.before;
        its.held.set(key, { shore, painting: this.#waters.take(shore), isShown: false, ids: [], before });
        if (held && !held.isShown) this.#waters.give(held.painting);
      }
      this.#rain(level, its, rings, shows);
    }
    this.#dirty.clear();
    this.#waters.frame(clock, limit);
    for (const [level, its] of this.#levels) for (const [key, held] of its.held) if (!held.isShown && held.painting.isReady) this.#lay(level, key, its, held);
  }

  /** Puts rings on open water in the rain. From far away nobody would see them. */
  #rain(level: number, its: Water, picture: number | undefined, shows: (level: number, key: number) => boolean): void {
    if (picture === undefined || !this.rains) return this.#dry(its);
    const isWet = (key: number) => {
      const cell = its.cells.get(key);
      // The ground that reaches in would be below them.
      return cell?.is === 'water' && !its.shores.get(key)?.around.some(({ is }) => is === 'ground') && shows(level, key) && this.rains!(level, tileX(key), tileY(key));
    };
    this.#dry(its, [...its.rings.keys()].filter((key) => !isWet(key)));
    for (const [key, cell] of its.cells) if (cell.is === 'water' && !its.rings.has(key) && isWet(key)) {
      const id = this.#site.next();
      its.rings.set(key, id);
      this.#world.put({ id, level, surface: cell.surface, tile: [tileX(key), tileY(key)], anchor: 'ground', picture, rank: LayerKind.FLOOR, subLayer: cell.surface * 2 + 1, pickable: false });
    }
  }

  /** Takes the rings of these tiles away. */
  #dry({ rings }: Water, keys: Iterable<number> = [...rings.keys()]): void {
    for (const key of keys) {
      if (rings.has(key)) this.#world.remove(rings.get(key)!);
      rings.delete(key);
    }
  }

  #dirtyOf(level: number): Set<number> {
    let dirty = this.#dirty.get(level);
    if (!dirty) this.#dirty.set(level, (dirty = new Set()));
    return dirty;
  }

  #at(level: number): Water {
    let its = this.#levels.get(level);
    if (!its) this.#levels.set(level, (its = { cells: new Map(), far: new Map(), shown: new Map(), shores: new Map(), held: new Map(), kinds: new Set(), rings: new Map() }));
    return its;
  }

  #forget(its: Water, key: number): void {
    this.#give(its, key);
    its.shores.delete(key);
    its.shown.delete(key);
  }

  #give(its: Water, key: number): void {
    const held = its.held.get(key);
    if (!held) return;
    for (const each of [held, held.before]) if (each) this.#clear(each);
    its.held.delete(key);
  }

  #clear({ ids, painting }: Held): void {
    for (const id of ids) this.#world.remove(id);
    this.#waters.give(painting);
  }

  /** Gives the painting of a tile back and shows it as open water, as the number of the painting is gone then. */
  #drop(level: number, key: number, isOld = false): void {
    this.#give(this.#at(level), key);
    this.#plain(level, key, isOld);
  }

  #cell(tile: Tile): Cell | undefined {
    const known = this.#cells.get(tile);
    if (known) return known.cell;
    const cell = this.#find(tile);
    this.#cells.set(tile, { cell });
    return cell;
  }

  #find(tile: Tile): Cell | undefined {
    for (let surface = 0; surface < SUB_LAYERS; surface += 1) {
      const floor = tile.objects.get(surface * SUB_LAYERS + LayerKind.FLOOR);
      if (!floor || floor.face === 0 || this.#site.isEmpty(floor)) continue;
      const name = this.#site.name(floor);
      const kind = waterOf(name);
      if (kind) return { is: 'water', kind, depth: /^water_dk/.test(name) ? 3 : /^water_md/.test(name) ? 2 : 1, surface };
      if ([...tile.objects.values()].some((object) => object.layer % SUB_LAYERS === LayerKind.WALL && WALL.test(this.#site.name(object)))) return { is: 'wall', isLand: false };
      if (DECK.test(name)) return { is: 'deck', isLand: false };
      const soil = floor.animated ? undefined : this.#land.floor(name);
      const isSoft = soil && SOFT.has(soil.soil);
      // Trees on soft ground end the view as walls do, but the shore goes on below them.
      if (!isSoft && (tile.occluder.bits & 1) !== 0) return { is: 'wall', isLand: false };
      return isSoft ? { is: 'ground', soil: soil.soil, ...(soil.tint && { tint: soil.tint }), isLand: true } : { is: 'wall', isLand: true };
    }
    return undefined;
  }

  #depth(its: Water, key: number, cell: Cell & { is: 'water' }): number { return Math.max(cell.depth, depthAt(its.far.get(key) ?? 9)); }

  /** Finds out how the water of a tile looks. */
  #look(level: number, key: number): void {
    const its = this.#at(level);
    const cell = its.cells.get(key);
    const before = its.shores.get(key);
    if (cell?.is !== 'water') return this.#forget(its, key);
    const [x, y] = [tileX(key), tileY(key)];
    const depth = this.#depth(its, key, cell);
    let isPlain = true;
    const around = AROUND.map(([dx, dy]): Beside => {
      const at = tileKey(x + dx, y + dy);
      const beside = its.cells.get(at);
      if (!beside) return { is: 'water', depth };
      if (beside.is === 'water') {
        const its_ = this.#depth(its, at, beside);
        if (its_ > depth) isPlain = false;
        return { is: 'water', depth: Math.max(its_, depth) };
      }
      isPlain = false;
      if (beside.is !== 'ground') return { is: beside.is };
      const tint = tinted(beside.tint, beside.soil === 'grass' ? this.dullness?.(level, at) ?? 0 : 0);
      return { is: 'ground', soil: beside.soil, ...(tint && { tint }) };
    });
    const other = its.kinds.size > 1 ? this.#other(its, x, y, cell.kind) : undefined;
    const shore: Shore | undefined = isPlain && !other ? undefined : { x: x & 15, y: y & 15, kind: cell.kind, depth, around, ...(other && { other }) };
    const shown = its.shown.get(key);
    const apart = its.kinds.size > 1 ? this.#apart(its, x, y, cell.kind) : STILL;
    if (shown?.apart !== apart) this.#show(level, key, { ...(shown ?? { picture: this.#waters.open(cell.kind, depth), kind: cell.kind, surface: cell.surface }), apart });
    if (shore && before && JSON.stringify(shore) === JSON.stringify(before)) return;
    if (shore) its.shores.set(key, shore);
    else its.shores.delete(key);
    // With a painting, its next one comes before the picture of the world.
    if (!shore || !its.held.has(key)) this.#drop(level, key);
  }

  #apart(its: Water, x: number, y: number, own: Kind): number {
    let least: number = STILL;
    for (const [dx, dy, far] of RING) if (far < least) {
      const cell = its.cells.get(tileKey(x + dx, y + dy));
      if (cell?.is === 'water' && cell.kind !== own) least = far;
    }
    return Math.floor(least);
  }

  /** Another water near by, and how much of the tile's corners it has. */
  #other(its: Water, x: number, y: number, own: Kind): Shore['other'] {
    const counts = CORNERS.map(([right, left]) => {
      const count = { calm: 0, lively: 0, dark: 0 };
      for (const [dx, dy] of MEETING) {
        const cell = its.cells.get(tileKey(x + right + dx, y + left + dy));
        if (cell?.is === 'water') count[cell.kind] += 1;
      }
      return count;
    });
    const sum = (kind: Kind) => counts.reduce((all, count) => all + count[kind], 0);
    const [kind] = WATERS.filter((each) => each !== own && sum(each) > 0).sort((a, b) => sum(b) - sum(a));
    if (!kind) return undefined;
    return { kind, corners: counts.map((count) => Math.round(100 * count[kind] / Math.max(1, count[kind] + count[own])) / 100) as unknown as readonly [number, number, number, number] };
  }

  /** Shows a tile as open water. */
  #plain(level: number, key: number, isOld = false): void {
    const its = this.#at(level);
    const cell = its.cells.get(key);
    if (cell?.is === 'water') this.#show(level, key, { picture: this.#waters.open(cell.kind, this.#depth(its, key, cell)), kind: cell.kind, surface: cell.surface }, isOld);
  }

  /** Shows water on its tile. If what is known of the tile is `isOld`, it may have another floor already, which stays as it is. */
  #show(level: number, key: number, next: Omit<Shown, 'apart'> & { readonly apart?: number }, isOld = false): Shown {
    const its = this.#at(level);
    const before = its.shown.get(key);
    const shown: Shown = { ...next, apart: next.apart ?? before?.apart ?? STILL };
    its.shown.set(key, shown);
    const cell = its.cells.get(key);
    if (before && cell?.is === 'water') {
      const id = this.#site.id(level, key, cell.surface * SUB_LAYERS + LayerKind.FLOOR);
      const [floor, water] = [id === undefined ? undefined : this.#world.get(id), STILLER[shown.kind][shown.apart]!];
      if (floor && (!isOld || floor.picture === before.picture) && (floor.picture !== shown.picture || floor.water !== water)) this.#world.update(id!, { picture: shown.picture, water });
    }
    return shown;
  }

  /** Shows the painting of a shore, and lays the ground over it that reaches in. */
  #lay(level: number, key: number, its: Water, held: Held): void {
    const cell = its.cells.get(key);
    if (cell?.is !== 'water') return;
    held.isShown = true;
    this.#show(level, key, { picture: held.painting.water, kind: cell.kind, surface: cell.surface });
    if (held.before) this.#clear(held.before);
    held.before = undefined;
    const { land } = held.painting;
    if (land === undefined) return;
    const id = this.#site.next();
    held.ids = [id];
    this.#world.put({ id, level, surface: cell.surface, tile: [tileX(key), tileY(key)], anchor: 'ground', picture: land, rank: LayerKind.FLOOR, subLayer: cell.surface * 2 + 1, pickable: false });
  }
}

const depthAt = (far: number): number => (far < MIDDLE ? 1 : far < DEEP ? 2 : 3);
const same = (a: Cell | undefined, b: Cell | undefined): boolean => a === b || (a !== undefined && b !== undefined && JSON.stringify(a) === JSON.stringify(b));
