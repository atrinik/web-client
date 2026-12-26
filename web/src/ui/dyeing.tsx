import { useSignal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import type { Library } from '../assets/library.ts';
import type { Area, Dyeable, Dyeing } from '../play/dyeing.ts';
import type { Having } from '../play/play.ts';
import { Icon } from './icon.tsx';
import { Areas, FRONT, Mirror, useShown } from './mirror.tsx';
import { Window } from './parts.tsx';
import { Slots } from './thing.tsx';

interface Around { readonly play: Having<'dyeing'>; readonly library: Library | undefined }

export const Things = ({ library, items, chosen, choose, label }: { library: Library | undefined; items: readonly Dyeable[]; chosen: number | undefined; choose: (id: number) => void; label: string }) => (
  <Slots label={label} things={items.map(({ thing }) => thing)} library={library} chosen={chosen} choose={choose} act={() => undefined} />
);

/** The figure with the area that stands out. */
export function litOf(dyeing: Pick<Dyeing, 'lit'>, areas: readonly Area[], shown: number | undefined) {
  const model = areas.some(({ number }) => number === shown) ? dyeing.lit(shown!) : undefined;
  return model && { area: shown!, model };
}

/** Choosing a thing, a part of it and a dye, with a look at it before anything is used up. */
export function DyeingWindow({ play, library }: Around) {
  const { dyeing } = play;
  const { pots, items, pot, item, areas, area, deal, now, then } = dyeing;
  const facing = useSignal(FRONT);
  const [shown, show] = useShown();
  useEffect(() => dyeing.study());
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
          {now && play.view?.pose
            ? <Mirror play={play} now={now} then={then} caption={then && pot ? `With ${pot.tint.name}` : area ? 'Choose a dye' : 'Choose a part'} facing={facing} lit={litOf(dyeing, areas, shown)} />
            : <p class="quiet">There is no picture of you with this on yet. The spots of colour show what would change.</p>}
          <h3>Which part</h3>
          <Areas dyeing={dyeing} areas={areas} show={show} />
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
