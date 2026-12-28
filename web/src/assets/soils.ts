import type { GroundPictureInput, TextureHandle } from '@seraphinastudios/tilewright-render';
import type { Floor, Land, Sizes } from '../world/land.ts';
import type { Pixels } from './art.ts';
import { edgeFrame, edges, EDGES } from './edges.ts';
import { bunch, overgrown, type Bunches } from './grown.ts';
import { Shelf, type Place } from './shelf.ts';

/** The sizes of all pictures by the pixels that they have for one of the world. */
const DETAIL = [2, 1] as const;
type Size = 0 | 1;
/** Pixels of the world that a tile is wide and high. */
const [WIDE, HIGH] = [48, 24] as const;
/** Tiles after which a picture repeats, across and down. */
const REPEAT = 8;
/** The numbers of the textures begin here. */
const FIRST = 800_000;
/** How wide the textures are: the edges of a soil have to fit. */
const SHELF = WIDE * 32;

const edgeOf = new Map(EDGES.flatMap(({ soils, pieces }) => Object.entries(pieces).map(([name, corners]) => [name, { soils, corners: [...corners].map((digit) => Number(digit) / 9) }] as const)));
/** An old picture of an edge of ground: of which soils it is, and how much there is at its corners and in its middle. */
export const edgeAs = (name: string): { readonly soils: readonly string[]; readonly corners: readonly number[] } | undefined => edgeOf.get(name);

export interface Source {
  file(name: string): Promise<Blob>;
  decode(png: Blob): Promise<Pixels>;
  upload(id: number, pixels: Pixels): TextureHandle;
  /** Gives a picture to the world. */
  set(number: number, picture: GroundPictureInput): void;
}

type Look = Pick<GroundPictureInput, 'tint' | 'mirrored'>;
/** What a ground picture shows: a place on a shelf, or a part of it. */
interface Shown extends Look { readonly place: Place; readonly part?: { readonly x: number; readonly y: number; readonly width: number; readonly height: number }; readonly detail: number }

/** Gives the renderer the pictures of ground, each when it is first needed. Until it is there, the ground has its plain colour. */
export class Soils {
  readonly land: Land;
  readonly #source: Source;
  /** Files that came before anybody needed them. */
  readonly #kept = new Map<string, Promise<Blob>>();
  readonly #files = new Map<string, Pixels | 'loading' | 'missing'>();
  readonly #numbers = new Map<string, number>();
  /** By number less 1: how each is made, for a size of which the files are there, and what it shows. */
  readonly #makes: (() => Shown)[] = [];
  readonly #shown: Shown[] = [];
  /** Those that show something new. */
  readonly #changed = new Set<number>();
  readonly #places = new Map<string, Place>();
  readonly #bunches = new Map<string, Bunches>();
  /** From far away all ground shares a texture, as very many tiles show. The large pictures are apart, for each soil and for what grows. */
  readonly #shelves = new Map<string, Shelf>();
  #textures = FIRST;
  #size: Size = 0;
  /** How many are on their way. */
  pending = 0;

