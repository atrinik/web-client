import { signal } from '@preact/signals';
import { TilewrightRenderer } from '@seraphinastudios/tilewright-render';

export type Backend = 'webgpu' | 'webgl2';
interface Made { readonly backend: Backend; destroy(): void }
type Create<R> = (canvas: HTMLCanvasElement, options: { backend?: Backend; smoothEdges?: boolean }) => Promise<R>;

/** A canvas nobody has drawn on: one that a renderer failed on may be of no use to another kind. */
type Fresh = () => HTMLCanvasElement;
const ALL: readonly Backend[] = ['webgl2', 'webgpu'];
export const NAMES = { webgpu: 'WebGPU', webgl2: 'WebGL 2' } as const satisfies Record<Backend, string>;

/**
 * Makes renderers, in another way if the wanted one does not work: a browser may lack it, or only seem to have it.
 * Also loads one before it is needed. It is in files of its own, one set for each way to draw, which are gone from
 * the site once a new version is there. Then the set that is loaded has to do.
 */
export class Renderers<R extends Made> {
  readonly #create: Create<R>;
  /** What was loaded last. */
  #loaded: Promise<Backend | undefined> = Promise.resolve(undefined);
  /** What stopped drawing since the page was opened. */
  readonly #broken = new Set<Backend>();

  constructor(create: Create<R>) {
    this.#create = create;
  }

  prepare(fresh: Fresh, backend?: Backend): void {
    const before = this.#loaded;
    this.#loaded = this.#first(fresh, backend, before).then((unused) => {
      unused.destroy();
      return unused.backend;
    }, () => before); // Entering the game tries again, and reports it.
  }

  /** Draws as asked for, or left to the browser, whose choice may change; otherwise in any way that works, with the same edges. */
  create(fresh: Fresh, backend?: Backend, smooth = false): Promise<R> { return this.#first(fresh, backend, this.#loaded, smooth); }

  /** Drawing in this way failed, so another is better from now on. */
  broke(backend: Backend): void { this.#broken.add(backend); }

  async #first(fresh: Fresh, wanted: Backend | undefined, loading: Promise<Backend | undefined>, smoothEdges = false): Promise<R> {
    const reasons = new Map<Backend | undefined, unknown>();
    const attempt = async (backend: Backend | undefined): Promise<R | undefined> => {
      if (reasons.has(backend)) return undefined;
      try {
        return await this.#create(fresh(), { smoothEdges, ...(backend && { backend }) });
      } catch (error) {
        reasons.set(backend, error);
        return undefined;
      }
    };
    // Left to the browser, it could choose what is broken.
    const doubtful = wanted ? this.#broken.has(wanted) : this.#broken.size > 0;
    const made = doubtful ? undefined : await attempt(wanted);
    if (made) return made;
    const loaded = await loading;
    const others = [...(loaded ? [loaded] : []), ...ALL].sort((a, b) => Number(this.#broken.has(a)) - Number(this.#broken.has(b)));
    for (const backend of others) {
      const other = await attempt(backend);
      if (other) return other;
    }
    // Why the wanted one fails, or the one that drew until it broke, says more than why the others do.
    const telling = reasons.has(wanted) ? wanted : [...this.#broken][0];
    throw reasons.get(telling);
  }
}

/**
 * How much drawing Tilewright takes on. It counts everything that is sent, on the screen or not, at the size it shows, so
 * the largest zoom costs most: almost 290 million in the densest places of the maps, where its own limit of 268 million
 * would stop the game, and up to 544 million once it counts large things in parts. Half of this is for that, and the other half
 * for the outlines of people, who keep to it by themselves (`MOST_LINES`). Tilewright takes no more.
 */
export const MOST_SAMPLES = 2 ** 32;

/** The last frame that was to have smooth edges had none, because the browser cannot draw them. */
export const jagged = signal(false);

export const renderers = new Renderers((canvas, options) => TilewrightRenderer.create(canvas, { ...options, maximumRasterSamples: MOST_SAMPLES }));
