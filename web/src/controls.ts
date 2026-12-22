import { Send } from './protocol/commands.ts';
import { PacketWriter } from './protocol/packet.ts';
import type { Session } from './session.ts';
import type { MapState } from './world/map.ts';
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

/** Turns keys and clicks into the game's commands. */
export class Controls {
  readonly #session: Session;
  readonly #state: () => MapState | undefined;
  readonly #pick: (x: number, y: number) => Target;
  readonly #held = new Set<string>();
  #walking = 0;
  #epoch = 0;
  #hold: ReturnType<typeof setTimeout> | undefined;
  /** A way out the player is walking to. */
  #exit: { readonly x: number; readonly y: number; readonly generation: number; readonly level: number } | undefined;
  #use: ReturnType<typeof setTimeout> | undefined;

  constructor(canvas: HTMLElement, session: Session, state: () => MapState | undefined, pick: (x: number, y: number) => Target, signal: AbortSignal) {
    this.#session = session;
    this.#state = state;
    this.#pick = pick;
    canvas.addEventListener('keydown', (event) => {
      if (!Object.hasOwn(KEYS, event.code) || event.ctrlKey || event.metaKey || event.altKey) return;
      event.preventDefault();
      if (event.repeat) return;
      this.#held.add(event.code);
      this.#turn();
    }, { signal });
    const release = (code?: string) => {
      if (code === undefined) this.#held.clear();
      else if (!this.#held.delete(code)) return;
      this.#turn();
    };
    canvas.addEventListener('keyup', (event) => release(event.code), { signal });
    canvas.addEventListener('blur', () => release(), { signal });
    canvas.addEventListener('pointerdown', (event) => {
      if (event.button === 0) this.click(this.#pick(event.clientX, event.clientY));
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
    const { player, width, height } = state;
    const cell = (x: number, y: number) => [x - player.x + (width >> 1), y - player.y + (height >> 1)] as const;
    const inView = ([x, y]: readonly [number, number]) => x >= 0 && y >= 0 && x < width && y < height;
    if (placed?.object.target) {
      const at = cell(placed.x, placed.y);
      if (!inView(at)) return;
      this.#session.command(new PacketWriter(Send.TARGET).u8(1).u8(at[0]).u8(at[1]).u8(placed.level - player.level).u32(placed.object.target.id));
      return;
    }
    // A wall in front is not what was meant; the ground behind it is.
    const thing = placed && (placed.object.exit || placed.object.door || [2, 3].includes(placed.object.layer % 7)) ? placed : undefined;
    const [x, y, level] = thing ? [thing.x, thing.y, thing.level] : (tile ?? [NaN, NaN, NaN]);
    const at = cell(x, y);
    // The server finds ways on the player's own level only.
    if (level !== player.level || !inView(at)) return;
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

  #turn(): void {
    let [right, down] = [0, 0];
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
