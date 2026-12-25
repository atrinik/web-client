import { FigureLibrary, type Figure, type FigureLibraryState, type LookInput, type TextureHandle, type TilewrightRenderer } from '@seraphinastudios/tilewright-render';
import type { Pixels, Sprite } from './art.ts';
import { TILE_HEIGHT } from '../world/grid.ts';

const FIGURES = 'figures/';
export type Body = 'man' | 'woman';
/** People at double detail, or the same at half the size for the farthest zoom, which would skip every second pixel of the others. */
export type Size = 'fine' | 'half';
const [BODIES, SIZES] = [['man', 'woman'], ['fine', 'half']] as const;

/** How high the head is above the feet, in art pixels, whatever is on it. */
const HEADS = { man: 33, woman: 32 } as const;
/** The feet are in the middle of the tile, so far above its near corner. */
export const FEET = TILE_HEIGHT / 2;

/** The first texture of each library; it counts up from there. All else has lower numbers. */
const FIRST = 1_000_000;
/** What the pictures of one body may take in the size that shows, and in the other one. */
const [MOST_BYTES, LEFT_BYTES] = [32 * 1024 * 1024, 4 * 1024 * 1024];
/** How long one library may work in a frame. It takes so long only while many wait: a picture takes about half a millisecond on a PC. */
const WORK_MS = 4;
/** How long the files that tell of the pictures may take. Nobody is to wait for them before a game. */
const FILES_MS = 15_000;
/** The line around people: a share of 256 of their own colour. */
const OUTLINE = { shade: 165 } as const;

/** What somebody looks like, whoever says so: the body with its dye, and what is on it. Compared as an object, so keep it while nothing changes. */
export interface Look extends LookInput { readonly body: Body }

type Outfit = Readonly<Record<string, readonly string[]>>;
/** The lists from which a name picks, as `docs/FIGURES.md` of `atrinik/content` tells. */
export interface Outfits {
  readonly version: number;
  readonly dyes: Readonly<Record<string, string>>;
  readonly hair: Readonly<Record<string, string>>;
  readonly skins: readonly { readonly colour: string; readonly hair: readonly string[] }[];
  readonly outfits: Readonly<Record<Body, readonly Outfit[]>>;
}
export interface FigureFiles {
  readonly files: Readonly<Record<Size, Readonly<Record<Body, unknown>>>>;
  readonly outfits: Outfits;
  /** Where the pictures are. */
  readonly base: string;
}

/** Loads the files that tell of the pictures of people; nothing if there are none, and people look as they always did. */
export async function figureFiles(page: string, limit = FILES_MS): Promise<FigureFiles | undefined> {
  const base = new URL(FIGURES, page).href;
  const signal = AbortSignal.timeout(limit);
  const load = async (name: string) => {
    const response = await fetch(`${base}${name}.json`, { signal });
    if (!response.ok || !response.headers.get('content-type')?.includes('json')) throw new Error(`no ${name}`);
    return response.json() as Promise<unknown>;
  };
  try {
    const [man, woman, smallMan, smallWoman, outfits] = await Promise.all([load('man'), load('woman'), load('man.half'), load('woman.half'), load('outfits') as Promise<Outfits>]);
    if (outfits.version !== 1) throw new Error(`outfits of version ${outfits.version}`);
    return { files: { fine: { man, woman }, half: { man: smallMan, woman: smallWoman } }, outfits, base };
  } catch (error) {
    console.warn('no new pictures of people:', error);
    return undefined;
  }
}

const color = (text: string): number => parseInt(text.slice(1), 16);

/** The skin, hair and clothes that go with a name. Everybody works out the same. */
export function lookOf({ dyes, hair, skins, outfits }: Outfits, body: Body, name: string): Look {
  let number = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(name.toLowerCase())) number = Math.imul(number ^ byte, 0x01000193) >>> 0;
  const pick = <T>(list: readonly T[]): T => {
    const at = number % list.length;
    number = Math.floor(number / list.length);
    return list[at]!;
  };
  const skin = pick(skins);
  const hairs = color(hair[pick(skin.hair)]!);
  const outfit = pick(outfits[body]);
  return {
    body, dyes: [color(skin.colour)],
    parts: [{ shape: 'hair', dyes: [hairs] }, ...Object.entries(outfit).map(([shape, names]) => ({ shape, dyes: names.map((each) => color(dyes[each]!)) }))],
  };
}

interface Wardrobe {
  readonly library: FigureLibrary;
  /** What there are pictures of. */
  readonly shapes: ReadonlySet<string>;
  /** There are pictures to run. Older releases have none. */
  readonly runs: boolean;
  /** Nobody in the world: it asks for pictures so that their sheets are there before somebody needs them. */
  readonly first: Figure;
  /** The pictures to stand and walk are there. */
  stands: boolean;
  /** Those to run are there. */
  ran: boolean;
  /** They cannot be loaded for now. */
  failed: boolean;
  /** Those to run and to strike are there, too. */
  complete: boolean;
}
/** A look with the pictures that it is made of. */
export interface Worn { readonly figure: Figure; readonly wardrobe: Wardrobe }

