import { Thing_Kind, UNITS_PER_TILE, type Position, type Thing } from '@atrinik/play-protocol';
import { LayerKind, SUB_LAYERS, tileKey, type MapObject, type Tile } from '../world/map.ts';
import { floorOf, groundOf, topOf } from '../world/ground.ts';
import type { Pack } from './pack.ts';
import { tileOf, type Ground, type Spot } from './walk.ts';

/** How far away something can be reached, in tiles. */
const REACH = 1.5;

/** Something that lies or stands around and can be taken or opened. */
export interface Found {
  readonly id: number;
  readonly kind: Thing_Kind;
  readonly name: string;
  readonly count: number;
  /** Whether this player may try to open it. A corpse is for those who fought, and only later for everybody. */
  readonly opens: boolean;
  /** How many other stacks lie below it. */
  readonly others: number;
  readonly image: string;
  readonly animation: string;
  readonly at: Spot;
  readonly tile: { readonly x: number; readonly y: number };
  /** As it is drawn, once the pictures are there. */
  readonly object: MapObject | undefined;
}

const NAMES: Readonly<Partial<Record<Thing_Kind, string>>> = { [Thing_Kind.ITEM]: 'thing', [Thing_Kind.CHEST]: 'chest', [Thing_Kind.CORPSE]: 'corpse' };
const keyOf = (level: number, x: number, y: number): string => `${level} ${tileKey(x, y)}`;

/** In how many parts the server looks at the line to something. */
const PARTS = 16;

/** Whether somebody can take or open something, by the server's rule: it is close enough, and nothing solid is between. */
export function canReach(from: Spot, { at, tile }: Pick<Found, 'at' | 'tile'>, ground: Ground | undefined): boolean {
  const [x, y] = [at.x - from.x, at.y - from.y];
  if (at.level !== from.level || Math.hypot(x, y) > REACH * UNITS_PER_TILE) return false;
  const own = tileOf(from);
  for (let part = 1; ground && part < PARTS; part += 1) {
    const on = tileOf({ x: from.x + Math.trunc((x * part) / PARTS), y: from.y + Math.trunc((y * part) / PARTS) });
    if ((on.x !== own.x || on.y !== own.y) && (on.x !== tile.x || on.y !== tile.y) && ground(on.x, on.y).solid) return false;
  }
  return true;
}

/** Items, chests and corpses in sight. The server tells of the newest item on each tile only. */
export class Finds {
  readonly #all = new Map<number, Found>();
  readonly #tiles = new Map<string, readonly Found[]>();
  readonly #drawn = new Map<string, { readonly under: Tile; readonly found: readonly Found[]; readonly tile: Tile }>();
  #ids = new WeakMap<MapObject, number>();
  /** Those that do not show yet, though they can be reached. */
  readonly #hidden = new Set<number>();
  #pack: Pack | undefined;
  /** Counts the changes. */
  version = 0;

  static has(kind: Thing_Kind): boolean { return kind in NAMES; }

  set pack(pack: Pack) {
    this.#pack = pack;
    const all = [...this.#all.values()];
    this.clear();
    for (const found of all) this.#put({ ...found, object: this.#look(found) });
  }

  see({ id, kind, name, image, animation, position, count, others, opens }: Thing): void {
    this.forget(id);
    const { level, x, y } = position!;
    const found = {
      id, kind, name: name || NAMES[kind]!, count: kind === Thing_Kind.ITEM ? Math.max(1, count) : 1, others, opens, image, animation, at: { level, x, y }, tile: tileOf({ x, y }), object: undefined,
    };
    this.#put({ ...found, object: this.#look(found) });
  }

  #put(found: Found): void {
    this.#all.set(found.id, found);
    const key = keyOf(found.at.level, found.tile.x, found.tile.y);
    this.#tiles.set(key, [...this.#tiles.get(key) ?? [], found]);
    this.version += 1;
  }

  forget(id: number): boolean {
    const found = this.#all.get(id);
    if (!found) return false;
    this.#all.delete(id);
    this.#hidden.delete(id);
    const key = keyOf(found.at.level, found.tile.x, found.tile.y);
    const left = this.#tiles.get(key)!.filter((one) => one !== found);
    if (left.length > 0) this.#tiles.set(key, left);
    else {
      this.#tiles.delete(key);
      this.#drawn.delete(key);
    }
    this.version += 1;
    return true;
  }

  /** Something was put elsewhere. Returns whether it is one of these. */
  move(id: number, { level, x, y }: Position): boolean {
    const found = this.#all.get(id);
    if (!found) return false;
    this.forget(id);
    const moved = { ...found, at: { level, x, y }, tile: tileOf({ x, y }) };
    this.#put({ ...moved, object: this.#look(moved) });
    return true;
  }

