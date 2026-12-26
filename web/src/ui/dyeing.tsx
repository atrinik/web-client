import { useSignal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';
import type { Library } from '../assets/library.ts';
import type { Area, Dyeable, Model, Tint } from '../play/dyeing.ts';
import type { Having } from '../play/play.ts';
import { Icon } from './icon.tsx';
import { Window } from './parts.tsx';
import { Slots } from './thing.tsx';

interface Around { readonly play: Having<'dyeing'>; readonly library: Library | undefined }

/** People face the viewer first. */
const FRONT = 4;
const SIDES = 8;
/** How long an area shows that was chosen by a finger, which cannot rest on it. */
const SHOW_MS = 3000;

/** A spot of colour. Its name always stands beside it. */
export const Spot = ({ color }: Pick<Tint, 'color'>) => <i class={color ? 'spot' : 'spot none'} style={color && `background:${color}`} aria-hidden="true" />;

/** Somebody as the world draws them, larger. */
function Portrait({ play, model, facing, kind = '' }: { play: Around['play']; model: Model; facing: number; kind?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { view } = play;
  useEffect(() => view?.pose?.(canvas.current!, model, facing), [view, model, facing]);
  return <canvas ref={canvas} class={kind} width={80} height={104} aria-hidden="true" />;
}

/** The figure now, with an area that stands out while the player points at it, and beside it the figure with the dye. */
function Mirror({ play, shown }: { play: Around['play']; shown: Area | undefined }) {
  const facing = useSignal(FRONT);
  const { dyeing } = play;
  const { now, then, pot, area } = dyeing;
  const turn = (by: number) => (facing.value = ((facing.value - 1 + by + SIDES) % SIDES) + 1);
  if (!now || !play.view?.pose) return <p class="quiet">There is no picture of you with this on yet. The spots of colour show what would change.</p>;
  const lit = shown && dyeing.lit(shown.number);
  return (
    <div class="mirror">
      <figure>
        <div>
          <Portrait play={play} model={now} facing={facing.value} />
          {lit && <Portrait key={shown.number} play={play} model={lit} facing={facing.value} kind="lit" />}
        </div>
        <figcaption>Now</figcaption>
      </figure>
      <figure>
        <div>{then && <Portrait play={play} model={then} facing={facing.value} />}</div>
        <figcaption>{then && pot ? `With ${pot.tint.name}` : area ? 'Choose a dye' : 'Choose a part'}</figcaption>
      </figure>
      <div class="row turn">
        <button aria-label="Turn left" title="Turn left" onClick={() => turn(1)}>↺</button>
        <span class="quiet">Turn</span>
        <button aria-label="Turn right" title="Turn right" onClick={() => turn(-1)}>↻</button>
      </div>
    </div>
  );
}

/** The parts of the thing. The one under the pointer or in focus stands out on the figure. */
function Areas({ play, areas, show }: { play: Around['play']; areas: readonly Area[]; show: (number: number | undefined, moment?: boolean) => void }) {
  const { dyeing } = play;
  const byFinger = useRef(false);
  return (
    <ul class="areas" role="group" aria-label="Which part">
      {areas.map(({ number, tint, why }) => (
        <li key={number}>
          <button aria-pressed={dyeing.area?.number === number} aria-disabled={why !== ''}
            onPointerEnter={(event) => { if (event.pointerType !== 'touch') show(number); }} onPointerLeave={(event) => { if (event.pointerType !== 'touch') show(undefined); }}
            onFocus={() => show(number)} onBlur={() => show(undefined)}
            onPointerDown={({ pointerType }) => (byFinger.current = pointerType === 'touch')} onKeyDown={() => (byFinger.current = false)}
            onClick={() => {
              show(number, byFinger.current);
              if (why === '') dyeing.useArea(number);
            }}>
            <Spot color={tint.color} /><span>Part {number}<small>{tint.name}{why && `, ${why}`}</small></span>
          </button>
        </li>
      ))}
    </ul>
  );
}

const Things = ({ library, items, chosen, choose, label }: { library: Library | undefined; items: readonly Dyeable[]; chosen: number | undefined; choose: (id: number) => void; label: string }) => (
  <Slots label={label} things={items.map(({ thing }) => thing)} library={library} chosen={chosen} choose={choose} act={() => undefined} />
);

/** Choosing a thing, a part of it and a dye, with a look at it before anything is used up. */
export function DyeingWindow({ play, library }: Around) {
  const { dyeing } = play;
  const { pots, items, pot, item, areas, deal } = dyeing;
  const shown = useSignal<number | undefined>(undefined);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => dyeing.study());
  useEffect(() => () => clearTimeout(timer.current), []);
  const show = (number: number | undefined, moment = false) => {
    clearTimeout(timer.current);
    shown.value = number;
    if (moment) timer.current = setTimeout(() => (shown.value = undefined), SHOW_MS);
  };
  const [able, unable] = [items.filter(({ why }) => why === ''), items.filter(({ why }) => why !== '')];
  const choose = (id: number) => { show(undefined); dyeing.useItem(id); };
  const [news, waits] = [dyeing.news.value, dyeing.waits.value];
  const below = (
    <div class="deal">
      <p class="quiet" id="dye-note">{deal.note}</p>
      {/* A held key dyes once. */}
      <button class="primary" disabled={!deal.run} aria-disabled={waits} aria-describedby="dye-note" onKeyDown={(event) => { if (event.key === 'Enter' && event.repeat) event.preventDefault(); }}
        onClick={() => deal.run?.()}>{deal.label}</button>
      <p class={news?.isBad ? 'outcome loud' : 'outcome'} role="status">{news?.text}</p>
    </div>
  );
  return (
    <Window title="Dyeing" close={() => dyeing.close()} below={below} kind="dyeing">
      <h3>What to dye{item && <small>{item.thing.called}</small>}</h3>
      {able.length > 0 ? <Things label="What to dye" library={library} items={able} chosen={item?.thing.id} choose={choose} /> : <p class="quiet">You carry nothing that takes {pot ? 'this dye' : 'a dye'}.</p>}
      {unable.length > 0 && (
        <details open={item !== undefined && item.why !== ''}>
          <summary>What cannot be dyed{pot && ` with ${pot.tint.name}`} ({unable.length})</summary>
          <Things label="What cannot be dyed" library={library} items={unable} chosen={item?.thing.id} choose={choose} />
        </details>
      )}
      {item && areas && areas.length > 0 && (
        <>
          <Mirror play={play} shown={areas.find(({ number }) => number === shown.value)} />
          <h3>Which part</h3>
          <Areas play={play} areas={areas} show={show} />
        </>
      )}
      <h3>With which dye</h3>
      {pots.length === 0 ? <p class="quiet">You carry no dye.</p> : (
        <ul class="areas" role="group" aria-label="With which dye">
          {pots.map(({ thing, tint }) => (
            <li key={thing.id}>
              <button aria-pressed={pot?.thing.id === thing.id} onClick={() => dyeing.usePot(thing.id)}>
                <Icon library={library} face={thing.face} size={32} /><span>{tint.name}<small>{thing.count === 1 ? 'one pot' : `${thing.count} pots`}</small></span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Window>
  );
}
