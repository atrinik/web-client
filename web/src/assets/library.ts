import { signal } from '@preact/signals';
import { framesOf, parseAnimations, type AnimationEntry } from './animations.ts';
import { Colors } from './colors.ts';
import { check, decode } from './pixels.ts';
import { parseRegion, type Region } from './region.ts';
import { isFace, NO_ART, packedPlace, parseFaces, type ArtIndex, type FaceEntry } from './art.ts';
import { ITEMS } from './items.ts';
import { figureFiles, type FigureFiles } from './figures.ts';
import { Missing, type Files } from './files.ts';
import { MATERIALS, wallKinds, type Kinds } from '../world/kinds.ts';
import { land, type Land } from '../world/land.ts';
import { objects, type Objects } from '../world/objects.ts';

export const ART = 'art/';
/** The largest region's picture has 1.4 MB and 2232 pixels. */
const REGION = { bytes: 8 * 1024 * 1024, text: 1024 * 1024, side: 4096 } as const;

/** How long to wait before a failed picture of a region is asked for once more. */
const AGAIN_MS = 1000;

export interface RegionMap extends Region { readonly picture: ImageBitmap }

/** A face as a part of an image file, for use in a page. */
export interface Picture { readonly url: string; /** One of the new pictures of items. */ readonly isNew?: boolean; readonly x: number; readonly y: number; readonly width: number; readonly height: number }

/** Loads an image file into the page, which then has it for good. A browser may ask for a mere link again, after a deployment took the file away. */
async function own(url: string): Promise<string> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`no atlas ${url}`);
  return URL.createObjectURL(await response.blob());
}

/** Where each picture of the packed art is; nothing if there is no such art. */
export async function artIndex(): Promise<ArtIndex> {
  const response = await fetch(`${ART}index.json`).catch(() => undefined);
  if (!response?.ok || !response.headers.get('content-type')?.includes('json')) return NO_ART;
  const index = await response.json() as ArtIndex;
  return index.schema === NO_ART.schema ? index : NO_ART;
}

/** The art lists of one server, shared by the world and the windows. */
export class Library {
  readonly client: Files;
  readonly faces: readonly FaceEntry[];
  readonly animations: readonly AnimationEntry[];
  readonly index: ArtIndex;
  readonly colors: Colors;
  /** The new pictures of people, where the page has them. */
  readonly figures: FigureFiles | undefined;
  /** What the pictures of walls and roofs show, where the page has the table that tells it. */
  readonly kinds: Kinds | undefined;
  /** What the floors are of and what grows there, where the page has the list that tells it. */
  readonly land: Land | undefined;
  /** Which things have new pictures, where the page has the list that tells it. */
  readonly objects: Objects | undefined;
  readonly #regions = new Map<string, Promise<RegionMap>>();
  readonly #numbers = new Map<string, number>();
  readonly #pictures = new Map<number, Picture | undefined>();
  /** The page's own copies of the atlases that pictures are from. */
  readonly #atlases = new Map<string, { url?: string; gone?: boolean }>();
  readonly #own: (url: string) => Promise<string>;
  /** Changes when a picture has arrived, so that components look again. */
  readonly #arrived = signal(0);
  #gone = false;

  constructor(client: Files, faces: readonly FaceEntry[], animations: readonly AnimationEntry[], index: ArtIndex, load = own, kinds?: Kinds, figures?: FigureFiles, land?: Land, objects?: Objects) {
    this.kinds = kinds;
    this.land = land;
    this.objects = objects;
    this.#own = load;
    this.figures = figures;
    this.client = client;
    this.faces = faces;
    this.animations = animations;
    this.index = index;
    this.colors = new Colors(faces, index);
    faces.forEach(({ name }, number) => this.#numbers.set(name, number));
  }

  static async load(client: Files): Promise<Library> {
    const [faces, animations, index, figures, kinds, floors, things] = await Promise.all([
      client.text('bmaps').then(parseFaces), client.text('anims').then(parseAnimations), artIndex(), figureFiles(location.href), wallKinds(MATERIALS, true), land(), objects(),
    ]);
    return new Library(client, faces, animations, index, own, kinds, figures, floors, things);
  }

  /** The map of a region by its short name. What fails is asked for again the next time. */
  region(name: string): Promise<RegionMap> {
    let region = this.#regions.get(name);
    if (region === undefined) {
      // Once more after a moment: one picture may fail while the rest of the art is on its way.
      region = this.#region(name).catch(async (error: unknown) => {
        if (error instanceof Missing) throw error;
        await new Promise((done) => setTimeout(done, AGAIN_MS));
        return this.#region(name);
      });
      this.#regions.set(name, region);
      region.catch(() => this.#regions.delete(name));
    }
    return region;
  }

