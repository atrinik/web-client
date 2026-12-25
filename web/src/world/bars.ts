import type { Label } from './names.ts';
import type { Spot } from './overlay.ts';

interface Bar { readonly element: HTMLElement; health: number; drawn: string }

/** The health above heads, as elements of the page. */
export class Bars {
  readonly element = document.createElement('div');
  readonly #all = new Map<number, Bar>();

  constructor() { this.element.className = 'bars'; }

  /** `place` turns a spot into page pixels. */
  draw(labels: Iterable<Label>, place: (spot: Spot) => readonly [number, number]): void {
    const left = new Set(this.#all.keys());
    for (const { key, health, spot } of labels) if (health !== undefined) {
      left.delete(key);
      let bar = this.#all.get(key);
      if (!bar) {
        const element = document.createElement('i');
        this.element.append(element);
        this.#all.set(key, (bar = { element, health: -1, drawn: '' }));
      }
      if (bar.health !== health) bar.element.style.setProperty('--part', `${(bar.health = health)}%`);
      const [x, y] = place(spot);
      const drawn = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
      if (bar.drawn !== drawn) bar.element.style.transform = bar.drawn = drawn;
    }
    for (const key of left) {
      this.#all.get(key)!.element.remove();
      this.#all.delete(key);
    }
  }
}
