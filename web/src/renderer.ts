import { TilewrightRenderer } from '@seraphinastudios/tilewright-render';

export type Backend = 'webgpu' | 'webgl2';
interface Made { readonly backend: Backend; destroy(): void }
type Create<R> = (canvas: HTMLCanvasElement, options: { backend?: Backend }) => Promise<R>;

/**
 * Loads the renderer before it is needed. It is in files of its own, one set
 * for each way to draw, which are gone from the site once a new version is
 * there. Then the set that is loaded has to do.
 */
export class Renderers<R extends Made> {
  readonly #create: Create<R>;
  /** What was loaded last. */
  #loaded: Promise<Backend | undefined> = Promise.resolve(undefined);

  constructor(create: Create<R>) {
    this.#create = create;
  }

  prepare(canvas: HTMLCanvasElement, backend?: Backend): void {
    const before = this.#loaded;
    this.#loaded = this.#create(canvas, backend ? { backend } : {}).then((unused) => {
      unused.destroy();
      return unused.backend;
    }, () => before); // Entering the game tries again, and reports it.
  }

  /** Draws as asked for, or left to the browser, whose choice may change; otherwise with what is loaded. */
  async create(canvas: HTMLCanvasElement, backend?: Backend): Promise<R> {
    try {
      return await this.#create(canvas, backend ? { backend } : {});
    } catch (error) {
      const loaded = await this.#loaded;
      if (!loaded) throw error;
      return this.#create(canvas, { backend: loaded }).catch(() => { throw error; });
    }
  }
}

export const renderers = new Renderers((canvas, options) => TilewrightRenderer.create(canvas, options));
