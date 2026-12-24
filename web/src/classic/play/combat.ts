import { signal } from '@preact/signals';
import { Send } from '../protocol/commands.ts';
import { PacketReader, PacketWriter } from '../protocol/packet.ts';
import type { Session } from '../session.ts';
import { cellOf, tileX, tileY, type MapState } from '../world/map.ts';

export interface Target {
  readonly id: number;
  readonly kind: 'enemy' | 'neutral' | 'friend';
  /** How dangerous it is, as a colour. */
  readonly color: string;
  readonly name: string;
  readonly level: number;
}

/** How long an attack waits for an enemy that went out of sight. */
const PATIENCE_MS = 3000;
/** The server drops a target that is out of sight for a moment; how often to choose it again, and how many times in a row. */
const AGAIN_MS = 500;
const AGAIN = 6;
/** After this long the choice of a target begins with the nearest again. */
const AFRESH_MS = 5000;
/** How long the server may take to answer the choice of a target. */
const ANSWER_MS = 1500;
/** How long to wait on the way to a friend without moving, and how long the way may take. */
const STUCK_MS = 5000;
const WAY_MS = 60_000;

/** How close to come to a friend, to be heard. */
export const HEARING = 2;

const KINDS = ['self', 'enemy', 'neutral', 'friend'] as const;

/** A living thing in view that can be a target. */
export interface Someone { readonly id: number; readonly friend: boolean; readonly x: number; readonly y: number; readonly level: number }

/** Everyone in view on the player's level, the nearest first. */
export function around(state: MapState): Someone[] {
  const { player } = state;
  const found: Someone[] = [];
  for (const [key, tile] of state.levels.get(player.level) ?? []) {
    if (!cellOf(state, tileX(key), tileY(key))) continue;
    for (const { target } of tile.objects.values()) {
      if (target) found.push({ ...target, x: tileX(key), y: tileY(key), level: player.level });
    }
  }
  const far = ({ x, y }: Someone) => Math.hypot(x - player.x, y - player.y);
  return found.sort((a, b) => far(a) - far(b) || a.id - b.id);
}

/** Choosing whom to fight, and fighting. */
export class Combat {
  readonly target = signal<Target | undefined>(undefined);
  /** Whether the character strikes enemies beside it by itself. */
  readonly fighting = signal(false);
  readonly #session: Session;
  readonly #state: () => MapState | undefined;
  /** Who was offered since the choice began afresh, so that asking again goes on to the next. */
  readonly #offered = new Set<number>();
  /** The choice that the server has not answered yet. */
  #wanted: { id: number | undefined; at: number } | undefined;
  /** Whether to strike, as last asked for and not yet answered. */
  #asked: boolean | undefined;
  /** Set while the striking is held back, with whom it was for and what to do when the server has stopped it. */
  #held: { then: (() => void) | undefined; stopped: boolean; target: number | undefined } | undefined;
  #kind: boolean | undefined;
  #offeredAt = -Infinity;
  /** The one being walked after, and where it was when the way was last asked for. */
  #chased: { id: number; x: number; y: number; asked: number; seen: number; chosen: number; again: number; answered: boolean; arrive: ((someone: Someone) => void) | undefined; stood: string; since: number } | undefined;

  constructor(session: Session, state: () => MapState | undefined) {
    this.#session = session;
    this.#state = state;
  }

