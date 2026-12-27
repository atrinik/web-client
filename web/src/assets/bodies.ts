import { signal } from '@preact/signals';
import type { Body, Size } from './figures.ts';

/** What the files of a body say of its pictures, near and far. */
export type BodyFile = Readonly<Record<Size, unknown>>;
/** How long to wait before files that could not be loaded are asked for again. */
const AGAIN_MS = 60_000;

/** The files of all bodies. Those of a body are loaded when somebody first has it, and then stay. */
export class Bodies {
  /** All that there are, in the order of the lists. */
  readonly names: readonly Body[];
  readonly #load: (body: Body) => Promise<BodyFile>;
  readonly #there: Map<Body, BodyFile>;
  readonly #coming = new Set<Body>();
  readonly #missing = new Map<Body, number>();
  readonly #news = signal(0);

  constructor(names: readonly Body[], load: (body: Body) => Promise<BodyFile>, there: Iterable<readonly [Body, BodyFile]> = []) { [this.names, this.#load, this.#there] = [names, load, new Map(there)]; }

  /** The files of a body; nothing while they are not there. Asking loads them, so ask only for a body that somebody has, or may choose. */
  get(body: Body): BodyFile | undefined {
    const file = this.#there.get(body);
    if (!file) void this.#bring(body);
    return file;
  }

  /** The same for what is worked out from signals: it is worked out again once they are there, or cannot be loaded. */
  use(body: Body): BodyFile | undefined {
    void this.#news.value;
    return this.get(body);
  }

  /** They cannot be loaded for now. This can be used in the same way. */
  isMissing(body: Body): boolean {
    void this.#news.value;
    return this.#missing.has(body) || !this.names.includes(body);
  }

  /** They say something else than they should, so there is no use in asking for them again. */
  spoil(body: Body): void {
    this.#there.delete(body);
    this.#missing.set(body, Infinity);
    this.#news.value += 1;
  }

  async #bring(body: Body): Promise<void> {
    if (this.#coming.has(body) || !this.names.includes(body) || performance.now() - (this.#missing.get(body) ?? -Infinity) < AGAIN_MS) return;
    this.#coming.add(body);
    try {
      this.#there.set(body, await this.#load(body));
      this.#missing.delete(body);
    } catch (error) {
      this.#missing.set(body, performance.now());
      console.warn(`no new pictures of a ${body}:`, error);
    }
    this.#coming.delete(body);
    this.#news.value += 1;
  }
}