  constructor(land: Land, source: Source) { [this.land, this.#source] = [land, source]; }

  /** Whether the full size is wanted; the other one shows until it is there. */
  get fine(): boolean { return this.#size === 0; }
  set fine(fine: boolean) {
    const size = fine ? 0 : 1;
    if (size === this.#size) return;
    this.#size = size;
    this.#renew();
  }

  /** The number of the ground picture for a floor. */
  floor(floor: Floor): number {
    const { soil, tint, turned, grows } = floor;
    const crop = grows === undefined ? undefined : this.land.crops.get(grows)!;
    const covers = crop !== undefined && crop.way !== 'chance';
    const look: Look = { ...(tint && { tint }), ...(turned && { mirrored: true }) };
    return this.#number(`${soil} ${tint} ${turned} ${covers ? grows : ''}`, () => {
      const size = this.#there(this.land.soils.get(soil)!.files);
      if (size === undefined) return this.#plain(soil, look);
      const pixels = this.#pixels(soil, size);
      const sheet = covers ? this.#files.get(this.land.sheet[size]) : undefined;
      if (typeof sheet === 'object') {
        return { place: this.#place(`${soil} ${tint} ${turned} with ${grows}`, '', size, () => overgrown(this.land, crop!, floor, pixels, sheet, DETAIL[size])), detail: DETAIL[size] };
      }
      return { ...look, place: this.#place(soil, soil, size, () => pixels), detail: DETAIL[size] };
    });
  }

  /** The same for a floor that keeps its old picture, which is that of one tile. */
  old(face: number, pixels: Pixels): number {
    return this.#number(`old ${face}`, () => ({ place: this.#place(`old ${face}`, 'old', 1, () => pixels), detail: 1 }));
  }

  /** The same for an edge of ground on a tile; `way` says which corners of that it covers. */
  edge({ soil, tint }: Floor, way: number, x: number, y: number): number {
    const { x: column, y: row } = edgeFrame(way, x, y, 1);
    return this.#number(`${soil} ${tint} edge ${column} ${row}`, () => {
      const size = this.#there(this.land.soils.get(soil)!.files);
      if (size === undefined) return { place: this.#place('nothing', 'old', 1, () => plain([0, 0, 0, 0])), detail: 1 };
      const place = this.#place(`edges of ${soil}`, soil, size, () => edges(this.#pixels(soil, size), DETAIL[size], soil === 'grass'));
      return { ...(tint && { tint }), place, part: edgeFrame(way, x, y, DETAIL[size]), detail: DETAIL[size] };
    });
  }

  /** The size in which things grow now, by its pixels for one of the world; nothing until their sheet is there. */
  get detail(): 1 | 2 | undefined {
    const size = this.#there(this.land.sheet);
    return size === undefined ? undefined : DETAIL[size];
  }

  /** The sheet with the single things. */
  things(detail: 1 | 2): Place {
    const size = DETAIL.indexOf(detail) as Size;
    return this.#place('things', 'things', size, () => this.#files.get(this.land.sheet[size]) as Pixels);
  }

  /** All that covers a tile, by its ways, and where its picture is. */
  bunches(grows: string, turned: boolean, detail: 1 | 2): { readonly place: Place; readonly bunches: Bunches } {
    const key = `${grows} ${turned} ${detail}`;
    const size = DETAIL.indexOf(detail) as Size;
    const place = this.#place(`bunches ${key}`, 'things', size, () => {
      const made = bunch(this.land, this.land.crops.get(grows)!, turned, this.#files.get(this.land.sheet[size]) as Pixels, detail);
      this.#bunches.set(key, made.bunches);
      return made.pixels;
    });
    return { place, bunches: this.#bunches.get(key)! };
  }

  /** Before a picture of the world: gives it what is new. Tells which shelves have another texture. */
  frame(): ReadonlySet<Shelf> {
    const renewed = new Set([...this.#shelves.values()].filter((shelf) => shelf.isNew));
    for (const shelf of renewed) void shelf.texture;
    if (renewed.size > 0) this.#shown.forEach(({ place }, at) => { if (renewed.has(place.shelf)) this.#changed.add(at + 1); });
    for (const number of this.#changed) {
      const { place, part, detail, ...look } = this.#shown[number - 1]!;
      const frame = part ? { ...part, x: place.x + part.x, y: place.y + part.y } : { x: place.x, y: place.y, width: place.width, height: place.height };
      this.#source.set(number, { ...look, texture: place.shelf.texture, frame, tile: [WIDE * detail, HIGH * detail] });
    }
    this.#changed.clear();
    return renewed;
  }

  /** Has the files brought that nobody needed yet: a deployment may take them away. Their pictures are made when they are needed. */
  rest(): void {
    for (const { files } of this.land.soils.values()) {
      const file = files[this.#size];
      if (this.#files.has(file) || this.#kept.has(file)) continue;
      const kept = this.#source.file(file);
      this.#kept.set(file, kept);
      // Then it is asked for again, and that tells.
      kept.catch(() => this.#kept.delete(file));
    }
  }

  #number(key: string, make: () => Shown): number {
    const known = this.#numbers.get(key);
    if (known !== undefined) return known;
    const number = this.#makes.push(make);
    this.#numbers.set(key, number);
    this.#shown.push(make());
    this.#changed.add(number);
    return number;
  }

  #renew(): void {
    this.#makes.forEach((make, at) => {
      const [now, before] = [make(), this.#shown[at]!];
      if (now.place === before.place) return;
      this.#shown[at] = now;
      this.#changed.add(at + 1);
    });
  }

  /** Puts a picture on a shelf when it is first needed. */
  #place(name: string, group: string, size: Size, make: () => Pixels): Place {
    const key = `${size} ${name}`;
    const known = this.#places.get(key);
    if (known) return known;
    const pixels = make();
    const kind = size === 1 ? '' : group;
    let at = 0;
    let shelf: Shelf | undefined;
    while (!(shelf = this.#shelves.get(`${size} ${kind} ${at}`))?.fits(pixels)) {
      if (shelf) at += 1;
      else this.#shelves.set(`${size} ${kind} ${at}`, new Shelf(SHELF, (all) => this.#source.upload(this.#textures++, all)));
    }
    const place = shelf!.add(pixels);
    this.#places.set(key, place);
    return place;
  }

  #plain(soil: string, look: Look): Shown {
    return { ...look, place: this.#place(`plain ${soil}`, 'old', 1, () => plain([...this.land.soils.get(soil)!.color, 255])), detail: 1 };
  }

  #pixels(soil: string, size: Size): Pixels { return this.#files.get(this.land.soils.get(soil)!.files[size]) as Pixels; }

  /** The best size of a picture that is there. The wanted one is asked for. */
  #there(files: Sizes): Size | undefined {
    const other = this.#size === 0 ? 1 : 0;
    this.#ask(files[this.#size]);
    if (this.#files.get(files[this.#size]) === 'missing') this.#ask(files[other]);
    return ([this.#size, other] as const).find((size) => typeof this.#files.get(files[size]) === 'object');
  }

  #ask(file: string): void {
    if (this.#files.has(file)) return;
    this.#files.set(file, 'loading');
    this.pending += 1;
    (this.#kept.get(file) ?? this.#source.file(file)).then((png) => this.#source.decode(png)).then((pixels) => {
      const soil = [...this.land.soils.values()].find(({ files }) => files.includes(file));
      const detail = DETAIL[(soil?.files ?? this.land.sheet).indexOf(file) as Size]!;
      if (soil && (pixels.width !== WIDE * REPEAT * detail || pixels.height !== HIGH * REPEAT * detail)) throw new Error('it has another size');
      this.#files.set(file, pixels);
    }).catch((error: unknown) => {
      this.#files.set(file, 'missing');
      console.warn(`no picture of ground ${file}:`, error);
    }).finally(() => {
      this.#kept.delete(file);
      this.pending -= 1;
      this.#renew();
    });
  }
}

/** One tile in a colour. */
const plain = (color: readonly number[]): Pixels => ({ width: WIDE, height: HIGH, rgba: Uint8ClampedArray.from({ length: WIDE * HIGH * 4 }, (_, at) => color[at % 4]!) });