  receive(body: Uint8Array): void {
    const reader = new PacketReader(body);
    const kind = KINDS[reader.u8()];
    const [color, name, level, id] = [reader.string(64), reader.string(), reader.u8(), reader.u32()];
    reader.i8(); // level of the map, relative to the player's
    const strikes = reader.u8() !== 0;
    // To the player, a fight that is held back goes on.
    if (!this.#held) this.fighting.value = strikes;
    reader.u8(); // whether friends count as enemies too
    const target = kind === undefined || kind === 'self' ? undefined : { id, kind, name, level, color: /^[0-9a-f]{6}$/i.test(color) ? color : 'ffffff' };
    this.target.value = target;
    if (this.#wanted && target?.id === this.#wanted.id) this.#wanted = undefined;
    if (strikes === this.#asked) this.#asked = undefined;
    if (this.#held && !strikes) {
      const { then } = this.#held;
      this.#held.then = undefined;
      this.#held.stopped = true;
      then?.();
    } else if (this.#held?.stopped) { // Whoever hits the player becomes the target, and the striking starts again.
      const meant = this.#held.target;
      const someone = target?.id === meant ? undefined : this.#find(meant);
      if (someone) this.select(someone);
      this.#held.stopped = false;
      this.#strike(false);
      if (someone) return;
    }
    const chased = this.#chased;
    if (!chased || !target || chased.arrive) return; // Without a target, `moved` chooses it again.
    if (target.id === chased.id && target.kind !== 'friend') Object.assign(chased, { again: 0, answered: true });
    // Until the first answer, this may be about an earlier choice.
    else if (target.id === chased.id || chased.answered) this.stop();
  }

  /** Whom the player has chosen last, also before the server has answered. */
  get aim(): number | undefined {
    if (this.#wanted && performance.now() - this.#wanted.at < ANSWER_MS) return this.#wanted.id;
    return this.target.value?.id;
  }

  /** Holds back the character from striking by itself, and tells when the server has stopped it. */
  hold(then: () => void): void {
    if (this.#held) return void (this.#held.then = then);
    // The player may have ended the fight a moment ago.
    if (!(this.#asked ?? this.fighting.value)) return then();
    this.#held = { then, stopped: false, target: this.aim };
    this.#strike(false);
  }

  /** Lets the character strike again. */
  release(): void {
    if (!this.#held) return;
    this.#held = undefined;
    this.#asked = true;
    this.#strike(true);
  }

  #find(wanted: number | undefined): Someone | undefined {
    const state = this.#state();
    return state && around(state).find(({ id }) => id === wanted);
  }

  #strike(on: boolean): void {
    if (this.#session.phase === 'playing') this.#session.command(new PacketWriter(Send.COMBAT).u8(on ? 1 : 0).u8(0));
  }

  /** Makes someone the target. */
  select(someone: Someone): void {
    const state = this.#state();
    const cell = state && cellOf(state, someone.x, someone.y);
    if (!cell || this.#session.phase !== 'playing') return;
    this.#wanted = { id: someone.id, at: performance.now() };
    if (this.#held) this.#held.target = someone.id;
    this.#session.command(new PacketWriter(Send.TARGET).u8(1).u8(cell[0]).u8(cell[1]).u8(someone.level - state.player.level).u32(someone.id));
  }

  /** Makes someone the target, fights and walks after them. */
  attack(someone: Someone, now = performance.now()): void {
    this.select(someone);
    if (!this.fighting.value) this.fight(true);
    this.#chased = { id: someone.id, x: NaN, y: NaN, asked: 0, seen: now, chosen: now, again: 0, answered: false, arrive: undefined, stood: '', since: now };
    this.moved(now);
  }

  /** Makes a friend the target and walks to them. */
  approach(someone: Someone, arrive: (someone: Someone) => void, now = performance.now()): void {
    this.stop();
    this.select(someone);
    this.#chased = { id: someone.id, x: NaN, y: NaN, asked: 0, seen: now, chosen: now, again: 0, answered: false, arrive, stood: '', since: now };
    this.moved(now);
  }

  /** Attacks the present target. */
  attackTarget(): void {
    const target = this.target.value;
    const someone = this.#find(target?.id);
    if (someone && target!.kind !== 'friend') this.attack(someone);
  }

  /** Forgets the target, and whom the choice has offered. */
  clear(): void {
    this.stop();
    this.#offered.clear();
    this.#wanted = { id: undefined, at: performance.now() };
    if (this.#held) this.#held.target = undefined;
    if (this.#session.phase === 'playing') this.#session.command(new PacketWriter(Send.TARGET).u8(2));
  }

  fight(on: boolean): void {
    if (on && this.#held) return; // It goes on by itself.
    if (!on) this.stop();
    const held = this.#held;
    this.#held = undefined;
    this.#asked = on;
    this.#strike(on);
    // What waited for the striking to stop goes on when the player stopped it.
    if (!on) held?.then?.();
  }

  /** Targets the nearest friend or anyone else; asked again, the next. */
  next(friend: boolean, now = performance.now()): void {
    const state = this.#state();
    if (!state) return;
    if (this.#kind !== friend || now - this.#offeredAt > AFRESH_MS) this.#offered.clear();
    [this.#kind, this.#offeredAt] = [friend, now];
    const all = around(state).filter((someone) => someone.friend === friend);
    let found = all.find(({ id }) => !this.#offered.has(id) && id !== this.target.value?.id);
    if (!found) {
      this.#offered.clear();
      found = all.find(({ id }) => id !== this.target.value?.id) ?? all[0];
    }
    if (!found) return;
    this.#offered.add(found.id);
    this.stop();
    this.select(found);
  }

  /** Whether the player is being walked after an enemy. */
  get chasing(): boolean { return this.#chased !== undefined; }

  /** Stops walking after the target; the character stands still unless it goes elsewhere already. */
  stop(halt = true): void {
    if (this.#chased && halt && this.#session.phase === 'playing') this.#session.command(new PacketWriter(Send.MOVE).u8(0).u8(0).u32(0));
    this.#chased = undefined;
  }

  /** Walks on after the target when it or the player has moved. */
  moved(now = performance.now()): void {
    const [state, chased] = [this.#state(), this.#chased];
    if (!state || !chased || this.#session.phase !== 'playing') return;
    const someone = around(state).find(({ id }) => id === chased.id);
    if (!someone) {
      if (now - chased.seen > PATIENCE_MS) this.stop();
      return;
    }
    chased.seen = now;
    const { arrive } = chased;
    if (!arrive && this.target.value?.id !== chased.id && now - chased.chosen >= AGAIN_MS) {
      if (++chased.again > AGAIN) return this.stop();
      chased.chosen = now;
      this.select(someone);
    }
    const { x, y } = someone;
    const far = Math.max(Math.abs(x - state.player.x), Math.abs(y - state.player.y));
    if (arrive && far <= HEARING) {
      this.stop(!Number.isNaN(chased.x));
      return arrive(someone);
    }
    const stood = `${state.player.x},${state.player.y}`;
    if (stood !== chased.stood) Object.assign(chased, { stood, since: now });
    if (arrive && (now - chased.since > STUCK_MS || now - chased.chosen > WAY_MS)) return this.stop();
    if (far <= 1) {
      chased.x = NaN; // Ask again as soon as it moves away.
      return;
    }
    if (chased.x === x && chased.y === y && now - chased.asked < 1000) return;
    const cell = cellOf(state, x, y);
    if (!cell) return;
    Object.assign(chased, { x, y, asked: now });
    this.#session.command(new PacketWriter(Send.MOVE_PATH).u8(cell[0]).u8(cell[1]));
  }
}
