import type { TextureHandle } from '@seraphinastudios/tilewright-render';
import type { Colors } from './colors.ts';
import { assetCrc } from './crc.ts';

/** A face of the server's own list. Numbers differ between servers. */
export interface FaceEntry { readonly name: string; readonly size: number; readonly crc: number }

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
}

export interface Pixels { readonly width: number; readonly height: number; readonly rgba: Uint8Array | Uint8ClampedArray }

export interface ArtSource {
  /** An atlas of the packed art. */
  atlas(file: string): Promise<Pixels>;
  /** A face's file from the server. */
  face(number: number): Promise<Uint8Array>;
  decode(png: Uint8Array): Promise<Pixels>;
  upload(id: number, pixels: Pixels): TextureHandle;
  /** Learns the colours of what is loaded. */
  readonly colors?: Colors;
}

type Entry = Sprite | 'loading' | 'missing';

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
  readonly #atlases = new Map<number, Promise<TextureHandle>>();
  readonly #uploaded = new Map<number, TextureHandle>();
  /** Faces that came from the server because the atlases lack them. */
  fetched = 0;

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
    const packed = packedPlace(this.#index, entry);
    const texture = packed && this.#uploaded.get(packed[1]);
    if (packed && texture) {
      const sprite = { texture, frame: { x: packed[2], y: packed[3], width: packed[4], height: packed[5] } };
      this.#sprites.set(face, sprite);
      return sprite;
    }
    this.#sprites.set(face, 'loading');
    this.#load(face, entry).then(
      (sprite) => this.#sprites.set(face, sprite),
      (error: unknown) => {
        this.#sprites.set(face, 'missing');
        console.warn(`no art for ${entry.name}:`, error);
      },
    ).finally(this.#ready);
    return undefined;
  }

  /** Whether a face may still arrive. */
  loading(face: number): boolean {
    return this.#sprites.get(face) === 'loading';
  }

  async #load(face: number, entry: FaceEntry): Promise<Sprite> {
    const packed = packedPlace(this.#index, entry);
    if (packed !== undefined) {
      const [, atlas, x, y, width, height] = packed;
      try {
        return { texture: await this.#atlas(atlas), frame: { x, y, width, height } };
      } catch (error) {
        console.warn('an atlas is missing; asking the server instead:', error);
      }
    }
    const png = await this.#source.face(face);
    if (!isFace(png, entry)) throw new Error('the server sent another file');
    const pixels = await this.#source.decode(png);
    this.fetched += 1;
    this.#source.colors?.face(face, pixels);
    const texture = this.#source.upload(1_000 + face, pixels);
    return { texture, frame: { x: 0, y: 0, width: pixels.width, height: pixels.height } };
  }

  #atlas(number: number): Promise<TextureHandle> {
    let atlas = this.#atlases.get(number);
    if (atlas === undefined) {
      const entry = this.#index.atlases[number];
      atlas = entry === undefined
        ? Promise.reject(new Error(`no atlas ${number}`))
        : this.#source.atlas(entry.file).then((pixels) => {
          const texture = this.#source.upload(1 + number, pixels);
          this.#uploaded.set(number, texture);
          this.#source.colors?.atlas(entry.file, pixels);
          return texture;
        });
      this.#atlases.set(number, atlas);
    }
    return atlas;
  }
}
