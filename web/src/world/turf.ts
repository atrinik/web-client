import type { World, WorldObjectInput } from '@seraphinastudios/tilewright-render';
import type { Pixels } from '../assets/art.ts';
import type { Shelf } from '../assets/shelf.ts';
import { isAlike, tallOf } from '../assets/edges.ts';
import { grassOf } from '../assets/grown.ts';
import { edgeAs, shadeOf, type Soils } from '../assets/soils.ts';
import type { Size } from './changes.ts';
import { STOREY, TILE_HEIGHT, TILE_WIDTH } from './grid.ts';
import { floorsOf, frontOf, SLOPE } from './ground.ts';
import type { Floor } from './land.ts';
import { Shades } from './shades.ts';
import { LayerKind, SUB_LAYERS, tileKey, tileX, tileY, type MapObject, type MapState, type Tile } from './map.ts';
import { isOldShore, type Tides } from './water.ts';
import { grow, isBefore, placeOf, wayOf, type Plant } from './plants.ts';

/** Plants show on tiles up to so many beyond the edge of the screen. The others are there for their shadows and lights, of which plants have none. */
const MARGIN = 3;
/** No plant stands so far before something that lies around or that one can go through, in tiles down the screen and to each side. */
const [BEFORE, BESIDE] = [1, 0.6] as const;
/** The soil that has shades. */
const GRASS = 'grass';
const AROUND = [[-1, -1], [0, -1], [1, -1], [-1, 0], [0, 0], [1, 0], [-1, 1], [0, 1], [1, 1]] as const;
/** The depths of people on a tile, see `depthOf` in `scene.ts`. */
const DEPTHS = 2 * SUB_LAYERS;

/** What the ground needs to know of the scene. */
export interface Site {
  readonly state: MapState | undefined;
  /** How much of the world shows, in art pixels. */
  readonly screen: Size;
  /** A number for another object of the world. */
  next(): number;
  name(face: number): string;
  /** The picture of a floor that fills one tile exactly. */
  whole(face: number): Pixels | undefined;
  shows(level: number): boolean;
  /** How high the player stands above the ground of level 0. */
  readonly up: number;
  /** Whether the picture of a floor is empty. */
  isEmpty(object: MapObject): boolean;
  /** The number that an object of a tile has in the world. */
  id(level: number, key: number, layer: number): number | undefined;
  /** The height that the renderer knows of a floor. */
  floor(level: number, surface: number, key: number): number | undefined;
}

/** What there is to do on a tile besides its floors. */
interface Work {
  /** On which surface something grows. */
  readonly surface: number;
  readonly grows?: string;
  readonly turned: boolean;
  /** The surfaces of floors that are not of the new ground. */
  readonly old: readonly number[];
  /** Where on it things are that no plant may hide, from 0 to 1. */
  readonly free: readonly (readonly [number, number])[];
  /** Whether somebody is there. */
  readonly isLived: boolean;
  /** Edges of the ground beside it, by their names. */
  readonly edges: readonly (readonly [surface: number, name: string])[];
  /** Tall grass beside it that reaches in: what it is, and how much there is at the corners and in the middle. */
  readonly tall?: { readonly grows: string; readonly corners: readonly number[] };
}
const NOTHING: Work = { surface: 0, turned: false, old: [], free: [], edges: [], isLived: false };
/** The corners of a tile, rear, right, left and front, by the tile that has its own rear corner there. */
const CORNERS = [[0, 0], [1, 0], [0, 1], [1, 1]] as const;
/** The tiles around the rear corner of one, and which of their corners that is. */
const MEETING = [[-1, -1, 3], [0, -1, 2], [-1, 0, 1], [0, 0, 0]] as const;
/** A corner is covered if there is so much in the edges around it, or in a lone one in its middle. */
const ENOUGH = 0.4;
/** An edge without its soil beside it takes that from so many tiles away. */
const REACH = 3;

const mean = (values: readonly number[]): number => values.reduce((sum, each) => sum + each, 0) / values.length;

