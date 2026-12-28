import { useSignal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { takesKeys } from '../controls.ts';
import type { Library } from '../assets/library.ts';
import { colorOf, plain } from '../play/markup.ts';
import type { Somebody } from '../play/dyeing.ts';
import type { Dialogue, Page, Part } from '../play/talk.ts';
import { has, type Ability, type Having, type Play } from '../play/play.ts';
import { Icon } from './icon.tsx';
import { windowsOf } from './menu.tsx';
import { FRONT } from './mirror.tsx';
import { keyOf, letGo, Window } from './parts.tsx';
import { byTouch } from './phone.ts';
import { Rich, type RichContext } from './rich.tsx';

/** How long a notice stays that does not say it itself. */
const NOTICE_MS = 10_000;

function Input({ play, input }: { play: Having<'talk'>; input: NonNullable<Dialogue['input']> }) {
  const typed = useSignal(input.text);
  const field = useRef<HTMLInputElement>(null);
  // Not away from a message that the player is typing.
  useEffect(() => { if (!takesKeys(document.activeElement)) field.current?.focus(); }, []);
  return (
    <form class="row" onSubmit={(event) => { event.preventDefault(); play.talk.type?.(typed.value); }}>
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

export function DialogueWindow({ play, library, context }: { play: Having<'talk'>; library: Library | undefined; context: RichContext }) {
  const dialogue = play.talk.dialogue.value;
  return <div class="spoken" aria-live="polite">{dialogue && <Conversation play={play} library={library} context={context} dialogue={dialogue} />}</div>;
}

/** So many answers have a key. */
const NUMBERED = 9;
/** And with more than so many, the list scrolls rather than what was said. */
const MANY = 5;

function Said({ part: { text, color, shown }, library, context }: { part: Part; library: Library | undefined; context: RichContext }) {
  const colored = color === undefined ? undefined : colorOf(color);
  const said = text && <Rich text={text} context={context} />;
  return (
    <>
      {colored === undefined ? said : <span style={`color:${colored}`}>{said}</span>}
      {shown && <span class="shown">{shown.face !== undefined && <Icon library={library} face={shown.face} size={36} />}<span>{shown.note && <small>{shown.note}</small>}{shown.name}</span></span>}
    </>
  );
}

/** Whoever speaks: as in the world, over their old picture until that is there. */
function Speaker({ view, who, children }: { view: NonNullable<Play['view']>; who: Somebody; children: ComponentChildren }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => view.pose?.(canvas.current!, who, FRONT), [view, who]);
  return <div class="likeness">{children}<canvas ref={canvas} width={80} height={104} aria-hidden="true" /></div>;
}

function Conversation({ play, library, context, dialogue }: { play: Having<'talk'>; library: Library | undefined; context: RichContext; dialogue: Dialogue }) {
  const text = useRef<HTMLDivElement>(null);
  useEffect(() => { if (text.current) text.current.scrollTop = 0; }, [dialogue]);
  const { title, icon, animation, who, parts, answers, input } = dialogue;
  const face = icon !== undefined ? library?.number(icon) : animation ? library?.still(animation.number, animation.facing) : dialogue.face;
  const inside: RichContext = { ...context, object: (id) => dialogue.objects?.get(id)?.face || context.object?.(id) };
  const { waits, refused } = play.talk;
  // Only then the figures are known, and somebody may have begun to speak before.
  void play.loading.value;
  const picture = face !== undefined && <Icon library={library} face={face} size={48} />;
  return (
    <section class="window dialogue" aria-label={title || 'Conversation'}>
      <header>
        {who && play.view?.knows?.(who) ? <Speaker key={who.id} view={play.view} who={who}>{picture}</Speaker> : picture}
        <h2>{title}</h2>
        <button class="close" aria-label="End the conversation" onClick={() => play.talk.close()}>×</button>
      </header>
      <div class="body" ref={text} tabIndex={0} onClick={letGo}>{parts.map((part, at) => <Said key={at} part={part} library={library} context={inside} />)}</div>
      {refused?.value && <p class="failed" role="alert">{refused.value}</p>}
      {/* A held key gives one answer, not one to each text. */}
      {answers.length > 0 && <ul onKeyDown={(event) => { if (event.repeat && event.key === 'Enter') event.preventDefault(); }} class={`answers${waits?.value ? ' waiting' : ''}${answers.length > MANY && answers[0]!.give ? ' many' : ''}`}>{answers.map(({ text: answer, give }, at) => (
        <li key={at}>{give ? <button class="link give" aria-disabled={waits?.value ?? false} onClick={give}>{at < NUMBERED && !byTouch() && <kbd>{at + 1}</kbd>}<span>{plain(answer)}</span></button> : <Rich text={answer} context={inside} />}</li>
      ))}</ul>}
      {/* Every answer of the server brings a new box. */}
      {input && <Input key={keyOf(dialogue)} play={play} input={input} />}
    </section>
  );
}

/** What the keys do, and what a server must be able to do for them. */
const KEYS: readonly (readonly [keys: string, what: string, ...needs: Ability[]])[] = [
  ['Arrows, W A S D', 'walk'], ['Enter, /', 'type a message or a command', 'typing'], ['T', 'talk to your target, or to whoever is near', 'greet'], ['C', 'fight or stop fighting', 'combat'],
  ['X, Y', 'target the nearest enemy or friend; again for the next', 'combat'], ['R', 'shoot', 'shooting'], ['Z', 'sit down to rest, or stand up', 'resting'], ['F', 'use what you stand on', 'use'], ['G', 'take everything that lies here', 'takeAll'],
  ['1 to 8', 'use what is in a quick slot', 'slots'], ['Shift and 1 to 4', 'show another row of quick slots', 'slots'],
];

/** The keys of the windows, four in a line. */
function windowKeys(play: Play): (readonly [string, string])[] {
  const all = windowsOf(play).filter(([, , key]) => key !== '');
  return Array.from({ length: Math.ceil(all.length / 4) }, (_, row) => {
    const some = all.slice(row * 4, row * 4 + 4);
    return [some.map(([, , key]) => key.toUpperCase()).join(', '), some.map(([, label]) => label.toLowerCase()).join(', ')];
  });
}

/** A book, the quests or a help page. */
export function PageWindow({ page, context, close }: { page: Page; context: RichContext; close: () => void }) {
  return (
    <Window title={page.title} close={close}>
      <div class="page"><Rich text={page.text} context={context} /></div>
      {page.signed && <p class="quiet">Signed: {page.signed}</p>}
    </Window>
  );
}

export function HelpWindow({ play, more, close }: { play: Play; more: (() => void) | undefined; close: () => void }) {
  const keys = [...KEYS.filter(([, , ...needs]) => has(play, ...needs)), ...windowKeys(play), ['Esc', 'close a window, or drop the target']] as const;
  return (
    <Window title="Help" close={close}>
      <p>{byTouch() ? 'Tap' : 'Click'} where to go{has(play, 'combat') && ', whom to talk to or whom to attack'}.{has(play, 'inventory') && ` In the inventory, a second ${byTouch() ? 'tap' : 'click'} uses an item.`}</p>
      {byTouch() && <p>Hold a finger on the world to walk that way, and slide it to turn. Two fingers make the world larger or smaller. Tap a new message to see them all.</p>}
      {!byTouch() && play.moving.aim && <p>Hold the button of the mouse to walk towards it.</p>}
      <dl class="keys">{keys.map(([key, what]) => <div key={key}><dt>{key}</dt><dd>{what}</dd></div>)}</dl>
      {more && <div class="foot"><button onClick={more}>The game’s own help</button></div>}
      {more && <p class="quiet">Its pages name the keys of the desktop client.</p>}
    </Window>
  );
}

/** A hint that the server shows for a while. */
export function Notice({ play, context }: { play: Having<'notice'>; context: RichContext }) {
  const { reading, notice: { value: notice } } = play;
  const close = () => (play.notice.value = undefined);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(close, Math.max(2000, Math.min(60_000, notice.milliseconds || NOTICE_MS)));
    return () => clearTimeout(timer);
  }, [notice]);
  if (!notice) return null;
  return (
    <div class="hint panel" role="status">
      <span><Rich text={notice.text} context={context} /></span>
      {notice.action && reading && <button onClick={() => { reading.answer(notice.action); close(); }}>Show</button>}
      <button class="close" aria-label="Dismiss" onClick={close}>×</button>
    </div>
  );
}
