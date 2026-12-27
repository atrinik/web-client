import type { TilewrightRenderer } from '@seraphinastudios/tilewright-render';
import type { Pixels } from './assets/art.ts';
import { Figures, type FigureFiles, type Worn } from './assets/figures.ts';
import type { Model } from './play/dyeing.ts';
import type { WorldView } from './play/play.ts';
import { renderers, type Backend } from './renderer.ts';

/** The size of a picture of somebody in a window, where the feet are in it, and what is behind them: neither dark nor bright things get lost on it. */
const POSE = { width: 80, height: 104, feet: [40, 90], behind: [0.33, 0.36, 0.38, 1] } as const;
interface Sitter { readonly canvas: HTMLCanvasElement; readonly model: Model; readonly facing: number; dressed?: Worn; version?: number; /** What could be shown when it was drawn. */ drawn?: number }

/** Whoever is to be drawn in a window, until that is done. */
export class Poses {
  readonly #sitters = new Set<Sitter>();

  get size(): number { return this.#sitters.size; }

  /** Draws somebody on a canvas, once their pictures are there. Returns what gives it up. */
  add(canvas: HTMLCanvasElement, model: Model, facing: number): () => void {
    const sitter: Sitter = { canvas, model, facing };
    this.#sitters.add(sitter);
    return () => this.#sitters.delete(sitter);
  }

  /** Draws one of those who wait for it, by way of the canvas of the renderer, which shows something else next. */
  draw(renderer: TilewrightRenderer, figures: Figures, from: HTMLCanvasElement): void {
    if (renderer.width < POSE.width || renderer.height < POSE.height) return;
    for (const sitter of this.#sitters) {
      if (sitter.drawn === figures.version) continue;
      const { canvas, model: { body, name, gear, shoots }, facing } = sitter;
      try {
        // Other things can be shown than before.
        if (!sitter.dressed || sitter.version !== figures.version) [sitter.dressed, sitter.version] = [figures.wear('fine', figures.dressed('fine', figures.look(body, name, gear.chosen), gear, shoots)), figures.version];
        const strip = sitter.dressed.figure.strip('idle', facing);
        // Until its own picture is there.
        if (strip?.facing !== facing) continue;
        const { texture, frame, pivot } = strip.animation.frames[0]!;
        const [x, y] = [POSE.feet[0] - Math.round(pivot![0]), POSE.feet[1] - Math.round(pivot![1])];
        renderer.submit(renderer.scene({ clearColor: POSE.behind }).sprite({ id: 1, texture, frame: frame!, x, y, width: frame!.width, height: frame!.height, sampling: 'nearest' }));
        // The browser may leave a picture out, and then there is nothing to copy.
        if (!renderer.render()) return;
        [canvas.width, canvas.height] = [POSE.width, POSE.height];
        canvas.getContext('2d')!.drawImage(from, 0, 0, POSE.width, POSE.height, 0, 0, POSE.width, POSE.height);
      } catch (error) {
        // The game goes on without it.
        console.warn('no picture for a window:', error);
      }
      sitter.drawn = figures.version;
      return;
    }
  }
}

/** Draws people in windows while there is no game that could: on a small canvas of its own, which nobody sees. */
export class Studio {
  readonly #poses = new Poses();
  #canvas: HTMLCanvasElement | undefined;
  #renderer: TilewrightRenderer | undefined;
  #figures: Figures | undefined;
  #ended = false;
  #frame = 0;

  readonly pose: NonNullable<WorldView['pose']> = (canvas, model, facing) => this.#poses.add(canvas, model, facing);

  /** Fails if this device cannot draw them. */
  async open(files: FigureFiles, backend?: Backend): Promise<void> {
    const renderer = await renderers.create(() => {
      const canvas = document.createElement('canvas');
      [canvas.width, canvas.height] = [POSE.width, POSE.height];
      return (this.#canvas = canvas);
    }, backend);
    if (this.#ended) return renderer.destroy();
    this.#renderer = renderer;
    renderer.resize(POSE.width, POSE.height);
    this.#figures = new Figures(renderer, (id: number, pixels: Pixels) => renderer.uploadTexture({ id, ...pixels }), files);
    this.#frame = requestAnimationFrame(this.#draw);
  }

  readonly #draw = (): void => {
    this.#frame = requestAnimationFrame(this.#draw);
    try {
      // Nobody walks or fights here, so only what shows is loaded.
      this.#figures!.work('fine', true);
      this.#poses.draw(this.#renderer!, this.#figures!, this.#canvas!);
    } catch (error) {
      console.warn('no more pictures of people here:', error);
      this.close();
    }
  };

  close(): void {
    this.#ended = true;
    cancelAnimationFrame(this.#frame);
    // A browser has only a few of these for a page, and the game needs one.
    this.#figures?.destroy();
    this.#renderer?.destroy();
    this.#figures = this.#renderer = this.#canvas = undefined;
  }
}
