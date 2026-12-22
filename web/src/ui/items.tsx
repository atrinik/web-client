import { useSignal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import type { Library } from '../assets/library.ts';
import { called, facts, Flag, GROUND, kilograms, onShelf, QUICK_SLOTS, Type, verb, weigh, type Item, type Shelf } from '../play/items.ts';
import type { Play } from '../play/play.ts';
import { Stat } from '../play/stats.ts';
import { Icon } from './icon.tsx';
import { Window } from './parts.tsx';

interface Around { readonly play: Play; readonly library: Library | undefined }

const amount = (count: number): string => (count < 10_000 ? String(count) : `${Math.floor(count / 1000)}k`);

function look({ flags }: Item): string {
  if (flags & (Flag.CURSED | Flag.DAMNED | Flag.UNPAID)) return 'slot bad';
  return flags & Flag.WORN ? 'slot worn' : 'slot';
}

/** Items to choose from. A second click on one does what is done most with it. */
function Slots({ items, library, chosen, choose, act, label }: {
  items: readonly Item[]; library: Library | undefined; chosen: number | undefined; choose: (id: number) => void; act: (item: Item) => void; label: string;
}) {
  return (
    <div class="slots" role="group" aria-label={label}>
      {items.map((item) => {
        const { id, count, face, flags } = item;
        return (
          <button key={id} class={look(item)} title={called(item)} aria-pressed={chosen === id}
            aria-label={`${called(item)}${flags & Flag.WORN ? ', in use' : ''}`} onClick={() => choose(id)} onDblClick={() => act(item)}>
            <Icon library={library} face={face} size={40} />
            {count > 1 && <b aria-hidden="true">{amount(count)}</b>}
          </button>
        );
      })}
    </div>
  );
}

/** How many of a pile to move; all of them unless the player says otherwise. */
function Amount({ item, children }: { item: Item; children: (count: number) => ComponentChildren }) {
  const count = useSignal(0);
  return (
    <div class="row">
      {children(count.value >= item.count ? 0 : count.value)}
      {item.count > 1 && (
        <label>of {item.count}, only
          <input type="number" min={1} max={item.count} placeholder="all" value={count.value || ''} inputMode="numeric"
            onInput={(event) => (count.value = Math.max(0, Math.floor(event.currentTarget.valueAsNumber || 0)))} />
        </label>
      )}
    </div>
  );
}

function QuickChoice({ play, item }: { play: Play; item: Item }) {
  const { quick } = play.items;
  const slot = [...quick.value].find(([, id]) => id === item.id)?.[0];
  return (
    <label>Quick slot
      <select value={slot ?? ''} onChange={({ currentTarget: { value } }) => {
        if (value !== '') play.items.assign(Number(value), item.id);
        else if (slot !== undefined) play.items.assign(slot);
      }}>
        <option value="">none</option>
        {Array.from({ length: QUICK_SLOTS }, (_, at) => <option key={at} value={at}>{at + 1}</option>)}
      </select>
    </label>
  );
}

function Details({ item, children }: { item: Item; children: ComponentChildren }) {
  return (
    <div class="details" role="group" aria-label={called(item)}>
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
      <Slots label="Your items" items={shown} library={library} chosen={chosen.value} choose={(id) => (chosen.value = id)} act={(one) => items.use(one)} />
      {shown.length === 0 && <p class="quiet">Nothing here.</p>}
      {item && (
        <Details key={item.id} item={item}>
          <div class="row">
            <button class="primary" onClick={() => items.use(item)}>{verb(item, open?.id === item.id)}</button>
            <button onClick={() => items.examine(item)}>Examine</button>
            <button aria-pressed={(item.flags & Flag.LOCKED) !== 0} title="A locked item cannot be dropped by mistake" onClick={() => items.lock(item)}>{item.flags & Flag.LOCKED ? 'Unlock' : 'Lock'}</button>
            <button aria-pressed={items.marked.value === item.id} title="Some scrolls and tools work on the marked item" onClick={() => items.mark(item)}>{items.marked.value === item.id ? 'Unmark' : 'Mark'}</button>
          </div>
          <Amount item={item}>{(count) => (
            <>
              <button onClick={() => items.move(item, GROUND, count)}>Drop</button>
              {open && open.id !== item.id && <button onClick={() => items.move(item, open.id, count)}>Put into {open.name}</button>}
            </>
          )}</Amount>
          <div class="row"><QuickChoice play={play} item={item} /></div>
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
          : <Slots label={label} items={known} library={library} chosen={chosen.value} choose={(id) => (chosen.value = id)} act={(one) => items.use(one)} />}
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
            <QuickChoice play={play} item={item} />
          </div>
        </Details>
      )}
    </Window>
  );
}

/**
 * What lies under the player, and what the open container holds. These windows grow upwards and tell about an item
 * above the others, so that no item moves from under the pointer between two clicks.
 */
export function Nearby({ play, library }: Around) {
  const chosen = useSignal<number | undefined>(undefined);
  const { items } = play;
  const [open, ground, { next, previous }] = [items.open, items.in(GROUND), items.now.value];
  const inside = open ? items.in(open.id) : [];
  const part = (list: readonly Item[], label: string) => {
    const item = list.find(({ id }) => id === chosen.value);
    return (
      <>
        {item && (
          <Details key={item.id} item={item}>
            <Amount item={item}>{(count) => (
              <>
                <button class="primary" onClick={() => items.take(item, count)}>Take</button>
                {item.place === GROUND && <button onClick={() => items.use(item)}>{open?.id === item.id ? 'Close' : 'Use'}</button>}
                <button onClick={() => items.examine(item)}>Examine</button>
              </>
            )}</Amount>
          </Details>
        )}
        <Slots label={label} items={list} library={library} chosen={chosen.value} choose={(id) => (chosen.value = id)} act={(one) => items.take(one)} />
      </>
    );
  };
  if (!open && ground.length === 0) return null;
  return (
    <div class="nearby">
      {open && (
        <Window title={open.name} close={() => items.use(open)}>
          {inside.length === 0 ? <p class="quiet">It is empty.</p> : part(inside, open.name)}
          {inside.length > 1 && <div class="foot"><button onClick={() => inside.forEach((item) => items.take(item))}>Take all</button></div>}
        </Window>
      )}
      {ground.length > 0 && (
        <div class="ground">
          <Window title="On the ground">
            {part(ground, 'On the ground')}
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
        const item = items.get(items.quick.value.get(at) ?? 0);
        return (
          <button key={at} class={item ? look(item) : 'slot'} disabled={!item} title={item ? `${called(item)} (${at + 1})` : `Quick slot ${at + 1}: choose an item in the inventory to fill it`}
            aria-label={item ? `${called(item)}, quick slot ${at + 1}` : `Empty quick slot ${at + 1}`} onClick={() => item && items.use(item)}>
            {item && <Icon library={library} face={item.face} size={36} />}
            <kbd aria-hidden="true">{at + 1}</kbd>
            {item && item.count > 1 && <b aria-hidden="true">{amount(item.count)}</b>}
          </button>
        );
      })}
    </div>
  );
}
