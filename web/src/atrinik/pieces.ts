import { decodePiece, pieceName, type Piece } from '@seraphinastudios/tilewright-pack/piece';

/** Pieces fetched at the same time. */
const AT_ONCE = 6;
/** PIECE.md allows no more. */
const LARGEST = 1 << 20;
const TIMEOUT_MS = 20_000;
/** Waits before another try; the last one goes on. */
const PAUSES = [500, 2000, 8000, 30_000] as const;
/** After so many failures the world shows without the piece until it comes. */
const PATIENCE = 2;

/** What this needs from the page, so that tests can supply it. */
export interface Surroundings {
  get(url: string, options: RequestInit): Promise<Response>;
  /** Runs something later; returns how to prevent it. */
  later(run: () => void, milliseconds: number): () => void;
}

/** It will not get better by asking again. */
class Useless extends Error {}
/** The server wants no more questions for so long. */
class Busy extends Error {
  readonly milliseconds: number;
  constructor(milliseconds: number) {
    super('the server is busy');
    this.milliseconds = milliseconds;
  }
}

/** Fetches the pieces of the world, those wanted most first. The browser keeps them in its ordinary cache. */
export class Pieces {
  readonly #address: string;
  readonly #around: Surroundings;
  readonly #arrived: () => void;
  /** Those there are; undefined for one that cannot be had. */
  readonly #known = new Map<string, Piece | undefined>();
  readonly #failures = new Map<string, number>();
  readonly #loading = new Set<string>();
  readonly #pauses = new Map<string, () => void>();
  #wanted: readonly string[] = [];
  #held: (() => void) | undefined;
  readonly #abort = new AbortController();
  /** What was read, before packing. */
  bytes = 0;

  /** `arrived` is called whenever something about any piece has changed. */
  constructor(address: string, around: Surroundings, arrived: () => void) {
    this.#address = address;
    this.#around = around;
    this.#arrived = arrived;
  }

  /** Asks for these and forgets all others. */
  want(names: readonly string[]): void {
    this.#wanted = [...new Set(names)];
    const wanted = new Set(this.#wanted);
    for (const map of [this.#known, this.#failures]) for (const name of map.keys()) if (!wanted.has(name)) map.delete(name);
    for (const [name, cancel] of this.#pauses) if (!wanted.has(name)) {
      cancel();
      this.#pauses.delete(name);
    }
    this.#go();
  }

  get(name: string): Piece | undefined { return this.#known.get(name); }

  /** Whether there is nothing to wait for: it has arrived, or it may never. */
  settled(name: string): boolean { return this.#known.has(name) || (this.#failures.get(name) ?? 0) >= PATIENCE; }

  /** Takes the pieces of a connection before this one. */
  adopt(before: Pick<Pieces, 'all'>): void { for (const [name, piece] of before.all()) this.#known.set(name, piece); }

  *all(): Iterable<readonly [string, Piece]> { for (const [name, piece] of this.#known) if (piece) yield [name, piece]; }

  stop(): void {
    this.#abort.abort();
    this.#held?.();
    for (const cancel of this.#pauses.values()) cancel();
    this.#pauses.clear();
  }

  #go(): void {
    if (this.#held || this.#abort.signal.aborted) return;
    for (const name of this.#wanted) {
      if (this.#loading.size >= AT_ONCE) return;
      if (this.#known.has(name) || this.#loading.has(name) || this.#pauses.has(name)) continue;
      this.#loading.add(name);
      void this.#load(name);
    }
  }

  async #load(name: string): Promise<void> {
    let piece: Piece | undefined;
    let failure: unknown;
    try {
      piece = await this.#fetch(name);
    } catch (error) {
      failure = error;
    }
    this.#loading.delete(name);
    if (this.#abort.signal.aborted) return;
    if (this.#wanted.includes(name)) this.#note(name, piece, failure);
    this.#go();
  }

  #note(name: string, piece: Piece | undefined, failure: unknown): void {
    if (failure instanceof Busy) {
      this.#held?.();
      this.#held = this.#around.later(() => {
        this.#held = undefined;
        this.#go();
      }, failure.milliseconds);
      return;
    }
    if (piece || failure instanceof Useless) this.#known.set(name, piece);
    else {
      const failures = (this.#failures.get(name) ?? 0) + 1;
      this.#failures.set(name, failures);
      this.#pauses.set(name, this.#around.later(() => {
        this.#pauses.delete(name);
        this.#go();
      }, PAUSES[Math.min(failures, PAUSES.length) - 1]!));
    }
    if (!piece) console.warn(`no piece ${name}:`, failure);
    this.#arrived();
  }

  async #fetch(name: string): Promise<Piece> {
    // What is in the cache may be damaged; then the server is asked itself.
    for (const cache of ['default', 'reload'] as const) {
      const response = await this.#around.get(`${this.#address}${name}`, {
        cache, credentials: 'omit', signal: AbortSignal.any([this.#abort.signal, AbortSignal.timeout(TIMEOUT_MS)]),
      });
      if (response.status === 429) throw new Busy(Math.min(60, Math.max(1, Number(response.headers.get('Retry-After')) || 1)) * 1000);
      if (response.status === 404) throw new Useless('the server does not have it');
      if (!response.ok) throw new Error(`the server answered ${response.status}`);
      const data = new Uint8Array(await response.arrayBuffer());
      if (data.length > LARGEST || await pieceName(data) !== name) continue;
      this.bytes += data.length;
      try {
        return decodePiece(data);
      } catch (error) {
        throw new Useless(error instanceof Error ? error.message : 'unreadable');
      }
    }
    throw new Useless('the server sent something else');
  }
}
