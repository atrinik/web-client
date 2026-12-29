import { signal } from '@preact/signals';
import { Offers } from '../../play/offers.ts';
import type { Target } from '../../play/play.ts';
import { around, type Someone } from '../../world/around.ts';
import { cellOf, type MapState } from '../../world/map.ts';
import { Send } from '../protocol/commands.ts';
import { PacketReader, PacketWriter } from '../protocol/packet.ts';
import type { Session } from '../session.ts';

/** How long an attack waits for an enemy that went out of sight. */
const PATIENCE_MS = 3000;
/** The server drops a target that is out of sight for a moment; how often to choose it again, and how many times in a row. */
const AGAIN_MS = 500;
const AGAIN = 6;
/** How long the server may take to answer the choice of a target. */
const ANSWER_MS = 1500;
/** How long to wait on the way to a friend without moving, and how long the way may take. */
const STUCK_MS = 5000;
const WAY_MS = 60_000;

/** How close to come to a friend, to be heard. */
export const HEARING = 2;

const KINDS = ['self', 'enemy', 'neutral', 'friend'] as const;
const WORDS = { enemy: 'enemy', neutral: 'neutral', friend: 'friendly' } as const;

/** Choosing whom to fight, and fighting. */
export class Combat {
  readonly target = signal<Target | undefined>(undefined);
  /** Whether the character strikes enemies beside it by itself. */
  readonly fighting = signal(false);
  readonly #session: Session;
  readonly #state: () => MapState | undefined;
  readonly #offers = new Offers();
  readonly #health: () => number;
  /** The choice that the server has not answered yet. */
  #wanted: { id: number | undefined; at: number } | undefined;
  /** Whether to strike, as last asked for and not yet answered, and since when the server has said otherwise, as it does until it has heard of it. */
  #asked: { readonly on: boolean; not?: number } | undefined;
  /** Whether the player wants to strike. The server also starts it by itself when somebody hits the player. */
  #wants = false;
  /** Until then, one answer that there is no target means nothing: the target was put aside for a moment only. */
  #aside = -Infinity;
  /** The one being walked after, and where it was when the way was last asked for. */
  #chased: { id: number; x: number; y: number; asked: number; seen: number; chosen: number; again: number; answered: boolean; arrive: ((someone: Someone) => void) | undefined; stood: string; since: number } | undefined;

  constructor(session: Session, state: () => MapState | undefined, health: () => number = () => 100) {
    [this.#session, this.#state, this.#health] = [session, state, health];
  }

  get health(): number { return this.#health(); }

  receive(body: Uint8Array): void {
    const reader = new PacketReader(body);
    const kind = KINDS[reader.u8()];
    const [color, name, level, id] = [reader.string(64), reader.string(), reader.u8(), reader.u32()];
    reader.i8(); // level of the map, relative to the player's
    const strikes = reader.u8() !== 0;
    reader.u8(); // whether friends count as enemies too
    const target = kind === undefined || kind === 'self' ? undefined : { id, kind, name, about: `Level ${level} · ${WORDS[kind]}`, color: /^[0-9a-f]{6}$/i.test(color) ? color : 'ffffff' };
    if (target || performance.now() >= this.#aside) this.target.value = target;
    else this.#aside = -Infinity;
    if (this.#wanted && target?.id === this.#wanted.id) {
      this.#wanted = undefined;
      // The server may tell of the choice only.
      if (target) this.#aside = -Infinity;
    }
    // It is refused if the server goes on saying otherwise.
    if (this.#asked && (strikes === this.#asked.on || performance.now() - (this.#asked.not ??= performance.now()) >= ANSWER_MS)) this.#asked = undefined;
    if (!strikes && !this.#asked) this.#wants = false;
    this.fighting.value = this.#wants;
    // Being hit starts no fight.
    if (strikes && !this.#wants && this.#asked?.on !== false) this.#strike(false);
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

  /** Whether someone is the target for the server as well as for the player. */
  isTarget(id: number): boolean { return id === this.aim && id === this.target.value?.id; }

  /** Does something while there is no target, which comes back after it: the server handles all of this in order. */
  aside(run: () => void): void {
    const someone = this.#find(this.aim);
    if (this.aim === undefined) return run();
    this.#drop();
    run();
    if (!someone) return;
    this.select(someone);
    this.#aside = performance.now() + ANSWER_MS;
    const wanted = this.#wanted;
    // It may be out of reach by then, which the server says without a name.
    if (wanted) setTimeout(() => { if (this.#wanted === wanted) this.target.value = undefined; }, ANSWER_MS);
  }

  #find(wanted: number | undefined): Someone | undefined {
    const state = this.#state();
    return state && around(state).find(({ id }) => id === wanted);
  }

  #strike(on: boolean): void {
    this.#asked = { on };
    if (this.#session.phase === 'playing') this.#session.command(new PacketWriter(Send.COMBAT).u8(on ? 1 : 0).u8(0));
  }

  /** Makes someone the target. */
  select(someone: Someone): void {
    const state = this.#state();
    const cell = state && cellOf(state, someone.x, someone.y);
    if (!cell || this.#session.phase !== 'playing') return;
    this.#wanted = { id: someone.id, at: performance.now() };
    this.#aside = -Infinity;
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
    this.#offers.clear();
    this.#drop();
  }

  #drop(): void {
    this.#wanted = { id: undefined, at: performance.now() };
    this.#aside = -Infinity;
    if (this.#session.phase === 'playing') this.#session.command(new PacketWriter(Send.TARGET).u8(2));
  }

  /** Makes someone the target, and walks after nobody. They may have moved since they were pointed at. */
  choose(pointed: Someone): void {
    // Those on other levels are only known as they were pointed at.
    const someone = this.#find(pointed.id) ?? (pointed.level === this.#state()?.player.level ? undefined : pointed);
    if (!someone) return;
    this.stop();
    this.select(someone);
  }

  /** The player goes on fighting after the connection was lost. */
  resume({ fighting }: Combat): void { this.#wants = fighting.value; }

  fight(on: boolean): void {
    if (!on) this.stop();
    this.#mean(on);
  }

  /** Ends a fight until the player starts it again, and the walk after an enemy, but not the one to a friend. */
  rest(): void {
    if (this.#chased && !this.#chased.arrive) this.stop();
    if (this.#asked?.on ?? this.fighting.value) this.#mean(false);
  }

  /** It shows at once, so that the next press or click goes by it and not by what the server has not heard of. */
  #mean(on: boolean): void {
    this.#wants = this.fighting.value = on;
    this.#strike(on);
  }

  /** Targets the nearest friend or anyone else; asked again, the next. */
  next(friend: boolean, now = performance.now()): void {
    const state = this.#state();
    if (!state) return;
    const found = this.#offers.next(around(state).filter((someone) => someone.friend === friend), friend, this.target.value?.id, now);
    if (!found) return;
    this.choose(found);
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
