import type { Moving, Pointed, Target } from '../controls.ts';
import { towards } from '../fingers.ts';
import { cellOf, type MapState } from '../world/map.ts';
import type { Placed } from '../world/scene.ts';
import { Send } from './protocol/commands.ts';
import { PacketWriter } from './protocol/packet.ts';
import type { Session } from './session.ts';

/** The server's directions, 1 to 8 clockwise from lower y, by screen row and column. North, 1, is up and to the right, as the map lies turned. */
const DIRECTIONS = [[7, 8, 1], [6, 0, 2], [5, 4, 3]] as const;
/** A key held longer than this keeps the player walking. */
const HOLD_MS = 120;
/** After arriving at a way out that does not work by itself, use it. */
const USE_MS = 600;

/** The direction of a push on the screen, or 0. */
export function direction(right: number, down: number): number {
  return DIRECTIONS[(Math.sign(down) + 1) as 0 | 1 | 2][(Math.sign(right) + 1) as 0 | 1 | 2];
}

/** The same for where the player points, in pixels from the character, or 0. */
export function pointedTo({ towards: to }: Pointed): number {
  const eighth = to && towards(...to);
  return eighth === undefined ? 0 : direction(Math.round(Math.cos(eighth * Math.PI / 4)), Math.round(Math.sin(eighth * Math.PI / 4)));
}

/** What walking leaves to the rest of the game. */
export interface Actions {
  /** A creature was clicked. */
  creature(placed: Placed): void;
  /** The same, only to make it the target. */
  choose(placed: Placed): void;
  /** The player goes somewhere by their own choice. */
  walk(): void;
}

/** Turns what the player pushes and clicks into the server's commands. */
export class Walker implements Moving {
  readonly #session: Session;
  readonly #state: () => MapState | undefined;
  readonly #actions: Actions;
  #walking = 0;
  #epoch = 0;
  #hold: ReturnType<typeof setTimeout> | undefined;
  /** A way out the player is walking to. */
  #exit: { readonly x: number; readonly y: number; readonly generation: number; readonly level: number } | undefined;
  #use: ReturnType<typeof setTimeout> | undefined;

  constructor(session: Session, state: () => MapState | undefined, actions: Actions) {
    this.#session = session;
    this.#state = state;
    this.#actions = actions;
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

  isSomeone({ placed }: Target): boolean { return placed?.object.target !== undefined; }

  choose({ placed }: Target): void {
    if (placed?.object.target && this.#session.phase === 'playing') this.#actions.choose(placed);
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

  push(right: number, down: number): void {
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

  /** Nothing goes out by itself any more. */
  stop(): void {
    clearTimeout(this.#hold);
    clearTimeout(this.#use);
  }
}