export interface FigureOptions {
  readonly bytes?: number;
  readonly fetchSheet?: (address: string, signal: AbortSignal) => Promise<Blob>;
}

/** The pictures of people for one renderer. */
export class Figures {
  readonly #outfits: Outfits;
  readonly #bytes: number;
  readonly #wardrobes: Readonly<Record<Size, Readonly<Record<Body, Wardrobe>>>>;
  readonly #stills: Readonly<Record<Body, Sprite>>;
  readonly #looks = new Map<string, Look>();
  /** The pictures to stand and walk were there for both bodies, or could not be loaded. The game waits for that before it begins, and sets this if that takes too long. */
  opened = false;

  /** Fails if the files do not fit this device or version. */
  constructor(renderer: TilewrightRenderer, upload: (id: number, pixels: Pixels) => TextureHandle, { files, outfits, base }: FigureFiles, options: FigureOptions = {}) {
    this.#outfits = outfits;
    this.#bytes = options.bytes ?? MOST_BYTES;
    const each = <K extends string, T>(keys: readonly K[], make: (key: K, at: number) => T) => Object.fromEntries(keys.map((key, at) => [key, make(key, at)])) as Record<K, T>;
    this.#wardrobes = each(SIZES, (size, row) => each(BODIES, (body, column) => {
      const file = files[size][body];
      const library = new FigureLibrary(renderer, file, {
        firstId: FIRST * (1 + row * 2 + column), base, outline: OUTLINE, maximumBytes: this.#bytes, ...(options.fetchSheet && { fetchSheet: options.fetchSheet }),
        onError: (error) => {
          wardrobe.failed = !wardrobe.stands;
          console.warn(`pictures of a ${body}:`, error);
        },
      });
      const first = library.figure(this.look(body, ''));
      if (!first) throw new Error(`no body of a ${body}`);
      const wardrobe: Wardrobe = { library, shapes: new Set(Object.keys((file as { readonly shapes: object }).shapes)), runs: library.actions.includes('run'), first, stands: false, ran: false, failed: false, complete: false };
      return wardrobe;
    }));
    this.#stills = each(BODIES, (body, at) => {
      const [width, height] = [8, HEADS[body] + FEET];
      return { texture: upload(FIRST - 1 - at, { width, height, rgba: new Uint8Array(width * height * 4) }), frame: { x: 0, y: 0, width, height } };
    });
  }

  /** The look that goes with a name, always the same object. */
  look(body: Body, name: string): Look {
    const key = `${body} ${name}`;
    let look = this.#looks.get(key);
    if (!look) this.#looks.set(key, (look = lookOf(this.#outfits, body, name)));
    return look;
  }

  /** A clear picture, as high as people of this body are above the near corner of their tile. */
  still(body: Body): Sprite { return this.#stills[body]; }

  /** Puts a look together. `last` is what the same person wore, which shows until the new pictures are there, if they are of the same kind. */
  wear(size: Size, look: Look, last?: Worn): Worn {
    const wardrobe = this.#wardrobes[size][look.body];
    // The library would show something else for what it does not know, such as a sword for a whip.
    const parts = look.parts?.filter(({ shape }) => wardrobe.shapes.has(shape)) ?? [];
    return { figure: wardrobe.library.figure({ ...look, parts }, last?.wardrobe === wardrobe ? last.figure : undefined)!, wardrobe };
  }

  /** Makes pictures that are waited for. Call it for each frame, before asking for those of anybody. */
  work(size: Size): void {
    for (const each of SIZES) for (const { library } of Object.values(this.#wardrobes[each])) {
      // Pictures of the other size stay only while somebody still shows them.
      library.maximumBytes = each === size ? this.#bytes : Math.min(this.#bytes, LEFT_BYTES);
      library.work(each === size ? WORK_MS : 0);
    }
    const both = Object.values(this.#wardrobes[size]);
    for (const wardrobe of both) {
      if (wardrobe.complete) continue;
      // First what everybody needs, and then what the first run and the first strike would have to wait for.
      const strip = wardrobe.first.strip(!this.opened || !wardrobe.stands ? 'idle' : wardrobe.runs && !wardrobe.ran ? 'run' : 'strike', 4);
      if (strip) [wardrobe.stands, wardrobe.failed] = [true, false];
      wardrobe.ran ||= strip?.action === 'run';
      wardrobe.complete = strip?.action === 'strike';
    }
    this.opened ||= both.every(({ stands, failed }) => stands || failed);
  }

  state(): Record<Size, Record<Body, FigureLibraryState>> {
    const of = (size: Size) => ({ man: this.#wardrobes[size].man.library.state(), woman: this.#wardrobes[size].woman.library.state() });
    return { fine: of('fine'), half: of('half') };
  }

  /** Stops loading, whatever became of the renderer. That is gone already, with all of the pictures. */
  destroy(): void {
    for (const size of SIZES) for (const { library } of Object.values(this.#wardrobes[size])) {
      try {
        library.destroy();
      } catch {
        // After a breakdown the renderer refuses everything. The library has stopped loading before it asks.
      }
    }
  }
}
