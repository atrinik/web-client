import type { GroundPictureInput, TextureHandle } from '@seraphinastudios/tilewright-render';
import type { Floor, Land, Sizes, Three } from '../world/land.ts';
import { STEPS } from '../world/shades.ts';
import type { Pixels } from './art.ts';
import { edgeFrame, edges, EDGES } from './edges.ts';
import { bunch, grassOf, kept, overgrown, type Bunches } from './grown.ts';
import { repeated } from './pieces.ts';
import { Shelf, type Place } from './shelf.ts';
import { NoRoom } from './store.ts';

/** The sizes of all pictures by the pixels that they have for one of the world. */
const DETAIL = [2, 1] as const;
type Size = 0 | 1;
/** Pixels of the world that a tile is wide and high. */
const [WIDE, HIGH] = [48, 24] as const;
/** Tiles after which a picture repeats, across and down. */
const REPEAT = 8;
/** After so long no other picture is painted before the next one of the world. One by itself may take longer. */
const PAINT_MS = 5;
/** What was painted shows after so long at the latest. */
const TOGETHER_MS = 250;
/** After how long pictures that found no room are tried again. */
export const ROOM_MS = 10_000;
/** Above so many bytes, textures of ground that is nowhere in the world are given back, down to the second number. */
const [MOST, LEFT] = [32 * 1024 * 1024, 24 * 1024 * 1024] as const;
/** How often it is looked for them, and how long nobody needed them before they go. */
const [LOOK_MS, REST_MS] = [2000, 5000] as const;
/** For so long at least no ground may have shown a texture that is given back to make room for others: who changes the zoom may change it back. */
const UNSEEN_MS = 2000;
/** A file that did not come is asked for again after so long, and so many times in all. */
export const [AGAIN_MS, TRIES] = [30_000, 4] as const;
/** The most bytes of a picture, a little less than what the renderer takes. */
const LARGEST = 15 * 1024 * 1024;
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
  /** Takes a texture away. */
  remove(texture: TextureHandle): void;
  /** Gives a picture to the world. */
  set(number: number, picture: GroundPictureInput): void;
}

type Look = Pick<GroundPictureInput, 'tint' | 'mirrored'>;
/** What a ground picture shows: a place on a shelf, or a part of it. What lies `over` a floor shows that where it is clear. */
interface Shown extends Look { readonly place: Place; readonly over?: true; readonly part?: { readonly x: number; readonly y: number; readonly width: number; readonly height: number }; readonly detail: number }

/** Gives the renderer the pictures of ground, each when it is first needed. Until it is there, the ground has its plain colour. */
export class Soils {
  readonly land: Land;
  readonly #source: Source;
  /** Files that came before anybody needed them. */
  readonly #kept = new Map<string, Promise<Blob>>();
  readonly #near = new Set<string>();
  #isResting = false;
  readonly #files = new Map<string, Pixels | 'loading' | { readonly missingSince: number }>();
  readonly #tries = new Map<string, number>();
  readonly #numbers = new Map<string, number>();
  /** All numbers that were given for a floor. */
  readonly #floors = new Map<string, Set<number>>();
  /** By number less 1: how each is made, for a size of which the files are there, and what it shows. */
  readonly #makes: (() => Shown)[] = [];
  readonly #shown: Shown[] = [];
  /** What the world shows by number, until it can show the above. */
  readonly #seen = new Map<number, Shown>();
  /** Those that show something new. */
  readonly #changed = new Set<number>();
  readonly #places = new Map<string, Place>();
  readonly #bunches = new Map<string, Bunches>();
  /** From far away all ground but old floors shares textures, as very many tiles show. The large pictures are apart, for each soil and for what grows. */
  readonly #shelves = new Map<string, Shelf>();
  #textures = FIRST;
  #size: Size = 0;
  #loading = 0;
  /** What is to be painted, by the names of the places. */
  readonly #queue = new Map<string, () => void>();
  /** Whether something was painted that does not show yet, and when that was so last. */
  #isPainted = false;
  #paintedAt = -Infinity;
  /** Shelves with pictures that are needed and not in their textures. */
  readonly #needed = new Set<Shelf>();
  /** Those for whose textures there was no room, and when that is tried again. */
  readonly #refused = new Set<Shelf>();
  #again = 0;
  /** What shows instead of a floor and of what lies over one, if they never had a texture. They are there from the start, when there is room. */
  readonly #spare: GroundPictureInput;
  readonly #clear: GroundPictureInput;
  /** When the world last had something of those shelves that may go: the large pictures of a soil, and old floors. What grows and all small pictures stay. */
  readonly #neededAt = new Map<Shelf, number>();
  #lookedAt = -Infinity;
  /** The shelves that ground shows, and since when it does not show the others. */
  #used = new Set<Shelf>();
  readonly #unusedAt = new Map<Shelf, number>();
  /** Shelves with plants, of which the world has some. */
  readonly #planted = new Set<Shelf>();
  /** Numbers whose pictures were given back. */
  readonly #asleep = new Set<number>();
  /** Textures that others have replaced since the last picture of the world. */
  readonly #old: TextureHandle[] = [];

