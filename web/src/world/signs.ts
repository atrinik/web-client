import type { Label } from './names.ts';
import type { Spot } from './overlay.ts';

/** What shows above somebody besides a name: a sign that one can talk to them, or what they have just said, without markup. */
export interface Sign { readonly says?: string | undefined }

interface Shown { readonly element: HTMLElement; who: number; says: string | undefined; at: readonly [number, number]; drawn: string }

/** A sign takes clicks so far around its middle, in page pixels; more than it is wide, for fingers. The middle is so far above its spot. */
const [REACH, MIDDLE] = [15, 10];

/** The signs above heads, as elements of the page. */
export class Signs {
  readonly element = document.createElement('div');
  readonly #all = new Map<number, Shown>();

  constructor() { this.element.className = 'signs'; }

  /** `signs` are by the numbers that the labels name, and `place` turns a spot into page pixels. */
  draw(labels: Iterable<Label>, signs: ReadonlyMap<number, Sign>, place: (spot: Spot) => readonly [number, number]): void {
    const left = new Set(this.#all.keys());
    if (signs.size > 0) for (const { key, who, spot, health } of labels) {
      const sign = who === undefined ? undefined : signs.get(who);
      if (!sign) continue;
      left.delete(key);
      let shown = this.#all.get(key);
      if (!shown) {
        const element = document.createElement('span');
        this.element.append(element);
        this.#all.set(key, (shown = { element, who: who!, says: undefined, at: [0, 0], drawn: '' }));
      }
      if (shown.says !== sign.says) {
        // Never as HTML: it is whatever the world's authors, or one day other players, wrote.
        shown.element.textContent = (shown.says = sign.says) ?? '';
        shown.element.className = sign.says === undefined ? '' : 'says';
      }
      const [x, top] = place(spot);
      // Above the health, if that shows.
      const y = health === undefined ? top : top - 7;
      [shown.who, shown.at] = [who!, [x, y]];
      const drawn = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translateX(-50%)`;
      if (shown.drawn !== drawn) shown.element.style.transform = shown.drawn = drawn;
    }
    for (const key of left) {
      this.#all.get(key)!.element.remove();
      this.#all.delete(key);
    }
  }

  /** Whose sign is at a point, in the pixels that `place` gave. What somebody says is none. */
  at(x: number, y: number): number | undefined {
    let [best, who]: [number, number | undefined] = [REACH, undefined];
    for (const shown of this.#all.values()) {
      const far = Math.hypot(shown.at[0] - x, shown.at[1] - MIDDLE - y);
      if (shown.says === undefined && far < best) [best, who] = [far, shown.who];
    }
    return who;
  }
}
