import { useSignal, type Signal } from '@preact/signals';
import { Component } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';
import { shows, type Tab } from '../play/chat.ts';
import type { Play } from '../play/play.ts';
import { letGo } from './parts.tsx';
import { Rich, type RichContext } from './rich.tsx';

const TABS = [['all', 'All'], ['chat', 'Chat'], ['game', 'Game']] as const;
/** Typed lines that the up key brings back. */
const REMEMBERED = 30;

/** One message. It never changes, so it is read once and not whenever something is typed. */
class Entry extends Component<{ text: string; color: string; context: RichContext }> {
  override shouldComponentUpdate(next: { context: RichContext }): boolean { return next.context !== this.props.context; }
  override render({ text, color, context }: { text: string; color: string; context: RichContext }) {
    return <li style={`color:#${color}`}><Rich text={text.trim()} context={context} /></li>;
  }
}

/** The messages, and where the player types. `draft` holds what is being typed. */
export function Log({ play, context, draft, input }: {
  play: Play; context: RichContext; draft: Signal<string>; input: { current: HTMLInputElement | null };
}) {
  const tab = useSignal<Tab>('all');
  const list = useRef<HTMLOListElement>(null);
  const typed = useRef<string[]>([]);
  const recalled = useRef(0);
  const lines = play.lines.value;
  // Follows the newest message, unless the player scrolled up to read.
  const atEnd = useRef(true);
  const top = useRef(0);
  /** More messages can have come before the browser tells of scrolling to the last one, so only going up counts as reading. */
  const scrolled = ({ currentTarget: at }: { currentTarget: HTMLElement }) => {
    if (at.scrollHeight - at.scrollTop - at.clientHeight < 24) atEnd.current = true;
    else if (at.scrollTop < top.current) atEnd.current = false;
    top.current = at.scrollTop;
  };
  // Before the browser tells of the scrolling that dropping the oldest message causes.
  useLayoutEffect(() => {
    if (atEnd.current) list.current!.scrollTop = list.current!.scrollHeight;
  }, [lines, tab.value]);

  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    const text = draft.value.trim();
    if (text !== '' && !play.say(text)) return;
    if (text !== '') typed.current = [...typed.current.filter((line) => line !== text), text].slice(-REMEMBERED);
    recalled.current = 0;
    draft.value = '';
    input.current?.blur();
  };
  const keys = (event: KeyboardEvent) => {
    if (event.key === 'Escape') return input.current?.blur();
    const step = { ArrowUp: 1, ArrowDown: -1 }[event.key];
    if (step === undefined || event.isComposing) return;
    event.preventDefault();
    recalled.current = Math.max(0, Math.min(typed.current.length, recalled.current + step));
    draft.value = recalled.current === 0 ? '' : typed.current.at(-recalled.current)!;
  };
  return (
    <section class="log" aria-label="Messages">
      <div class="tabs" role="group" aria-label="Which messages">
        {TABS.map(([name, label]) => <button key={name} aria-pressed={tab.value === name} onClick={() => { atEnd.current = true; tab.value = name; }}>{label}</button>)}
      </div>
      <div role="log">
        <ol ref={list} tabIndex={0} onClick={letGo} aria-label="Messages" onScroll={scrolled}>
          {lines.filter(({ kind }) => shows(tab.value, kind)).map(({ id, color, text }) => (
            <Entry key={id} text={text} color={color} context={context} />
          ))}
        </ol>
      </div>
      <form onSubmit={submit}>
        <input ref={input} value={draft.value} onInput={(event) => (draft.value = event.currentTarget.value)} onKeyDown={keys}
          aria-label="Say something" placeholder="Say something, or /chat to everyone" autocomplete="off" maxLength={250} enterkeyhint="send" />
      </form>
    </section>
  );
}
