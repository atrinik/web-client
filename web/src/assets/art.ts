import type { TextureHandle } from '@seraphinastudios/tilewright-render';
import type { Colors } from './colors.ts';
import { assetCrc } from './crc.ts';
import { outline, points } from './outline.ts';
import { ITEMS, type ItemFile, type ItemPicture } from './items.ts';
import { cut, isWhole, whole, type Part, type Piece } from './pieces.ts';
import { NoRoom } from './store.ts';

/** A face of the server's own list. Numbers differ between servers. */
export interface FaceEntry { readonly name: string; readonly size: number; readonly crc: number; /** One of the new pictures of items. */ readonly item?: ItemPicture }

/** Reads the server's `bmaps`: a line per face, its size and checksum in hexadecimal and its name. */
export function parseFaces(text: string): FaceEntry[] {
  return text.split('\n').filter((line) => line !== '').map((line, number) => {
    const match = /^([0-9a-f]{1,8}) ([0-9a-f]{1,8}) (\S+)$/.exec(line);
    if (match === null) throw new Error(`invalid face list at line ${number + 1}`);
    return { size: parseInt(match[1]!, 16), crc: parseInt(match[2]!, 16), name: match[3]! };
  });
}

/** Whether a file is the one the list names. */
export const isFace = (png: Uint8Array, entry: FaceEntry): boolean => png.length === entry.size && assetCrc(png) === entry.crc;

/** What `npm run pack-art` writes. */
export interface ArtIndex {
  readonly schema: string;
  readonly atlases: readonly { readonly file: string; readonly width: number; readonly height: number }[];
  /** Checksum, atlas, x, y, width and height of each face. */
  readonly faces: Readonly<Record<string, readonly [number, number, number, number, number, number]>>;
}

export const NO_ART: ArtIndex = { schema: 'atrinik-web-art-v1', atlases: [], faces: {} };

/** The place of a face in the atlases, if they hold the same file. */
export function packedPlace(index: ArtIndex, entry: FaceEntry) {
  const packed = Object.hasOwn(index.faces, entry.name) ? index.faces[entry.name] : undefined;
  return packed?.[0] === entry.crc ? packed : undefined;
}

/** A face ready to draw: a texture or a rectangle of one. */
export interface Sprite {
  readonly texture: TextureHandle;
  readonly frame: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  /** The new pictures of items are finer than the world: so many of their pixels for each of its own, and where they stand or lie in them. */
  readonly fine?: { readonly detail: number; readonly foot: readonly [number, number] };
  /** The same for a zoom that would skip every second pixel. */
  readonly half?: Sprite;
}

/** Pieces of a larger picture, with nothing for tiles over which it has nothing. */
export type Pieces = readonly (Sprite & Piece | undefined)[];

export interface Pixels { readonly width: number; readonly height: number; readonly rgba: Uint8Array | Uint8ClampedArray }

export interface ArtSource {
  /** An atlas of the packed art. */
  atlas(file: string): Promise<Pixels>;
  /** A part of an atlas, for faces that have no file of their own. */
  cut?(file: string, x: number, y: number, width: number, height: number): Promise<Pixels>;
  /** A face's file from the server. */
  face(number: number): Promise<Uint8Array>;
  decode(png: Uint8Array): Promise<Pixels>;
  /** One of the new pictures of items, where there are any. */
  item?(file: string): Promise<Pixels>;
  upload(id: number, pixels: Pixels): TextureHandle;
  /** Learns the colours of what is loaded. */
  readonly colors?: Colors;
}

/** What it takes to find a face behind something: its outline, which reaches `EDGE` beyond it, and some of its pixels. */
export interface Outline { readonly sprite: Sprite; readonly points: readonly (readonly [number, number])[] }

type Entry = Sprite | 'loading' | 'missing';
/** The textures of outlines, by the numbers of their faces from here. */
const OUTLINES = 200_000;
/** The textures of larger pictures cut into pieces, likewise. */
const PIECES = 300_000;
/** Those of the new pictures of items, and of the same at half the size. */
const [FINE, HALF] = [600_000, 700_000] as const;

/** A part of a picture. */
function part({ width, rgba }: Pixels, left: number, top: number, wide: number, high: number): Pixels {
  const all = new Uint8ClampedArray(wide * high * 4);
  for (let row = 0; row < high; row += 1) all.set(rgba.subarray(((top + row) * width + left) * 4, ((top + row) * width + left + wide) * 4), row * wide * 4);
  return { width: wide, height: high, rgba: all };
}

/**
 * Finds the art of the server's faces: in the packed atlases if they hold the
 * same file, and from the server otherwise.
 */
