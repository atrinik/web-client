import type { GroundPictureInput, TextureHandle } from '@seraphinastudios/tilewright-render';
import type { Pixels } from './art.ts';
import { paintsOf, shore, waterName, WATERS, type Kind, type Shore } from './shore.ts';
import type { Answer, Order } from './shore-worker.ts';
import { AGAIN_MS, ROOM_MS, TRIES, type Source } from './soils.ts';
import { NoRoom } from './store.ts';
import type { WaterList } from '../world/land.ts';

export interface WaterSource extends Source {
  /** Takes a picture from the world. */
  unset(number: number): void;
  /** The picture of a soil; nothing until it is there, and null if it did not come. */
  soil(name: string, detail: Detail): Pixels | null | undefined;
}

const [WIDE, HIGH, REPEAT] = [48, 24, 8] as const;
const DEPTHS = [1, 2, 3] as const;
const [MOMENTS, MOMENT_MS, RING_MS] = [8, 170, 90] as const;
/** The numbers of the textures and of the pictures of ground begin here; those of `Soils` are lower. The world has 65,536 for ground. */
const [FIRST, NUMBERS] = [900_000, 1 << 15] as const;
/** Tiles of a sheet: across, and rows for each size, for about a MiB. A sheet is uploaded again for each part that comes. */
const [ACROSS, ROWS] = [16, { 1: 12, 2: 4 }] as const;
/** Painted tiles wait so long for others before they show. */
const TOGETHER_MS = 80;
/** The most bytes for all sheets. Shores beyond that stay plain water. */
const MOST = 24 * 1024 * 1024;

type Detail = 1 | 2;
interface Sheet { readonly detail: Detail; readonly pixels: Pixels; texture?: TextureHandle; /** Places that nobody has. */ readonly free: number[]; /** The place of each number. */ readonly shown: Map<number, number>; isNew: boolean }
/** A painted tile that some of the world shows. Its numbers stay the same in all sizes. */
export interface Painting { readonly tile: Shore; readonly water: number; readonly land?: number; /** Whether it is there in any size. */ readonly isReady: boolean }
interface Entry extends Painting { isReady: boolean; readonly key: string; uses: number; /** Whether a picture that it needs did not come. */ lacks: boolean; readonly asked: Set<Detail>; /** Where it is painted, both of its parts together. */ readonly on: Map<Detail, Sheet> }

/** Gives the renderer the pictures of water. Tiles at a shore are painted in a worker, or here between pictures of the world if there is none. */
export class Waters {
  readonly #list: WaterList;
  readonly #source: WaterSource;
  #worker: Worker | undefined;
  readonly #files = new Map<string, Pixels | 'loading' | { readonly missingSince: number }>();
  readonly #tries = new Map<string, number>();
  readonly #open = new Map<number, { readonly kind: Kind; readonly depth: number; shows: string }>();
  readonly #numbers = new Map<string, number>();
  /** The textures of open water, with all depths of a kind one below the other. */
  readonly #whole = new Map<string, TextureHandle>();
  /** They show once all are there. */
  readonly #moments: TextureHandle[] = [];
  /** Whether the worker was asked for the waves. */
  #isWaving = false;
  /** The mean colours of all water. They are there from the start, when there is room. */
  readonly #plain: TextureHandle;
  /** The pictures that the worker has. */
  readonly #sent = new Set<string>();
  readonly #entries = new Map<string, Entry>();
  readonly #owners = new Map<number, Entry>();
  readonly #waiting = new Set<Entry>();
  /** Those for which the sheets had no place. Each place that is given back lets one of them try again. */
  readonly #left = new Set<Entry>();
  readonly #jobs = new Map<number, { readonly entry: Entry; readonly detail: Detail }>();
  /** What there is to paint here, as the worker does not work. */
  readonly #own: number[] = [];
  readonly #painted: { readonly entry: Entry; readonly detail: Detail; readonly water: Pixels; readonly land?: Pixels }[] = [];
  readonly #arrived: { readonly at: number; readonly pixels: Pixels }[] = [];
  #paintedAt = -Infinity;
  readonly #sheets = new Set<Sheet>();
  /** Textures that the next picture of the world no longer shows, and those that the one after it does not. */
  #old: TextureHandle[] = [];
  #dying: TextureHandle[] = [];
  readonly #gone: number[] = [];
  readonly #free: number[] = [];
  #next = NUMBERS;
  #textures = FIRST;
  /** Numbers of textures that are gone. A walk along a shore needs a new one with every step. */
  readonly #freeTextures: number[] = [];
  #job = 0;
  /** Until when nothing of so many bytes or more is uploaded, as there was no room. */
  #refused = { until: -Infinity, bytes: 0 };
  #detail: Detail = 2;
  #bytes = 0;

