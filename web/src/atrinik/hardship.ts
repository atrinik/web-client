import { signal } from '@preact/signals';
import type { Cold } from '@atrinik/play-protocol';
import type { Effect } from '../play/effects.ts';
import type { Strain } from '../play/outside.ts';

/** From how cold on nothing comes back outside, and from how cold on everything takes longer; the server goes by the same. */
const [TIRING, NUMBING] = [50, 80];
const NUMB = 15;
/** Nobody gets slower than by half. */
const MOST = 50;
const WARMS = 'A fire, a roof over you or warmer clothes help.';

/** What this needs from around it. */
export interface Around {
  readonly strain: Strain;
  /** How many percent slower a heavy load makes. */
  readonly load: number;
  note(text: string): void;
}

/** What the weather does to the character, in words: how cold it is, and why it walks slower. */
export class Hardship {
  readonly now = signal<readonly Effect[]>([]);
  readonly #around: Around;
  #cold = { now: 0, goal: 0 };
  /** What the player has been told. */
  readonly #told = new Set<string>();
  #shown = '';

  constructor(around: Around) { this.#around = around; }

  /** The server tells how cold the character is, and what that moves towards. */
  cold(cold: Cold | undefined, isStart: boolean): void {
    if (cold) this.#cold = { now: cold.now, goal: cold.goal };
    else if (isStart) this.#cold = { now: 0, goal: 0 };
    // Whoever warms up and freezes once more is told again what that does, but not each time after a fire that it is cold.
    if ((cold || isStart) && this.#cold.now === 0) for (const what of ['tired', 'numb']) this.#told.delete(what);
    this.feel();
  }

  /** Looks again at what the weather does. */
  feel(): void {
    const { strain: { isOutside, isHarsh, snow, sight }, load } = this.#around;
    const { now, goal } = this.#cold;
    // Nobody says whether an area chills. One where it goes on getting colder does, and gentle ones do nothing at all.
    const isExposed = isOutside && (isHarsh || goal > 0);
    const [isTired, isNumb] = [isExposed && now >= TIRING, isExposed && now >= NUMBING];
    if (goal >= TIRING && now < TIRING) this.#tell('cold', `It is bitterly cold here. Once you are too cold, health and mana do not come back outside. ${WARMS}`);
    if (isTired) this.#tell('tired', `You are too cold now: outside, health and mana do not come back. ${WARMS}`);
    if (isNumb) this.#tell('numb', `You are numb with cold: you walk and strike ${NUMB} % slower.`);
    if (snow > 0) this.#tell('snow', 'The snow is deep here, so you walk slower. Roads are easier, and paths that are kept clear are free of it.');
    if (sight < 18) this.#tell('fog', 'The weather closes in: you cannot see as far as usual, and nobody further away sees you either.');
    const why = [...(snow > 0 ? [snow] : []), ...(isNumb ? [NUMB] : []), ...(load > 0 ? [load] : [])];
    const all = Math.min(MOST, why.reduce((sum, one) => sum + one, 0));
    const together = why.length > 1 ? ` With ${[...(isNumb ? ['the cold'] : []), ...(load > 0 ? ['your load'] : [])].join(' and ')} it is ${all} % in all.` : '';
    const effects: Effect[] = [];
    if (now > 0 || goal > 0) {
      const moves = goal > now ? 'You are getting colder.' : goal < now ? 'You are getting warmer.' : 'You do not get any colder here.';
      const does = isNumb ? `Health and mana do not come back, and you walk and strike ${NUMB} % slower.` : isTired ? 'Health and mana do not come back out here.' : goal >= TIRING ? 'From 50 on, health and mana do not come back outside.' : '';
      effects.push({ key: 'cold', sign: 'cold', face: undefined, name: 'Cold', state: `${now} of 100`, amount: `${now}`, ends: undefined, isHarmful: isTired, text: [moves, does, goal > 0 || isTired ? WARMS : ''].filter(Boolean).join(' ') });
    }
    if (snow > 0) effects.push({ key: 'snow', sign: 'snow', face: undefined, name: 'Deep snow', amount: `−${snow}%`, ends: undefined, isHarmful: false, state: 'as long as you stand in it', text: `You walk ${snow} % slower here. Roads are easier, and cleared paths are free of it.${together}` });
    // Whoever looks at them is told only of what is new.
    const shown = JSON.stringify(effects);
    if (shown !== this.#shown) [this.#shown, this.now.value] = [shown, effects];
  }

  /** The connection was lost: nothing is told twice. */
  resume(before: Hardship): void { for (const what of before.#told) this.#told.add(what); }

  #tell(what: string, text: string): void {
    if (this.#told.has(what)) return;
    this.#told.add(what);
    this.#around.note(text);
  }
}
