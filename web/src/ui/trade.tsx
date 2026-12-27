import { useSignal, type Signal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';
import type { Library } from '../assets/library.ts';
import type { Choosing } from '../play/choosing.ts';
import type { Having } from '../play/play.ts';
import type { Stall, Trial, Ware } from '../play/trade.ts';
import { litOf, Things } from './dyeing.tsx';
import { Icon } from './icon.tsx';
import { Choices, Hat } from './look.tsx';
import { Areas, FRONT, Mirror, useShown } from './mirror.tsx';
import { Window } from './parts.tsx';
import { Details, leaveField, Slots } from './thing.tsx';

interface Around { readonly play: Having<'trade'>; readonly library: Library | undefined }

/** What the page remembers of the figures while the player goes through the goods. */
interface Fitting { readonly isOpen: Signal<boolean>; readonly facing: Signal<number> }

/** What an offer would look like on the player. For a dye they choose on which of their things. */
function Tried({ play, library, trial, facing }: Around & { trial: Trial; facing: Signal<number> }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => trial.study());
  const [shown, show] = useShown();
  const { dyes, now, then, caption, note } = trial;
  const { item, areas } = dyes ?? {};
  const able = dyes?.items.filter(({ why }) => why === '') ?? [];
  const hasFrames = play.view?.pose !== undefined && !(dyes && able.length === 0) && (now !== undefined || !areas);
  useEffect(() => { if (hasFrames) box.current?.querySelector('.mirror')?.scrollIntoView({ block: 'nearest' }); }, [hasFrames]);
  if (dyes && able.length === 0) return <p class="quiet">You carry nothing that takes this dye.</p>;
  if (!play.view?.pose) return <p class="quiet">There are no pictures of you yet.</p>;
  return (
    <div ref={box}>
      {/* The frames keep their room while something is looked up. */}
      {hasFrames ? <Mirror play={play} now={now} then={then} caption={caption} facing={facing} lit={dyes && areas && litOf(dyes, areas, shown)} /> : <p class="quiet">There is no picture of you with this on yet.</p>}
      {hasFrames && !now && <p class="quiet">Looking at it…</p>}
      {note && <p class="quiet">{note}</p>}
      {dyes && <>
        <h3>On which of your things{item && <small>{item.thing.called}</small>}</h3>
        <Things label="On which of your things" library={library} items={able} chosen={item?.thing.id} choose={(id) => { show(undefined); dyes.useItem(id); }} />
        {/* The only one that there is needs no choice. */}
        {areas && areas.length > 1 && <><h3>Which part</h3><Areas dyeing={dyes} areas={areas} show={show} /></>}
      </>}
    </div>
  );
}

/** Choosing another look, with the figure before and after. */
function Looks({ play, looks, facing }: { play: Around['play']; looks: Choosing; facing: Signal<number> }) {
  if (looks.isComing) return <p class="quiet">The pictures are on their way.</p>;
  if (!play.view?.pose || looks.choices.length === 0) return <p class="quiet">The pictures for this are not there. Load the page again and come back.</p>;
  return (
    <div class="trial at-barber">
      <Mirror play={play} now={looks.now} then={looks.then} caption="Then" facing={facing} seen={looks.seen}><Hat hat={looks.hat} /></Mirror>
      <Choices looks={looks} byName={() => 'as now'} />
      {/* It stays, so that the keyboard does not lose its place. */}
      <button type="button" aria-disabled={!looks.hasPicked} onClick={() => looks.reset()}>As I look now</button>
    </div>
  );
}