/** How much of an edge there is at a point of its tile: its four corners and its middle are known. */
const coverAt = ([rear, right, left, front, middle]: readonly number[], x: number, y: number): number => {
  const flat = rear! * (1 - x) * (1 - y) + right! * x * (1 - y) + left! * (1 - x) * y + front! * x * y;
  return flat + (middle! - (rear! + right! + left! + front!) / 4) * (1 - 2 * Math.max(Math.abs(x - 0.5), Math.abs(y - 0.5)));
};

/** An object of the world without its number, and where the picture of what grows is. */
type Thing = Omit<WorldObjectInput, 'id'> & { readonly shelf?: Shelf };
interface Held {
  readonly text: string;
  readonly ids: readonly number[];
  /** The ground pictures among them. */
  readonly pictures: readonly number[];
  /** By what it was made: the tiles around, and how high the ground was. */
  around: readonly (Tile | undefined)[];
  height: number | undefined;
}

/** Whether something keeps the grass before it low: what can be taken, and ways to go. */
const isFree = ({ layer, double, door, exit }: MapObject): boolean =>
  door === true || exit === true || (!double && (layer % SUB_LAYERS === LayerKind.ITEM || layer % SUB_LAYERS === LayerKind.ITEM2));

/** Shows the floors of the map as the new ground, and lets things grow on it. */
export class Turf {
  readonly #world: World;
  readonly #soils: Soils;
  readonly #site: Site;
  /** The new water, if there is any. */
  readonly #tides: Tides | undefined;
  readonly #shades: Shades;
  /** Tiles are replaced and never changed, so each needs a look only once. */
  #works = new WeakMap<Tile, Work>();
  readonly #held = new Map<number, Map<number, Held>>();
  readonly #dirty = new Map<number, Set<number>>();
  readonly #ways = new Map<string, readonly Plant[]>();
  /** Tiles with an edge whose soil is not beside it. What comes later may tell better which one that is. */
  readonly #guessed = new Map<number, Set<number>>();
  /** All that grows, and where its picture is. */
  readonly #plants = new Map<number, Shelf>();
  /** What grows whose picture has no room yet. */
  readonly #late = new Map<number, Thing>();
  /** For which view everything was looked at last. */
  #view = '';

