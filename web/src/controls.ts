import type { Placed } from './world/scene.ts';

/** Where the keys that walk point on the screen. */
const KEYS: Readonly<Record<string, readonly [number, number]>> = {
  ArrowUp: [0, -1], KeyW: [0, -1], ArrowDown: [0, 1], KeyS: [0, 1],
  ArrowLeft: [-1, 0], KeyA: [-1, 0], ArrowRight: [1, 0], KeyD: [1, 0],
};
/** What was clicked: a thing, the ground behind it, or both. */
export interface Target { readonly placed?: Placed; readonly tile?: readonly [number, number, number] }

/** What walks for the player, in the way of their server. */
export interface Moving {
  /** The player pushes to there on the screen, right and down, until the next push; twice 0 stops. The same again is nothing new. */
  push(right: number, down: number): void;
  /** Acts on an object or a tile: targets creatures, and walks to anything else. */
  click(target: Target): void;
}

/** Whether keys typed here mean text and not the game. */
export const takesKeys = (element: EventTarget | null): boolean =>
  typeof Element !== 'undefined' && element instanceof Element && element.closest('input, select, textarea, dialog') !== null;

/** Whether the arrow keys scroll what has the focus; a click there does not give it the focus. */
const scrolls = (element: EventTarget | null): boolean => typeof Element !== 'undefined' && element instanceof Element && element.matches('[tabindex="0"]:focus-visible');

/** The letter on a key as the player's keyboard is labelled, or where a Latin one would be. Keys that walk are none. */
export function letter({ key, code }: Pick<KeyboardEvent, 'key' | 'code'>): string {
  if (Object.hasOwn(KEYS, code)) return '';
  return /^[a-z]$/i.test(key) ? key.toLowerCase() : /^Key[A-Z]$/.test(code) ? code[3]!.toLowerCase() : '';
}

/** Tells from keys, clicks and fingers where the player wants to go. */
export class Controls {
  readonly #moving: Moving;
  readonly #held = new Set<string>();
  /** Where a finger points, as the keys do. */
  #steered: readonly [number, number] = [0, 0];

  constructor(canvas: HTMLElement, moving: Moving, pick: (x: number, y: number) => Target, signal: AbortSignal, keys: EventTarget = window) {
    this.#moving = moving;
    const typed = (type: 'keydown' | 'keyup', run: (event: KeyboardEvent) => void) => keys.addEventListener(type, (event) => run(event as KeyboardEvent), { signal });
    // The whole page moves the player, whatever was clicked last, except where text is typed.
    typed('keydown', (event) => {
      if (!Object.hasOwn(KEYS, event.code) || event.ctrlKey || event.metaKey || event.altKey || takesKeys(event.target) || (event.code.startsWith('Arrow') && scrolls(event.target))) return;
      event.preventDefault();
      if (event.repeat) return;
      this.#held.add(event.code);
      this.#turn();
    });
    const release = (code?: string) => {
      if (code === undefined) this.#held.clear();
      else if (!this.#held.delete(code)) return;
      this.#turn();
    };
    typed('keyup', (event) => release(event.code));
    keys.addEventListener('blur', () => release(), { signal });
    canvas.addEventListener('pointerdown', (event) => {
      // Fingers do more than that; see `fingers.ts`.
      if (event.button === 0 && event.pointerType !== 'touch') moving.click(pick(event.clientX, event.clientY));
    }, { signal });
  }

  /** Walks where a finger points, both -1 to 1, until it says otherwise. */
  steer(right: number, down: number): void {
    this.#steered = [right, down];
    this.#turn();
  }

  #turn(): void {
    let [right, down] = this.#steered;
    for (const code of this.#held) {
      right += KEYS[code]![0];
      down += KEYS[code]![1];
    }
    this.#moving.push(right, down);
  }
}
