import { useSignal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';
import type { Library } from '../assets/library.ts';
import type { Outfit, Pile, Place, Shelf, Thing } from '../play/inventory.ts';
import { has, type Having } from '../play/play.ts';
import { change, settings } from '../settings.ts';
import { carry } from './drag.ts';
import { Icon } from './icon.tsx';
import { FRONT, Likeness, Turn } from './mirror.tsx';
import { QuickChoice } from './quick.tsx';
import { letGo, Window } from './parts.tsx';
import { About, amount, Amount, Details, leaveField, look, Settled, Slots } from './thing.tsx';
import { onSecond } from './twice.ts';

interface Around { readonly play: Having<'inventory'>; readonly library: Library | undefined }

/** The heading and one row of what a place could hold. */
const LIST_PX = 90;
/** How long the reason for a refusal shows. It stays among the messages. */
const REFUSED_MS = 6000;

/** Lets the player drag things to the quick slots, where there are any. */
const carrying = (play: Around['play']) => (has(play, 'slots') ? (event: PointerEvent, id: number) => carry(event, play.slots, { kind: 'item', id }) : undefined);

/** What the character looks like now, as in the world, over the old picture until that is there. */
function Self({ play, library, figure: { who, animation }, facing }: Around & { figure: NonNullable<Outfit['figure']>; facing: number }) {
  // Only then the figures are known.
  void play.loading.value;
  const { view } = play;
  return (
    <>
      {/* The old pictures count one higher: 1 is no direction. */}
      <Icon library={library} face={animation === undefined ? undefined : library?.still(animation, facing + 1)} size={160} />
      {view?.knows?.(who) && <Likeness view={view} who={who} facing={facing} />}
    </>
  );
}

/** The places on the body, what is in them and what could be. */
function Worn({ play, library }: Around) {
  const at = useSignal<Place | undefined>(undefined);
  const chosen = useSignal<number | undefined>(undefined);
  const press = carrying(play);
  const byKey = useRef(false);
  /** Whether to show what is being changed, and not something chosen since. */
  const follows = useSignal(false);
  const places = useRef<HTMLDivElement>(null);
  const facing = useSignal(FRONT);
  const { figure } = play.inventory.outfit;
  const page = useSignal(figure?.pages[0]?.id);
  const { outfit } = play.inventory;
  const [place, changing] = [at.value, outfit.change.value];
  const [fitting, others] = [place ? outfit.fitting(place) : [], outfit.others];
  const other = [...fitting, ...others].find(({ id }) => id === chosen.value);
  // While something is changed it stays in view.
  const thing = (changing !== undefined && follows.value ? outfit.get(changing) : undefined) ?? other ?? (place && outfit.in(place));
  const hindering = place && !other && thing && outfit.hinders(place);
  useEffect(() => {
    if (changing !== undefined) return;
    if (follows.value) {
      if (outfit.landed.value) {
        at.value = outfit.landed.value;
        page.value = at.value.at?.page ?? page.value;
      }
      chosen.value = undefined;
    }
    outfit.landed.value = undefined;
    follows.value = false;
    // The button that was pressed may be gone.
    if (byKey.current && document.activeElement === document.body) (places.current?.querySelector<HTMLElement>('[aria-pressed=true]') ?? places.current?.querySelector('button'))?.focus();
    byKey.current = false;
  }, [changing === undefined]);
  const act = (one: Thing, event?: MouseEvent) => {
    if (changing !== undefined) return;
    byKey.current = event?.detail === 0;
    follows.value = true;
    outfit.deeds(one, place)[0]?.run(0);
  };
  // In a small window what a place has to tell may lie below what can be seen.
  const about = useRef<HTMLDivElement>(null);
  const reveal = () => {
    const body = about.current?.closest('.body');
    const pressed = places.current?.querySelector('[aria-pressed=true]');
    if (!body || !pressed) return;
    const seen = body.getBoundingClientRect();
    const [told, top] = [about.current!.getBoundingClientRect(), pressed.getBoundingClientRect().top - seen.top];
    const below = told.bottom - seen.bottom;
    // The place stays in view, unless there is no room for both.
    body.scrollTop += Math.max(0, below > top ? Math.min(below, told.top - seen.top) : Math.min(below + LIST_PX, top));
  };
  const its = place && outfit.in(place);
  /** The thing of a place just chosen, of which more is still to come. */
  const awaited = useRef<number | undefined>(undefined);
  useEffect(() => {
    awaited.current = its?.isComing ? its.id : undefined;
    reveal();
  }, [place?.id]);
  useEffect(() => {
    if (awaited.current === undefined || its?.isComing) return;
    // Once only, and not if the player looks at something else by now.
    if (awaited.current === its?.id && !other) reveal();
    awaited.current = undefined;
  }, [its?.id, its?.isComing]);
  useEffect(() => thing?.study?.());
  const told = (one: Place, its: Thing) => [`${one.name}: ${its.called}`, ...(its.curse ? [its.curse] : []), ...(outfit.hinders(one) ? ['gives nothing now'] : [])].join(', ');
  const [main, ...rest] = thing ? outfit.deeds(thing, place) : [];
  const square = (one: Place) => {
    const its = outfit.in(one);
    return (
      <button key={one.id} class={`${its ? look(its).replace(' worn', '') : 'slot'}${outfit.hinders(one) ? ' idle' : ''}`} aria-pressed={place?.id === one.id} title={its && told(one, its)}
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
  };
  const side = (which: NonNullable<Place['at']>['side']) => <div class={which}>{outfit.places.filter((one) => one.at?.page === page.value && one.at?.side === which).map(square)}</div>;
  return (
    <div class="worn-tab">
      {figure && (
        <div class="pages" role="group" aria-label="Which places">
          {figure.pages.map(({ id, name }) => <button key={id} aria-pressed={page.value === id} onClick={() => { if (page.value !== id) [page.value, at.value, chosen.value, follows.value] = [id, undefined, undefined, false]; }}>{name}</button>)}
        </div>
      )}
      <div class={figure ? 'body-places around' : 'body-places'} role="group" aria-label="What you wear" ref={places}>
        {figure ? (
          <>
            {side('left')}
            <div class="self"><div><Self play={play} library={library} figure={figure} facing={facing.value} /></div><Turn facing={facing} /></div>
            {side('right')}
            {side('under')}
          </>
        ) : outfit.places.map(square)}
      </div>
      {/* Above the lists, which grow and shrink, so that no button moves from under the pointer. */}
      <div class={thing || place ? 'about-worn' : ''} ref={about}>
        {thing && (
          <Details key={thing.id} name={thing.called} facts={thing.facts} text={thing.text}><Settled thing={thing}>
            <div class="row">
              {main && <button class="primary" aria-disabled={changing !== undefined} onClick={(event) => act(thing, event)}>{main.label}</button>}
              {rest.map(({ label, run }) => <button key={label} onClick={() => run(0)}>{label}</button>)}
            </div>
          </Settled></Details>
        )}
        {place && !thing && <p class="quiet">{place.name}: empty.{fitting.length === 0 && ' You carry nothing for it.'}</p>}
        {/* Always there, so that what appears inside is read out. */}
        <div role="status">{hindering && <p class="hinders">The {thing.name} gives nothing while you have the {hindering.name} ready, which takes both hands.</p>}</div>
      </div>
      {place && fitting.length > 0 && (
        <>
          <h3>You carry</h3>
          <Slots label={`For ${place.name}`} things={fitting} library={library} press={press} chosen={chosen.value} choose={(id) => { chosen.value = id; follows.value = false; }} act={act} />
        </>
      )}
      {others.length > 0 && (
        <>
          <h3>Also in use</h3>
          <Slots label="Also in use" things={others} library={library} press={press} chosen={chosen.value} choose={(id) => { at.value = undefined; chosen.value = id; follows.value = false; }} act={act} />
        </>
      )}
    </div>
  );
}

/** The name of a shelf, with its bags and what it weighs. */
function ShelfHead({ shelf, library, chosen, choose }: { shelf: Shelf; library: Library | undefined; chosen: number | undefined; choose: (bag: number) => void }) {
  return (
    <header class="shelf">
      <h3>{shelf.name}</h3>
      {shelf.note && <small>{shelf.note}</small>}
      {shelf.bags?.map((bag, at) => {
        const what = `Bag for ${shelf.name.toLowerCase()}: ${bag ? bag.called : 'none'}`;
        return <button key={at} class={bag ? 'slot bag' : 'slot bag empty'} title={what} aria-label={what} aria-pressed={chosen === at} onClick={() => choose(at)}><Icon library={library} face={bag?.face} size={24} /></button>;
      })}
    </header>
  );
}

/** The money and what everything weighs. */
function Purse({ money, load }: { money: NonNullable<Having<'inventory'>['inventory']['money']>; load: Having<'inventory'>['inventory']['load'] }) {
  const open = useSignal(false);
  return (
    <div class="money" onClick={letGo}>
      <div class="row"><strong>Money</strong><span>{money.text}</span>{money.copper > 0 && <button aria-expanded={open.value} onClick={() => (open.value = !open.value)}>Drop…</button>}</div>
      {open.value && money.copper > 0 && (
        <Amount of={money.copper} unit="copper">{(count, wrong) => <button disabled={wrong} onClick={() => { money.drop(count || money.copper); open.value = false; leaveField(); }}>Drop</button>}</Amount>
      )}
      <p class={load.isTooMuch ? 'loud' : 'quiet'}>{load.text}</p>
    </div>
  );
}

export function InventoryWindow({ play, library, close }: Around & { close: () => void }) {
  const { inventory } = play;
  const tab = useSignal(inventory.tabs[0]!.id);
  const chosen = useSignal<number | undefined>(undefined);
  /** A place for a bag that was chosen instead. */
  const place = useSignal<{ readonly shelf: string; readonly at: number } | undefined>(undefined);
  const byKind = settings.value.sorted;
  const shelves = tab.value === 'worn' ? [] : inventory.shelves(tab.value, byKind);
  const shelf = shelves.find(({ id }) => id === place.value?.shelf);
  const bag = shelf?.bags?.[place.value!.at];
  const spare = shelf && !bag ? shelf.spare?.() ?? [] : [];
  const thing = place.value ? bag ?? spare.find(({ id }) => id === chosen.value) : shelves.flatMap(({ things }) => things).find(({ id }) => id === chosen.value);
  const { money, load } = inventory;
  const press = carrying(play);
  const choose = (id: number) => { [chosen.value, place.value] = [id, undefined]; };
  // Below the list, which scrolls.
  const below = (
    <>
      {shelf && !bag && !thing && (
        <Details name={`Bag for ${shelf.name.toLowerCase()}`} facts={['A bag makes them lighter to carry']} text={spare.length > 0 ? 'You carry:' : 'You carry no bag for this.'}>
          {spare.length > 0 && <Slots label={`Bags for ${shelf.name.toLowerCase()}`} things={spare} library={library} chosen={undefined} choose={(id) => (chosen.value = id)} />}
        </Details>
      )}
      {thing && <About key={thing.id} thing={thing}>{has(play, 'slots') && <QuickChoice play={play} what={{ kind: 'item', id: thing.id }} />}</About>}
      {money && <Purse money={money} load={load} />}
    </>
  );
  return (
    <Window title="Inventory" close={close} below={below}>
      <div class="tabs" role="group" aria-label="Which items">
        {inventory.tabs.map(({ id, name }) => <button key={id} aria-pressed={tab.value === id} onClick={() => (tab.value = id)}>{name}</button>)}
        {inventory.sorts && tab.value !== 'worn' && (
          <button class="sort" aria-pressed={byKind} title={byKind ? 'Show things in the order they came' : 'Keep weapons, armour, food and so on together'} onClick={() => change({ sorted: !byKind })}>Sort by kind</button>
        )}
      </div>
      {tab.value === 'worn' ? <Worn play={play} library={library} /> : (
        <>
          {shelves.map((one) => (
            <div key={one.id} class="shelf-part">
              {one.name && <ShelfHead shelf={one} library={library} chosen={one.id === place.value?.shelf ? place.value.at : undefined} choose={(at) => { [place.value, chosen.value] = [{ shelf: one.id, at }, undefined]; }} />}
              {(one.things.length > 0 || !one.name) && <Slots label={one.name || 'Your items'} things={one.things} library={library} chosen={place.value ? undefined : chosen.value} choose={choose} press={press} />}
            </div>
          ))}
          {shelves.every(({ things }) => things.length === 0) && <p class="quiet">Nothing here.</p>}
        </>
      )}
      {!money && <p class="foot quiet"><span>{load.text}</span></p>}
    </Window>
  );
}

/** Things to take from one place. */
function Pickings({ library, pile: { things, title } }: { library: Library | undefined; pile: Pile }) {
  const chosen = useSignal<number | undefined>(undefined);
  const thing = things.find(({ id }) => id === chosen.value);
  return (
    <>
      {thing && <About key={thing.id} thing={thing} />}
      <Slots label={title} things={things} library={library} chosen={chosen.value} choose={(id) => (chosen.value = id)} />
    </>
  );
}

/**
 * What lies near the player, and what the open container holds. These windows grow upwards and tell about an item
 * above the others, so that no item moves from under the pointer between two clicks.
 */
export function Nearby({ play, library, all }: Around & { all: boolean }) {
  const near = play.inventory.near(all);
  if (near.length === 0) return null;
  return (
    <div class="nearby">
      {near.map((pile) => (
        <div key={pile.id} class={pile.isGround ? 'ground' : 'open'}>
          <Window title={pile.title} {...(pile.close && { close: pile.close })}>
            {pile.things.length === 0 ? <p class="quiet">It is empty.</p> : <Pickings library={library} pile={pile} />}
            {pile.note && <p class="quiet">{pile.note}</p>}
            {pile.deeds.length > 0 && <div class="foot">{pile.deeds.map(({ label, title, run }) => <button key={label} title={title} onClick={() => run(0)}>{label}</button>)}</div>}
          </Window>
        </div>
      ))}
    </div>
  );
}

/** Why something did not work, for a moment where the player looks. */
export function Refused({ play }: { play: Having<'inventory'> }) {
  const refused = play.inventory.refused;
  const now = refused?.value;
  useEffect(() => {
    if (!refused || !now) return;
    const timer = setTimeout(() => (refused.value = undefined), REFUSED_MS);
    return () => clearTimeout(timer);
  }, [now]);
  // The messages say it, too, and are read out.
  return now ? <p class="refused panel" aria-hidden="true">{now.text}</p> : null;
}