export class Art {
  readonly #faces: readonly FaceEntry[];
  readonly #index: ArtIndex;
  readonly #source: ArtSource;
  readonly #ready: () => void;
  readonly #sprites = new Map<number, Entry>();
  readonly #outlines = new Map<number, Outline | undefined>();
  readonly #pieces = new Map<number, Pieces | 'loading' | 'missing'>();
  readonly #wholes = new Map<number, Pixels | 'loading' | 'missing'>();
  readonly #atlases = new Map<number, Promise<TextureHandle>>();
  readonly #uploaded = new Map<number, TextureHandle>();
  /** The pixels of atlases without room, for the faces that are needed of them. */
  readonly #refused = new Map<number, Pixels>();
  /** What to forget before faces without room are asked for again. */
  readonly #late = new Set<() => void>();
  /** Faces that came by themselves, because the atlases lack them or found no room. */
  fetched = 0;
  /** How many faces are on their way. */
  pending = 0;

  /** `ready` is called when faces asked for before have arrived. */
  constructor(faces: readonly FaceEntry[], index: ArtIndex, source: ArtSource, ready: () => void) {
    this.#faces = faces;
    this.#index = index;
    this.#source = source;
    this.#ready = ready;
  }

  /** A face's name, for what is chosen by it, such as water. */
  name(face: number): string {
    return this.#faces[face]?.name ?? '';
  }

  /** A face's sprite; undefined while it is on its way or if there is none. */
  get(face: number): Sprite | undefined {
    const known = this.#sprites.get(face);
    if (known !== undefined) return typeof known === 'string' ? undefined : known;
    const entry = this.#faces[face];
    if (entry === undefined) {
      this.#sprites.set(face, 'missing');
      return undefined;
    }
    const packed = entry.item ? undefined : packedPlace(this.#index, entry);
    const texture = packed && this.#uploaded.get(packed[1]);
    if (packed && texture) {
      const sprite = { texture, frame: { x: packed[2], y: packed[3], width: packed[4], height: packed[5] } };
      this.#sprites.set(face, sprite);
      return sprite;
    }
    this.#sprites.set(face, 'loading');
    this.pending += 1;
    this.#load(face, entry).then(
      (sprite) => this.#sprites.set(face, sprite),
      (error: unknown) => {
        // One without room may have some later, so it still is on its way.
        if (error instanceof NoRoom) this.#late.add(() => this.#sprites.delete(face));
        else {
          this.#sprites.set(face, 'missing');
          console.warn(`no art for ${entry.name}:`, error);
        }
      },
    ).finally(() => {
      this.pending -= 1;
      this.#ready();
    });
    return undefined;
  }

  /** Whether a face may still arrive. */
  loading(face: number): boolean {
    return this.#sprites.get(face) === 'loading' || this.#wholes.get(face) === 'loading';
  }

