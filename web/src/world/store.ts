/** Keeps map pieces by the digest of their bytes, so that a place seen before needs no download. */
export interface Store {
  /** What is there of these; never fails, and never takes long. */
  get(keys: readonly string[]): Promise<ReadonlyMap<string, Uint8Array>>;
  put(key: string, bytes: Uint8Array): void;
}

/** For browsers that keep nothing: every visit asks for all pieces again. */
export const NOTHING: Store = { get: () => Promise.resolve(new Map()), put: () => {} };

const NAME = 'atrinik.map-pieces';
/** The world is about 5 MB, and pieces of older releases go when room is needed. */
export const LIMIT = 12 * 1024 * 1024;
const DAY = 86_400_000;
/** A browser that does not answer must not hold up the game. */
const PATIENCE_MS = 1500;

interface Use { readonly size: number; readonly day: number }

const done = <T>(request: IDBRequest<T>): Promise<T> => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
const soon = <T>(work: Promise<T>, ms: number): Promise<T> => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('the browser storage does not answer')), ms);
  work.then(resolve, reject).finally(() => clearTimeout(timer));
});

/**
 * Pieces in the browser's own database. Storage may be refused, full, or cleared
 * at any time; then there is simply nothing there.
 */
export class BrowserStore implements Store {
  readonly #open: () => Promise<IDBDatabase>;
  readonly #limit: number;
  readonly #today: () => number;
  readonly #patience: number;
  #database: Promise<IDBDatabase> | undefined;
  #broken = false;
  /** Everything kept, once something is to be added. */
  #uses: Promise<Map<string, Use>> | undefined;
  #queue: Promise<void> = Promise.resolve();

  constructor(factory: () => IDBFactory = () => indexedDB, limit = LIMIT, now: () => number = Date.now, patience = PATIENCE_MS) {
    this.#patience = patience;
    this.#limit = limit;
    this.#today = () => Math.floor(now() / DAY);
    this.#open = () => soon(new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory().open(NAME, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('pieces');
        request.result.createObjectStore('uses');
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const database = request.result;
        // Another tab may want to change or delete it.
        database.onversionchange = () => { this.#broken = true; database.close(); };
        database.onclose = () => (this.#broken = true);
        resolve(database);
      };
    }), patience);
  }

  /** Runs with the database, or gives nothing and stops trying. */
  async #with<T>(work: (database: IDBDatabase) => Promise<T>): Promise<T | undefined> {
    if (this.#broken) return undefined;
    try {
      return await soon(work(await (this.#database ??= this.#open())), this.#patience);
    } catch {
      this.#broken = true;
      return undefined;
    }
  }

  async get(keys: readonly string[]): Promise<ReadonlyMap<string, Uint8Array>> {
    const found = new Map<string, Uint8Array>();
    if (keys.length === 0) return found;
    await this.#with(async (database) => {
      const pieces = database.transaction('pieces').objectStore('pieces');
      await Promise.all(keys.map(async (key) => {
        const value: unknown = await done(pieces.get(key));
        if (value instanceof Uint8Array) found.set(key, value);
      }));
    });
    if (found.size > 0) this.#later(() => this.#touch(found));
    return found;
  }

  put(key: string, bytes: Uint8Array): void {
    this.#later(async () => {
      await this.#with(async (database) => {
        const uses = await (this.#uses ??= this.#read(database));
        const use = { size: bytes.length, day: this.#today() };
        uses.delete(key);
        const gone = this.#excess(uses, bytes.length);
        const change = database.transaction(['pieces', 'uses'], 'readwrite');
        const [pieces, days] = [change.objectStore('pieces'), change.objectStore('uses')];
        for (const old of gone) {
          pieces.delete(old);
          days.delete(old);
          uses.delete(old);
        }
        // Only its own bytes: a view would take what is around it along.
        pieces.put(bytes.slice(), key);
        days.put(use, key);
        uses.set(key, use);
        await finished(change);
      });
    });
  }

  /** Settles when everything asked for until now is written. */
  idle(): Promise<void> { return this.#queue; }

  #later(work: () => Promise<void>): void { this.#queue = this.#queue.then(work, work); }

  async #read(database: IDBDatabase): Promise<Map<string, Use>> {
    const uses = database.transaction('uses').objectStore('uses');
    const [keys, values] = await Promise.all([done(uses.getAllKeys()), done(uses.getAll() as IDBRequest<Use[]>)]);
    return new Map(keys.map((key, i) => [String(key), values[i]!]));
  }

  /** What has to go, the longest unused first, for so many more bytes; a quarter more, so that it is not needed each time. */
  #excess(uses: ReadonlyMap<string, Use>, more: number): string[] {
    let total = more;
    for (const { size } of uses.values()) total += size;
    if (total <= this.#limit) return [];
    const gone: string[] = [];
    for (const [key, { size }] of [...uses].sort(([, a], [, b]) => a.day - b.day)) {
      if (total <= this.#limit * 0.75) break;
      gone.push(key);
      total -= size;
    }
    return gone;
  }

  /** Remembers that these are still of use, once a day. */
  async #touch(found: ReadonlyMap<string, Uint8Array>): Promise<void> {
    await this.#with(async (database) => {
      const uses = await (this.#uses ??= this.#read(database));
      const day = this.#today();
      const old = [...found].filter(([key]) => uses.has(key) && uses.get(key)!.day !== day);
      if (old.length === 0) return;
      const change = database.transaction(['pieces', 'uses'], 'readwrite');
      for (const [key, { length: size }] of old) {
        // Another tab may have dropped it meanwhile.
        const there = change.objectStore('pieces').getKey(key);
        there.onsuccess = () => {
          if (there.result === undefined) uses.delete(key);
          else {
            change.objectStore('uses').put({ size, day }, key);
            uses.set(key, { size, day });
          }
        };
      }
      await finished(change);
    });
  }
}

const finished = (change: IDBTransaction): Promise<void> => new Promise((resolve, reject) => {
  change.oncomplete = () => resolve();
  change.onabort = change.onerror = () => reject(change.error);
});
