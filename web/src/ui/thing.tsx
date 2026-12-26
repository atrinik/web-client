import { useSignal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import type { Library } from '../assets/library.ts';
import type { Deed, Thing } from '../play/inventory.ts';
import { Icon } from './icon.tsx';
import { onSecond } from './twice.ts';

/** How many there are, as it fits on a slot. */
export const amount = (count: number): string => (count < 10_000 ? String(count) : `${Math.floor(count / 1000)}k`);
export const look = ({ isBad, isUsed }: Pick<Thing, 'isBad' | 'isUsed'>): string => (isBad ? 'slot bad' : isUsed ? 'slot worn' : 'slot');

/** After something was done, the keys belong to the game again and not to the field typed in before. */
export const leaveField = (): void => {
  if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
};

/** Does what is done most with a thing. */
const actOn = (thing: Thing): void => {
  const [first] = thing.deeds();
  if (!first?.isRash) first?.run(0);
};

/** Things to choose from. A second click on one does what is done most with it. */
export function Slots({ things, library, chosen, choose, act = actOn, press, label }: {
  things: readonly Thing[]; library: Library | undefined; chosen: number | undefined; choose: (id: number) => void; act?: (thing: Thing) => void;
  press?: ((event: PointerEvent, id: number) => void) | undefined; label: string;
}) {
  return (
    <div class="slots" role="group" aria-label={label}>
      {things.map((thing) => {
        const { id, count, face, called, isUsed, spots } = thing;
        return (
          <button key={id} class={look(thing)} title={called} onPointerDown={press && ((event) => press(event, id))} aria-pressed={chosen === id}
            aria-label={`${called}${isUsed ? ', in use' : ''}`} onClick={(event) => { choose(id); onSecond(event, () => { leaveField(); act(thing); }); }}>
            <Icon library={library} face={face} size={40} />
            {spots && <span class="spots" aria-hidden="true">{spots.map((color) => <i key={color} class="spot" style={`background:${color}`} />)}</span>}
            {count > 1 && <b aria-hidden="true">{amount(count)}</b>}
          </button>
        );
      })}
    </div>
  );
}

/** How many to do something with; all of them unless the player says otherwise. */
export function Amount({ of, unit = '', children }: { of: number; unit?: string; children: (count: number, wrong: boolean) => ComponentChildren }) {
  const typed = useSignal('');
  const count = typed.value === '' ? 0 : Number(typed.value);
  const wrong = typed.value !== '' && !(Number.isInteger(count) && count > 0);
  return (
    <div class="row">
      {children(count >= of ? 0 : count, wrong)}
      {of > 1 && (
        <label>of {of}{unit && ` ${unit}`}, only
          <input inputMode="numeric" autocomplete="off" placeholder="all" aria-invalid={wrong} value={typed.value}
            onInput={(event) => (typed.value = event.currentTarget.value.trim())} />
        </label>
      )}
    </div>
  );
}

export function Details({ name, facts, text, children }: { name: string; facts: readonly string[]; text: string; children?: ComponentChildren }) {
  return (
    <div class="details" role="group" aria-label={name} onClick={(event) => { if ((event.target as Element).closest('button')) leaveField(); }}>
      <div>
        <strong>{name}</strong>
        <br /><small>{facts.join(' · ')}</small>
        {text && <p>{text}</p>}
      </div>
      {children}
    </div>
  );
}

/** So long buttons wait at most. */
const WAIT_MS = 500;
/** Buttons that show together with what is still looked up, which would push them from under the pointer. They have their room from the start, and once there, they stay. */
export function Settled({ thing, children }: { thing: Pick<Thing, 'isComing'>; children: ComponentChildren }) {
  const [isThere, isLate] = [useRef(false), useSignal(false)];
  useEffect(() => {
    const timer = setTimeout(() => (isLate.value = true), WAIT_MS);
    return () => clearTimeout(timer);
  }, []);
  if (!thing.isComing || isLate.value) isThere.current = true;
  return <div class={isThere.current ? 'answered' : 'answered waits'}>{children}</div>;
}

/** A thing with all that can be done with it. */
export function About({ thing, children }: { thing: Thing; children?: ComponentChildren }) {
  const { called, facts, text, count, choice } = thing;
  const deeds = thing.deeds();
  useEffect(() => thing.study?.());
  // A button stays the same when its label changes, or it would lose the focus.
  const button = ({ id, label, title, pressed, run }: Deed, amount = 0, wrong = false) => (
    <button key={id ?? label} class={label === deeds[0]!.label && !deeds[0]!.isRash ? 'primary' : undefined} title={title} aria-pressed={pressed} disabled={wrong} onClick={() => run(amount)}>{label}</button>
  );
  const counted = deeds.filter(({ counts }) => counts);
  // What is done most comes first, wherever that is.
  const [first, second] = deeds[0]?.counts ? [[], deeds] : [deeds.filter(({ counts }) => !counts), counted];
  return (
    <Details name={called} facts={facts} text={text}><Settled thing={thing}>
      {first.length > 0 && <div class="row">{first.map((deed) => button(deed))}</div>}
      {second.length > 0 && <Amount of={count}>{(amount, wrong) => second.map((deed) => button(deed, amount, wrong && deed.counts))}</Amount>}
      {choice && (
        <div class="row choice">
          <label>{choice.label}
            <select value="" onChange={({ currentTarget }) => { choice.pick(Number(currentTarget.value)); currentTarget.value = ''; }}>
              <option value="" disabled>choose…</option>
              {choice.options.map((option, at) => <option key={option} value={at}>{option}</option>)}
            </select>
          </label>
        </div>
      )}
      {children}
    </Settled></Details>
  );
}
