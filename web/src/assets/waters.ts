import type { GroundPictureInput, TextureHandle, WorldObjectInput } from '@seraphinastudios/tilewright-render';
import type { Pixels } from './art.ts';
import { paintsOf, waterName, WATERS, type Kind, type Shore } from './shore.ts';
import type { Answer, Order } from './shore-worker.ts';
import type { Source } from './soils.ts';
import type { WaterList } from '../world/land.ts';

export interface WaterSource extends Source {
  /** Takes a picture from the world. */
  unset(number: number): void;
  /** The picture of a soil; nothing until it is there. */
  soil(name: string, detail: Detail): Pixels | undefined;
}

/** How each kind moves. */
export const MOVES: Readonly<Record<Kind, NonNullable<WorldObjectInput['water']>>> = {
  calm: { size: 1.7, speed: 0.6, ripple: 0.34, glint: 0.12 },
  lively: { size: 1.4, speed: 1.25, ripple: 0.3, glint: 0.14 },
  dark: { size: 2.2, speed: 0.5, ripple: 0.3, glint: 0.05 },
};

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
const MOST = 64 * 1024 * 1024;

type Detail = 1 | 2;
interface Sheet { readonly detail: Detail; readonly pixels: Pixels; texture?: TextureHandle; used: number; readonly shown: Map<number, readonly [x: number, y: number]>; isNew: boolean }
/** A painted tile that some of the world shows. Its numbers stay the same in all sizes. */
export interface Painting { readonly tile: Shore; readonly water: number; readonly land?: number; /** Whether it is there in any size. */ readonly isReady: boolean }
interface Entry extends Painting { isReady: boolean; readonly key: string; uses: number; readonly asked: Set<Detail>; readonly on: Map<Detail, readonly Sheet[]> }

/** Gives the renderer the pictures of water. Tiles at a shore are painted in a worker. */
export class Waters {
  readonly #list: WaterList;
  readonly #source: WaterSource;
  readonly #worker: Worker;
  readonly #files = new Map<string, Pixels | 'loading' | 'missing'>();
  readonly #open = new Map<number, { readonly kind: Kind; readonly depth: number; shows: string }>();
  readonly #numbers = new Map<string, number>();
  /** The textures of open water, with all depths of a kind one below the other. */
  readonly #whole = new Map<string, TextureHandle>();
  readonly #moments: TextureHandle[] = [];
  /** Whether the worker was asked for the waves. */
  #isWaving = false;
  #plain: TextureHandle | undefined;
  /** The pictures that the worker has. */
  readonly #sent = new Set<string>();
  readonly #entries = new Map<string, Entry>();
  readonly #owners = new Map<number, Entry>();
  readonly #waiting = new Set<Entry>();
  readonly #jobs = new Map<number, { readonly entry: Entry; readonly detail: Detail }>();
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
  #job = 0;
  #detail: Detail = 2;
  #bytes = 0;

