import { Send } from './classic/protocol/commands.ts';
import { PacketWriter } from './classic/protocol/packet.ts';
import type { Session } from './classic/session.ts';
import { cellOf, type MapState } from './classic/world/map.ts';
import type { Placed } from './world/scene.ts';

/** The server's directions, 1 to 8 clockwise from lower y, by where a key points on the screen. */
const KEYS: Readonly<Record<string, readonly [number, number]>> = {
  ArrowUp: [0, -1], KeyW: [0, -1], ArrowDown: [0, 1], KeyS: [0, 1],
  ArrowLeft: [-1, 0], KeyA: [-1, 0], ArrowRight: [1, 0], KeyD: [1, 0],
};
/** By screen row and column. North, 1, is up and to the right, as the map lies turned. */
const DIRECTIONS = [[7, 8, 1], [6, 0, 2], [5, 4, 3]] as const;
/** A key held longer than this keeps the player walking. */
const HOLD_MS = 120;
/** After arriving at a way out that does not work by itself, use it. */
const USE_MS = 600;

export interface Target { readonly placed?: Placed; readonly tile?: readonly [number, number, number] }

/** The direction of a push on the screen, or 0. */
export function direction(right: number, down: number): number {
  return DIRECTIONS[(Math.sign(down) + 1) as 0 | 1 | 2][(Math.sign(right) + 1) as 0 | 1 | 2];
}

/** What the controls leave to the rest of the game. */
export interface Actions {
  /** A creature was clicked. */
  creature(placed: Placed): void;
  /** The player goes somewhere by their own choice. */
  walk(): void;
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

/** Turns keys and clicks into the game's commands. */
export class Controls {
  readonly #session: Session;
  readonly #state: () => MapState | undefined;
  readonly #pick: (x: number, y: number) => Target;
  readonly #actions: Actions;
  readonly #held = new Set<string>();
  /** Where a finger points, as the keys do. */
  #steered: readonly [number, number] = [0, 0];
  #walking = 0;
  #epoch = 0;
  #hold: ReturnType<typeof setTimeout> | undefined;
  /** A way out the player is walking to. */
  #exit: { readonly x: number; readonly y: number; readonly generation: number; readonly level: number } | undefined;
  #use: ReturnType<typeof setTimeout> | undefined;

  constructor(canvas: HTMLElement, session: Session, state: () => MapState | undefined, pick: (x: number, y: number) => Target, actions: Actions, signal: AbortSignal, keys: EventTarget = window) {
    this.#session = session;
    this.#state = state;
    this.#pick = pick;
    this.#actions = actions;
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
      if (event.button === 0 && event.pointerType !== 'touch') this.click(this.#pick(event.clientX, event.clientY));
    }, { signal });
    signal.addEventListener('abort', () => {
      clearTimeout(this.#hold);
      clearTimeout(this.#use);
    });
  }

  /** Acts on an object or a tile: targets creatures, and walks to anything else. */
  click({ placed, tile }: Target): void {
    const state = this.#state();
    if (!state || this.#session.phase !== 'playing') return;
    this.#forget();
    const { player } = state;
    if (placed?.object.target) return this.#actions.creature(placed);
    // A wall in front is not what was meant; the ground behind it is.
    const thing = placed && (placed.object.exit || placed.object.door || [2, 3].includes(placed.object.layer % 7)) ? placed : undefined;
    const [x, y, level] = thing ? [thing.x, thing.y, thing.level] : (tile ?? [NaN, NaN, NaN]);
    const at = cellOf(state, x, y);
    // The server finds ways on the player's own level only.
    if (level !== player.level || !at) return;
    this.#actions.walk();
    if (x === player.x && y === player.y) return this.apply();
    this.#session.command(new PacketWriter(Send.MOVE_PATH).u8(at[0]).u8(at[1]));
    if (thing?.object.exit) this.#exit = { x, y, generation: state.generation, level };
  }

  /** Uses what the player stands on. */
  apply(): void {
    this.#session.command(new PacketWriter(Send.PLAYER_CMD).string('/apply'));
  }

  /** Some ways out work by stepping on them; the others are used on arrival. */
  moved(state: MapState): void {
    const exit = this.#exit;
    if (!exit) return;
    if (state.generation !== exit.generation || state.player.level !== exit.level) return this.#forget();
    if (state.player.x !== exit.x || state.player.y !== exit.y) {
      clearTimeout(this.#use);
      this.#use = undefined;
      return;
    }
    this.#use ??= setTimeout(() => {
      this.#forget();
      if (this.#session.phase === 'playing') this.apply();
    }, USE_MS);
  }

  #forget(): void {
    clearTimeout(this.#use);
    this.#use = undefined;
    this.#exit = undefined;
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
    const towards = direction(right, down);
    if (towards === this.#walking || this.#session.phase !== 'playing') return;
    clearTimeout(this.#hold);
    if (this.#epoch !== 0) this.#session.command(new PacketWriter(Send.CLEAR).u8(Send.MOVE).u32(this.#epoch));
    this.#epoch = 0;
    const turning = this.#walking !== 0;
    this.#walking = towards;
    if (towards === 0) return;
    this.#forget();
    this.#actions.walk();
    const run = () => {
      this.#epoch = 1 + Math.floor(Math.random() * 0xfffffffe);
      this.#session.command(new PacketWriter(Send.MOVE).u8(towards).u8(1).u32(this.#epoch));
    };
    if (turning) return run();
    // One step at once, which letting go does not take back; then walk on while the key is held.
    this.#session.command(new PacketWriter(Send.MOVE).u8(towards).u8(0).u32(0));
    this.#hold = setTimeout(run, HOLD_MS);
  }
}
