import { signal } from '@preact/signals';

/** Whether a file was missing on the site that this page knows of. An older page may ask for some that a deployment took away. */
export const gone = signal(false);

const EVERY_MS = 10 * 60_000;
/** Asked for by a problem, it may be sooner, but not for each of several in a row. */
const PAUSE_MS = 5000;

/**
 * The files of this site that a built page names. A build puts a hash of the
 * content into each name. Browser extensions may add files of their own, with
 * whole addresses.
 */
export const filesOf = (html: string): readonly string[] => [...new Set([...html.matchAll(/"(\/assets\/[\w.-]+)"/g)].map(([, file]) => file!))];

/** Whether the site has a page that no longer names all of these files. What names none is no page of ours, such as a login page of a network. */
export function differs(own: readonly string[], html: string): boolean {
  const present = filesOf(html);
  return present.length > 0 && own.some((file) => !present.includes(file));
}

/** Notices that the site has another version of this page than the one that runs. */
export class Version {
  readonly outdated = signal(false);
  readonly #own: readonly string[];
  readonly #load: () => Promise<string>;
  readonly #now: () => number;
  #asked = -Infinity;

  /** Takes the page as it was loaded. One in development names no built files and is never out of date. */
  constructor(html: string, load: () => Promise<string>, now: () => number) {
    this.#own = filesOf(html);
    this.#load = load;
    this.#now = now;
  }

  /** Something is missing on the site, so it has another version, even if that names the same scripts. */
  expire(): void { if (this.#own.length > 0) this.outdated.value = true; }

  /** Asks the site, unless it was asked a moment ago. */
  async check(least = PAUSE_MS): Promise<void> {
    if (this.#own.length === 0 || this.outdated.value || this.#now() - this.#asked < least) return;
    this.#asked = this.#now();
    try {
      if (differs(this.#own, await this.#load())) this.outdated.value = true;
    } catch { /* Without the site there is nothing to load either. */ }
  }

  /** Asks from time to time, and when the player comes back to a page left open. */
  watch(): void {
    setInterval(() => void this.check(), EVERY_MS);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) void this.check(60_000); });
  }
}

export async function loadPage(): Promise<string> {
  const response = await fetch('/', { cache: 'no-store', signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`the site answered ${response.status}`);
  return response.text();
}
