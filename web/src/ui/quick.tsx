import { useSignal } from '@preact/signals';
import type { Library } from '../assets/library.ts';
import { has, type Ability, type Having } from '../play/play.ts';
import { isSame, QUICK_ROWS, QUICK_SLOTS, type Craft, type Quick } from '../play/quick.ts';
import { carry } from './drag.ts';
import { Cooling } from './effects.tsx';
import { Icon } from './icon.tsx';
import { Bar, Window } from './parts.tsx';
import { amount, Details, look } from './thing.tsx';
import { onSecond } from './twice.ts';

interface Around<Needs extends Ability> { readonly play: Having<Needs>; readonly library: Library | undefined }

const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** Puts something into a quick slot of the row that shows. */
export function QuickChoice({ play: { slots }, what }: { play: Having<'slots'>; what: Quick }) {
  const row = slots.row.value;
  return (
    <div class="row choice" role="group" aria-label="Quick slot">
      <small>Slot, row {row + 1}</small>
      {Array.from({ length: QUICK_SLOTS }, (_, at) => {
        const slot = row * QUICK_SLOTS + at;
        const chosen = isSame(slots.in(slot)?.what, what);
        return <button key={at} aria-pressed={chosen} aria-label={`Quick slot ${slot + 1}`} onClick={() => (chosen ? slots.empty(slot) : slots.put(slot, what))}>{at + 1}</button>;
      })}
    </div>
  );
}

/** Spells, and on some servers skills. */
export function CraftsWindow({ play, library, close }: Around<'crafts'> & { close: () => void }) {
  const { crafts, slots } = play;
  const chosen = useSignal<number | undefined>(undefined);
  const tab = useSignal(crafts.tabs[0]!);
  const lists = crafts.lists(tab.value.id);
  const all = lists.flatMap((list) => list.crafts);
  const craft = all.find(({ id }) => id === chosen.value);
  const row = (one: Craft) => (
    <li key={one.id}>
      <button class={one.problem && 'hindered'} aria-pressed={chosen.value === one.id} onPointerDown={(event) => { if (slots && one.what) carry(event, slots, one.what); }}
        onClick={(event) => { chosen.value = one.id; if (one.what) onSecond(event, () => one.use()); }}>
        <span class="face"><Icon library={library} face={one.face} size={32} />{one.what && <Cooling play={play} />}</span>
        <span>
          <span>{one.name}{one.note && <small>{one.note}</small>}</span>
          {one.growth ? <Bar label={`Progress of ${one.name}`} value={one.growth.gained} maximum={one.growth.needed} fill="food" thin /> : <small>{one.about}</small>}
        </span>
      </button>
    </li>
  );
  return (
    <Window title="Skills and spells" close={close}>
      {crafts.tabs.length > 1 && (
        <div class="tabs" role="group" aria-label="What to show">
          {crafts.tabs.map((one) => <button key={one.id} aria-pressed={tab.value === one} onClick={() => { tab.value = one; chosen.value = undefined; }}>{one.name}</button>)}
        </div>
      )}
      {all.length === 0 && <p class="quiet">{tab.value.none}</p>}
      {lists.map(({ title, label, crafts: some }) => (
        <div key={label}>
          {title && <h3>{title}</h3>}
          {some.length > 0 && <ul class="skills" aria-label={label}>{some.map(row)}</ul>}
        </div>
      ))}
      {craft && (
        <Details key={craft.id} name={craft.called} facts={craft.facts} text={craft.text}>
          {craft.what && (
            <>
              <div class="row">
                <button class="primary" onClick={() => craft.use()}>{craft.waits ? 'Waiting' : craft.verb}</button>
                {craft.problem && <small role="status">{capital(craft.problem)}</small>}
              </div>
              {has(play, 'slots') && <QuickChoice play={play} what={craft.what} />}
            </>
          )}
        </Details>
      )}
    </Window>
  );
}

export function QuickBar({ play, library }: Around<'slots'>) {
  const { slots, shooting } = play;
  const row = slots.row.value;
  const turn = (by: number) => (slots.row.value = (row + by + QUICK_ROWS) % QUICK_ROWS);
  return (
    <div class="quick panel" role="group" aria-label="Quick slots">
      {Array.from({ length: QUICK_SLOTS }, (_, at) => {
        const slot = row * QUICK_SLOTS + at;
        const filled = slots.in(slot);
        const { what, called, waits, problem, verb } = filled ?? {};
        return (
          <button key={at} data-slot={slot} class={`${filled ? look(filled) : 'slot'}${waits ? ' waiting' : ''}${problem ? ' hindered' : ''}`} aria-disabled={!what}
            title={filled ? `${called} (${at + 1}): ${waits ? `waits until you can act${shooting?.cancel ? '. Press again to take it back' : ''}` : problem || verb}` : `Quick slot ${at + 1}: drag something here, or choose it in a window`}
            aria-label={filled ? `${called}, quick slot ${slot + 1}${waits ? ', waiting' : problem && `, ${problem}`}` : `Empty quick slot ${slot + 1}`}
            onPointerDown={(event) => { if (filled) carry(event, slots, what, slot); }} onClick={() => slots.press(slot)}>
            {filled && <Icon library={library} face={filled.face} size={36} />}
            {filled?.isAction && <Cooling play={play} />}
            <kbd aria-hidden="true">{at + 1}</kbd>
            {filled && filled.count > 1 && <b aria-hidden="true">{amount(filled.count)}</b>}
          </button>
        );
      })}
      <div class="turn" role="group" aria-label={`Row ${row + 1} of ${QUICK_ROWS}`}>
        <button aria-label="Row before" title="Row before" onClick={() => turn(-1)}>▴</button>
        <span title={`Row ${row + 1} of ${QUICK_ROWS} (Shift and 1 to ${QUICK_ROWS})`} role="status">{row + 1}</span>
        <button aria-label="Next row" title="Next row" onClick={() => turn(1)}>▾</button>
      </div>
    </div>
  );
}
