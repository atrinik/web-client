import { useSignal } from '@preact/signals';
import type { Signal } from '@preact/signals';
import type { Choice, Choosing } from '../play/choosing.ts';
import { Spot } from './mirror.tsx';

/** How the colours are laid out while that is being decided. */
const spots = new URLSearchParams(location.search).get('colours') === 'spots';

function Values({ looks, choice: { option, name, kind, values, now, isChosen }, byName }: { looks: Choosing; choice: Choice; byName: string }) {
  /** The one under the pointer or in focus, whose name shows. */
  const pointed = useSignal<string | undefined>(undefined);
  const small = kind === 'colour' && spots;
  return (
    <>
      <h3>{name}<small>{pointed.value ?? now?.name}{pointed.value === undefined && !isChosen && ` (${byName})`}</small></h3>
      <ul class={small ? 'areas spots' : 'areas'} role="group" aria-label={name}>
        {values.map((value) => (
          <li key={value.number}>
            <button type="button" aria-pressed={now?.number === value.number} {...(small && { 'aria-label': value.name, title: value.name })} onClick={() => looks.pick(option, value.number)}
              onPointerEnter={(event) => { if (small && event.pointerType !== 'touch') pointed.value = value.name; }} onPointerLeave={() => (pointed.value = undefined)}
              onFocus={() => { if (small) pointed.value = value.name; }} onBlur={() => (pointed.value = undefined)}>
              {kind === 'colour' && <Spot color={value.color} />}{!small && <span>{value.name}</span>}
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

/** All that can be chosen about a look. `byName` says why a look is as it is where nothing was chosen. */
export function Choices({ looks, byName, only }: { looks: Choosing; byName: (choice: Choice) => string; only?: (choice: Choice) => boolean }) {
  return <div class="options">{looks.choices.filter((choice) => only?.(choice) ?? true).map((choice) => <Values key={choice.option} looks={looks} choice={choice} byName={byName(choice)} />)}</div>;
}

/** Puts a hat on the figure, or takes it off. */
export const Hat = ({ hat }: { hat: Signal<boolean> }) => <button type="button" aria-pressed={hat.value} onClick={() => (hat.value = !hat.value)}>With a hat</button>;