  constructor(list: WaterList, source: WaterSource, worker: () => Worker = () => new Worker(new URL('./shore-worker.ts', import.meta.url), { type: 'module' })) {
    [this.#list, this.#source] = [list, source];
    const colors = WATERS.flatMap((kind) => list.kinds[kind].map(({ color }) => color));
    const rgba = new Uint8ClampedArray(WIDE * HIGH * colors.length * 4);
    for (let at = 0; at < rgba.length; at += 4) rgba.set([...colors[Math.floor(at / (WIDE * HIGH * 4))]!, 255], at);
    this.#plain = this.#upload({ width: WIDE, height: HIGH * colors.length, rgba });
    try {
      this.#worker = worker();
    } catch (error) {
      console.warn('no worker for shores:', error);
      return;
    }
    this.#worker.onerror = ({ message }) => { this.#manage(message); };
    this.#worker.onmessageerror = () => { this.#manage('an answer was no answer'); };
    this.#worker.onmessage = ({ data }: MessageEvent<Answer>) => {
      if ('moment' in data) this.#arrived.push({ at: data.moment, pixels: data.pixels });
      else for (const { job, ...painted } of data.tiles) {
        const asked = this.#jobs.get(job);
        this.#jobs.delete(job);
        if (asked && this.#entries.get(asked.entry.key) === asked.entry) this.#painted.push({ ...asked, ...painted });
      }
    };
  }

  /** The worker's file may be gone after an update of the page. What it was asked for is painted here from now on. */
  #manage(message: string): void {
    if (!this.#worker) return;
    console.warn('the worker for shores has failed:', message);
    this.#worker.onmessage = null;
    this.#worker.terminate();
    this.#worker = undefined;
    this.#own.push(...this.#jobs.keys());
  }

  get pending(): number { return [...this.#files.values()].filter((file) => file === 'loading').length + [...this.#waiting].filter(({ lacks }) => !lacks).length + this.#jobs.size + this.#painted.length; }

  get fine(): boolean { return this.#detail === 2; }
  set fine(fine: boolean) {
    const detail = fine ? 2 : 1;
    if (detail === this.#detail) return;
    this.#detail = detail;
    this.#waiting.clear();
    this.#left.clear();
    for (const entry of this.#entries.values()) this.#want(entry);
  }

  /** The number of the picture for water without anything beside it. */
  open(kind: Kind, depth: number): number {
    const name = waterName(kind, depth);
    let number = this.#numbers.get(name);
    if (number === undefined) {
      this.#numbers.set(name, (number = this.#number()));
      this.#open.set(number, { kind, depth, shows: '' });
      this.#show(number, 0);
    }
    return number;
  }

  #ring: { readonly number: number; readonly texture: TextureHandle; at: number } | undefined;
  /** The number of the picture with the rings that rain makes; nothing until it is there. */
  get rings(): number | undefined {
    if (this.#ring) return this.#ring.number;
    const pixels = this.#file(this.#list.rings);
    const texture = pixels && this.#large(pixels);
    if (!texture) return undefined;
    this.#ring = { number: this.#number(), texture, at: -1 };
    this.#rain(0);
    return this.#ring.number;
  }

  #rain(clock: number): void {
    const at = Math.floor(clock / RING_MS) % MOMENTS;
    if (!this.#ring || this.#ring.at === at) return;
    this.#ring.at = at;
    const [width, height] = [WIDE * REPEAT, HIGH * REPEAT];
    this.#source.set(this.#ring.number, { texture: this.#ring.texture, frame: { x: 0, y: at * height, width, height }, tile: [WIDE, HIGH] });
  }

  /** The painting for a tile, which has to be given back. */
  take(tile: Shore): Painting {
    const key = JSON.stringify(tile);
    let entry = this.#entries.get(key);
    if (!entry) {
      entry = { tile, key, water: this.#number(), ...(tile.around.some(({ is }) => is === 'ground') && { land: this.#number() }), isReady: false, lacks: false, uses: 0, asked: new Set(), on: new Map() };
      this.#entries.set(key, entry);
      this.#owners.set(entry.water, entry);
      if (entry.land !== undefined) this.#owners.set(entry.land, entry);
      this.#want(entry);
    }
    entry.uses += 1;
    return entry;
  }

  give(painting: Painting): void {
    const entry = painting as Entry;
    entry.uses -= 1;
    if (entry.uses > 0) return;
    this.#entries.delete(entry.key);
    this.#waiting.delete(entry);
    this.#left.delete(entry);
    const numbers = [entry.water, entry.land].filter((number) => number !== undefined);
    for (const number of numbers) {
      this.#owners.delete(number);
      if (entry.isReady) this.#gone.push(number);
      else this.#free.push(number);
    }
    for (const sheet of entry.on.values()) {
      // The texture has the old picture in these places until it is uploaded again, and then nothing shows that.
      for (const number of numbers) if (sheet.shown.has(number)) {
        sheet.free.push(sheet.shown.get(number)!);
        sheet.shown.delete(number);
        const [next] = this.#left;
        if (next) {
          this.#left.delete(next);
          this.#want(next);
        }
      }
      if (sheet.shown.size > 0) continue;
      this.#sheets.delete(sheet);
      this.#bytes -= sheet.pixels.rgba.length;
      if (sheet.texture) this.#dying.push(sheet.texture);
    }
  }

  /** Before a picture of the world: gives it what is new. Tells whether paintings are ready that were not. */
  frame(clock: number, limit = 0): boolean {
    const since = performance.now();
    for (let next = this.#arrived[0]; next; next = performance.now() - since < limit ? this.#arrived[0] : undefined) {
      const texture = this.#large(next.pixels);
      // It waits for room.
      if (!texture) break;
      this.#moments[next.at] = texture;
      this.#arrived.shift();
    }
    for (const number of this.#open.keys()) this.#show(number, clock);
    this.#rain(clock);
    this.#order();
    this.#work(limit);
    const isLate = [...this.#sheets].some(({ isNew, pixels }) => isNew && !this.#isFull(pixels.rgba.length));
    if ((this.#painted.length === 0 && !isLate) || (this.#jobs.size > 0 && since - this.#paintedAt < TOGETHER_MS)) return false;
    this.#paintedAt = since;
    this.#put();
    return true;
  }

  /** After a picture of the world: what it no longer shows can go. */
  drawn(): void {
    for (const old of this.#old) {
      this.#source.remove(old);
      this.#freeTextures.push(old.id);
    }
    [this.#old, this.#dying] = [this.#dying, []];
    for (const number of this.#gone.splice(0)) {
      this.#source.unset(number);
      this.#free.push(number);
    }
  }

  stop(): void { this.#worker?.terminate(); }

  #upload(pixels: Pixels): TextureHandle { return this.#source.upload(this.#freeTextures.pop() ?? this.#textures++, pixels); }

  #isFull(bytes: number): boolean { return bytes >= this.#refused.bytes && performance.now() < this.#refused.until; }

  /** Without room for it there is none, and the water has another picture that is there. */
  #large(pixels: Pixels): TextureHandle | undefined {
    if (this.#isFull(pixels.rgba.length)) return undefined;
    try {
      return this.#upload(pixels);
    } catch (error) {
      if (!(error instanceof NoRoom)) throw error;
      this.#refused = { until: performance.now() + ROOM_MS, bytes: pixels.rgba.length };
      console.warn('no room for a picture of water:', error);
      return undefined;
    }
  }

  /** Paints what the worker does not: one tile for each picture of the world, and more as long as there is time. */
  #work(limit: number): void {
    const since = performance.now();
    // The latest are nearest to where the player is now.
    for (let job = this.#own.pop(); job !== undefined; job = this.#own.pop()) {
      const { entry, detail } = this.#jobs.get(job)!;
      this.#jobs.delete(job);
      if (this.#entries.get(entry.key) !== entry) continue;
      const paints = new Map([...paintsOf(entry.tile)].map((name) => [name, this.#picture(name, detail)]));
      if ([...paints.values()].every((each) => each)) this.#painted.push({ entry, detail, ...shore(entry.tile, detail, paints as ReadonlyMap<string, Pixels>) });
      if (performance.now() - since >= limit) return;
    }
  }

  #number(): number { return this.#free.pop() ?? this.#next++; }

  /** Shows the best picture of open water that is there. */
  #show(number: number, clock: number): void {
    const open = this.#open.get(number)!;
    const { kind, depth, shows } = open;
    const at = this.fine && kind === 'lively' ? Math.floor(clock / MOMENT_MS) % MOMENTS : 0;
    const wanted = this.#detail;
    // Between two moments there is nothing to do.
    if (shows === `${wanted} ${at}`) return;
    const other = wanted === 1 ? 2 : 1;
    const moment = this.fine && kind === 'lively' && this.#moments.length === MOMENTS ? this.#moments[at] : undefined;
    const [detail, texture, name] = moment ? [wanted, moment, `${wanted} ${at}`] as const
      : this.#wholeOf(kind, wanted) ? [wanted, this.#wholeOf(kind, wanted)!, kind === 'lively' && this.fine ? `${wanted} still` : `${wanted} ${at}`] as const
      : this.#whole.has(`${kind} ${other}`) ? [other, this.#whole.get(`${kind} ${other}`)!, 'other'] as const : [1, this.#plain, 'plain'] as const;
    if (shows === name) return;
    open.shows = name;
    const [wide, high] = [WIDE * detail, HIGH * detail];
    this.#source.set(number, name === 'plain' ? { texture, frame: { x: 0, y: (WATERS.indexOf(kind) * 3 + depth - 1) * HIGH, width: WIDE, height: HIGH }, tile: [WIDE, HIGH] }
      : { texture, frame: { x: 0, y: (depth - 1) * high * REPEAT, width: wide * REPEAT, height: high * REPEAT }, tile: [wide, high] } satisfies GroundPictureInput);
  }

  #wholeOf(kind: Kind, detail: Detail): TextureHandle | undefined {
    const name = `${kind} ${detail}`;
    let texture = this.#whole.get(name);
    if (!texture) {
      const all = DEPTHS.map((depth) => this.#water(kind, depth, detail));
      if (!all.every((each) => each) || this.#isFull(all[0]!.rgba.length * all.length)) return undefined;
      const { width, height } = all[0]!;
      const rgba = new Uint8ClampedArray(width * height * 4 * all.length);
      all.forEach((each, at) => rgba.set(each!.rgba, at * each!.rgba.length));
      texture = this.#large({ width, height: height * all.length, rgba });
      if (!texture) return undefined;
      this.#whole.set(name, texture);
    }
    if (kind === 'lively' && detail === 2 && !this.#isWaving) {
      const waves = this.#file(this.#list.waves);
      if (waves) {
        this.#isWaving = true;
        this.#send({ paints: [...DEPTHS.flatMap((depth) => this.#paint(waterName(kind, depth), detail) ?? []), [detail, 'waves', waves]], moments: MOMENTS });
      }
    }
    return texture;
  }

  #water(kind: Kind, depth: number, detail: Detail): Pixels | null | undefined { return this.#file(this.#list.kinds[kind][depth - 1]!.files[detail === 2 ? 0 : 1]); }

  #file(file: string): Pixels | null | undefined {
    const known = this.#files.get(file);
    if (typeof known === 'object' && !('missingSince' in known)) return known;
    if (known === 'loading' || (known && (performance.now() - known.missingSince <= AGAIN_MS || this.#tries.get(file)! >= TRIES))) return known === 'loading' ? undefined : null;
    this.#files.set(file, 'loading');
    this.#tries.set(file, (this.#tries.get(file) ?? 0) + 1);
    this.#source.file(file).then((png) => this.#source.decode(png)).then((pixels) => { this.#files.set(file, pixels); }, (error: unknown) => {
      this.#files.set(file, { missingSince: performance.now() });
      console.warn(`no picture of water ${file}:`, error);
    });
    return undefined;
  }

  #want(entry: Entry): void {
    if (entry.on.has(this.#detail)) this.#turn(entry);
    else if (!entry.asked.has(this.#detail)) this.#waiting.add(entry);
  }

  #picture(name: string, detail: Detail): Pixels | null | undefined {
    const [, kind, depth] = /^water-(\w+)-(\d)$/.exec(name) ?? [];
    return kind ? this.#water(kind as Kind, Number(depth), detail) : this.#source.soil(name, detail);
  }

  /** What the worker still needs for a picture; nothing if that is not there yet. */
  #paint(name: string, detail: Detail): NonNullable<Order['paints']> | null | undefined {
    if (this.#sent.has(`${detail} ${name}`)) return [];
    const pixels = this.#picture(name, detail);
    if (!pixels) return pixels;
    this.#sent.add(`${detail} ${name}`);
    return [[detail, name, pixels]];
  }

  /** Asks the worker for all tiles whose pictures are there. */
  #order(): void {
    if (this.#waiting.size === 0) return;
    const detail = this.#detail;
    const paints: NonNullable<Order['paints']>[number][] = [];
    const tiles: { job: number; tile: Shore }[] = [];
    const lacks = new Map<string, null | undefined>();
    for (const entry of this.#waiting) {
      let isThere = true;
      entry.lacks = false;
      for (const name of paintsOf(entry.tile)) {
        const paint = lacks.has(name) ? lacks.get(name) : this.#paint(name, detail);
        if (paint) paints.push(...paint);
        else {
          lacks.set(name, paint);
          isThere = false;
          entry.lacks ||= paint === null;
        }
      }
      if (!isThere) continue;
      this.#waiting.delete(entry);
      entry.asked.add(detail);
      const job = this.#job++;
      this.#jobs.set(job, { entry, detail });
      if (!this.#worker) this.#own.push(job);
      tiles.push({ job, tile: entry.tile });
    }
    if (tiles.length > 0 || paints.length > 0) this.#send({ paints, tiles, detail });
  }

  #send(order: Order): void { this.#worker?.postMessage(order); }

  /** Puts what came into sheets. */
  #put(): void {
    const changed = new Set<Entry>();
    for (const { entry, detail, water, land } of this.#painted.splice(0)) {
      if (this.#entries.get(entry.key) !== entry) continue;
      const sheet = this.#add(detail, [[entry.water, water], ...(land && entry.land !== undefined ? [[entry.land, land] as const] : [])]);
      if (!sheet) {
        entry.asked.delete(detail);
        if (detail === this.#detail) this.#left.add(entry);
        continue;
      }
      entry.on.set(detail, sheet);
      changed.add(entry);
    }
    for (const sheet of this.#sheets) if (sheet.isNew) {
      const texture = this.#large(sheet.pixels);
      // The one before stays, for the tiles that it has.
      if (!texture) continue;
      if (sheet.texture) this.#old.push(sheet.texture);
      sheet.isNew = false;
      sheet.texture = texture;
      for (const number of sheet.shown.keys()) changed.add(this.#owners.get(number)!);
    }
    for (const entry of changed) this.#turn(entry);
  }

  /** Has a painting shown in the wanted size, or in the other one until that is there. */
  #turn(entry: Entry): void {
    const detail = ([this.#detail, this.#detail === 1 ? 2 : 1] as const).find((each) => entry.on.get(each)?.isNew === false);
    if (!detail) return;
    entry.isReady = true;
    const [width, height] = [WIDE * detail, HIGH * detail];
    const sheet = entry.on.get(detail)!;
    for (const number of [entry.water, entry.land]) {
      const place = number === undefined ? undefined : sheet.shown.get(number);
      if (place !== undefined) this.#source.set(number!, { texture: sheet.texture!, frame: { x: (place % ACROSS) * width, y: Math.floor(place / ACROSS) * height, width, height }, tile: [width, height] });
    }
  }

  /** Puts the parts of a painting into one sheet, so that they are uploaded together; nothing if there is no place. */
  #add(detail: Detail, parts: readonly (readonly [number: number, pixels: Pixels])[]): Sheet | undefined {
    const { width, height } = parts[0]![1];
    // What comes together is in few sheets: those that are uploaded anyway are first, and then the emptiest ones.
    let [sheet] = [...this.#sheets].filter((each) => each.detail === detail && each.free.length >= parts.length).sort((a, b) => Number(b.isNew) - Number(a.isNew) || b.free.length - a.free.length);
    if (!sheet) {
      if (this.#bytes > MOST) return undefined;
      const size = { width: width * ACROSS, height: height * ROWS[detail] };
      this.#sheets.add(sheet = { detail, pixels: { ...size, rgba: new Uint8ClampedArray(size.width * size.height * 4) }, free: Array.from({ length: ACROSS * ROWS[detail] }, (_, at) => at).reverse(), shown: new Map(), isNew: true });
      this.#bytes += sheet.pixels.rgba.length;
    }
    for (const [number, { rgba }] of parts) {
      const place = sheet.free.pop()!;
      const [x, y] = [(place % ACROSS) * width, Math.floor(place / ACROSS) * height];
      for (let row = 0; row < height; row += 1) sheet.pixels.rgba.set(rgba.subarray(row * width * 4, (row + 1) * width * 4), ((y + row) * sheet.pixels.width + x) * 4);
      sheet.shown.set(number, place);
    }
    sheet.isNew = true;
    return sheet;
  }
}
