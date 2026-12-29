import type { TilewrightRenderer } from '@seraphinastudios/tilewright-render';
import type { Pixels } from './assets/art.ts';
import { Figures, type FigureFiles, type Look, type Worn } from './assets/figures.ts';
import type { Model, Somebody } from './play/dyeing.ts';
import type { WorldView } from './play/play.ts';
import { renderers, type Backend } from './renderer.ts';

/** The size of a picture of somebody in a window, where the feet are in it, and what is behind them: neither dark nor bright things get lost on it. */
const POSE = { width: 80, height: 104, feet: [40, 90], behind: [0.33, 0.36, 0.38, 1] } as const;
interface Sitter {
  readonly canvas: HTMLCanvasElement;
  readonly model: Model | Somebody;
  readonly facing: number;
  /** Hears what they really look like, which may lack a picture. */
  readonly seen?: ((look: Look) => void) | undefined;
  dressed?: Worn | undefined;
  version?: number;
  /** What could be shown when it was drawn. */
  drawn?: number;
  /** What could be shown when drawing them failed. */
  broken?: number;
  /** The picture on the canvas. */
  painted?: object;
  check?: Check | undefined;
}
/** Whether somebody can always look as they do now. */
interface Check {
  /** What of their look cannot be loaded, once that is known, and when it was. */
  lacking?: { readonly shapes: ReadonlySet<string>; readonly at: number };
  /** What was said to be missing, once something was said. */
  told?: string;
}

/** How long to wait before what is missing is asked for again. The library takes five seconds for that. */
const AGAIN_MS = 5100;

/** What they look like: a model as it says, and anybody else as in the world. Nothing for whoever is none of the new people. */
function looksOf(figures: Figures, model: Model | Somebody): Look | undefined {
  const adult = 'body' in model ? undefined : figures.dressing(model.animation);
  const { name, gear } = adult ? { name: '', gear: adult.gear } : model;
  const fixed = 'body' in model ? undefined : figures.fixed(model.animation);
  const body = 'body' in model ? model.body : figures.body(model.animation, gear?.chosen);
  if (fixed || !body) return fixed;
  const plain = figures.look(body, name, gear?.chosen);
  return gear ? figures.dressed('fine', plain, gear, 'body' in model && model.shoots) : plain;
}

/** Whoever is to be drawn in a window, until that is done. */
export class Poses {
  readonly #sitters = new Set<Sitter>();

  get size(): number { return this.#sitters.size; }
  /** Everybody shows what there is for now, and has heard so. */
  isDone({ version }: Figures): boolean { return [...this.#sitters].every(({ drawn, check }) => drawn === version && (!check?.lacking || check.told !== undefined)); }

  /** Draws somebody on a canvas, once their pictures are there. Returns what gives it up. */
  add(canvas: HTMLCanvasElement, model: Model | Somebody, facing: number, seen?: (look: Look) => void): () => void {
    const sitter: Sitter = { canvas, model, facing, seen };
    this.#sitters.add(sitter);
    return () => this.#sitters.delete(sitter);
  }

  /** Everybody is drawn again with the next figures: the pictures of those before are gone. */
  renew(): void {
    for (const sitter of this.#sitters) for (const key of ['dressed', 'version', 'drawn', 'broken', 'painted', 'check'] as const) delete sitter[key];
  }

  /**
   * Draws one of those who wait for it, by way of the canvas of the renderer, which shows something else next. Without one the picture is read back,
   * since WebGPU leaves a canvas empty that is not in the page. The renderer can do nothing else until the promise for that is settled.
   * Call it once after each `work` of the figures: everybody's picture is asked for each time, since another one may come for the same look.
   */
  draw(renderer: TilewrightRenderer, figures: Figures, from?: HTMLCanvasElement): Promise<void> | undefined {
    if (renderer.width < POSE.width || renderer.height < POSE.height) return undefined;
    let isTaken = false;
    let reading: Promise<void> | undefined;
    for (const sitter of this.#sitters) {
      const { canvas, model, facing } = sitter;
      if (sitter.broken === figures.version) continue;
      let texture: object | undefined;
      try {
        // Other things can be shown than before.
        if (!sitter.dressed || sitter.version !== figures.version) {
          const look = looksOf(figures, model);
          [sitter.dressed, sitter.version] = [look && figures.wear('fine', look), figures.version];
          sitter.check = undefined;
        }
        // There is none, unless its files come later.
        if (!sitter.dressed || !sitter.dressed.wardrobe.library && sitter.dressed.wardrobe.failed) {
          sitter.drawn = figures.version;
          continue;
        }
        const strip = sitter.dressed.figure.strip('idle', facing);
        // Until its own picture is there.
        if (strip?.facing !== facing) continue;
        texture = strip.texture;
        if (texture === sitter.painted) {
          sitter.drawn = figures.version;
          this.#check(sitter, figures, sitter.dressed, strip.missing);
          continue;
        }
        if (isTaken) continue;
        isTaken = true;
        const { frame, pivot } = strip.animation.frames[0]!;
        const [x, y] = [POSE.feet[0] - Math.round(pivot![0]), POSE.feet[1] - Math.round(pivot![1])];
        renderer.submit(renderer.scene({ clearColor: POSE.behind }).sprite({ id: 1, texture: strip.texture, frame: frame!, x, y, width: frame!.width, height: frame!.height, sampling: 'nearest' }));
        const paint = (put: (context: CanvasRenderingContext2D) => void) => {
          [canvas.width, canvas.height] = [POSE.width, POSE.height];
          put(canvas.getContext('2d')!);
        };
        if (from) {
          // The browser may leave a picture out, and then there is nothing to copy.
          if (!renderer.render()) continue;
          paint((context) => context.drawImage(from, 0, 0, POSE.width, POSE.height, 0, 0, POSE.width, POSE.height));
        } else {
          reading = renderer.readFrame().then(({ rgba, width, height }) => {
            // Somebody else may be asked for by now, on the same canvas.
            if (this.#sitters.has(sitter)) paint((context) => context.putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0));
          });
        }
      } catch (error) {
        // Without a game there is nothing else to draw, and it is over.
        if (!from) throw error;
        // The game goes on without it.
        console.warn('no picture for a window:', error);
        sitter.broken = figures.version;
      }
      sitter.drawn = figures.version;
      if (texture) sitter.painted = texture;
    }
    return reading;
  }

  /**
   * Tells somebody whose picture is on the canvas what they look like, once it is known whether they can always look so: the picture shows them
   * standing, and says nothing of what they fight in. It may also be one from before something could be loaded, and says itself what is `missing`,
   * until the library has made another.
   */
  #check(sitter: Sitter, figures: Figures, { look }: Worn, missing: readonly string[]): void {
    if (!sitter.seen) return;
    if (!sitter.check) {
      const check: Check = {};
      sitter.check = check;
      void figures.lacking('fine', look).then((shapes) => { if (shapes) check.lacking = { shapes, at: performance.now() }; });
      return;
    }
    const { check } = sitter;
    if (!check.lacking) return;
    const { shapes, at } = check.lacking;
    const gone = (look.parts ?? []).filter(({ shape }) => shapes.has(shape) || missing.includes(shape));
    const told = gone.map(({ shape }) => shape).join();
    if (check.told !== told) {
      check.told = told;
      sitter.seen({ ...look, parts: (look.parts ?? []).filter((part) => !gone.includes(part)) });
    }
    if (shapes.size > 0 && performance.now() - at > AGAIN_MS) sitter.check = undefined;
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