  /** There may be room again for what had none. */
  retry(): void {
    if (this.#late.size === 0) return;
    for (const forget of this.#late) forget();
    this.#late.clear();
    this.#ready();
  }

  async #load(face: number, entry: FaceEntry): Promise<Sprite> {
    if (entry.item) {
      const { full, half } = entry.item;
      const load = async (id: number, { file, foot }: ItemFile, detail: number) => {
        const pixels = await this.#source.item!(ITEMS + file);
        return { texture: this.#source.upload(id + face, pixels), frame: { x: 0, y: 0, width: pixels.width, height: pixels.height }, fine: { detail, foot } };
      };
      try {
        const [fine, small] = await Promise.all([load(FINE, full, 2), load(HALF, half, 1)]);
        return { ...fine, half: small };
      } catch (error) {
        // It is asked for again when its tile is next drawn.
        if (error instanceof NoRoom) this.#late.add(() => this.#sprites.delete(face));
        else console.warn(`the older picture of ${entry.name} stays:`, error);
      }
    }
    const packed = packedPlace(this.#index, entry);
    if (packed !== undefined) {
      const [, atlas, x, y, width, height] = packed;
      try {
        return { texture: await this.#atlas(atlas), frame: { x, y, width, height } };
      } catch (error) {
        // The face alone is smaller.
        if (error instanceof NoRoom) return this.#alone(face, entry).catch(() => { throw error; });
        console.warn('an atlas is missing; asking the server instead:', error);
      }
    }
    return this.#alone(face, entry);
  }

  async #alone(face: number, entry: FaceEntry): Promise<Sprite> {
    const pixels = await this.#file(face, entry);
    this.fetched += 1;
    this.#source.colors?.face(face, pixels);
    const texture = this.#source.upload(1_000 + face, pixels);
    return { texture, frame: { x: 0, y: 0, width: pixels.width, height: pixels.height } };
  }

  /** The outline of a face; undefined until it is there. Its pixels are asked for again, since those of the atlases are not kept. */
  outline(face: number): Outline | undefined {
    const entry = this.#faces[face];
    if (this.#outlines.has(face) || !entry) return this.#outlines.get(face);
    this.#outlines.set(face, undefined);
    // Around the smaller one of the new pictures the line is as wide as around all others.
    (entry.item ? this.#source.item!(ITEMS + entry.item.half.file).catch(() => this.#file(face, entry)) : this.#file(face, entry)).then((pixels) => {
      const line = outline(pixels);
      const texture = this.#source.upload(OUTLINES + face, line);
      this.#outlines.set(face, { sprite: { texture, frame: { x: 0, y: 0, width: line.width, height: line.height } }, points: points(pixels) });
    }).catch((error: unknown) => {
      if (error instanceof NoRoom) this.#late.add(() => this.#outlines.delete(face));
      else console.warn(`no outline for ${entry.name}:`, error);
    });
    return undefined;
  }

  /** The picture of a floor of one tile made to fill that exactly; undefined until it is there, or if it has another size. */
  whole(face: number): Pixels | undefined {
    const known = this.#wholes.get(face);
    const entry = this.#faces[face];
    const sprite = this.#sprites.get(face);
    if (known || !entry || typeof sprite !== 'object' || !isWhole(sprite.frame)) return typeof known === 'object' ? known : undefined;
    this.#wholes.set(face, 'loading');
    this.pending += 1;
    this.#file(face, entry).then((pixels) => { this.#wholes.set(face, whole(pixels)); })
      .catch((error: unknown) => {
        this.#wholes.set(face, 'missing');
        console.warn(`${entry.name} stays as it is:`, error);
      })
      .finally(() => {
        this.pending -= 1;
        this.#ready();
      });
    return undefined;
  }

  /** A picture over several tiles cut into one for each part of them, which are always the same for a face; undefined if that fails. */
  pieces(face: number, tiles: readonly [number, number], pivot: readonly [number, number], parts: readonly Part[]): Pieces | 'loading' | undefined {
    const known = this.#pieces.get(face);
    if (known) return known === 'missing' ? undefined : known;
    const entry = this.#faces[face];
    if (!entry) return undefined;
    this.#pieces.set(face, 'loading');
    this.pending += 1;
    this.#file(face, entry).then((whole) => {
      const { pixels, pieces } = cut(whole, tiles, pivot, parts);
      const texture = this.#source.upload(PIECES + face, pixels);
      this.#pieces.set(face, pieces.map((piece) => piece && { texture, ...piece }));
    }).catch((error: unknown) => {
      this.#pieces.set(face, 'missing');
      if (error instanceof NoRoom) this.#late.add(() => this.#pieces.delete(face));
      else console.warn(`${entry.name} stays in one piece:`, error);
    }).finally(() => {
      this.pending -= 1;
      this.#ready();
    });
    return 'loading';
  }

  async #file(face: number, entry: FaceEntry): Promise<Pixels> {
    const place = packedPlace(this.#index, entry);
    const refused = place && !entry.item && this.#refused.get(place[1]);
    if (refused) return part(refused, place[2], place[3], place[4], place[5]);
    const packed = entry.size === 0 && place;
    if (entry.item) try {
      return await this.#source.item!(ITEMS + entry.item.full.file);
    } catch (error) {
      if (!packed) throw error;
    }
    if (packed && this.#source.cut) {
      const [, atlas, ...place] = packed;
      return this.#source.cut(this.#index.atlases[atlas]!.file, ...place);
    }
    const png = await this.#source.face(face);
    if (!isFace(png, entry)) throw new Error('the server sent another file');
    return this.#source.decode(png);
  }

  #atlas(number: number): Promise<TextureHandle> {
    let atlas = this.#atlases.get(number);
    if (atlas === undefined) {
      const entry = this.#index.atlases[number];
      atlas = entry === undefined
        ? Promise.reject(new Error(`no atlas ${number}`))
        : Promise.resolve(this.#refused.get(number) ?? this.#source.atlas(entry.file)).then((pixels) => {
          this.#refused.set(number, pixels);
          const texture = this.#source.upload(1 + number, pixels);
          this.#refused.delete(number);
          this.#uploaded.set(number, texture);
          this.#source.colors?.atlas(entry.file, pixels);
          return texture;
        });
      atlas.catch((error: unknown) => { if (error instanceof NoRoom) this.#late.add(() => this.#atlases.delete(number)); });
      this.#atlases.set(number, atlas);
    }
    return atlas;
  }
}