  constructor(land: Land, source: Source) {
    [this.land, this.#source] = [land, source];
    [this.#spare, this.#clear] = [[90, 90, 90, 255], [0, 0, 0, 0]].map((color) => ({ texture: source.upload(this.#textures++, plain(color)), frame: { x: 0, y: 0, width: WIDE, height: HIGH }, tile: [WIDE, HIGH] })) as unknown as [GroundPictureInput, GroundPictureInput];
  }

  /** The bytes of all textures here. */
  get bytes(): number { return [...this.#shelves.values()].reduce((sum, shelf) => sum + shelf.bytes, 0); }

  /** Whether it is time to `keep` only what the world needs. */
  isCrowded(now = performance.now()): boolean { return now - this.#lookedAt >= LOOK_MS && this.bytes > LEFT; }

  /**
   * Gives back textures if there are too many: those whose pictures are not among these numbers, which are all that the world has, the longest
   * unneeded ones first. Whoever asks for such a number again brings its picture back.
   */
  keep(numbers: Iterable<number>, now = performance.now()): void {
    this.#lookedAt = now;
    for (const number of numbers) for (const shows of [this.#shown[number - 1], this.#seen.get(number)]) {
      const shelf = shows?.place.shelf;
      if (shelf && this.#neededAt.has(shelf)) this.#neededAt.set(shelf, now);
    }
    let { bytes } = this;
    if (bytes <= MOST) return;
    for (const [shelf, neededAt] of [...this.#neededAt].sort(([, one], [, other]) => one - other)) {
      if (bytes <= LEFT || now - neededAt < REST_MS) break;
      bytes -= shelf.bytes;
      this.#drop(shelf);
    }
  }

  /**
   * Gives back so many bytes at once, if it can, and tells how many: textures that no ground shows or waits for, the longest unseen ones first.
   * These are of the size before a change of the zoom, as ground that was left behind keeps its number until `keep`.
   */
  relieve(bytes: number, now = performance.now()): number {
    let given = 0;
    const wanted = this.#wanted();
    for (const [shelf, since] of this.#unusedAt) {
      if (given >= bytes || now - since < UNSEEN_MS) break;
      if (wanted.has(shelf)) continue;
      given += shelf.bytes;
      this.#drop(shelf);
      // Nothing shows it, so it does not have to stay until the next picture of the world.
      this.#source.remove(this.#old.pop()!);
    }
    return given;
  }

  /** The shelves of all that ground is to show, and of plants. */
  #wanted(): Set<Shelf> {
    return new Set([...this.#planted, ...this.#shown.filter((_, at) => !this.#asleep.has(at + 1)).map(({ place }) => place.shelf)]);
  }

  /** Notes what ground shows no longer. */
  #look(now: number): void {
    const used = new Set([...this.#seen.values()].map(({ place }) => place.shelf));
    for (const shelf of this.#used) if (!used.has(shelf)) this.#unusedAt.set(shelf, now);
    for (const shelf of used) this.#unusedAt.delete(shelf);
    this.#used = used;
  }

  #drop(shelf: Shelf): void {
    if (shelf.bytes > 0) this.#old.push(shelf.texture);
    for (const set of [this.#needed, this.#refused, this.#neededAt, this.#used, this.#unusedAt, this.#planted]) set.delete(shelf);
    for (const [key, each] of this.#shelves) if (each === shelf) this.#shelves.delete(key);
    for (const [key, place] of this.#places) if (place.shelf === shelf) this.#places.delete(key);
    for (const [number, { place }] of this.#seen) if (place.shelf === shelf) {
      this.#seen.delete(number);
      this.#changed.add(number);
    }
    this.#shown.forEach(({ place, over }, at) => {
      if (place.shelf !== shelf || this.#asleep.has(at + 1)) return;
      this.#asleep.add(at + 1);
      this.#changed.delete(at + 1);
      this.#seen.delete(at + 1);
      this.#source.set(at + 1, over ? this.#clear : this.#spare);
    });
  }

  /** How many are on their way or to be painted. */
  get pending(): number { return this.#loading + this.#queue.size; }

  /** Whether the full size is wanted; the other one shows until it is there. */
  get fine(): boolean { return this.#size === 0; }
  set fine(fine: boolean) {
    const size = fine ? 0 : 1;
    if (size === this.#size) return;
    this.#size = size;
    // What comes near from now on is brought in the new size. What is there already shows until its other size is painted.
    this.#near.clear();
    // What is still needed is asked for again in the new size.
    this.#queue.clear();
    this.#renew();
  }

  /** The numbers that `floor` gave for a floor so far. */
  of(floor: Floor): Iterable<number> { return this.#floors.get(nameOf(floor)) ?? []; }

  /** The number of the ground picture for a floor; `shade` is that of grass, up to `STEPS`. */
  floor(floor: Floor, shade = 0): number {
    const { soil, turned, grows } = floor;
    const tint = tinted(floor.tint, shade);
    const crop = grows === undefined ? undefined : this.land.crops.get(grows)!;
    const covers = crop !== undefined && crop.way !== 'chance';
    const look: Look = { ...(tint && { tint }), ...(turned && { mirrored: true }) };
    const number = this.#number(`${soil} ${tint} ${turned} ${covers ? grows : ''}`, () => {
      // It comes along, as nothing stands there without it.
      if (crop) this.#there(this.land.sheet);
      const size = this.#there(this.land.soils.get(soil)!.files);
      if (size === undefined) return this.#plain(soil, look);
      const own = covers ? this.#best(`${soil} ${floor.tint} ${turned} with ${grows}`, soil, (each) => this.#has(this.land.soils.get(soil)!.files[each]) && this.#has(this.land.sheet[each]),
        (each) => overgrown(this.land, crop!, floor, this.#pixels(soil, each), this.#sheet(each), DETAIL[each])) : undefined;
      if (own) return { ...(shade > 0 && { tint: shadeOf(shade) }), place: own.place, detail: DETAIL[own.size] };
      return { ...look, place: this.#place(soil, soil, size, () => this.#pixels(soil, size)), detail: DETAIL[size] };
    });
    const name = nameOf(floor);
    this.#floors.set(name, (this.#floors.get(name) ?? new Set()).add(number));
    return number;
  }

  /** The same for what covers a floor and is no grass, such as blossoms, which have no shade; nothing if there is nothing like that. */
  kept(floor: Floor): number | undefined {
    const crop = floor.grows === undefined ? undefined : this.land.crops.get(floor.grows)!;
    if (!crop || crop.way === 'chance' || crop.mix.every(([thing]) => grassOf(thing) === 'all')) return undefined;
    return this.#number(`${floor.soil} ${floor.turned} without ${floor.grows}`, () => {
      const { files } = this.land.soils.get(floor.soil)!;
      this.#there(this.land.sheet);
      const own = this.#best(`${floor.soil} ${floor.turned} without ${floor.grows}`, floor.soil, (each) => this.#has(files[each]) && this.#has(this.land.sheet[each]),
        (each) => overgrown(this.land, crop, floor, this.#pixels(floor.soil, each), kept(this.land, this.#sheet(each), DETAIL[each]), DETAIL[each], true));
      return own ? { place: own.place, over: true, detail: DETAIL[own.size] } : { place: this.#place('nothing', PLAIN, 1, () => plain([0, 0, 0, 0])), over: true, detail: 1 };
    });
  }

  /** The same for a floor that keeps its old picture, which is that of one tile. */
  old(face: number, pixels: Pixels): number {
    return this.#number(`old ${face}`, () => ({ place: this.#place(`old ${face}`, OLD_FLOORS, 1, () => repeated(pixels, OLD)), detail: 1 }));
  }

  /** The number of an old floor, if it was asked for before. */
  known(face: number): number | undefined { return this.#numbers.get(`old ${face}`); }

  /** The same for an edge of ground on a tile; `way` says which corners of that it covers. */
  edge({ soil, tint: own }: Floor, way: number, x: number, y: number, shade = 0): number {
    const tint = tinted(own, shade);
    return this.#number(`${soil} ${tint} edge ${way} ${edgeFrame(x, y, 1).x}`, () => {
      const { files } = this.land.soils.get(soil)!;
      this.#there(files);
      const own = this.#best(`edge ${way} of ${soil}`, soil, (each) => this.#has(files[each]), (each) => edges(this.#pixels(soil, each), DETAIL[each], soil === 'grass', way));
      if (!own) return { place: this.#place('nothing', PLAIN, 1, () => plain([0, 0, 0, 0])), over: true, detail: 1 };
      return { over: true, ...(tint && { tint }), place: own.place, part: edgeFrame(x, y, DETAIL[own.size]), detail: DETAIL[own.size] };
    });
  }

  /** The size in which things grow now, by its pixels for one of the world; nothing until their sheet is there. */
  get detail(): 1 | 2 | undefined {
    const size = this.#there(this.land.sheet);
    return size === undefined ? undefined : DETAIL[size];
  }

  /** The sheet with the single things, or with what of them is no grass. */
  things(detail: 1 | 2, isKept = false): Place {
    const size = DETAIL.indexOf(detail) as Size;
    return this.#plant(isKept ? this.#place('things without grass', 'things', size, () => kept(this.land, this.#sheet(size), detail)) : this.#place('things', 'things', size, () => this.#sheet(size)));
  }

  /** All that covers a tile, by its ways, and where its picture is. */
  bunches(grows: string, turned: boolean, detail: 1 | 2, isKept = false): { readonly place: Place; readonly bunches: Bunches } {
    const key = `${grows} ${turned} ${detail} ${isKept}`;
    const size = DETAIL.indexOf(detail) as Size;
    const place = this.#place(`bunches ${key}`, 'things', size, () => {
      const made = bunch(this.land, this.land.crops.get(grows)!, turned, isKept ? kept(this.land, this.#sheet(size), detail) : this.#sheet(size), detail);
      this.#bunches.set(key, made.bunches);
      return made.pixels;
    });
    return { place: this.#plant(place), bunches: this.#bunches.get(key)! };
  }

  /** Before a picture of the world: gives it what is new, and paints for a time. Tells which shelves have another texture. */
  frame(limit = PAINT_MS): ReadonlySet<Shelf> {
    const since = performance.now();
    for (const [name, paint] of this.#queue) {
      this.#queue.delete(name);
      paint();
      this.#isPainted = true;
      if (performance.now() - since > limit) break;
    }
    // Several come together, as for each time a whole shelf is uploaded.
    if (this.#isPainted && (this.#queue.size === 0 || since - this.#paintedAt > TOGETHER_MS)) {
      [this.#isPainted, this.#paintedAt] = [false, since];
      this.#renew();
    }
    if (this.#refused.size > 0 && since > this.#again) this.#refused.clear();
    const renewed = new Set<Shelf>();
    for (const shelf of this.#needed) if (!this.#refused.has(shelf)) try {
      const old = shelf.renew();
      if (old) this.#old.push(old);
      renewed.add(shelf);
      this.#needed.delete(shelf);
    } catch (error) {
      if (!(error instanceof NoRoom)) throw error;
      // The game goes on without these pictures.
      if (this.#refused.size === 0) this.#again = since + (this.#unusedAt.size > 0 ? UNSEEN_MS : ROOM_MS);
      this.#refused.add(shelf);
      console.warn('no room for pictures of ground:', error);
    }
    if (renewed.size > 0) this.#shown.forEach(({ place }, at) => { if (renewed.has(place.shelf) || renewed.has(this.#seen.get(at + 1)?.place.shelf!)) this.#changed.add(at + 1); });
    for (const number of this.#changed) {
      const wanted = this.#shown[number - 1]!;
      const shows = [wanted, this.#seen.get(number)].find((each) => each?.place.shelf.shows(each.place));
      if (!shows) {
        this.#source.set(number, wanted.over ? this.#clear : this.#spare);
        continue;
      }
      this.#seen.set(number, shows);
      const { place, part, detail, over, ...look } = shows;
      const frame = part ? { ...part, x: place.x + part.x, y: place.y + part.y } : { x: place.x, y: place.y, width: place.width, height: place.height };
      this.#source.set(number, { ...look, texture: place.shelf.texture, frame, tile: [WIDE * detail, HIGH * detail] });
    }
    if (this.#changed.size > 0) this.#look(since);
    this.#changed.clear();
    return renewed;
  }

  /** The picture of a soil for others who paint with it, nothing until it is there, and null if it did not come. */
  pixels(soil: string, detail: 1 | 2): Pixels | null | undefined {
    const file = this.land.soils.get(soil)?.files[DETAIL.indexOf(detail) as Size];
    if (file === undefined) return null;
    this.#ask(file);
    return this.#has(file) ? this.#files.get(file) as Pixels : this.#isMissing(file) ? null : undefined;
  }

  /** After a picture of the world: what it no longer shows can go. */
  drawn(): void { for (const old of this.#old.splice(0)) this.#source.remove(old); }

  /** Some of this soil is on the maps that are loaded, though perhaps not in sight. */
  near(soil: string): void {
    if (this.#near.has(soil)) return;
    this.#near.add(soil);
    if (this.#isResting) this.#bring(soil);
  }

  /** From now on, has the files brought of what is near, so that they are there when it comes into sight. Their pictures are made when they are needed. */
  rest(): void {
    this.#isResting = true;
    for (const soil of this.#near) this.#bring(soil);
  }

  #bring(soil: string): void {
    const file = this.land.soils.get(soil)!.files[this.#size];
    if (this.#files.has(file) || this.#kept.has(file)) return;
    const kept = this.#source.file(file);
    this.#kept.set(file, kept);
    // Then it is asked for again, and that tells.
    kept.catch(() => this.#kept.delete(file));
  }

  #number(key: string, make: () => Shown): number {
    const known = this.#numbers.get(key);
    if (known !== undefined) {
      if (this.#asleep.delete(known)) {
        this.#shown[known - 1] = make();
        this.#need(this.#shown[known - 1]!.place);
        this.#changed.add(known);
      }
      return known;
    }
    const number = this.#makes.push(make);
    this.#numbers.set(key, number);
    const shown = make();
    this.#shown.push(shown);
    this.#need(shown.place);
    this.#changed.add(number);
    return number;
  }

  #renew(): void {
    this.#makes.forEach((make, at) => {
      if (this.#asleep.has(at + 1)) return;
      const [now, before] = [make(), this.#shown[at]!];
      if (now.place === before.place) return;
      this.#shown[at] = now;
      this.#need(now.place);
      this.#changed.add(at + 1);
    });
    // What had no room before the zoom changed is not to take it from others later: nothing would show it.
    const wanted = this.#wanted();
    for (const shelf of this.#needed) if (!wanted.has(shelf)) for (const set of [this.#needed, this.#refused]) set.delete(shelf);
  }

  #plant(place: Place): Place {
    this.#planted.add(place.shelf);
    return this.#need(place);
  }

  #need(place: Place): Place {
    if (!place.shelf.shows(place)) this.#needed.add(place.shelf);
    return place;
  }

  /** The place of a picture that takes a while, in the wanted size or else in the other one, if that is painted already. */
  #best(name: string, group: string, isReady: (size: Size) => boolean, make: (size: Size) => Pixels): { readonly place: Place; readonly size: Size } | undefined {
    let isAsked = false;
    for (const size of [this.#size, this.#size === 0 ? 1 : 0] as const) {
      if (!isReady(size)) continue;
      const place = isAsked ? this.#places.get(`${size} ${name}`) : this.#painted(name, group, size, () => make(size));
      if (place) return { place, size };
      isAsked = true;
    }
    return undefined;
  }

  /** The place of a picture that takes a while; nothing until it is painted. */
  #painted(name: string, group: string, size: Size, make: () => Pixels): Place | undefined {
    const key = `${size} ${name}`;
    const known = this.#places.get(key);
    if (!known) this.#queue.set(key, () => this.#place(name, group, size, make));
    return known;
  }

  /** Puts a picture on a shelf when it is first needed. */
  #place(name: string, group: string, size: Size, make: () => Pixels): Place {
    const key = `${size} ${name}`;
    const known = this.#places.get(key);
    if (known) return known;
    const pixels = make();
    const kind = size === 1 && group !== OLD_FLOORS && group !== PLAIN ? '' : group;
    let at = 0;
    let shelf: Shelf | undefined;
    while (!(shelf = this.#shelves.get(`${size} ${kind} ${at}`))?.fits(pixels)) {
      if (shelf) at += 1;
      else {
        const made = new Shelf(SHELF, (all) => this.#source.upload(this.#textures++, all), group === OLD_FLOORS ? OLD_BYTES : undefined);
        this.#shelves.set(`${size} ${kind} ${at}`, made);
        if (kind !== '' && kind !== 'things' && kind !== PLAIN) this.#neededAt.set(made, performance.now());
      }
    }
    const place = shelf!.add(pixels);
    this.#places.set(key, place);
    return place;
  }

  #plain(soil: string, look: Look): Shown {
    return { ...look, place: this.#place(`plain ${soil}`, PLAIN, 1, () => plain([...this.land.soils.get(soil)!.color, 255])), detail: 1 };
  }

  #pixels(soil: string, size: Size): Pixels { return this.#files.get(this.land.soils.get(soil)!.files[size]) as Pixels; }

  #sheet(size: Size): Pixels { return this.#files.get(this.land.sheet[size]) as Pixels; }

  /** The best size of a picture that is there. The wanted one is asked for. */
  #there(files: Sizes): Size | undefined {
    const other = this.#size === 0 ? 1 : 0;
    this.#ask(files[this.#size]);
    if (this.#isMissing(files[this.#size])) this.#ask(files[other]);
    return ([this.#size, other] as const).find((size) => this.#has(files[size]));
  }

  #has(file: string): boolean { return typeof this.#files.get(file) === 'object' && !this.#isMissing(file); }

  #isMissing(file: string): boolean {
    const found = this.#files.get(file);
    return typeof found === 'object' && 'missingSince' in found;
  }

  #ask(file: string): void {
    const found = this.#files.get(file);
    if (found !== undefined && !(typeof found === 'object' && 'missingSince' in found && performance.now() - found.missingSince > AGAIN_MS && this.#tries.get(file)! < TRIES)) return;
    this.#tries.set(file, (this.#tries.get(file) ?? 0) + 1);
    this.#files.set(file, 'loading');
    this.#loading += 1;
    // What was brought before anybody needed it may have failed.
    (this.#kept.get(file)?.catch(() => this.#source.file(file)) ?? this.#source.file(file)).then((png) => this.#source.decode(png)).then((pixels) => {
      const soil = [...this.land.soils.values()].find(({ files }) => files.includes(file));
      const detail = DETAIL[(soil?.files ?? this.land.sheet).indexOf(file) as Size]!;
      if (soil && (pixels.width !== WIDE * REPEAT * detail || pixels.height !== HIGH * REPEAT * detail)) throw new Error('it has another size');
      if (pixels.width * pixels.height * 4 > LARGEST) throw new Error('it is too large');
      const at = this.land.sheet.indexOf(file) as Size | -1;
      if (at >= 0 && [...this.land.things.values()].some(({ variants }) => variants.some((sizes) => sizes[at as Size][0] + sizes[at as Size][2] > pixels.width || sizes[at as Size][1] + sizes[at as Size][3] > pixels.height))) throw new Error('things reach over its sides');
      this.#files.set(file, pixels);
    }).catch((error: unknown) => {
      this.#files.set(file, { missingSince: performance.now() });
      console.warn(`no picture of ground ${file}:`, error);
    }).finally(() => {
      this.#kept.delete(file);
      this.#loading -= 1;
      this.#renew();
    });
  }
}

/** What makes fresh grass dull. */
const DULL = [1 / 1.12, 1 / 1.38, 1 / 1.1] as const;
export const shadeOf = (shade: number): Three => DULL.map((factor) => 1 + (factor - 1) * shade / STEPS) as unknown as Three;
export const tinted = (tint: Three | undefined, shade: number): Three | undefined => (shade === 0 ? tint : shadeOf(shade).map((factor, at) => factor * (tint?.[at] ?? 1)) as unknown as Three);
/** The picture of an old floor has so many tiles each way. The renderer draws a tile in parts where its picture begins anew, and with a single one that is everywhere. */
const OLD = 4;
/** Single colours, which any size may show for a while. They are apart, so that they never hold on to a texture of the other size. */
const PLAIN = 'plain';
/** They come one by one, and all of their shelf is uploaded for each: so it is a small one of their own. */
const [OLD_FLOORS, OLD_BYTES] = ['old floors', 2 * 1024 * 1024] as const;

const nameOf = ({ soil, tint, turned, grows }: Floor): string => `${soil} ${tint} ${turned} ${grows}`;

/** One tile in a colour. */
const plain = (color: readonly number[]): Pixels => ({ width: WIDE, height: HIGH, rgba: Uint8ClampedArray.from({ length: WIDE * HIGH * 4 }, (_, at) => color[at % 4]!) });
