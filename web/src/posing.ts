import type { TilewrightRenderer } from '@seraphinastudios/tilewright-render';
import type { Pixels } from './assets/art.ts';
import { Figures, type FigureFiles, type Look, type Worn } from './assets/figures.ts';
import type { Model } from './play/dyeing.ts';
import type { WorldView } from './play/play.ts';
import { renderers, type Backend } from './renderer.ts';

/** The size of a picture of somebody in a window, where the feet are in it, and what is behind them: neither dark nor bright things get lost on it. */
const POSE = { width: 80, height: 104, feet: [40, 90], behind: [0.33, 0.36, 0.38, 1] } as const;
interface Sitter { readonly canvas: HTMLCanvasElement; readonly model: Model; readonly facing: number; /** Hears what they really look like, which may lack a picture. */ readonly seen?: ((look: Look) => void) | undefined; /** The last picture that they are to hear of. */ told?: object; dressed?: Worn; version?: number; /** What could be shown when it was drawn. */ drawn?: number }

/** How long to wait before what is missing is asked for again. The library takes five seconds for that. */
const AGAIN_MS = 5100;

/** Whoever is to be drawn in a window, until that is done. */
export class Poses {
  readonly #sitters = new Set<Sitter>();

  get size(): number { return this.#sitters.size; }
  /** Everybody shows what there is for now. */
  isDone({ version }: Figures): boolean { return [...this.#sitters].every(({ drawn }) => drawn === version); }

  /** Draws somebody on a canvas, once their pictures are there. Returns what gives it up. */
  add(canvas: HTMLCanvasElement, model: Model, facing: number, seen?: (look: Look) => void): () => void {
    const sitter: Sitter = { canvas, model, facing, seen };
    this.#sitters.add(sitter);
    return () => this.#sitters.delete(sitter);
  }

  /**
   * Draws one of those who wait for it, by way of the canvas of the renderer, which shows something else next. Without one the picture is read back,
   * since WebGPU leaves a canvas empty that is not in the page. The renderer can do nothing else until the promise for that is settled.
   */
  draw(renderer: TilewrightRenderer, figures: Figures, from?: HTMLCanvasElement): Promise<void> | undefined {
    if (renderer.width < POSE.width || renderer.height < POSE.height) return undefined;
    for (const sitter of this.#sitters) {
      if (sitter.drawn === figures.version) continue;
      const { canvas, model: { body, name, gear, shoots }, facing } = sitter;
      try {
        // Other things can be shown than before.
        if (!sitter.dressed || sitter.version !== figures.version) [sitter.dressed, sitter.version] = [figures.wear('fine', figures.dressed('fine', figures.look(body, name, gear.chosen), gear, shoots)), figures.version];
        // There is none, unless its files come later.
        if (!sitter.dressed.wardrobe.library && sitter.dressed.wardrobe.failed) {
          sitter.drawn = figures.version;
          continue;
        }
        const strip = sitter.dressed.figure.strip('idle', facing);
        // Until its own picture is there.
        if (strip?.facing !== facing) continue;
        const { look } = sitter.dressed;
        const { texture, frame, pivot } = strip.animation.frames[0]!;
        const [x, y] = [POSE.feet[0] - Math.round(pivot![0]), POSE.feet[1] - Math.round(pivot![1])];
        renderer.submit(renderer.scene({ clearColor: POSE.behind }).sprite({ id: 1, texture, frame: frame!, x, y, width: frame!.width, height: frame!.height, sampling: 'nearest' }));
        const paint = (put: (context: CanvasRenderingContext2D) => void) => {
          [canvas.width, canvas.height] = [POSE.width, POSE.height];
          put(canvas.getContext('2d')!);
          if (sitter.seen) void this.#tell(sitter, figures, look);
        };
        if (!from) {
          sitter.drawn = figures.version;
          return renderer.readFrame().then(({ rgba, width, height }) => {
            // Somebody else may be asked for by now, on the same canvas.
            if (this.#sitters.has(sitter)) paint((context) => context.putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0));
          });
        }
        // The browser may leave a picture out, and then there is nothing to copy.
        if (!renderer.render()) return undefined;
        paint((context) => context.drawImage(from, 0, 0, POSE.width, POSE.height, 0, 0, POSE.width, POSE.height));
      } catch (error) {
        // Without a game there is nothing else to draw, and it is over.
        if (!from) throw error;
        // The game goes on without it.
        console.warn('no picture for a window:', error);
      }
      sitter.drawn = figures.version;
      return undefined;
    }
    return undefined;
  }

  /** Tells what somebody looks like once it is known whether they can always look so: the picture shows them standing, and says nothing of what they fight in. */
  async #tell(sitter: Sitter, figures: Figures, look: Look): Promise<void> {
    const told = (sitter.told = {});
    const isLast = () => this.#sitters.has(sitter) && sitter.told === told;
    for (let isAgain = false; ; isAgain = true) {
      const lacking = await figures.lacking('fine', look);
      if (!lacking || !isLast()) return;
      if (lacking.size === 0 && isAgain) {
        // The picture may be without it.
        delete sitter.dressed;
        delete sitter.drawn;
        return;
      }
      sitter.seen!({ ...look, parts: (look.parts ?? []).filter(({ shape }) => !lacking.has(shape)) });
      if (lacking.size === 0) return;
      await new Promise((done) => setTimeout(done, AGAIN_MS));
      if (!isLast()) return;
    }
  }
}

/** So long the studio rests between looks at whether anything has changed. */
const REST_MS = 250;
/** Hears of a studio. Once it is closed nothing more is told. */
export interface Hears { ready(): void; /** There will be no pictures, or no more. */ failed(error: unknown): void }

/** Draws people in windows while there is no game that could: with a small renderer of its own, whose canvas nobody sees. */
export class Studio {
  readonly #hears: Hears;
  readonly #create: typeof renderers.create;
  readonly #poses = new Poses();
  #renderer: TilewrightRenderer | undefined;
  #figures: Figures | undefined;
  #ended = false;
  #frame = 0;
  #rest: ReturnType<typeof setTimeout> | undefined;

  constructor(hears: Hears, create: typeof renderers.create = (...how) => renderers.create(...how)) { [this.#hears, this.#create] = [hears, create]; }

  readonly pose: NonNullable<WorldView['pose']> = (canvas, model, facing, seen) => {
    const end = this.#poses.add(canvas, model, facing, seen);
    if (this.#rest !== undefined) this.#next();
    return end;
  };

  async open(files: FigureFiles, backend?: Backend): Promise<void> {
    try {
      const renderer = await this.#create(() => {
        const canvas = document.createElement('canvas');
        [canvas.width, canvas.height] = [POSE.width, POSE.height];
        return canvas;
      }, backend);
      if (this.#ended) return renderer.destroy();
      this.#renderer = renderer;
      renderer.resize(POSE.width, POSE.height);
      this.#figures = new Figures(renderer, (id: number, pixels: Pixels) => renderer.uploadTexture({ id, ...pixels }), files);
      this.#next();
      this.#hears.ready();
    } catch (error) {
      this.#fail(error);
    }
  }

  #next(): void {
    clearTimeout(this.#rest);
    this.#rest = undefined;
    this.#frame = requestAnimationFrame(this.#draw);
  }

  readonly #draw = (): void => {
    try {
      // Nobody walks or fights here, so only what shows is loaded.
      this.#figures!.work('fine', true);
      const reading = this.#poses.draw(this.#renderer!, this.#figures!);
      if (reading) reading.then(() => { if (!this.#ended) this.#next(); }, (error: unknown) => this.#fail(error));
      // A picture that could not be loaded may come later.
      else if (this.#poses.isDone(this.#figures!)) this.#rest = setTimeout(() => this.#next(), REST_MS);
      else this.#next();
    } catch (error) {
      this.#fail(error);
    }
  };

  #fail(error: unknown): void {
    if (this.#ended) return;
    this.close();
    this.#hears.failed(error);
  }

  close(): void {
    this.#ended = true;
    clearTimeout(this.#rest);
    this.#rest = undefined;
    cancelAnimationFrame(this.#frame);
    // A browser has only a few of these for a page, and the game needs one.
    this.#figures?.destroy();
    this.#renderer?.destroy();
    this.#figures = this.#renderer = undefined;
  }
}
