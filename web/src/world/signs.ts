import type { Label } from './names.ts';
import type { Spot } from './overlay.ts';

/**
 * What shows above somebody besides a name: a sign that one can talk to them, what they have just said, without markup, or
 * that they rest, which is `false` while they are still sitting down.
 */
export interface Sign { readonly says?: string | undefined; readonly rests?: boolean | undefined }
/** The number under which the sign of the player's own character comes, whose label names nobody. */
export const OWN_SIGN = 0;

interface Shown { readonly element: HTMLElement; who: number; sign: Sign; at: readonly [number, number]; drawn: string }

/** A sign takes clicks so far around its middle, in page pixels; more than it is wide, for fingers. The middle is so far above its spot. */
const [REACH, MIDDLE] = [15, 10];

/** The class of its element in the style sheet. */
const classOf = ({ says, rests }: Sign): string => (says !== undefined ? 'says' : rests === undefined ? '' : rests ? 'rests settled' : 'rests');

/** The signs above heads, as elements of the page. */
export class Signs {
  readonly element = document.createElement('div');
  readonly #all = new Map<number, Shown>();

  constructor() { this.element.className = 'signs'; }

  /** `signs` are by the numbers that the labels name, `place` turns a spot into page pixels, and `top` says how high the name with a key reaches. */
  draw(labels: Iterable<Label>, signs: ReadonlyMap<number, Sign>, place: (spot: Spot) => readonly [number, number], top?: (key: number) => number | undefined): void {
    const left = new Set(this.#all.keys());
    if (signs.size > 0) for (const { key, who = OWN_SIGN, spot, health } of labels) {
      const sign = signs.get(who);
      if (!sign) continue;
      left.delete(key);
      let shown = this.#all.get(key);
      if (!shown) {
        const element = document.createElement('span');
        this.element.append(element);
        this.#all.set(key, (shown = { element, who, sign: {}, at: [0, 0], drawn: '' }));
      }
      if (shown.sign.says !== sign.says || shown.sign.rests !== sign.rests) {
        // Never as HTML: it is whatever the world's authors, or one day other players, wrote.
        shown.element.textContent = sign.says ?? '';
        shown.element.className = classOf(sign);
        shown.sign = sign;
      }
      const [x, head] = place(spot);
      // Above the health, if that shows, and above the name of whoever rests.
      const y = (sign.rests === undefined ? undefined : top?.(key)) ?? (health === undefined ? head : head - 7);
      [shown.who, shown.at] = [who, [x, y]];
      const drawn = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translateX(-50%)`;
      if (shown.drawn !== drawn) shown.element.style.transform = shown.drawn = drawn;
    }
    for (const key of left) {
      this.#all.get(key)!.element.remove();
      this.#all.delete(key);
    }
  }

  /** Whom one can talk to by the sign at a point, in the pixels that `place` gave. */
  at(x: number, y: number): number | undefined {
    let [best, who]: [number, number | undefined] = [REACH, undefined];
    for (const shown of this.#all.values()) {
      const far = Math.hypot(shown.at[0] - x, shown.at[1] - MIDDLE - y);
      if (shown.sign.says === undefined && shown.sign.rests === undefined && far < best) [best, who] = [far, shown.who];
    }
    return who;
  }
}
