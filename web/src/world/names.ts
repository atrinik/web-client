import type { Spot } from './overlay.ts';

/** What shows over a head: a name, the health in percent, or both. `who` is the number that the game has for them. The spot is in art pixels above the flat ground. */
export interface Label { readonly key: number; readonly who?: number | undefined; readonly text?: string | undefined; readonly health?: number | undefined; readonly spot: Spot }

/** How often names look for a place where they cover no other. */
const ARRANGE_MS = 200;
/** How fast they get there: after so long, a third of the way is left. */
const GLIDE_MS = 70;
/** How long one takes to go, as in the style sheet. */
const GONE_MS = 200;
/** How many lines a name may stand above the head. Beyond that nobody could tell whose it is. */
const LINES = 5;
/** Room between two names side by side, in page pixels. */
const GAP = 4;
/** Names that already show keep their place although others come this much nearer. */
const KEEP = 0.7;

/** A name on the page. `x` and `y` are the middle of its lower edge, above the head. */
export interface Tag { readonly x: number; readonly y: number; readonly width: number; readonly height: number; readonly line: number | undefined }

/**
 * On which line above the head each name stands, so that none covers another;
 * nothing if there is no room. Those near `middle` come first. A name keeps its
 * line if it can, or they would jump about in a crowd.
 */
export function arrange(tags: readonly Tag[], middle: readonly [number, number]): (number | undefined)[] {
  const far = ({ x, y, line }: Tag) => Math.hypot(x - middle[0], y - middle[1]) * (line === undefined ? 1 : KEEP);
  const order = tags.map((tag, at) => ({ tag, at, away: far(tag) })).sort((a, b) => a.away - b.away);
  const taken: { readonly left: number; readonly right: number; readonly top: number; readonly bottom: number }[] = [];
  const lines: (number | undefined)[] = tags.map(() => undefined);
  for (const { tag: { x, y, width, height, line: before }, at } of order) {
    const place = (line: number, gap: number) => ({ left: x - width / 2 - gap, right: x + width / 2 + gap, bottom: y - line * height, top: y - (line + 1) * height });
    const isFree = (line: number, gap: number) => {
      const a = place(line, gap);
      return taken.every((b) => a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top);
    };
    // It comes down only where there is plenty of room, and not to and fro.
    const all = Array.from({ length: LINES }, (_, line) => line);
    const line = all.find((line) => isFree(line, before === undefined || line >= before ? GAP : 4 * GAP));
    if (line === undefined) continue;
    lines[at] = line;
    taken.push(place(line, 0));
  }
  return lines;
}

interface Shown {
  readonly element: HTMLElement;
  text: string;
  /** Nothing until the page has measured it. */
  width: number;
  height: number;
  x: number;
  y: number;
  line: number | undefined;
  /** How far above the head it is drawn. */
  up: number;
  drawn: string;
  isShown: boolean;
  gone: number | undefined;
}

/** The names above heads, as elements of the page. */
export class Names {
  readonly element = document.createElement('div');
  readonly #all = new Map<number, Shown>();
  readonly #keys = new WeakMap<Element, number>();
  /** Measures them without holding up a frame, also when the player chooses larger text. */
  readonly #sizes = new ResizeObserver((entries) => {
    for (const { target, borderBoxSize: [box] } of entries) {
      const shown = this.#all.get(this.#keys.get(target) ?? -1);
      if (shown && box) [shown.width, shown.height] = [box.inlineSize, box.blockSize];
    }
    this.#arranged = -Infinity;
  });
  #arranged = -Infinity;
  #last = 0;

  constructor() { this.element.className = 'names'; }

  /** Writes them where they are now. `place` turns a spot into page pixels. */
  draw(now: number, labels: Iterable<Label>, place: (spot: Spot) => readonly [number, number], { width, height }: { readonly width: number; readonly height: number }): void {
    const left = new Set(this.#all.keys());
    for (const { key, text, spot } of labels) if (text) {
      left.delete(key);
      let shown = this.#all.get(key);
      if (!shown) this.#all.set(key, (shown = this.#add(key)));
      shown.gone = undefined;
      if (shown.text !== text) shown.element.textContent = shown.text = text;
      [shown.x, shown.y] = place(spot);
    }
    for (const key of left) {
      const shown = this.#all.get(key)!;
      shown.gone ??= now;
      if (now - shown.gone > GONE_MS) this.#remove(key, shown);
    }
    if (this.#all.size === 0) return;
    if (now - this.#arranged > ARRANGE_MS) {
      this.#arranged = now;
      const all = [...this.#all.values()].filter(({ gone, width: wide, x, y }) => gone === undefined && wide > 0 && x > -wide && x < width + wide && y > 0 && y < height + 100);
      const lines = arrange(all, [width / 2, height / 2]);
      for (const shown of this.#all.values()) shown.line = undefined;
      for (const [at, shown] of all.entries()) shown.line = lines[at];
    }
    const part = Math.exp(-Math.max(0, now - this.#last) / GLIDE_MS);
    this.#last = now;
    // Letters between two pixels of the screen would be blurred.
    const sharp = (pixels: number) => Math.round(pixels * devicePixelRatio) / devicePixelRatio;
    for (const shown of this.#all.values()) {
      const isShown = shown.line !== undefined && shown.gone === undefined;
      if (shown.line !== undefined) {
        const to = shown.line * shown.height;
        shown.up = shown.isShown ? to + (shown.up - to) * part : to;
      }
      if (isShown !== shown.isShown) shown.element.classList.toggle('shown', (shown.isShown = isShown));
      if (!isShown && shown.gone === undefined && shown.line === undefined && !shown.drawn) continue;
      const drawn = `translate(${sharp(shown.x - shown.width / 2)}px, ${sharp(shown.y - shown.up - shown.height)}px)`;
      // Most of a crowd stands.
      if (drawn !== shown.drawn) shown.element.style.transform = shown.drawn = drawn;
    }
  }

  /** How high the name with a key reaches, in page pixels, if it shows. */
  top(key: number): number | undefined {
    const shown = this.#all.get(key);
    return shown?.isShown ? shown.y - shown.up - shown.height : undefined;
  }

  #add(key: number): Shown {
    const element = document.createElement('span');
    this.element.append(element);
    this.#keys.set(element, key);
    this.#sizes.observe(element);
    return { element, text: '', width: 0, height: 0, x: 0, y: 0, line: undefined, up: 0, drawn: '', isShown: false, gone: undefined };
  }

  #remove(key: number, { element }: Shown): void {
    this.#sizes.unobserve(element);
    element.remove();
    this.#all.delete(key);
  }

  stop(): void { this.#sizes.disconnect(); }
}
