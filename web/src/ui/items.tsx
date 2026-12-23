import { useSignal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import type { Library } from '../assets/library.ts';
import { PLACES, type Place } from '../play/equipment.ts';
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

/** Everything to do with something the player carries. */
function OwnDetails({ play, item }: { play: Play; item: Item }) {
  const { items } = play;
  const open = items.open;
  return (
    <Details item={item}>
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
  );
}

const SHELVES = [['all', 'All'], ['worn', 'Worn'], ['food', 'Food'], ['magic', 'Magic']] as const;

/** The heading and one row of what a place could hold. */
const LIST_PX = 90;

/** The places on the body, what is in them and what could be. */
function Worn({ play, library }: Around) {
  const at = useSignal<Place | undefined>(undefined);
  const chosen = useSignal<number | undefined>(undefined);
  const byKey = useRef(false);
  /** Whether to show what is being changed, and not something chosen since. */
  const follows = useSignal(false);
  const places = useRef<HTMLDivElement>(null);
  const { items, dressing } = play;
  const worn = dressing.equipment;
  const [place, change] = [at.value, dressing.change.value];
  const [fitting, others] = [place ? worn.fitting(place) : [], worn.others];
  const other = [...fitting, ...others].find(({ id }) => id === chosen.value);
  // While something is changed it stays in view.
  const item = (change && follows.value && items.get(change.item.id)) ?? other ?? (place && worn.in(place));
  const hindering = place && !other && item && worn.hinders(place);
  useEffect(() => {
    if (change) return;
    if (follows.value) {
      if (dressing.landed.value) at.value = dressing.landed.value;
      chosen.value = undefined;
    }
    dressing.landed.value = undefined;
    follows.value = false;
    // The button that was pressed may be gone.
    if (byKey.current && document.activeElement === document.body) (places.current?.querySelector<HTMLElement>('[aria-pressed=true]') ?? places.current?.querySelector('button'))?.focus();
    byKey.current = false;
  }, [change === undefined]);
  const act = (one: Item, event?: MouseEvent) => {
    if (change) return;
    byKey.current = event?.detail === 0;
    follows.value = true;
    if (place && fitting.includes(one)) dressing.putOn(place, one);
    else if (one.flags & Flag.WORN && one.type !== Type.CONTAINER) dressing.takeOff(one);
    else items.use(one);
  };
  // In a small window what a place has to tell may lie below what can be seen.
  const about = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const body = about.current?.closest('.body');
    const pressed = places.current?.querySelector('[aria-pressed=true]');
    if (!body || !pressed) return;
    const seen = body.getBoundingClientRect();
    const below = about.current!.getBoundingClientRect().bottom + LIST_PX - seen.bottom;
    body.scrollTop += Math.max(0, Math.min(below, pressed.getBoundingClientRect().top - seen.top));
  }, [place]);
  const told = (one: Place, its: Item) => [`${one.name}: ${called(its)}`, ...(its.flags & Flag.DAMNED ? ['damned'] : its.flags & Flag.CURSED ? ['cursed'] : []), ...(worn.hinders(one) ? ['gives nothing now'] : [])].join(', ');
  return (
    <div class="worn-tab">
      <div class="body-places" role="group" aria-label="What you wear" ref={places}>
        {PLACES.map((one) => {
          const its = worn.in(one);
          return (
            <button key={one.stat} class={`${its ? look(its).replace(' worn', '') : 'slot'}${worn.hinders(one) ? ' idle' : ''}`} aria-pressed={place === one} title={its && told(one, its)}
              aria-label={its ? told(one, its) : `${one.name}: empty`}
              onClick={(event) => {
                at.value = one;
                follows.value = false;
                chosen.value = undefined;
                if (its) onSecond(event, () => { leaveField(); act(its); });
              }}>
              <Icon library={library} face={its?.face} size={32} />
              <small>{one.name}</small>
              {its && its.count > 1 && <b aria-hidden="true">{amount(its.count)}</b>}
            </button>
          );
        })}
      </div>
      {/* Above the lists, which grow and shrink, so that no button moves from under the pointer. */}
      <div class={item || place ? 'about-worn' : ''} ref={about}>
        {item && (
          <Details key={item.id} item={item}>
            <div class="row">
              <button class="primary" aria-disabled={change !== undefined} onClick={(event) => act(item, event)}>{waits(item) ? 'Put away' : verb(item, items.open?.id === item.id)}</button>
              {!waits(item) && <button onClick={() => items.examine(item)}>Examine</button>}
            </div>
          </Details>
        )}
        {place && !item && <p class="quiet">{place.name}: empty.{fitting.length === 0 && ' You carry nothing for it.'}</p>}
        {/* Always there, so that what appears inside is read out. */}
        <div role="status">{hindering && <p class="hinders">The {item.name} gives nothing while you have the {hindering.name} ready, which takes both hands.</p>}</div>
      </div>
      {place && fitting.length > 0 && (
        <>
          <h3>You carry</h3>
          <Slots play={play} label={`For ${place.name}`} items={fitting} library={library} chosen={chosen.value} choose={(id) => { chosen.value = id; follows.value = false; }} act={act} />
        </>
      )}
      {others.length > 0 && (
        <>
          <h3>Also in use</h3>
          <Slots play={play} label="Also in use" items={others} library={library} chosen={chosen.value} choose={(id) => { at.value = undefined; chosen.value = id; follows.value = false; }} act={act} />
        </>
      )}
    </div>
  );
}

export function InventoryWindow({ play, library, close }: Around & { close: () => void }) {
  const tab = useSignal<Shelf | 'worn'>('all');
  const chosen = useSignal<number | undefined>(undefined);
  const { items } = play;
  const own = items.own;
  const shelf = tab.value;
  const shown = shelf === 'worn' ? [] : own.filter((item) => onShelf(shelf, item));
  const item = shown.find(({ id }) => id === chosen.value);
  const limit = play.stats.value.get(Stat.WEIGHT_LIMIT);
  return (
    <Window title="Inventory" close={close}>
      <div class="tabs" role="group" aria-label="Which items">
        {SHELVES.map(([name, label]) => <button key={name} aria-pressed={shelf === name} onClick={() => (tab.value = name)}>{label}</button>)}
      </div>
      {shelf === 'worn' ? <Worn play={play} library={library} /> : (
        <>
          <Slots play={play} label="Your items" items={shown} library={library} chosen={chosen.value} choose={(id) => (chosen.value = id)} act={(one) => items.use(one)} />
          {shown.length === 0 && <p class="quiet">Nothing here.</p>}
          {item && (
            <OwnDetails key={item.id} play={play} item={item} />
          )}
        </>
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