/** The chosen ware: how many, for which thing, and the button with the sum. Nothing else buys or sells. */
function Offered({ play, library, ware, fitting: { isOpen, facing } }: Around & { ware: Ware; fitting: Fitting }) {
  const { trade } = play;
  const chosen = useSignal<number | undefined>(undefined);
  const typed = useSignal<string | undefined>(undefined);
  useEffect(() => ware.study?.());
  const thing = ware.things?.find(({ id }) => id === chosen.value);
  useEffect(() => thing?.study?.());
  const most = ware.things ? Math.min(ware.most, thing?.count ?? 1) : ware.most;
  // Where there is no choice, what was typed before does not count.
  const own = most > 1 ? typed.value : undefined;
  const count = own === undefined ? 1 : Number(own);
  const isWrong = own === '' || !Number.isInteger(count) || count < 1 || count > Math.max(1, most);
  const { label, after, gives, comes, problem, run } = ware.deal(isWrong ? 1 : count, thing?.id);
  // It is forgotten there, so that it does not come back when there is more again.
  useEffect(() => { if (most <= 1) typed.value = undefined; }, [most]);
  // For all of them unless the player says otherwise. It stays at that, also if the stack grows.
  const choose = (id: number) => {
    chosen.value = id;
    typed.value = String(Math.min(ware.most, ware.things?.find((one) => one.id === id)?.count ?? 1));
  };
  const set = (to: number) => {
    typed.value = String(Math.max(1, Math.min(most, to)));
    if (!inField.current) leaveField();
  };
  const waits = trade.waits.value;
  const field = useRef<HTMLInputElement>(null);
  /** Enter in the field leaves the keys there, since digits would answer a talk. */
  const inField = useRef(false);
  return (
    <Details name={ware.name} facts={ware.facts} text={ware.text}>
      {ware.things && ware.things.length > 0 && (
        <div class="for-which">
          <Slots label="For which of your things" things={ware.things} library={library} chosen={thing?.id} choose={choose} act={() => undefined} />
          {thing && <p><strong>{thing.called}</strong> <small>{thing.facts.join(' · ')}</small></p>}
        </div>
      )}
      {ware.looks && <Looks play={play} looks={ware.looks} facing={facing} />}
      {ware.trial && (
        <div class="trial">
          <button aria-expanded={isOpen.value} onClick={() => (isOpen.value = !isOpen.value)}>See it on you</button>
          {isOpen.value && <Tried play={play} library={library} trial={ware.trial} facing={facing} />}
        </div>
      )}
      {/* A held key buys once. */}
      <form class="deal" onClick={(event) => event.stopPropagation() /* Enter clicks the button, too, and that would leave the field. */} onPointerDown={() => (inField.current = false)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            if (event.repeat) event.preventDefault();
            inField.current = event.target === field.current;
          } else if (event.key === 'Escape' && event.target === field.current) field.current?.blur();
        }}
        onSubmit={(event) => {
          event.preventDefault();
          if (isWrong || waits || !run) return;
          run();
          // The number stays, and the next one that is typed takes its place.
          if (inField.current) field.current?.select();
          else leaveField();
        }}>
        {most > 1 && (
          <div class="row count">
            <button type="button" aria-label="One less" disabled={!isWrong && count <= 1} onClick={() => set(isWrong ? 1 : count - 1)}>−</button>
            <input ref={field} aria-label="How many" inputMode="numeric" autocomplete="off" aria-invalid={isWrong} value={own ?? count} onFocus={(event) => event.currentTarget.select()}
              onInput={(event) => (typed.value = event.currentTarget.value.trim())} />
            <button type="button" aria-label="One more" disabled={!isWrong && count >= most} onClick={() => set(isWrong ? 1 : count + 1)}>+</button>
            {(ware.hasAll || ware.things) && <button type="button" onClick={() => set(most)}>All {most}</button>}
          </div>
        )}
        <button class="primary" disabled={isWrong || !run} aria-disabled={waits}>{label}</button>
        <p class="quiet">{isWrong ? `Say how many, from 1 to ${most.toLocaleString('en')}.` : [comes, gives && `You also give ${gives}.`, problem || (after && `Then you have ${after}.`)].filter(Boolean).join(' ')}</p>
      </form>
    </Details>
  );
}

function Wares({ wares, library, chosen, choose }: { wares: readonly Ware[]; library: Library | undefined; chosen: string | undefined; choose: (id: string) => void }) {
  const list = useRef<HTMLUListElement>(null);
  // What is told about the chosen one takes room from the list, and more of it when the server has told more.
  useEffect(() => {
    const body = list.current?.closest('.body');
    if (!body || chosen === undefined) return;
    // Only the list moves, and not the window around it, which may show something else.
    const sizes = new ResizeObserver(() => {
      const line = body.querySelector('.ware[aria-pressed=true]')?.getBoundingClientRect();
      const { top, bottom } = body.getBoundingClientRect();
      if (line && (line.top < top || line.bottom > bottom)) body.scrollTop += line.top < top ? line.top - top : line.bottom - bottom;
    });
    sizes.observe(body);
    return () => sizes.disconnect();
  }, [chosen]);
  return (
    <ul class="wares" ref={list}>
      {wares.map(({ id, face, name, price, note, most, spots }) => (
        <li key={id}>
          <button class={most === 0 ? 'ware gone' : 'ware'} aria-pressed={id === chosen} onClick={() => choose(id)}>
            {face !== undefined && <Icon library={library} face={face} size={32} />}
            <span class="what">{name}{spots && <span class="spots" aria-hidden="true">{spots.map((color) => <i key={color} class="spot" style={`background:${color}`} />)}</span>}</span>
            <span class="price">{price}{note && <small>{note}</small>}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Buying, selling and services with one person. */
export function TradeWindow({ play, library, stall }: Around & { stall: Stall }) {
  const { trade } = play;
  const { title, counters, money } = stall;
  const tab = useSignal(stall.first);
  /** What is chosen on each of them. */
  const chosen = useSignal<Readonly<Record<string, string>>>({});
  const fitting: Fitting = { isOpen: useSignal(false), facing: useSignal(FRONT) };
  const counter = counters.find(({ id }) => id === tab.value) ?? counters[0]!;
  const ware = counter.wares.find(({ id }) => id === chosen.value[counter.id]);
  const news = trade.news.value;
  // With the figures open it can be below what shows.
  const outcome = useRef<HTMLDivElement>(null);
  useEffect(() => { if (news) outcome.current?.scrollIntoView({ block: 'nearest' }); }, [news]);
  const below = (
    <>
      {ware && <Offered key={ware.id} play={play} library={library} ware={ware} fitting={fitting} />}
      <div class="money" ref={outcome}>
        <p class={news?.isBad ? 'outcome loud' : 'outcome'} role="status">{news?.text}</p>
        <div class="row"><strong>Money</strong><span>{money}</span></div>
      </div>
    </>
  );
  const above = (
    <div class="tabs" role="group" aria-label="What to do">
      {counters.map(({ id, name }) => <button key={id} aria-pressed={id === counter.id} onClick={() => { tab.value = id; trade.news.value = undefined; }}>{name}</button>)}
    </div>
  );
  return (
    <Window title={title} close={() => trade.close()} above={above} below={below} kind="trade">
      {counter.wares.length === 0 ? <p class="quiet">{counter.empty}</p> : (
        <Wares key={counter.id} wares={counter.wares} library={library} chosen={ware?.id} choose={(id) => { chosen.value = { ...chosen.value, [counter.id]: id }; trade.news.value = undefined; }} />
      )}
    </Window>
  );
}