  constructor(world: World, soils: Soils, site: Site, tides?: Tides) {
    [this.#world, this.#soils, this.#site, this.#tides] = [world, soils, site, tides];
    this.#shades = new Shades(({ animated, face }) => {
      const name = animated ? '' : site.name(face);
      return soils.land.floor(name)?.soil === GRASS ? name : undefined;
    });
    if (tides) tides.dullness = (level, key) => this.#shades.at(level, key);
  }

  /** How a floor looks as ground, with its water if it is of that. */
  floor(object: MapObject, level: number, key: number): Pick<WorldObjectInput, 'picture' | 'water'> | undefined {
    const water = object.layer % SUB_LAYERS === LayerKind.FLOOR ? this.#tides?.floor(level, key, object) : undefined;
    if (water) return water;
    const picture = this.picture(object, level, key);
    return picture === undefined ? undefined : { picture };
  }

  /** The ground picture of a floor; nothing if it is no floor, or one that shows more than the ground of its tile. */
  picture({ layer, face, animated }: MapObject, level: number, key: number): number | undefined {
    if (animated || layer % SUB_LAYERS !== LayerKind.FLOOR) return undefined;
    const floor = this.#soils.land.floor(this.#site.name(face));
    if (floor) return this.#ground(floor, level, key);
    const pixels = this.#site.whole(face);
    return pixels && this.#soils.old(face, pixels);
  }

  #shade(floor: Floor, level: number, key: number): number { return floor.soil === GRASS ? this.#shades.at(level, key) : 0; }

  #ground(floor: Floor, level: number, key: number): number { return this.#soils.floor(floor, this.#shade(floor, level, key)); }

  /** Whether something on a tile is an edge of ground, which is drawn here with what is around it. */
  takes(tile: Tile, { layer, face, animated, align, off, zoom, rotate, height }: MapObject): boolean {
    return layer % SUB_LAYERS === LayerKind.FLOOR_MASK && !animated && !align && !off && !zoom && !rotate && !height
      && floorsOf(tile)[Math.floor(layer / SUB_LAYERS)] !== undefined && (edgeAs(this.#site.name(face)) !== undefined || (this.#tides !== undefined && isOldShore(this.#site.name(face))));
  }

  /** These tiles were drawn anew. What grows also goes by what is beside it. */
  mark(level: number, keys: Iterable<number>): void {
    const dirty = this.#dirty.get(level) ?? new Set<number>();
    this.#dirty.set(level, dirty);
    this.#tides?.mark(level, this.#site.state?.levels.get(level), keys);
    const tiles = this.#site.state?.levels.get(level);
    for (const key of this.#shades.mark(level, tiles, keys)) {
      this.#renew(level, key, tiles?.get(key));
      this.#tides?.renew(level, key);
    }
    // Its own picture may be there only now.
    const held = this.#held.get(level);
    for (const key of keys) {
      const before = held?.get(key);
      if (before) before.around = [];
    }
    const guessed = this.#guessed.get(level);
    if (guessed?.size) {
      const changed = [...keys];
      for (const key of guessed) if (changed.some((each) => Math.max(Math.abs(tileX(each) - tileX(key)), Math.abs(tileY(each) - tileY(key))) <= REACH)) {
        const before = held?.get(key);
        if (before) before.around = [];
        dirty.add(key);
        guessed.delete(key);
      }
    }
    for (const key of keys) for (const [dx, dy] of AROUND) dirty.add(tileKey(tileX(key) + dx, tileY(key) + dy));
  }

  /** The grass of a tile has another shade now, and so has what grows on it. */
  #renew(level: number, key: number, tile: Tile | undefined): void {
    const before = this.#held.get(level)?.get(key);
    if (before) before.around = [];
    const dirty = this.#dirty.get(level) ?? new Set<number>();
    this.#dirty.set(level, dirty.add(key));
    for (let surface = 0; tile && surface < SUB_LAYERS; surface += 1) {
      const object = tile.objects.get(surface * SUB_LAYERS + LayerKind.FLOOR);
      const floor = object && this.#floorOf(object);
      const id = floor?.soil === GRASS ? this.#site.id(level, key, object!.layer) : undefined;
      if (id !== undefined && this.#world.get(id)?.picture !== undefined) this.#world.update(id, { picture: this.#ground(floor!, level, key) });
    }
  }

  /** The world was emptied. */
  clear(): void {
    this.#tides?.clear();
    this.#shades.clear();
    this.#held.clear();
    this.#guessed.clear();
    this.#plants.clear();
    this.#late.clear();
    this.#dirty.clear();
    this.#view = '';
  }

  /** The world shows all that is new. */
  drawn(): void {
    this.#soils.drawn();
    this.#tides?.drawn();
  }

  /** Brings what grows up to date before a picture of the world, and paints for so many milliseconds what is not there yet. */
  frame(clock = 0, limit?: number): void {
    const put: [number, Thing][] = [];
    this.#look(put, clock, limit);
    if (this.#soils.isCrowded()) this.#soils.keep(this.#pictures());
    // Only now all pictures that the tiles need are in the textures.
    const renewed = this.#soils.frame(limit);
    if (renewed.size > 0) for (const [id, shelf] of this.#plants) if (renewed.has(shelf)) this.#world.update(id, { texture: shelf.texture });
    for (const [id, { shelf, ...thing }] of this.#late) if (!shelf!.isBehind) {
      this.#late.delete(id);
      this.#put(id, thing, shelf);
    }
    for (const [id, { shelf, ...thing }] of put) {
      // Without room for its picture it is left out, and there may be some later.
      if (shelf?.isBehind) this.#late.set(id, { shelf, ...thing });
      else this.#put(id, thing, shelf);
    }
  }

  /** All ground pictures that the world has. Floors that nobody asked for yet, such as on storeys that do not show, have none. */
  #pictures(): Set<number> {
    const all = new Set<number>();
    const faces = new Set<number>();
    for (const tiles of this.#site.state?.levels.values() ?? []) for (const tile of tiles.values()) for (const object of tile.objects.values()) {
      if (object.layer % SUB_LAYERS !== LayerKind.FLOOR || faces.has(object.face)) continue;
      if (object.animated) continue;
      faces.add(object.face);
      const floor = this.#floorOf(object);
      for (const picture of floor ? this.#soils.of(floor) : [this.#soils.known(object.face)]) if (picture !== undefined) all.add(picture);
    }
    for (const held of this.#held.values()) for (const { pictures } of held.values()) for (const picture of pictures) all.add(picture);
    return all;
  }

  #put(id: number, thing: Thing, shelf?: Shelf): void {
    if (shelf) this.#plants.set(id, shelf);
    this.#world.put({ ...thing, id, ...(shelf && { texture: shelf.texture }) });
  }

  /** Looks at the tiles near the screen on which something may be new, and tells what is to be put there. */
  #look(put: [number, Thing][], clock: number, limit?: number): void {
    const { state, screen, up } = this.#site;
    if (!state) return;
    const { player } = state;
    const { detail } = this.#soils;
    const [across, down] = [Math.ceil(screen[0] / TILE_WIDTH) + MARGIN, Math.ceil(screen[1] / TILE_HEIGHT) + MARGIN];
    const levels = [...state.levels.keys()].filter((level) => this.#site.shows(level));
    const view = `${player.x} ${player.y} ${player.level} ${across} ${down} ${levels} ${detail} ${up}`;
    // What is higher than the player is further up the screen.
    const isNear = (level: number, key: number, height = 0) => {
      const [x, y] = [tileX(key) - player.x, tileY(key) - player.y];
      return Math.abs(x - y) <= across && Math.abs(x + y - (level * STOREY + height - up) / (TILE_HEIGHT / 2)) <= down;
    };
    this.#tides?.frame(clock, levels, view, isNear, limit);
    if (view === this.#view && this.#dirty.size === 0) return;
    const isNew = view !== this.#view;
    this.#view = view;
    for (const [level, held] of this.#held) if (!levels.includes(level)) {
      for (const { ids } of held.values()) this.#take(ids);
      this.#held.delete(level);
    }
    for (const level of levels) {
      const tiles = state.levels.get(level)!;
      const held = this.#held.get(level) ?? new Map<number, Held>();
      this.#held.set(level, held);
      const shows = (key: number, height = 0) => isNear(level, key, height);
      const dirty = this.#dirty.get(level);
      if (isNew) for (const [key, { ids, height }] of held) if (!shows(key, height) || !tiles.has(key)) {
        this.#take(ids);
        held.delete(key);
      }
      const isSame = ({ text }: Held) => text.startsWith(`${detail} `);
      const look = (key: number, tile: Tile) => {
        const before = held.get(key);
        const work = this.#work(tile);
        if (work === NOTHING && !before) return;
        const height = this.#site.floor(level, work.surface, key);
        if (!shows(key, height)) {
          if (before) this.#take(before.ids);
          held.delete(key);
          return;
        }
        // Often a tile is only looked at again.
        const around = AROUND.map(([dx, dy]) => tiles.get(tileKey(tileX(key) + dx, tileY(key) + dy)));
        if (before && isSame(before) && before.height === height && AROUND.every((_, at) => before.around.length > 0 && before.around[at] === around[at])) return;
        const now = this.#things(level, key, work, detail, state);
        const text = `${detail} ${now.text}`;
        if (before?.text === text) {
          [before.around, before.height] = [around, height];
          return;
        }
        const things = now.make();
        if (before) this.#take(before.ids);
        const ids = things.map(() => this.#site.next());
        held.set(key, { text, ids, pictures: things.flatMap(({ picture }) => picture ?? []), around, height });
        things.forEach((thing, at) => put.push([ids[at]!, thing]));
      };
      if (isNew) {
        for (const [key, tile] of tiles) {
          const before = held.get(key);
          if (!before || dirty?.has(key) || !isSame(before)) look(key, tile);
        }
      } else for (const key of dirty ?? []) {
        const tile = tiles.get(key);
        if (tile) look(key, tile);
        else if (held.has(key)) {
          this.#take(held.get(key)!.ids);
          held.delete(key);
        }
      }
    }
    this.#dirty.clear();
  }

  #take(ids: readonly number[]): void {
    for (const id of ids) {
      this.#world.remove(id);
      this.#plants.delete(id);
      this.#late.delete(id);
    }
  }

  #floorOf({ face, animated }: MapObject): Floor | undefined { return animated ? undefined : this.#soils.land.floor(this.#site.name(face)); }

  #work(tile: Tile): Work {
    const known = this.#works.get(tile);
    if (known) return known;
    let [top, floor, isBare, isLived]: [number, Floor | undefined, boolean, boolean] = [-1, undefined, false, false];
    const old: number[] = [];
    const free: (readonly [number, number])[] = [];
    const edges: [number, string][] = [];
    for (const object of tile.objects.values()) {
      const [kind, surface] = [object.layer % SUB_LAYERS, Math.floor(object.layer / SUB_LAYERS)];
      if (kind === LayerKind.LIVING) isLived = true;
      if (isFree(object)) free.push([0.5 + (object.off?.[0] ?? 0), 0.5 + (object.off?.[1] ?? 0)]);
      if (kind === LayerKind.FLOOR && object.face !== 0 && !this.#site.isEmpty(object)) {
        const its = this.#floorOf(object);
        if (its) this.#soils.near(its.soil);
        if (!its && !object.align && !object.off && !object.zoom && !object.rotate) old.push(surface);
        if (surface > top) [top, floor] = [surface, its];
      } else if (this.takes(tile, object)) {
        // At water, the shore is drawn instead.
        if (!isOldShore(this.#site.name(object.face)) && !this.#tides?.isWater(tile)) edges.push([surface, this.#site.name(object.face)]);
      }
      else if (kind === LayerKind.FLOOR_MASK || object.exit || object.door) isBare = true;
    }
    const grows = isBare ? undefined : floor?.grows;
    const tall = isBare ? undefined : this.#tall(floor, edges.filter(([surface]) => surface === top).map(([, name]) => name));
    const work = floor?.grows !== undefined || old.length > 0 || edges.length > 0 || free.length > 0 || isLived ? { surface: top, turned: floor?.turned === true, old, free, edges, isLived, ...(grows && { grows }), ...(tall && { tall }) } : NOTHING;
    this.#works.set(tile, work);
    return work;
  }

  /** What tall grass reaches over a floor of short grass. On other ground its edge shows, and more would stand beside that. */
  #tall(floor: Floor | undefined, edges: readonly string[]): Work['tall'] {
    const { land } = this.#soils;
    if (!floor || (floor.grows !== undefined && land.crops.get(floor.grows)!.way !== 'chance')) return undefined;
    for (const name of edges) {
      const [{ soils, corners }, like] = [edgeAs(name)!, tallOf(name)];
      const grows = like && land.floor(like)?.grows;
      if (grows && soils.includes(floor.soil) && land.crops.get(grows)!.way === 'spread') return { grows, corners };
    }
    return undefined;
  }

  /** What there is on a tile now, told by a text: the same text makes the same things. */
  #things(level: number, key: number, { surface, grows: own, turned, old, edges, tall }: Work, detail: 1 | 2 | undefined, state: MapState): { readonly text: string; make(): Thing[] } {
    const [x, y] = [tileX(key), tileY(key)];
    const tiles = state.levels.get(level)!;
    const ground: [on: number, picture: number, isUnder: boolean][] = [];
    // The picture of a bridge with its rail ends in steps, and all other ground exactly at its tile. Single pixels between them would show what is behind.
    for (const under of old) if (!this.#tides?.isWater(tiles.get(key)!) && this.picture(tiles.get(key)!.objects.get(under * SUB_LAYERS + LayerKind.FLOOR)!, level, key) === undefined) for (const [dx, dy] of AROUND) {
      const beside = tiles.get(tileKey(x + dx, y + dy))?.objects.get(under * SUB_LAYERS + LayerKind.FLOOR);
      const floor = beside && this.#floorOf(beside);
      if (!floor || this.#site.floor(level, under, key) === undefined) continue;
      ground.push([under, this.#ground(floor, level, key), true]);
      break;
    }
    const floor = tiles.get(key)!.objects.get(surface * SUB_LAYERS + LayerKind.FLOOR);
    const its = floor && this.#floorOf(floor);
    const shade = its ? this.#shade(its, level, key) : 0;
    // Blossoms and stones keep their colours: they are there once more, without the shade.
    const kept = its && shade > 0 ? this.#soils.kept(its) : undefined;
    if (kept !== undefined) ground.push([surface, kept, false]);
    for (const [on, name] of edges) {
      const edge = this.#edge(level, tiles, x, y, on, name);
      if (edge !== undefined) ground.push([on, edge, false]);
    }
    const lay = () => ground.map(([on, picture, isUnder]): Thing => ({
      level, surface: on, tile: [x, y], anchor: 'ground', picture, ...(isUnder ? { rank: LayerKind.FLOOR, subLayer: on * 2 - 1, pickable: false } : { rank: LayerKind.FLOOR_MASK, subLayer: on * 2 }),
    }));
    const bare = { text: `${ground}`, make: lay };
    const grows = tall?.grows ?? own;
    if (!grows || !detail) return bare;
    const { land } = this.#soils;
    const around = AROUND.map(([dx, dy]) => {
      const tile = tiles.get(tileKey(x + dx, y + dy));
      return tile && this.#work(tile);
    });
    const free = around.flatMap((beside, at) => beside?.free.map(([right, down]) => [AROUND[at]![0] + right, AROUND[at]![1] + down] as const) ?? []);
    const slope = this.#slope(level, surface, x, y);
    if (!tall && land.crops.get(grows)!.way !== 'chance') {
      // The ground shows it already. It is there once more where somebody has their feet in it, and where it reaches over other ground.
      const isSeen = detail > 1 && !slope && free.length === 0 && around.some((beside) => beside && (beside.isLived || beside.grows !== grows || beside.edges.length > 0));
      if (!isSeen) return bare;
      const way = wayOf(x, y);
      return { text: `${ground} ${grows} ${turned} ${way} ${shade}`, make: () => [...lay(), ...this.#bunch(level, surface, x, y, grows, turned, way, detail, shade)] };
    }
    const place = placeOf(state, x, y);
    const plants = this.#grow(grows, place, turned).filter((plant) => (!tall || coverAt(tall.corners, plant.x, plant.y) >= ENOUGH) && (land.things.get(plant.thing)!.lies || !free.some(([left, top]) => {
      const front = plant.x + plant.y - left - top;
      return front >= 0 && front < BEFORE && Math.abs(plant.x - plant.y - left + top) < BESIDE;
    })));
    if (plants.length === 0) return bare;
    return { text: `${ground} ${grows} ${turned} ${place} ${slope} ${shade} ${plants.map((plant) => [plant.x, plant.y])}`, make: () => [...lay(), ...plants.flatMap((plant) => this.#plant(level, surface, x, y, plant, slope, detail, shade))] };
  }

  /** How much higher than the front corner of a tile the ground is at its rear, right and left one; nothing if it is level. */
  #slope(level: number, surface: number, x: number, y: number): readonly [number, number, number] | undefined {
    const height = (column: number, row: number) => this.#site.floor(level, surface, tileKey(column, row));
    const own = height(x, y);
    if (AROUND.every(([dx, dy]) => (height(x + dx, y + dy) ?? own) === own)) return undefined;
    const foot = frontOf(height, x, y);
    // Beyond a cliff the ground of this tile is as high as here.
    const rises = ([[-1, -1], [0, -1], [-1, 0]] as const).map(([dx, dy]) => frontOf(height, x + dx, y + dy) - foot).map((rise) => (Math.abs(rise) > 2 * SLOPE ? 0 : rise)) as [number, number, number];
    return rises.some((rise) => rise !== 0) ? rises : undefined;
  }

  /** The same grows again in many places, and needs to be worked out only once. */
  #grow(name: string, place: readonly [number, number], turned: boolean): readonly Plant[] {
    const key = `${name} ${place} ${turned}`;
    let plants = this.#ways.get(key);
    if (!plants) this.#ways.set(key, (plants = grow(this.#soils.land, this.#soils.land.crops.get(name)!, place, turned)));
    return plants;
  }

  #bunch(level: number, surface: number, x: number, y: number, grows: string, turned: boolean, way: number, detail: 1 | 2, shade: number, isKept = false): Thing[] {
    const { place, bunches } = this.#soils.bunches(grows, turned, detail, isKept);
    const isMixed = !isKept && shade > 0 && this.#soils.land.crops.get(grows)!.mix.some(([thing]) => grassOf(thing) !== 'all');
    return [...bunches[way]!.flatMap((cutting, before): Thing[] => {
      if (!cutting) return [];
      const [column, row, width, height, footX, footY] = cutting;
      return [{
        level, surface, tile: [x, y], anchor: 'standing', ...(before ? { rank: LayerKind.LIVING, subLayer: SUB_LAYERS } : { rank: LayerKind.FLOOR_MASK, subLayer: 1 }),
        shelf: place.shelf, frame: { x: place.x + column, y: place.y + row, width, height }, pivot: [footX, footY], ...(detail > 1 && { scale: [1 / detail, 1 / detail] }), pickable: false, hides: false, ...(shade > 0 && !isKept && { tint: shadeOf(shade) }),
      }];
    }), ...(isMixed ? this.#bunch(level, surface, x, y, grows, turned, way, detail, shade, true) : [])];
  }

  #plant(level: number, surface: number, x: number, y: number, plant: Plant, [back, right, left]: readonly [number, number, number] = [0, 0, 0], detail: 1 | 2, shade: number): Thing[] {
    const { lies, variants } = this.#soils.land.things.get(plant.thing)!;
    const [column, row, width, height, footX, footY] = variants[plant.variant]![detail === 2 ? 0 : 1];
    const grass = grassOf(plant.thing);
    const place = this.#soils.things(detail);
    const [u, v] = [plant.x, plant.y];
    const rise = back * (1 - u) * (1 - v) + right * u * (1 - v) + left * (1 - u) * v;
    const depth = Math.min(DEPTHS - 1, Math.floor((u + v) * SUB_LAYERS));
    const whole = (value: number) => Math.round(value * detail) / detail || 0;
    const thing: Thing = {
      level, surface, tile: [x, y], anchor: 'standing',
      // What lies is under everybody's feet, and what stands is behind or before whoever is on the tile.
      ...(lies ? { rank: LayerKind.FLOOR_MASK, subLayer: 0 } : isBefore(this.#soils.land, plant) ? { rank: LayerKind.LIVING, subLayer: depth } : { rank: LayerKind.FLOOR_MASK, subLayer: 1 + depth }),
      shelf: place.shelf, frame: { x: place.x + column, y: place.y + row, width, height }, pivot: [footX, footY], ...(detail > 1 && { scale: [1 / detail, 1 / detail] }),
      offset: [whole((u - v) * TILE_WIDTH / 2), whole((u + v - 2) * TILE_HEIGHT / 2 - rise)], pickable: false, hides: false,
    };
    if (shade === 0 || grass === 'none') return [thing];
    const dull = { ...thing, tint: shadeOf(shade) };
    if (grass === 'all') return [dull];
    const other = this.#soils.things(detail, true);
    return [dull, { ...thing, shelf: other.shelf, frame: { x: other.x + column, y: other.y + row, width, height } }];
  }

  /** The nearest floor of these soils that is not beside a tile, and not what the tile itself is of. */
  #farther(tiles: ReadonlyMap<number, Tile>, x: number, y: number, surface: number, soils: readonly string[], on: string | undefined): Floor | undefined {
    for (let far = 2; far <= REACH; far += 1) for (let dy = -far; dy <= far; dy += 1) for (let dx = -far; dx <= far; dx += 1) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== far) continue;
      const object = tiles.get(tileKey(x + dx, y + dy))?.objects.get(surface * SUB_LAYERS + LayerKind.FLOOR);
      const floor = object && this.#floorOf(object);
      if (floor && floor.soil !== on && soils.includes(floor.soil)) return floor;
    }
    return undefined;
  }

  /** The picture for an edge: it goes round the floors of its soil, or where none is near by what the edges around it show. */
  #edge(level: number, tiles: ReadonlyMap<number, Tile>, x: number, y: number, surface: number, name: string): number | undefined {
    const { soils, corners } = edgeAs(name)!;
    const own = tiles.get(tileKey(x, y))!.objects.get(surface * SUB_LAYERS + LayerKind.FLOOR);
    const on = own && this.#floorOf(own)?.soil;
    // On its own soil there is no edge to see, and it would hide what grows there.
    if (on === soils[0]) return undefined;
    let floor: Floor | undefined;
    let [way, isLost] = [0, false];
    CORNERS.forEach(([right, left], corner) => {
      let [isFloor, much, edges] = [false, 0, 0];
      // The edges around it that lie on the ground of the tile, and on that of the edge.
      const [mine, theirs]: [number[], number[]] = [[], []];
      for (const [dx, dy, its] of MEETING) {
        const objects = tiles.get(tileKey(x + right + dx, y + left + dy))?.objects;
        const beside = objects?.get(surface * SUB_LAYERS + LayerKind.FLOOR);
        const found = beside && this.#floorOf(beside);
        if (found && found.soil !== on && soils.includes(found.soil)) [isFloor, floor] = [true, floor ?? found];
        const edge = objects?.get(surface * SUB_LAYERS + LayerKind.FLOOR_MASK);
        const piece = edge && edgeAs(this.#site.name(edge.face));
        if (!piece) continue;
        if (piece.soils === soils) {
          [much, edges] = [much + piece.corners[its]!, edges + 1];
          if (isAlike(found?.soil, on)) mine.push(piece.corners[its]!);
        } else if (on && piece.soils.includes(on) && found && soils.includes(found.soil)) theirs.push(piece.corners[its]!);
      }
      // Along a path of one tile the maps have edges of both on both sides. The old pictures tell which of them has the corner.
      if (mine.length > 0 && theirs.length > 0) {
        if (isFloor && mean(mine) > mean(theirs)) way |= 1 << corner;
        else isLost = true;
      } else if (isFloor || (edges > 1 && much / edges >= ENOUGH)) way |= 1 << corner;
    });
    if (way === 0 && (isLost || corners[4]! < ENOUGH)) return undefined;
    const [soil] = soils;
    if (!floor) {
      const guessed = this.#guessed.get(level) ?? new Set<number>();
      this.#guessed.set(level, guessed.add(tileKey(x, y)));
      floor = this.#farther(tiles, x, y, surface, soils, on);
    }
    return floor || this.#soils.land.soils.has(soil!) ? this.#soils.edge(floor ?? { soil: soil!, turned: false }, way, x, y, soil === GRASS ? this.#shades.at(level, tileKey(x, y)) : 0) : undefined;
  }
}