  constructor(list: WaterList, source: WaterSource, worker: () => Worker = () => new Worker(new URL('./shore-worker.ts', import.meta.url), { type: 'module' })) {
    [this.#list, this.#source, this.#worker] = [list, source, worker()];
    this.#worker.onmessage = ({ data }: MessageEvent<Answer>) => {
      if ('moment' in data) this.#arrived.push({ at: data.moment, pixels: data.pixels });
      else for (const { job, ...painted } of data.tiles) {
        const { entry, detail } = this.#jobs.get(job)!;
        this.#jobs.delete(job);
        if (this.#entries.get(entry.key) === entry) this.#painted.push({ entry, detail, ...painted });
      }
    };
  }

  get pending(): number { return [...this.#files.values()].filter((file) => file === 'loading').length + this.#waiting.size + this.#jobs.size + this.#painted.length; }

  get fine(): boolean { return this.#detail === 2; }
  set fine(fine: boolean) {
    const detail = fine ? 2 : 1;
    if (detail === this.#detail) return;
    this.#detail = detail;
    this.#waiting.clear();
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
    if (!pixels) return undefined;
    this.#ring = { number: this.#number(), texture: this.#source.upload(this.#textures++, pixels), at: -1 };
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
      entry = { tile, key, water: this.#number(), ...(tile.around.some(({ is }) => is === 'ground') && { land: this.#number() }), isReady: false, uses: 0, asked: new Set(), on: new Map() };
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
    for (const number of [entry.water, entry.land]) if (number !== undefined) {
      this.#owners.delete(number);
      for (const sheet of new Set([...entry.on.values()].flat())) sheet.shown.delete(number);
      if (entry.isReady) this.#gone.push(number);
      else this.#free.push(number);
    }
    for (const sheet of new Set([...entry.on.values()].flat())) if (sheet.shown.size === 0 && this.#sheets.delete(sheet)) {
      this.#bytes -= sheet.pixels.rgba.length;
      if (sheet.texture) this.#dying.push(sheet.texture);
    }
  }

  /** Before a picture of the world: gives it what is new. Tells whether paintings are ready that were not. */
  frame(clock: number, limit = 0): boolean {
    const since = performance.now();
    for (let next = this.#arrived.shift(); next; next = performance.now() - since < limit ? this.#arrived.shift() : undefined) {
      this.#moments[next.at] = this.#source.upload(this.#textures++, next.pixels);
    }
    for (const number of this.#open.keys()) this.#show(number, clock);
    this.#rain(clock);
    this.#order();
    if (this.#painted.length === 0 || (this.#jobs.size > 0 && since - this.#paintedAt < TOGETHER_MS)) return false;
    this.#paintedAt = since;
    this.#put();
    return true;
  }

  /** After a picture of the world: what it no longer shows can go. */
  drawn(): void {
    for (const old of this.#old) this.#source.remove(old);
    [this.#old, this.#dying] = [this.#dying, []];
    for (const number of this.#gone.splice(0)) {
      this.#source.unset(number);
      this.#free.push(number);
    }
  }

  stop(): void { this.#worker.terminate(); }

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
    const moment = this.fine && kind === 'lively' ? this.#moments[at] : undefined;
    const [detail, texture, name] = moment ? [wanted, moment, `${wanted} ${at}`] as const
      : this.#wholeOf(kind, wanted) ? [wanted, this.#wholeOf(kind, wanted)!, kind === 'lively' && this.fine ? `${wanted} still` : `${wanted} ${at}`] as const
      : this.#whole.has(`${kind} ${other}`) ? [other, this.#whole.get(`${kind} ${other}`)!, 'other'] as const : [1, this.#plainly(), 'plain'] as const;
    if (shows === name) return;
    open.shows = name;
    const [wide, high] = [WIDE * detail, HIGH * detail];
    this.#source.set(number, name === 'plain' ? { texture, frame: { x: 0, y: (WATERS.indexOf(kind) * 3 + depth - 1) * HIGH, width: WIDE, height: HIGH }, tile: [WIDE, HIGH] }
      : { texture, frame: { x: 0, y: (depth - 1) * high * REPEAT, width: wide * REPEAT, height: high * REPEAT }, tile: [wide, high] } satisfies GroundPictureInput);
  }

  /** The mean colours of all water. */
  #plainly(): TextureHandle {
    if (this.#plain) return this.#plain;
    const colors = WATERS.flatMap((kind) => this.#list.kinds[kind].map(({ color }) => color));
    const rgba = new Uint8ClampedArray(WIDE * HIGH * colors.length * 4);
    for (let at = 0; at < rgba.length; at += 4) rgba.set([...colors[Math.floor(at / (WIDE * HIGH * 4))]!, 255], at);
    return (this.#plain = this.#source.upload(this.#textures++, { width: WIDE, height: HIGH * colors.length, rgba }));
  }

  #wholeOf(kind: Kind, detail: Detail): TextureHandle | undefined {
    const name = `${kind} ${detail}`;
    let texture = this.#whole.get(name);
    if (!texture) {
      const all = DEPTHS.map((depth) => this.#water(kind, depth, detail));
      if (!all.every((each) => each !== undefined)) return undefined;
      const { width, height } = all[0]!;
      const rgba = new Uint8ClampedArray(width * height * 4 * all.length);
      all.forEach((each, at) => rgba.set(each.rgba, at * each.rgba.length));
      this.#whole.set(name, (texture = this.#source.upload(this.#textures++, { width, height: height * all.length, rgba })));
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

  #water(kind: Kind, depth: number, detail: Detail): Pixels | undefined { return this.#file(this.#list.kinds[kind][depth - 1]!.files[detail === 2 ? 0 : 1]); }

  #file(file: string): Pixels | undefined {
    const known = this.#files.get(file);
    if (known !== undefined) return typeof known === 'object' ? known : undefined;
    this.#files.set(file, 'loading');
    this.#source.file(file).then((png) => this.#source.decode(png)).then((pixels) => { this.#files.set(file, pixels); }, (error: unknown) => {
      this.#files.set(file, 'missing');
      console.warn(`no picture of water ${file}:`, error);
    });
    return undefined;
  }

  #want(entry: Entry): void {
    if (entry.on.has(this.#detail)) this.#turn(entry);
    else if (!entry.asked.has(this.#detail)) this.#waiting.add(entry);
  }

  /** What the worker still needs for a picture; nothing if that is not there yet. */
  #paint(name: string, detail: Detail): NonNullable<Order['paints']> | undefined {
    if (this.#sent.has(`${detail} ${name}`)) return [];
    const [, kind, depth] = /^water-(\w+)-(\d)$/.exec(name) ?? [];
    const pixels = kind ? this.#water(kind as Kind, Number(depth), detail) : this.#source.soil(name, detail);
    if (!pixels) return undefined;
    this.#sent.add(`${detail} ${name}`);
    return [[detail, name, pixels]];
  }

  /** Asks the worker for all tiles whose pictures are there. */
  #order(): void {
    if (this.#waiting.size === 0) return;
    const detail = this.#detail;
    const paints: NonNullable<Order['paints']>[number][] = [];
    const tiles: { job: number; tile: Shore }[] = [];
    const lacks = new Set<string>();
    for (const entry of this.#waiting) {
      let isThere = true;
      for (const name of paintsOf(entry.tile)) {
        const paint = lacks.has(name) ? undefined : this.#paint(name, detail);
        if (paint) paints.push(...paint);
        else {
          lacks.add(name);
          isThere = false;
        }
      }
      if (!isThere) continue;
      this.#waiting.delete(entry);
      entry.asked.add(detail);
      const job = this.#job++;
      this.#jobs.set(job, { entry, detail });
      tiles.push({ job, tile: entry.tile });
    }
    if (tiles.length > 0 || paints.length > 0) this.#send({ paints, tiles, detail });
  }

  #send(order: Order): void { this.#worker.postMessage(order); }

  /** Puts what came into sheets. */
  #put(): void {
    const changed = new Set<Entry>();
    for (const { entry, detail, water, land } of this.#painted.splice(0)) {
      if (this.#entries.get(entry.key) !== entry || this.#bytes > MOST) continue;
      entry.on.set(detail, [this.#add(detail, water, entry.water), ...(land && entry.land !== undefined ? [this.#add(detail, land, entry.land)] : [])]);
      entry.isReady = true;
      changed.add(entry);
    }
    for (const sheet of this.#sheets) if (sheet.isNew) {
      if (sheet.texture) this.#old.push(sheet.texture);
      sheet.isNew = false;
      sheet.texture = this.#source.upload(this.#textures++, sheet.pixels);
      for (const number of sheet.shown.keys()) changed.add(this.#owners.get(number)!);
    }
    for (const entry of changed) this.#turn(entry);
  }

  /** Has a painting shown in the wanted size, or in the other one until that is there. */
  #turn(entry: Entry): void {
    const detail = entry.on.has(this.#detail) ? this.#detail : this.#detail === 1 ? 2 : 1;
    const [width, height] = [WIDE * detail, HIGH * detail];
    entry.on.get(detail)!.forEach((sheet, at) => {
      const number = at === 0 ? entry.water : entry.land!;
      const [x, y] = sheet.shown.get(number)!;
      this.#source.set(number, { texture: sheet.texture!, frame: { x, y, width, height }, tile: [width, height] });
    });
  }

  #add(detail: Detail, { width, height, rgba }: Pixels, number: number): Sheet {
    let sheet = [...this.#sheets].find((each) => each.detail === detail && each.used < ACROSS * ROWS[detail]);
    if (!sheet) {
      const size = { width: width * ACROSS, height: height * ROWS[detail] };
      this.#sheets.add(sheet = { detail, pixels: { ...size, rgba: new Uint8ClampedArray(size.width * size.height * 4) }, used: 0, shown: new Map(), isNew: true });
      this.#bytes += sheet.pixels.rgba.length;
    }
    const [x, y] = [(sheet.used % ACROSS) * width, Math.floor(sheet.used / ACROSS) * height];
    for (let row = 0; row < height; row += 1) sheet.pixels.rgba.set(rgba.subarray(row * width * 4, (row + 1) * width * 4), ((y + row) * sheet.pixels.width + x) * 4);
    sheet.used += 1;
    sheet.isNew = true;
    sheet.shown.set(number, [x, y]);
    return sheet;
  }
}
