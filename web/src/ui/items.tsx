import { useSignal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import type { Library } from '../assets/library.ts';
import { called, facts, Flag, GROUND, kilograms, onShelf, QUICK_SLOTS, Type, verb, waits, weigh, type Item, type Shelf } from '../play/items.ts';
import type { Play } from '../play/play.ts';
import { Stat } from '../play/stats.ts';
import { Cooling } from './effects.tsx';
import { Icon } from './icon.tsx';
import { Window } from './parts.tsx';
import { onSecond } from './twice.ts';

interface Around { readonly play: Play; readonly library: Library | undefined }

const amount = (count: number): string => (count < 10_000 ? String(count) : `${Math.floor(count / 1000)}k`);

function look({ flags }: Item): string {
  if (flags & (Flag.CURSED | Flag.DAMNED | Flag.UNPAID)) return 'slot bad';
  return flags & Flag.WORN ? 'slot worn' : 'slot';
}

/** Items to choose from. A second click on one does what is done most with it. */
function Slots({ play, items, library, chosen, choose, act, label }: {
  play: Play; items: readonly Item[]; library: Library | undefined; chosen: number | undefined; choose: (id: number) => void; act: (item: Item) => void; label: string;
}) {
  return (
    <div class="slots" role="group" aria-label={label}>
      {items.map((item) => {
        const { id, count, face, flags } = item;
        return (
          <button key={id} class={look(item)} title={called(item)} aria-pressed={chosen === id}
            aria-label={`${called(item)}${flags & Flag.WORN ? ', in use' : ''}`} onClick={(event) => { choose(id); onSecond(event, () => { leaveField(); act(item); }); }}>
            <Icon library={library} face={face} size={40} />
            {waits(item) && <Cooling play={play} />}
            {count > 1 && <b aria-hidden="true">{amount(count)}</b>}
          </button>
        );
      })}
    </div>
  );
}

/** After something was done, the keys belong to the game again and not to the field typed in before. */
const leaveField = (): void => {
  if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
};

/** How many of a pile to move; all of them unless the player says otherwise. */
function Amount({ item, children }: { item: Item; children: (count: number, wrong: boolean) => ComponentChildren }) {
  const typed = useSignal('');
  const count = typed.value === '' ? 0 : Number(typed.value);
  const wrong = typed.value !== '' && !(Number.isInteger(count) && count > 0);
  return (
    <div class="row">
      {children(count >= item.count ? 0 : count, wrong)}
      {item.count > 1 && (
        <label>of {item.count}, only
          <input inputMode="numeric" autocomplete="off" placeholder="all" aria-invalid={wrong} value={typed.value}
            onInput={(event) => (typed.value = event.currentTarget.value.trim())} />
        </label>
      )}
    </div>
  );
}

function QuickChoice({ play, item }: { play: Play; item: Item }) {
  const { quick } = play.items;
  return (
    <div class="row choice" role="group" aria-label="Quick slot">
      <small>Quick slot</small>
      {Array.from({ length: QUICK_SLOTS }, (_, at) => {
        const chosen = quick.value.get(at) === item.id;
        return <button key={at} aria-pressed={chosen} aria-label={`Quick slot ${at + 1}`} onClick={() => play.items.assign(at, chosen ? 0 : item.id)}>{at + 1}</button>;
      })}
    </div>
  );
}

function Details({ item, children }: { item: Item; children: ComponentChildren }) {
  return (
    <div class="details" role="group" aria-label={called(item)} onClick={(event) => { if ((event.target as Element).closest('button')) leaveField(); }}>
      <div>
        <strong>{called(item)}</strong>
        <br /><small>{facts(item).join(' · ')}</small>
        {item.text && <p>{item.text}</p>}
      </div>
      {children}
    </div>
  );
}

const SHELVES = [['all', 'All'], ['worn', 'Worn'], ['food', 'Food'], ['magic', 'Magic']] as const;

export function InventoryWindow({ play, library, close }: Around & { close: () => void }) {
  const shelf = useSignal<Shelf>('all');
  const chosen = useSignal<number | undefined>(undefined);
  const { items } = play;
  const own = items.own;
  const shown = own.filter((item) => onShelf(shelf.value, item));
  const item = shown.find(({ id }) => id === chosen.value);
  const open = items.open;
  const limit = play.stats.value.get(Stat.WEIGHT_LIMIT);
  return (
    <Window title="Inventory" close={close}>
      <div class="tabs" role="group" aria-label="Which items">
        {SHELVES.map(([name, label]) => <button key={name} aria-pressed={shelf.value === name} onClick={() => (shelf.value = name)}>{label}</button>)}
      </div>
      <Slots play={play} label="Your items" items={shown} library={library} chosen={chosen.value} choose={(id) => (chosen.value = id)} act={(one) => items.use(one)} />
      {shown.length === 0 && <p class="quiet">Nothing here.</p>}
      {item && (
        <Details key={item.id} item={item}>
          <div class="row">
            <button class="primary" onClick={() => items.use(item)}>{verb(item, open?.id === item.id)}</button>
            <button onClick={() => items.examine(item)}>Examine</button>
            <button aria-pressed={(item.flags & Flag.LOCKED) !== 0} title="A locked item cannot be dropped by mistake" onClick={() => items.lock(item)}>{item.flags & Flag.LOCKED ? 'Unlock' : 'Lock'}</button>
            <button aria-pressed={items.marked.value === item.id} title="Some scrolls and tools work on the marked item" onClick={() => items.mark(item)}>{items.marked.value === item.id ? 'Unmark' : 'Mark'}</button>
          </div>
          <Amount item={item}>{(count, wrong) => (
            <>
              <button disabled={wrong} onClick={() => items.move(item, GROUND, count)}>Drop</button>
              {open && open.id !== item.id && <button disabled={wrong} onClick={() => items.move(item, open.id, count)}>Put into {open.name}</button>}
            </>
          )}</Amount>
          <QuickChoice play={play} item={item} />
        </Details>
      )}
      <p class="foot quiet"><span>Carrying {kilograms(weigh(own))}{limit ? ` of ${kilograms(limit)}` : ''}</span></p>
    </Window>
  );
}

export function SkillsWindow({ play, library, close }: Around & { close: () => void }) {
  const chosen = useSignal<number | undefined>(undefined);
  const { items } = play;
  const own = items.own;
  const item = own.find(({ id }) => id === chosen.value);
  const part = (label: string, type: number, none: string) => {
    const known = own.filter((one) => one.type === type).sort((a, b) => a.name.localeCompare(b.name));
    return (
      <>
        <h3>{label}</h3>
        {known.length === 0 ? <p class="quiet">{none}</p>
          : <Slots play={play} label={label} items={known} library={library} chosen={chosen.value} choose={(id) => (chosen.value = id)} act={(one) => items.use(one)} />}
      </>
    );
  };
  return (
    <Window title="Skills and spells" close={close}>
      {part('Spells', Type.SPELL, 'You know no spells yet.')}
      {part('Skills', Type.SKILL, 'You have no skills yet.')}
      {item && (
        <Details key={item.id} item={item}>
          <div class="row">
            <button class="primary" title="At the target, or ahead without one" onClick={() => items.use(item)}>{verb(item)}</button>
          </div>
          <QuickChoice play={play} item={item} />
        </Details>
      )}
    </Window>
  );
}

/** Things to take from one place. */
function Pickings({ play, library, list, label }: Around & { list: readonly Item[]; label: string }) {
  const chosen = useSignal<number | undefined>(undefined);
  const { items } = play;
  const item = list.find(({ id }) => id === chosen.value);
  return (
    <>
      {item && (
        <Details key={item.id} item={item}>
          <Amount item={item}>{(count, wrong) => (
            <>
              <button class="primary" disabled={wrong} onClick={() => items.take(item, count)}>Take</button>
              {item.place === GROUND && <button onClick={() => items.use(item)}>{items.open?.id === item.id ? 'Close' : 'Use'}</button>}
              <button onClick={() => items.examine(item)}>Examine</button>
            </>
          )}</Amount>
        </Details>
      )}
      <Slots play={play} label={label} items={list} library={library} chosen={chosen.value} choose={(id) => (chosen.value = id)} act={(one) => items.take(one)} />
    </>
  );
}

/**
 * What lies under the player, and what the open container holds. These windows grow upwards and tell about an item
 * above the others, so that no item moves from under the pointer between two clicks.
 */
export function Nearby({ play, library }: Around) {
  const { items } = play;
  const [open, ground, { next, previous }] = [items.open, items.in(GROUND), items.now.value];
  const inside = open ? items.in(open.id) : [];
  if (!open && ground.length === 0) return null;
  return (
    <div class="nearby">
      {open && (
        <Window title={open.name} close={() => items.use(open)}>
          {inside.length === 0 ? <p class="quiet">It is empty.</p> : <Pickings key={open.id} play={play} library={library} list={inside} label={open.name} />}
          {inside.length > 1 && <div class="foot"><button onClick={() => inside.forEach((item) => items.take(item))}>Take all</button></div>}
        </Window>
      )}
      {ground.length > 0 && (
        <div class="ground">
          <Window title="On the ground">
            <Pickings play={play} library={library} list={ground} label="On the ground" />
            {(ground.length > 1 || previous || next) && <div class="foot">
              {ground.length > 1 && <button title="Take everything here (G)" onClick={() => play.say('/take all')}>Take all</button>}
              {previous && <button onClick={() => items.page(false)}>Earlier</button>}
              {next && <button onClick={() => items.page(true)}>More</button>}
            </div>}
          </Window>
        </div>
      )}
    </div>
  );
}

export function QuickSlots({ play, library }: Around) {
  const { items } = play;
  return (
    <div class="quick panel" role="group" aria-label="Quick slots">
      {Array.from({ length: QUICK_SLOTS }, (_, at) => {
        const item = items.inSlot(at);
        return (
          <button key={at} class={item ? look(item) : 'slot'} disabled={!item} title={item ? `${called(item)} (${at + 1})` : `Quick slot ${at + 1}: choose an item in the inventory to fill it`}
            aria-label={item ? `${called(item)}, quick slot ${at + 1}` : `Empty quick slot ${at + 1}`} onClick={() => item && items.use(item)}>
            {item && <Icon library={library} face={item.face} size={36} />}
            {item && waits(item) && <Cooling play={play} />}
            <kbd aria-hidden="true">{at + 1}</kbd>
            {item && item.count > 1 && <b aria-hidden="true">{amount(item.count)}</b>}
          </button>
        );
      })}
    </div>
  );
}
