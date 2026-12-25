import { useSignal } from '@preact/signals';
import type { Library } from '../assets/library.ts';
import type { Rules } from '../assets/rules.ts';
import { aim, called, facts, Flag, hindered, isUsable, price, QUICK_ROWS, QUICK_SLOTS, Type, verb, type Item } from '../play/items.ts';
import type { Ability, Having } from '../play/play.ts';
import { progress } from '../play/stats.ts';
import { carry } from './drag.ts';
import { Cooling } from './effects.tsx';
import { Icon } from './icon.tsx';
import { Bar, Window } from './parts.tsx';
import { amount, Details } from './thing.tsx';
import { onSecond } from './twice.ts';

interface Around<Needs extends Ability> { readonly play: Having<Needs>; readonly library: Library | undefined }

function look({ flags }: Item): string {
  if (flags & (Flag.CURSED | Flag.DAMNED | Flag.UNPAID)) return 'slot bad';
  return flags & Flag.WORN ? 'slot worn' : 'slot';
}

/** Puts something the player carries into a quick slot of the row that shows. */
export function QuickChoice({ play, id }: { play: Having<'items'>; id: number }) {
  const { quick, row } = play.items;
  return (
    <div class="row choice" role="group" aria-label="Quick slot">
      <small>Slot, row {row.value + 1}</small>
      {Array.from({ length: QUICK_SLOTS }, (_, at) => {
        const slot = row.value * QUICK_SLOTS + at;
        const chosen = quick.value.get(slot) === id;
        return <button key={at} aria-pressed={chosen} aria-label={`Quick slot ${slot + 1}`} onClick={() => play.items.assign(slot, chosen ? 0 : id)}>{at + 1}</button>;
      })}
    </div>
  );
}

/** How far a skill is within its level. The server keeps some skills at level 0, which cannot grow. */
function Growth({ item, rules }: { item: Item; rules: Rules | undefined }) {
  const { gained, needed } = progress(item.level, item.experience, rules?.levels ?? []);
  return item.level > 0 && needed > 0 ? <Bar label={`Progress of ${item.name}`} value={gained} maximum={needed} fill="food" thin /> : null;
}

const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
const pathOf = ({ path }: Item, rules: Rules | undefined): string => (path === 0 ? '' : (rules?.paths[31 - Math.clz32(path)] ?? ''));

export function SkillsWindow({ play, library, rules, close }: Around<'items' | 'firing' | 'stats'> & { rules: Rules | undefined; close: () => void }) {
  const chosen = useSignal<number | undefined>(undefined);
  const tab = useSignal<'spells' | 'skills'>('spells');
  const { items } = play;
  const stats = play.stats.value;
  const type = tab.value === 'spells' ? Type.SPELL : Type.SKILL;
  const known = items.own.filter((one) => one.type === type).sort((a, b) => a.name.localeCompare(b.name));
  const item = known.find(({ id }) => id === chosen.value);
  const why = item ? hindered(item, stats) : '';
  const list = (label: string, some: readonly Item[]) => some.length > 0 && (
    <ul class="skills" aria-label={label}>{some.map((one) => (
      <li key={one.id}>
        <button class={hindered(one, stats) && 'hindered'} aria-pressed={chosen.value === one.id} onPointerDown={(event) => { if (isUsable(one)) carry(event, items, one.id); }}
          onClick={(event) => { chosen.value = one.id; if (isUsable(one)) onSecond(event, () => items.use(one)); }}>
          <span class="face"><Icon library={library} face={one.face} size={32} />{isUsable(one) && <Cooling play={play} />}</span>
          <span>
            <span>{capital(one.name)}<small>{one.type === Type.SPELL ? `${price(one, stats)} mana` : one.level > 0 && `level ${one.level}`}</small></span>
            {one.type === Type.SPELL ? <small>{pathOf(one, rules)}</small> : <Growth item={one} rules={rules} />}
          </span>
        </button>
      </li>
    ))}</ul>
  );
  return (
    <Window title="Skills and spells" close={close}>
      <div class="tabs" role="group" aria-label="What to show">
        {(['spells', 'skills'] as const).map((name) => <button key={name} aria-pressed={tab.value === name} onClick={() => { tab.value = name; chosen.value = undefined; }}>{capital(name)}</button>)}
      </div>
      {known.length === 0 && <p class="quiet">{type === Type.SPELL ? 'You know no spells yet. Spell books teach them.' : 'You have no skills yet.'}</p>}
      {type === Type.SPELL ? list('Spells', known) : (
        <>
          <h3>To use</h3>
          {list('Skills to use', known.filter(isUsable))}
          <h3>At work by themselves</h3>
          {list('Skills at work by themselves', known.filter((one) => !isUsable(one)))}
        </>
      )}
      {item && (
        <Details key={item.id} name={called(item)} facts={type === Type.SPELL ? [aim(item)].filter(Boolean) : facts(item)} text={item.text}>
          {isUsable(item) && (
            <>
              <div class="row">
                <button class="primary" onClick={() => items.use(item)}>{play.firing.waiting.value === item.id ? 'Waiting' : verb(item)}</button>
                {why && <small role="status">{capital(why)}</small>}
              </div>
              <QuickChoice play={play} id={item.id} />
            </>
          )}
        </Details>
      )}
    </Window>
  );
}

export function QuickSlots({ play, library }: Around<'items' | 'firing' | 'stats' | 'quick' | 'fires'>) {
  const { items } = play;
  const [row, waiting, stats] = [items.row.value, play.firing.waiting.value, play.stats.value];
  const turn = (by: number) => (items.row.value = (row + by + QUICK_ROWS) % QUICK_ROWS);
  return (
    <div class="quick panel" role="group" aria-label="Quick slots">
      {Array.from({ length: QUICK_SLOTS }, (_, at) => {
        const slot = row * QUICK_SLOTS + at;
        const item = items.inSlot(slot);
        const [waits, why] = item ? [waiting === item.id, hindered(item, stats)] : [false, ''];
        const does = item && (play.fires(item) && item.type !== Type.SKILL && item.type !== Type.SPELL ? 'Fire' : verb(item));
        return (
          <button key={at} data-slot={slot} class={`${item ? look(item) : 'slot'}${waits ? ' waiting' : ''}${why ? ' hindered' : ''}`} aria-disabled={!item}
            title={item ? `${called(item)} (${at + 1}): ${waits ? 'waits until you can act. Press again to take it back' : why || does}` : `Quick slot ${at + 1}: drag something here, or choose it in a window`}
            aria-label={item ? `${called(item)}, quick slot ${slot + 1}${waits ? ', waiting' : why && `, ${why}`}` : `Empty quick slot ${slot + 1}`}
            onPointerDown={(event) => { if (item) carry(event, items, item.id, slot); }} onClick={() => item && play.quick(item)}>
            {item && <Icon library={library} face={item.face} size={36} />}
            {item && play.fires(item) && <Cooling play={play} />}
            <kbd aria-hidden="true">{at + 1}</kbd>
            {item && item.count > 1 && <b aria-hidden="true">{amount(item.count)}</b>}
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
