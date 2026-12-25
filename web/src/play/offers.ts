/** After this long the choice of a target begins with the nearest again. */
const AFRESH_MS = 5000;

/** Goes through those who can be a target, so that asking again goes on to the next. */
export class Offers {
  readonly #offered = new Set<number>();
  #friend: boolean | undefined;
  #at = -Infinity;

  /** The one to offer now; `all` begins with the nearest. */
  next<One extends { readonly id: number }>(all: readonly One[], friend: boolean, current: number | undefined, now: number): One | undefined {
    if (this.#friend !== friend || now - this.#at > AFRESH_MS) this.clear();
    [this.#friend, this.#at] = [friend, now];
    let found = all.find(({ id }) => !this.#offered.has(id) && id !== current);
    if (!found) {
      this.clear();
      found = all.find(({ id }) => id !== current) ?? all[0];
    }
    if (found) this.#offered.add(found.id);
    return found;
  }

  clear(): void { this.#offered.clear(); }
}
