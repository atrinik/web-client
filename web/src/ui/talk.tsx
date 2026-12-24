import { useSignal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';
import { takesKeys } from '../controls.ts';
import type { Library } from '../assets/library.ts';
import type { Dialogue, Page } from '../classic/play/talk.ts';
import type { Play } from '../classic/play/play.ts';
import { Icon } from './icon.tsx';
import { keyOf, letGo, Window } from './parts.tsx';
import { byTouch } from './phone.ts';
import { Rich, type RichContext } from './rich.tsx';

/** How long a notice stays that does not say it itself. */
const NOTICE_MS = 10_000;

function Input({ play, input }: { play: Play; input: NonNullable<Dialogue['input']> }) {
  const typed = useSignal(input.text);
  const field = useRef<HTMLInputElement>(null);
  // Not away from a message that the player is typing.
  useEffect(() => { if (!takesKeys(document.activeElement)) field.current?.focus(); }, []);
  return (
    <form class="row" onSubmit={(event) => { event.preventDefault(); play.talk.type(typed.value); }}>
      <input ref={field} aria-label="Your answer" value={typed.value} autocomplete="off" maxLength={250} onInput={(event) => (typed.value = event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') field.current?.blur();
          // Still held from walking when the box appeared.
          if (event.repeat && typed.value === input.text) event.preventDefault();
        }} />
      <button class="primary">Send</button>
    </form>
  );
}

export function DialogueWindow({ play, library, context }: { play: Play; library: Library | undefined; context: RichContext }) {
  const dialogue = play.talk.dialogue.value;
  return <div class="spoken" aria-live="polite">{dialogue && <Conversation play={play} library={library} context={context} dialogue={dialogue} />}</div>;
}

function Conversation({ play, library, context, dialogue }: { play: Play; library: Library | undefined; context: RichContext; dialogue: Dialogue }) {
  const text = useRef<HTMLDivElement>(null);
  useEffect(() => { if (text.current) text.current.scrollTop = 0; }, [dialogue]);
  const { title, icon, animation, answers, input } = dialogue;
  const face = icon !== undefined ? library?.number(icon) : animation && library?.still(animation.number, animation.facing);
  const inside: RichContext = { ...context, object: (id) => dialogue.objects.get(id)?.face || context.object?.(id) };
  return (
    <section class="window dialogue" aria-label={title || 'Conversation'}>
      <header>
        {face !== undefined && <Icon library={library} face={face} size={48} />}
        <h2>{title}</h2>
        <button class="close" aria-label="End the conversation" onClick={() => play.talk.close()}>×</button>
      </header>
      <div class="body" ref={text} tabIndex={0} onClick={letGo}><Rich text={dialogue.text} context={inside} /></div>
      {answers.length > 0 && <ul class="answers">{answers.map((answer, at) => <li key={at}><Rich text={answer} context={inside} /></li>)}</ul>}
      {/* Every answer of the server brings a new box. */}
      {input && <Input key={keyOf(dialogue)} play={play} input={input} />}
    </section>
  );
}

const KEYS = [
  ['Arrows, W A S D', 'walk'], ['Enter, /', 'type a message or a command'], ['T', 'talk to your target, or to whoever is near'], ['C', 'fight or stop fighting'],
  ['X, Y', 'target the nearest enemy or friend; again for the next'], ['R', 'shoot'], ['F', 'use what you stand on'], ['G', 'take everything you stand on'],
  ['1 to 8', 'use what is in a quick slot'], ['Shift and 1 to 4', 'show another row of quick slots'], ['I, K, V, M', 'inventory, skills, character, map'], ['P, Q, H', 'party, quests, help'], ['Esc', 'close a window, or drop the target'],
] as const;

/** A book, the quests or a help page. */
export function PageWindow({ page, context, close }: { page: Page; context: RichContext; close: () => void }) {
  return (
    <Window title={page.title} close={close}>
      <div class="page"><Rich text={page.text} context={context} /></div>
      {page.signed && <p class="quiet">Signed: {page.signed}</p>}
    </Window>
  );
}

export function HelpWindow({ more, close }: { more: () => void; close: () => void }) {
  return (
    <Window title="Help" close={close}>
      <p>{byTouch() ? 'Tap' : 'Click'} where to go, whom to talk to or whom to attack. In the inventory, a second {byTouch() ? 'tap' : 'click'} uses an item.</p>
      {byTouch() && <p>Hold a finger on the world to walk that way, and slide it to turn. Two fingers make the world larger or smaller. Tap a new message to see them all.</p>}
      <dl class="keys">{KEYS.map(([key, what]) => <div key={key}><dt>{key}</dt><dd>{what}</dd></div>)}</dl>
      <div class="foot"><button onClick={more}>The game’s own help</button></div>
      <p class="quiet">Its pages name the keys of the desktop client.</p>
    </Window>
  );
}

/** A hint that the server shows for a while. */
export function Notice({ play, context }: { play: Play; context: RichContext }) {
  const notice = play.talk.notice.value;
  const close = () => (play.talk.notice.value = undefined);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(close, Math.max(2000, Math.min(60_000, notice.milliseconds || NOTICE_MS)));
    return () => clearTimeout(timer);
  }, [notice]);
  if (!notice) return null;
  return (
    <div class="hint panel" role="status">
      <span><Rich text={notice.text} context={context} /></span>
      {notice.action && <button onClick={() => { play.talk.answer(notice.action); close(); }}>Show</button>}
      <button class="close" aria-label="Dismiss" onClick={close}>×</button>
    </div>
  );
}