  async #region(name: string): Promise<RegionMap> {
    const path = `client-maps/${name}`;
    const [text, png] = await Promise.all([this.client.get(`${path}.def`, REGION.text), this.client.get(`${path}.png`, REGION.bytes)]);
    const region = parseRegion(new TextDecoder().decode(text));
    return { ...region, picture: await createImageBitmap(await check(new Blob([png], { type: 'image/png' }), REGION.side)) };
  }

  /** The number of a face by its name. */
  number(name: string): number | undefined { return this.#numbers.get(name); }

  /** The first picture of an animation, seen from the front if it has sides. */
  still(animation: number, facing = 5): number | undefined {
    const entry = this.animations[animation];
    return framesOf(entry, entry && entry.facings > 1 ? facing : 0, 0)[0];
  }

  /** A face for the page, or one of the new pictures of items at half its size; undefined while it is on its way or if there is none. */
  picture(face: number, small = false): Picture | undefined {
    const key = small ? -1 - face : face;
    if (this.#pictures.has(key)) {
      const known = this.#pictures.get(key);
      if (known === undefined) void this.#arrived.value;
      return known;
    }
    const entry = this.faces[face];
    if (entry === undefined) return undefined;
    const older = packedPlace(this.index, entry);
    const listed = small ? entry.item?.half : entry.item?.full;
    // If the file of a new picture does not come, an older one stays.
    const item = listed && older && this.#atlas(ITEMS + listed.file).gone ? undefined : listed;
    const packed = item ? [0, 0, 0, 0, item.width, item.height] as const : older;
    const file = item ? ITEMS + item.file : packed && this.index.atlases[packed[1]] && ART + this.index.atlases[packed[1]]!.file;
    const atlas = packed && file !== undefined ? this.#atlas(file) : undefined;
    // There is no server to ask for these.
    if (item && atlas!.gone) return undefined;
    if (packed && atlas && !atlas.gone) {
      if (atlas.url === undefined) {
        void this.#arrived.value;
        return undefined;
      }
      const picture = { url: atlas.url, x: packed[2], y: packed[3], width: packed[4], height: packed[5], ...(item && { isNew: true }) };
      this.#pictures.set(key, picture);
      return picture;
    }
    this.#pictures.set(key, undefined);
    void this.#arrived.value;
    this.#fetch(face, key).catch((error: unknown) => console.warn(`no picture for ${entry.name}:`, error));
    return undefined;
  }

  #atlas(file: string) {
    let atlas = this.#atlases.get(file);
    if (atlas === undefined) {
      const loading = atlas = {} as { url?: string; gone?: boolean };
      this.#atlases.set(file, atlas);
      this.#own(file).then((url) => {
        if (this.#gone) URL.revokeObjectURL(url);
        else loading.url = url;
      }, () => (loading.gone = true)).finally(() => (this.#arrived.value += 1)); // Without it, its faces come from the server.
    }
    return atlas;
  }

  async #fetch(face: number, key: number): Promise<void> {
    const png = await this.client.face(face);
    if (!isFace(png, this.faces[face]!)) throw new Error('the server sent another file');
    const { width, height, rgba } = await decode(new Blob([png as Uint8Array<ArrayBuffer>], { type: 'image/png' }));
    const canvas = document.createElement('canvas');
    [canvas.width, canvas.height] = [width, height];
    canvas.getContext('2d')!.putImageData(new ImageData(rgba as Uint8ClampedArray<ArrayBuffer>, width, height), 0, 0);
    if (this.#gone) return;
    this.#pictures.set(key, { url: canvas.toDataURL(), x: 0, y: 0, width, height });
    this.#arrived.value += 1;
  }

  /** Nothing more is wanted from this server. */
  release(): void {
    this.#gone = true;
    for (const { url } of this.#atlases.values()) if (url !== undefined) URL.revokeObjectURL(url);
  }
}
