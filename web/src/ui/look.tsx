import { useSignal } from '@preact/signals';
import type { Signal } from '@preact/signals';
import { grouped, type Choice, type Choosing } from '../play/choosing.ts';
import { Spot } from './mirror.tsx';

/** Colours are spots without their names, since there are many; the name of the one that is chosen or pointed at stands above them. */
function Values({ looks, choice: { option, name, kind, values, now }, pointed }: { looks: Choosing; choice: Choice; pointed: Signal<string | undefined> }) {
  const small = kind === 'colour';
  return (
    <ul class={small ? 'areas spots' : 'areas'} role="group" aria-label={name}>
      {values.map((value) => (
        <li key={value.number}>
          <button type="button" aria-pressed={now?.number === value.number} {...(small && { 'aria-label': value.name, title: value.name })} onClick={() => looks.pick(option, value.number)}
            onPointerEnter={(event) => { if (small && event.pointerType !== 'touch') pointed.value = value.name; }} onPointerLeave={(event) => (pointed.value = event.currentTarget.closest('ul')!.querySelector<HTMLElement>('button:focus-visible')?.title)}
            onFocus={() => { if (small) pointed.value = value.name; }} onBlur={() => (pointed.value = undefined)}>
            {small ? <Spot color={value.color} /> : <span>{value.name}</span>}
          </button>
        </li>
      ))}
    </ul>
  );
}

/** One thing to choose, or several that have the same colours: those share one list, or it would be there for each of them. */
function Group({ looks, group, byName }: { looks: Choosing; group: readonly Choice[]; byName: (choice: Choice) => string }) {
  /** The one under the pointer or in focus, whose name shows. */
  const pointed = useSignal<string | undefined>(undefined);
  const part = useSignal(0);
  const choice = group.find(({ option }) => option === part.value) ?? group[0]!;
  const { lacking } = looks;
  return (
    <>
      <h3>{choice.name}<small>{pointed.value ?? choice.now?.name}{pointed.value === undefined && !choice.isChosen && ` (${byName(choice)})`}</small></h3>
      {group.length > 1 && (
        <div class="row sharing" role="group" aria-label="Which part">
          {group.map(({ option, name, now }) => (
            <button type="button" key={option} aria-pressed={option === choice.option} onClick={() => (part.value = option)}><Spot color={now?.color} />{name}</button>
          ))}
        </div>
      )}
      <Values looks={looks} choice={choice} pointed={pointed} />
      {lacking?.style === choice.option && <p class="quiet">{lacking.why === 'no style' ? `Choose a hair style to add ${listed(lacking.what, 'and')}.` : `This hair style has no ${listed(lacking.what, 'or')}.`}</p>}
    </>
  );
}

const listed = (words: readonly string[], word: string): string => (words.length > 1 ? `${words.slice(0, -1).join(', ')} ${word} ${words.at(-1)}` : words.join());

/** All that can be chosen about a look. `byName` says why a look is as it is where nothing was chosen. */
export const Choices = ({ looks, byName }: { looks: Choosing; byName: (choice: Choice) => string }) =>
  <div class="options">
    {grouped(looks.choices).map((group) => <Group key={group[0]!.option} looks={looks} group={group} byName={byName} />)}
  </div>;

/** Puts a hat on the figure, or takes it off. */
export const Hat = ({ hat }: { hat: Signal<boolean> }) => <button type="button" aria-pressed={hat.value} onClick={() => (hat.value = !hat.value)}>With a hat</button>;