  clear(): void {
    for (const map of [this.#all, this.#tiles, this.#drawn, this.#hidden]) map.clear();
    this.#ids = new WeakMap();
    this.version += 1;
  }

  /** The corpses on a tile do not show, for as long as somebody still falls there. Returns which ones. */
  hide(level: number, x: number, y: number): readonly number[] {
    const key = keyOf(level, x, y);
    const corpses = (this.#tiles.get(key) ?? []).filter(({ kind }) => kind === Thing_Kind.CORPSE).map(({ id }) => id);
    for (const id of corpses) this.#hidden.add(id);
    if (corpses.length > 0) this.#changed(key);
    return corpses;
  }
  /** They show again. */
  show(ids: readonly number[]): void {
    for (const id of ids) if (this.#hidden.delete(id)) {
      const { at, tile } = this.#all.get(id)!;
      this.#changed(keyOf(at.level, tile.x, tile.y));
    }
  }
  #changed(key: string): void {
    this.#drawn.delete(key);
    this.version += 1;
  }

  get(id: number): Found | undefined { return this.#all.get(id); }
  /** What a drawn object is. */
  of(object: MapObject): Found | undefined { return this.#all.get(this.#ids.get(object) ?? 0); }
  /** What can be reached from a place, the nearest first. */
  near(at: Spot, ground: Ground | undefined): readonly Found[] {
    const far = ({ at: { x, y } }: Found) => Math.hypot(x - at.x, y - at.y);
    return [...this.#all.values()].filter((found) => canReach(at, found, ground)).sort((a, b) => far(a) - far(b) || a.id - b.id);
  }

  #look({ id, kind, name, count, image, animation, at, tile }: Omit<Found, 'object'>): MapObject | undefined {
    if (!this.#pack) return undefined;
    const middle = (across: number, from: number) => Math.max(-0.5, Math.min(0.499, across / UNITS_PER_TILE - from - 0.5));
    const off = [middle(at.x, tile.x), middle(at.y, tile.y)] as const;
    const object: MapObject = {
      layer: LayerKind.ITEM, flags: 0, face: faceOf(this.#pack, { image, animation }), name: count > 1 ? `${name} (${count})` : name,
      ...(kind === Thing_Kind.ITEM && off.some((part) => part !== 0) && { off }),
    };
    this.#ids.set(object, id);
    return object;
  }

  /** A tile with what lies on it, the same again for as long as nothing changes. */
  on(under: Tile, level: number, x: number, y: number): Tile {
    if (this.#tiles.size === 0) return under;
    const key = keyOf(level, x, y);
    const found = this.#tiles.get(key);
    if (!found) return under;
    const last = this.#drawn.get(key);
    if (last?.under === under && last.found === found) return last.tile;
    const objects = new Map(under.objects);
    // On the floor where people walk, and above the furniture that is there.
    let layer = 1 + Math.max(topOf(under).surface * SUB_LAYERS + LayerKind.ITEM - 1, ...[...objects.keys()].filter((one) => [LayerKind.ITEM, LayerKind.ITEM2].some((kind) => kind === one % SUB_LAYERS)));
    for (const { id, object } of found) if (object && !this.#hidden.has(id)) {
      if (![LayerKind.ITEM, LayerKind.ITEM2].some((kind) => kind === layer % SUB_LAYERS)) layer += SUB_LAYERS + LayerKind.ITEM - (layer % SUB_LAYERS);
      if (layer >= SUB_LAYERS * SUB_LAYERS) break;
      // It lies where people walk, whatever floor its sub-layer has.
      const height = groundOf(under) - floorOf(under, Math.floor(layer / SUB_LAYERS));
      const placed = { ...object, layer, ...(height !== 0 && { height }) };
      this.#ids.set(placed, id);
      objects.set(layer, placed);
      layer += 1;
    }
    const tile = { ...under, objects };
    this.#drawn.set(key, { under, found, tile });
    return tile;
  }
}

/** The number of the picture of a thing: of the first one, if it is animated. */
export const faceOf = (pack: Pack, { image, animation }: { readonly image: string; readonly animation: string }): number =>
  (image === '' && animation !== '' ? pack.still(animation, 1) : undefined) ?? pack.face(image || animation, false);

/** The same for something that is carried, or shown in a window. */
export const bagFaceOf = (pack: Pack, thing: Parameters<typeof faceOf>[1]): number => pack.inBag(faceOf(pack, thing));
