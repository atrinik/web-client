import type { Placed } from './world/scene.ts';

/** Where the keys that walk point on the screen. */
const KEYS: Readonly<Record<string, readonly [number, number]>> = {
  ArrowUp: [0, -1], KeyW: [0, -1], ArrowDown: [0, 1], KeyS: [0, 1],
  ArrowLeft: [-1, 0], KeyA: [-1, 0], ArrowRight: [1, 0], KeyD: [1, 0],
};
/** What was clicked: a thing, the ground behind it, or both. `who` is whose sign it was, by the number that the game has for them. */
export interface Target { readonly who?: number; readonly placed?: Placed; readonly tile?: readonly [number, number, number] }

/** What a key means that is pressed while the pointer is there. */
export interface Pointed extends Target {
  /** Where that is on the screen, right and down in pixels from the character; missing right beside them. */
  readonly towards?: readonly [number, number];
}

/** What walks for the player, in the way of their server. */
export interface Moving {
  /** The player pushes to there on the screen, right and down, until the next push; twice 0 stops. The same again is nothing new. */
  push(right: number, down: number): void;
  /** Acts on an object or a tile: targets creatures, and walks to anything else. */
  click(target: Target): void;
  /** Walks to where this points on the screen, in pixels from the character, until it says otherwise; twice 0 stops. Without it only eight directions count. */
  aim?(right: number, down: number): void;
  /** Makes whoever is there the target, without walking or a fight. */
  choose?(target: Target): void;
  /** Whether there is somebody to choose. */
  isSomeone?(target: Target): boolean;
  /** The page is in the background, so nothing goes on. */
  rest?(): void;
}

/** A button of the mouse held for longer than this is there to walk, not to click. */
const HOLD_MS = 250;
/** So close to the character there is no direction. */
export const NEAR = 22;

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
    if (moving.rest) document.addEventListener('visibilitychange', () => {
      if (!document.hidden) return;
      release();
      moving.rest!();
    }, { signal });
    canvas.addEventListener('pointerdown', (event) => {
      // Fingers do more than that; see `fingers.ts`.
      if (event.pointerType === 'touch') return;
      if (event.button === 2) moving.choose?.(pick(event.clientX, event.clientY));
      if (event.button !== 0) return;
      moving.click(pick(event.clientX, event.clientY));
      if (moving.aim) this.#hold(canvas, event, signal);
    }, { signal });
    // The browser's menu would open over whoever was chosen.
    if (moving.choose) canvas.addEventListener('contextmenu', (event) => event.preventDefault(), { signal });
  }

  /** Walks towards the pointer for as long as the button is held. */
  #hold(canvas: HTMLElement, { pointerId, clientX, clientY }: PointerEvent, signal: AbortSignal): void {
    const over = new AbortController();
    const until = AbortSignal.any([signal, over.signal]);
    let [at, walks]: [readonly [number, number], boolean] = [[clientX, clientY], false];
    const aim = () => {
      const { left, top, width, height } = canvas.getBoundingClientRect();
      const [right, down] = [at[0] - left - width / 2, at[1] - top - height / 2];
      this.#moving.aim!(...(Math.hypot(right, down) < NEAR ? [0, 0] as const : [right, down] as const));
    };
    const timer = setTimeout(() => {
      walks = true;
      aim();
    }, HOLD_MS);
    const end = () => {
      over.abort();
      clearTimeout(timer);
      if (walks) this.#moving.aim!(0, 0);
    };
    addEventListener('pointermove', (event) => {
      if (event.pointerId !== pointerId) return;
      at = [event.clientX, event.clientY];
      if (walks) aim();
    }, { signal: until });
    for (const type of ['pointerup', 'pointercancel'] as const) addEventListener(type, (event) => { if (event.pointerId === pointerId) end(); }, { signal: until });
    addEventListener('blur', end, { signal: until });
    signal.addEventListener('abort', () => clearTimeout(timer), { signal: over.signal });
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
