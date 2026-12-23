import { signal } from '@preact/signals';

/** The last start of the time that every action shares, in the time of `performance.now()`. */
export interface Cooldown { readonly since: number; readonly seconds: number }

/** What this needs to know and do. */
export interface Field {
  fire(id: number): void;
  /** Stops the character from striking by itself, and says when it has: at once if it does not strike. */
  hold(held: () => void): void;
  /** Lets it strike again. */
  release(): void;
  readonly cooldown: () => Cooldown | undefined;
  /** Whether it is a spell: they always start a cooldown, which tells that it has worked. */
  readonly spell: (id: number) => boolean;
  /** Whom the player has chosen, also before the server has answered. */
  readonly target: () => number | undefined;
  readonly now: () => number;
  readonly later: (run: () => void, ms: number) => () => void;
}

/** A second press sooner than this is haste: it neither takes back the first nor uses the thing again. */
const HASTE_MS = 250;
/** How long the server may take to say that a press came too early. */
const ANSWER_MS = 2000;
/**
 * A press that came too early goes again after so long. The server refuses aloud only once per cooldown, and on a
 * busy server that can last much longer than was told, so a spell goes on until a new cooldown starts.
 */
const SOON_MS = 200;
/** How often it goes again. */
const EARLY = 5;
/** How long to wait for word that the striking has stopped. */
const HOLD_MS = 2000;

interface Press { readonly id: number; readonly target: number | undefined; readonly at: number }

/**
 * Casting, shooting and using skills. A press that comes too early waits until the character can act again.
 * In a fight the character would strike the moment it can, so it is held back until the press has gone.
 */
export class Firing {
  /** The item that waits. */
  readonly waiting = signal<number | undefined>(undefined);
  readonly #field: Field;
  #press: Press | undefined;
  #sent: Press | undefined;
  #held = false;
  #early = 0;
  /** Whether the press goes again and again. */
  #trying = false;
  #done = -Infinity;
  #stop = (): void => {};

  constructor(field: Field) {
    this.#field = field;
  }

  /** Uses something, now or as soon as it can be; 0 is the readied weapon. */
  press(id: number): void {
    const now = this.#field.now();
    const before = this.#press ?? this.#sent;
    if (before?.id === id && now - before.at < HASTE_MS) return;
    const again = this.waiting.value === id;
    this.cancel();
    if (again) return;
    this.#early = 0;
    const press = { id, target: this.#field.target(), at: now };
    if (this.#left() <= 0) this.#fire(press);
    else this.#wait(press);
  }

  cancel(): void {
    this.#sent = undefined;
    if (this.#press) this.#end();
  }

  /** The target may have changed. */
  aimed(): void {
    const press = this.#press ?? this.#sent;
    if (press && this.#astray(press)) this.cancel();
  }

  /** Whether it was meant for another. What was meant for nobody goes on when somebody attacks the player. */
  #astray({ target }: Press): boolean { return target !== undefined && target !== this.#field.target(); }

  /** The server told of a new cooldown. */
  started(): void {
    if (this.#sent && this.#early > 0 && this.#field.spell(this.#sent.id)) {
      this.#sent = undefined;
      this.#done = this.#field.now();
      if (this.#trying) this.#end();
    } else if (this.#press) this.#plan();
  }

  /** The server says that a press was too early. Returns whether that needs no telling, since the press waits. */
  early(): boolean {
    if (this.#press) return true;
    const sent = this.#sent;
    this.#sent = undefined;
    // One that went after the one that did it.
    if (!sent) return this.#field.now() - this.#done < ANSWER_MS;
    if (this.#field.now() - sent.at > ANSWER_MS || this.#early >= EARLY) return false;
    this.#early += 1;
    this.#wait(sent, SOON_MS);
    return true;
  }

  #left(): number {
    const { since, seconds } = this.#field.cooldown() ?? { since: -Infinity, seconds: 0 };
    return since + seconds * 1000 - this.#field.now();
  }

  #wait(press: Press, least = 0): void {
    [this.#press, this.#held] = [press, false];
    this.waiting.value = press.id;
    const go = () => {
      if (this.#press !== press) return;
      this.#held = true;
      this.#plan(least);
    };
    this.#stop();
    this.#stop = this.#field.later(go, HOLD_MS);
    this.#field.hold(go);
  }

  #plan(least = 0): void {
    if (!this.#held) return;
    this.#stop();
    this.#stop = this.#field.later(() => this.#go(), Math.max(least, this.#left()));
  }

  #go(): void {
    const press = this.#press!;
    if (this.#astray(press)) return this.cancel();
    this.#fire({ ...press, at: this.#field.now() });
    if (this.#early === 0 || this.#early >= EARLY || !this.#field.spell(press.id)) return this.#end();
    this.#early += 1;
    this.#trying = true;
    this.#stop();
    this.#stop = this.#field.later(() => this.#go(), SOON_MS);
  }

  #fire(press: Press): void {
    this.#sent = press;
    this.#field.fire(press.id);
  }

  #end(): void {
    this.#stop();
    this.#press = undefined;
    this.#trying = false;
    this.waiting.value = undefined;
    this.#field.release();
  }
}
