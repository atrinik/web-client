import { useSignal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import type { Library } from '../assets/library.ts';
import type { Quest, QuestPart, QuestState } from '../play/journal.ts';
import type { Having } from '../play/play.ts';
import { Icon } from './icon.tsx';
import { Window } from './parts.tsx';
import { Rich, type RichContext } from './rich.tsx';

/** With more quests than this at once, only their names show at first. */
const OPEN = 4;
const STATES: Readonly<Record<QuestState, string>> = { running: '', completed: 'Completed', failed: 'Failed' };

interface Around { readonly library: Library | undefined; readonly context: RichContext }

function Part({ part: { name, text, state, need, parts }, single, ...around }: Around & { part: QuestPart; single: boolean }) {
  return (
    <li class={state}>
      {/* The only part of a quest often has no more to say than the quest itself. */}
      {name && !single && <strong>{state !== 'running' && <span class="tick" role="img" aria-label={STATES[state]}>{state === 'completed' ? '✓' : '✗'}</span>}{name}</strong>}
      {text && <p><Rich text={text} context={around.context} /></p>}
      {need && (
        <p class={need.have >= need.count ? 'need met' : 'need'}>
          {need.face !== undefined && <Icon library={around.library} face={need.face} size={32} />}
          <span>{need.name}</span><b>{need.have} of {need.count}</b>
        </p>
      )}
      <Parts parts={parts} {...around} />
    </li>
  );
}

const Parts = ({ parts, ...around }: Around & { parts: readonly QuestPart[] }) =>
  (parts.length > 0 ? <ul class="parts">{parts.map((part) => <Part key={part.id} part={part} single={false} {...around} />)}</ul> : null);

function Entry({ quest: { name, parts, state }, isNew, isOpen, ...around }: Around & { quest: Quest; isNew: boolean; isOpen: boolean }) {
  return (
    <details class={`quest ${state}`} open={isOpen}>
      <summary><span>{name}</span>{isNew && <small class="new">New</small>}{state === 'failed' && <small>{STATES[state]}</small>}</summary>
      {parts.length === 1 ? <ul class="parts"><Part part={parts[0]!} single {...around} /></ul> : <Parts parts={parts} {...around} />}
    </details>
  );
}

/** The quests: first those that are not over. */
export function JournalWindow({ play: { journal }, close, ...around }: Around & { play: Having<'journal'>; close: () => void }) {
  const { quests: { value: quests }, news: { value: news } } = journal;
  /** What was new when the window opened, or since. */
  const fresh = useSignal<ReadonlySet<number>>(news);
  useEffect(() => {
    if (news.size === 0) return;
    fresh.value = new Set([...fresh.value, ...news]);
    journal.seen();
  }, [news]);
  const running = quests.filter(({ state }) => state === 'running');
  const over = quests.filter(({ state }) => state !== 'running');
  const list = (some: readonly Quest[], isOpen: boolean) => some.map((quest) => {
    const isNew = fresh.value.has(quest.id);
    return <Entry key={quest.id} quest={quest} isNew={isNew} isOpen={isOpen || isNew} {...around} />;
  });
  return (
    <Window title="Journal" close={close}>
      <div class="journal">
        {running.length === 0 && <p class="quiet">{over.length === 0 ? 'You have no quests yet. Talk to people: some of them need help.' : 'You have no quests right now.'}</p>}
        {list(running, running.length <= OPEN)}
        {over.length > 0 && <h3>Finished</h3>}
        {list(over, false)}
      </div>
    </Window>
  );
}
