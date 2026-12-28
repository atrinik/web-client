import type { GroundPictureInput, TextureHandle } from '@seraphinastudios/tilewright-render';
import type { Outline, Pixels, Sprite } from './art.ts';
import { lay } from './lying.ts';
import { outline, points } from './outline.ts';
import type { Instead, Kind, Objects } from '../world/objects.ts';

/** The textures of the sheets begin here, those of outlines, and those of what lies. */
const [FIRST, LINES, PARTS] = [750_000, 751_000, 752_000] as const;
/** The pictures of ground of what lies begin here. The world has 65,536, and `Soils` counts from 1. */
const GROUND = 60_000;
/** About as long as one picture of the world shows. */
const PAUSE_MS = 16;

export interface SheetSource {
  load(file: string): Promise<Pixels>;
  upload(id: number, pixels: Pixels): TextureHandle;
  set(number: number, picture: GroundPictureInput): void;
}
interface Sheet { readonly full: TextureHandle; readonly half: TextureHandle; readonly pixels: Pixels }

/** The sheets with the new pictures of things. Each is loaded when something needs it first. */
export class Sheets {
  readonly list: Objects;
  readonly #source: SheetSource;
  readonly #ready: () => void;
  readonly #sheets = new Map<number, Sheet | 'loading' | 'missing'>();
  readonly #sprites = new Map<string, Sprite>();
  readonly #outlines = new Map<string, Outline>();
  /** What lies, by its kind, version and detail: its pictures of ground for even tiles and for odd ones, as `Laid` has them, and what of it stands. */
  readonly #laid = new Map<string, { readonly pictures: readonly [even: number, odd: number]; readonly above?: Sprite | undefined }>();
  /** How many sheets are on their way. */
  pending = 0;

  /** `ready` is called when a sheet asked for before has arrived. */
  constructor(list: Objects, source: SheetSource, ready: () => void) { [this.list, this.#source, this.#ready] = [list, source, ready]; }

  /** What stands for an old picture; nothing if that stays, also because a sheet is not there. */
  instead(name: string): Instead | undefined {
    const found = this.list.get(name);
    return found && [found.kind, found.raised].every((kind) => !kind || this.#sheets.get(kind.sheet) !== 'missing') ? found : undefined;
  }

  /** One version of a picture; undefined if its sheet failed, and then the old picture shows. */
  get(kind: Kind, variant: number): Sprite | 'loading' | undefined {
    const key = `${kind.name} ${variant}`;
    const known = this.#sprites.get(key);
    if (known) return known;
    const sheet = this.#sheet(kind.sheet);
    if (typeof sheet === 'string') return sheet === 'loading' ? sheet : undefined;
    const [full, half] = ([[sheet.full, 2], [sheet.half, 1]] as const).map(([texture, detail], size): Sprite => {
      const [x, y, width, height, right, down] = kind.variants[variant]![size]!;
      return { texture, frame: { x, y, width, height }, fine: { detail, foot: [right, down] } };
    });
    const sprite = { ...full!, half: half! };
    this.#sprites.set(key, sprite);
    return sprite;
  }

  /** How something shows that people walk on, once its sheet is there. */
  laid(kind: Kind, variant: number, detail: number): { readonly pictures: readonly [even: number, odd: number]; readonly above?: Sprite | undefined } | undefined { return this.#laid.get(`${kind.name} ${variant} ${detail}`); }

  /** The outline of the smaller size, whose pixels are as large as the world's. */
  outline(kind: Kind, variant: number): Outline | undefined {
    const key = `${kind.name} ${variant}`;
    const sheet = this.#sheets.get(kind.sheet);
    if (this.#outlines.has(key) || typeof sheet !== 'object') return this.#outlines.get(key);
    const [x, y, width, height] = kind.variants[variant]![1];
    const rgba = new Uint8ClampedArray(width * height * 4);
    for (let row = 0; row < height; row += 1) rgba.set(sheet.pixels.rgba.subarray(((y + row) * sheet.pixels.width + x) * 4, ((y + row) * sheet.pixels.width + x + width) * 4), row * width * 4);
    const line = outline({ width, height, rgba });
    const made = { sprite: { texture: this.#source.upload(LINES + this.#outlines.size, line), frame: { x: 0, y: 0, width: line.width, height: line.height } }, points: points({ width, height, rgba }) };
    this.#outlines.set(key, made);
    return made;
  }

  /** Whether any sheet turned out not to be there. */
  get isBroken(): boolean { return [...this.#sheets.values()].includes('missing'); }

  /** Asks for all that nobody needed yet, so that nothing comes late. */
  rest(): void { this.list.sheets.forEach((_, sheet) => this.#sheet(sheet)); }

  #sheet(number: number): Sheet | 'loading' | 'missing' {
    const known = this.#sheets.get(number);
    if (known) return known;
    this.#sheets.set(number, 'loading');
    this.pending += 1;
    Promise.all(this.list.sheets[number]!.map((file) => this.#source.load(file))).then(async ([full, half]) => {
      const lying = this.list.lying(number);
      for (const [size, [pixels, detail]] of ([[full!, 2], [half!, 1]] as const).entries()) {
        // One after the other, so that the world can be drawn in between.
        if (size > 0 && lying.length > 0) await new Promise((done) => { setTimeout(done, PAUSE_MS); });
        const cuttings = lying.map(([kind, variant]) => kind.variants[variant]![size]!);
        lay(pixels, cuttings, detail, (all) => this.#source.upload(PARTS + 2 * number + size, all)).forEach(({ grounds: [even, odd], above }, at) => {
          const [first, [kind, variant]] = [GROUND + 2 * this.#laid.size, lying[at]!];
          this.#source.set(first, even);
          this.#source.set(first + 1, odd);
          this.#laid.set(`${kind.name} ${variant} ${detail}`, { pictures: [first, first + 1], above });
        });
      }
      this.#sheets.set(number, { full: this.#source.upload(FIRST + 2 * number, full!), half: this.#source.upload(FIRST + 2 * number + 1, half!), pixels: half! });
    }).catch((error: unknown) => {
      this.#sheets.set(number, 'missing');
      console.warn('things keep their old pictures:', error);
    }).finally(() => {
      this.pending -= 1;
      this.#ready();
    });
    return 'loading';
  }
}
